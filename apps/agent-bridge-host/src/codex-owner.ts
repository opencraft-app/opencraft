import { refreshCodexExecutionConfiguration, type CodexExecutionEnvironmentLaunch } from "@opencraft/codex-execution";
import WebSocket from 'ws';
import { stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { CodexCoreControlClient, openCodexNativeSocket } from '@opencraft/account-pool-host';
import { CodexCoreReadIsolation } from '@opencraft/account-pool-host/codex-core-read-isolation';
import { BRIDGE_MAX_FRAME_BYTES } from '@opencraft/agent-bridge-protocol';
import { codexDeclaration } from './codex-declaration.js';
import { CodexBridgeError, NativeConfigurationFailure, NativePreparationFault, type CodexOwnerPort } from './codex.js';
import { nativeConfigurationStatus, type NativeConfigurationDiagnostic } from './codex-configuration-diagnostic.js';
import { nativeCreateDiagnostic } from './codex-create-diagnostic.js';

type InitialConfiguration = {
  origin: 'start' | 'fork';
  config: Record<string, unknown>;
  settings: Record<string, unknown>;
  environmentKey?: string | null;
  turnIds?: readonly string[];
  historyProof?: Promise<void>;
};

const DISABLED_SESSION_MCP = { enabled: false, url: 'http://127.0.0.1:1/mcp' } as const;

function matchesInstalledConfiguration(
  config: Record<string, unknown>,
  environment: Readonly<Record<string, string>>,
  sessionMcp?: Record<string, unknown> | null,
): boolean {
  const mcp = sessionMcp ?? DISABLED_SESSION_MCP;
  const installed = config['shell_environment_policy.set'] ?? {};
  return (
    isDeepStrictEqual(installed, { ...(installed as Record<string, unknown>), ...environment }) &&
    (sessionMcp === undefined ||
      isDeepStrictEqual(config['mcp_servers.opencraft_session'] ?? DISABLED_SESSION_MCP, mcp))
  );
}

/** An attachment, never a launcher. Account refresh, proxy and execution remain
 * in the existing Core/AppServer process. Mutations are never retried. */
export class CodexOwnerConnection implements CodexOwnerPort {
  private control?: CodexCoreControlClient;
  private brokerAuth?: { accessToken: string; chatgptAccountId: string };
  private socket?: WebSocket;
  private historyReads?: CodexCoreReadIsolation;
  private sequence = 0;
  private activityRevision = 0;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer?: ReturnType<typeof setTimeout>; method: string; threadId?:unknown; includeTurns?:unknown; initial?:InitialConfiguration; observedTurn?:boolean }>();
  private failed = false;
  serverInfo: unknown;
  constructor(private endpoint: string, private token: string,
    private notify: (method: string, params: unknown) => void,
    private interaction: (id: string | number, method: string, params: unknown) => void,
    private lost: (fault?: { method: string; reason: 'invalid-frame' | 'translation' | 'connection' }) => void,
    /** Native socket named by the deployment; otherwise the Core's health reports it. */
    private nativeSocket?: string) {}
  async connect(): Promise<void> {
    if (this.socket || this.failed) throw new Error('Connection already used');
    const control = new CodexCoreControlClient(this.endpoint, this.token);
    this.control = control;
    // An accounts-only Core serves broker auth but no runtime health.
    const [nativeSocket, auth] = await Promise.all([
      this.nativeSocket ?? control.health().then(health => health.nativeSocket), control.brokerAuth()]);
    this.brokerAuth = auth;
    this.initialAuthFresh = true;
    this.socket = openCodexNativeSocket(nativeSocket, { maxPayload: BRIDGE_MAX_FRAME_BYTES, handshakeTimeout: 5000 });
    this.historyReads = new CodexCoreReadIsolation(async () => ({ nativeSocket }), {
      maxPayload: BRIDGE_MAX_FRAME_BYTES, concurrency: 4, queue: 64, timeoutMs: 30_000,
    });
    const socket = this.socket;
    socket.on('message', data => {
      let frame: unknown;
      try { frame = JSON.parse(String(data)); }
      catch { this.fail({ method: 'unknown', reason: 'invalid-frame' }); return; }
      try { this.receive(frame); }
      catch {
        const rawMethod = frame && typeof frame === 'object' ? (frame as Record<string, unknown>).method : undefined;
        const method = ['turn/started', 'turn/completed', 'item/started', 'item/completed', 'thread/tokenUsage/updated', 'item/agentMessage/delta', 'item/reasoning/textDelta', 'item/plan/delta'].includes(String(rawMethod)) ? String(rawMethod) : 'unknown';
        this.fail({ method, reason: 'translation' });
      }
    });
    socket.on('close', () => this.fail());
    socket.on('error', () => this.fail());
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', () => reject(new Error('Core native attachment failed')));
      socket.once('close', () => reject(new Error('Core closed during attachment')));
    });
    this.serverInfo = await this.request('initialize', { clientInfo: { name: 'opencraft-codex-bridge', version: '0.1.0' }, capabilities: { experimentalApi: true } });
    const version = /\/(\d+)\.(\d+)\.(\d+)\b/.exec(String((this.serverInfo as { userAgent?: unknown })?.userAgent ?? ''));
    const minimum = codexDeclaration.minNativeVersion.split('.').map(Number);
    if (!version || version.slice(1).map(Number).reduce((order, value, i) => order || Math.sign(value - minimum[i]!), 0) < 0) {
      this.socket.terminate(); throw new CodexBridgeError('unsupported', 'Native Codex version is not supported by this bridge');
    }
    this.write({ method: 'initialized', params: {} });
  }
  private readonly initialConfigurations = new Map<string, InitialConfiguration>();
  private readonly appliedConfigurations = new Map<string, Record<string, unknown>>();
  private readonly appliedEnvironmentKeys = new Map<string, string | null>();
  private readonly uncertainConfigurations = new Set<string>();
  private readonly retirements = new Map<string, Record<string, any>>();
  private readonly pendingSettings = new Map<string, Record<string, any>>();
  private initialAuthFresh = false;
  async configureExecution(threadId:string,environment:Readonly<Record<string,string>>,preparationDeadlineMs=Date.now()+25000,sessionMcp?:Record<string,unknown>|null,environmentLaunch?:CodexExecutionEnvironmentLaunch):Promise<void> {
    const progress: Omit<NativeConfigurationDiagnostic, 'category'> = { stage: 'begin', nativeStatus: 'not-observed' };
    try {
      await this.prepareExecution(threadId, environment, preparationDeadlineMs, progress, sessionMcp, environmentLaunch);
    } catch (error) {
      const category = error instanceof NativePreparationFault ? error.category
        : error instanceof CodexBridgeError
          ? error.kind === 'unsupported' ? 'unsupported' : 'rpc-rejected'
          : progress.stage === 'preserve-permissions' ? 'permissions-unavailable'
          : progress.stage === 'check-idle' ? 'invalid-native-state' : 'unexpected';
      throw new NativeConfigurationFailure({ ...progress, category },
        error instanceof CodexBridgeError ? error.kind : undefined);
    }
  }

  private async prepareExecution(threadId: string, environment: Readonly<Record<string,string>>, preparationDeadlineMs: number,
    progress: Omit<NativeConfigurationDiagnostic, 'category'>, sessionMcp?: Record<string,unknown> | null,
    environmentLaunch?: CodexExecutionEnvironmentLaunch): Promise<void> {
    const remaining = preparationDeadlineMs - Date.now();
    if (!Number.isSafeInteger(preparationDeadlineMs) || remaining <= 0)
      throw new NativePreparationFault('unsupported', 'Preparation deadline expired', 'deadline');
    const deadline = performance.now() + Math.min(25000, remaining);
    const current = () => {
      if (this.failed) throw new NativePreparationFault('unsupported', 'Core connection unavailable', 'connection-unavailable');
      if (performance.now() >= deadline) throw new NativePreparationFault('unsupported', 'Preparation deadline expired', 'deadline');
    };
    const readThread = async (readDeadline = deadline) => {
      current();
      const snapshot = await this.request('thread/read', { threadId, includeTurns: false }, Math.max(1, readDeadline - performance.now())) as any;
      progress.nativeStatus = nativeConfigurationStatus(snapshot?.thread?.status?.type);
      current();
      return snapshot;
    };
    // Only poll the metadata read before changing configuration. Never retry a
    // configuration mutation or a turn/start whose outcome might be unknown.
    const readForRefresh = async () => {
      let snapshot = await readThread();
      if (initial || progress.nativeStatus !== 'active' || snapshot?.thread?.ephemeral === true) return snapshot;
      progress.stage = 'wait-for-idle';
      const idleDeadline = Math.min(deadline, performance.now() + 1000);
      for (let pollMs = 10; progress.nativeStatus === 'active' && snapshot?.thread?.ephemeral !== true; pollMs = Math.min(2 * pollMs, 100)) {
        const remaining = idleDeadline - performance.now();
        if (remaining <= 0) throw new NativePreparationFault('unsupported', 'Native thread stayed active', 'native-busy');
        await delay(Math.min(pollMs, remaining));
        snapshot = await readThread(idleDeadline);
      }
      return snapshot;
    };
    const desiredEnvironmentKey = environmentLaunch?.key ?? null;
    if(this.uncertainConfigurations.has(threadId)){this.initialConfigurations.delete(threadId);this.appliedConfigurations.delete(threadId);this.appliedEnvironmentKeys.delete(threadId);}
    const desiredConfig: Record<string, unknown> = {
      ...(Object.keys(environment).length ? { 'shell_environment_policy.set': environment } : {}),
      ...(sessionMcp !== undefined ? { 'mcp_servers.opencraft_session': sessionMcp ?? DISABLED_SESSION_MCP } : {}),
    };
    const initial=this.initialConfigurations.get(threadId);
    let initialSettings: Record<string, unknown> | undefined;
    if(initial) {
      progress.stage = 'initial-read';
      const read = await readThread();
      if (read?.thread?.ephemeral === true)
        throw new NativePreparationFault('unsupported', 'Ephemeral thread', 'ephemeral');
      if (progress.nativeStatus !== 'idle')
        throw new NativePreparationFault('unsupported', 'Native thread is not idle', progress.nativeStatus === 'active' ? 'native-busy' : 'invalid-native-state');
      progress.stage = 'initial-history';
      try {
        await initial.historyProof;
        current();
        const headerIds = await this.turnHeaderIds(threadId, Math.max(1, deadline - performance.now()));
        const full = { thread: { turns: headerIds.map(id => ({ id })) } };
        if (initial.origin === 'fork') {
          const rawTurns = full?.thread?.turns;
          const actualTurnIds = Array.isArray(rawTurns) && rawTurns.every((t: any) => typeof t?.id === 'string')
            ? rawTurns.map((t: any) => t.id as string)
            : undefined;
          if (initial.turnIds !== undefined && actualTurnIds !== undefined
            && isDeepStrictEqual(actualTurnIds, initial.turnIds) && this.initialConfigurations.get(threadId) === initial) {
            if (matchesInstalledConfiguration(initial.config, environment, sessionMcp) && (initial.environmentKey ?? null) === desiredEnvironmentKey) {
              return;
            }
            initialSettings = initial.settings;
          } else {
            this.initialConfigurations.delete(threadId);
          }
        } else if (headerIds.length === 0 && this.initialConfigurations.get(threadId) === initial) {
          if (matchesInstalledConfiguration(initial.config, environment, sessionMcp) && (initial.environmentKey ?? null) === desiredEnvironmentKey) return;
          initialSettings = initial.settings;
        } else {
          // A materialized history defeats creation evidence, even if no event was observed.
          this.initialConfigurations.delete(threadId);
        }
      } catch(error) {
        current();
        // Native cannot list turns yet: no first message is recorded, as when it is unmaterialized.
        if(!(error instanceof CodexBridgeError)||!['unmaterialized','turns-unavailable'].includes(error.nativeReason??''))throw error;
        if(this.initialConfigurations.get(threadId)===initial) {
          if (matchesInstalledConfiguration(initial.config, environment, sessionMcp) && (initial.environmentKey ?? null) === desiredEnvironmentKey) {
            // The admitted one-shot namespace was installed by native creation/fork.
            return;
          }
          // An empty native allocation has no rollout to resume yet. Native's
          // section placement flushes it before validating the destination.
          // Only the attested new, unsectioned allocation may use this path;
          // forks and existing history retain their normal bounded reads.
          const path: unknown = read.thread.path;
          if (initial.origin === 'start' && error.nativeReason === 'unmaterialized'
            && typeof path === 'string' && read.thread.section === null) {
            // Native section IDs are UUIDs. This impossible destination is
            // rejected after the flush, without changing a concurrently pinned
            // section. Native has no separate materialization RPC.
            progress.stage = 'materialize';
            try {
              await this.request('thread/section/move', { threadId, sectionId: 'opencraft:materialize-only' }, Math.max(1, deadline - performance.now()));
              throw new NativePreparationFault('unsupported', 'Unverified native allocation', 'unverified-initial-configuration');
            } catch (error) {
              if (!(error instanceof CodexBridgeError) || error.kind !== 'explicit-reject') throw error;
            }
            current();
          }
          progress.stage = 'verify-rollout';
          const persisted = typeof path === 'string'
            && await stat(path).then(value => value.isFile() && value.size > 0, () => false);
          current();
          if (!persisted || this.initialConfigurations.get(threadId) !== initial)
            throw new NativePreparationFault('unsupported', 'Unverified native allocation', 'unverified-initial-configuration');
          // A live resume can still try to read unindexed history. The Native
          // creation reply already attested these settings on this empty Thread.
          initialSettings = initial.settings;
        }
      }
    } else {
      const applied = this.appliedConfigurations.get(threadId);
      if (applied && isDeepStrictEqual(applied, desiredConfig) && (this.appliedEnvironmentKeys.get(threadId) ?? null) === desiredEnvironmentKey) {
        progress.stage = 'verify-installed';
        const read = await readThread();
        if (read?.thread?.ephemeral === true) throw new NativePreparationFault('unsupported', 'Ephemeral thread', 'ephemeral');
        if (read?.thread?.status?.type === 'idle' && this.appliedConfigurations.get(threadId) === applied) {
          return;
        }
        this.appliedConfigurations.delete(threadId);this.appliedEnvironmentKeys.delete(threadId);
      }
    }
    await refreshCodexExecutionConfiguration(threadId,desiredConfig,{
      request:async(method,params)=>{
        if (method === 'thread/read') return progress.stage === 'read-thread' ? readForRefresh() : readThread();
        current();
        try {return await this.request(method,params,Math.max(1,deadline-performance.now()));}
        catch(error){
          const readOnlyResume=method==='thread/resume'&&params.config===undefined;
          if(!readOnlyResume&&error instanceof CodexBridgeError&&error.kind==='unknown-outcome'){
            this.initialConfigurations.delete(threadId);
            this.appliedConfigurations.delete(threadId);this.appliedEnvironmentKeys.delete(threadId);
            this.uncertainConfigurations.add(threadId);
          }
          throw error;
        }
      },current,
      initialSettings: initialSettings ?? this.pendingSettings.get(threadId),
      stage:stage=>{progress.stage=stage;},nativeStatus:status=>{progress.nativeStatus=nativeConfigurationStatus(status);},
      ephemeral:()=>{throw new NativePreparationFault('unsupported', 'Ephemeral thread', 'ephemeral');},
      cancelRelease:()=>{},retirement:()=>this.retirements.get(threadId),waitForRetirement:true,retirementTimeoutMs:Math.max(1,deadline-performance.now()),
      pending:()=>new NativePreparationFault('unsupported', 'Native runtime has not retired', 'retirement-pending'),invalidate:()=>{this.initialConfigurations.delete(threadId);this.appliedConfigurations.delete(threadId);this.appliedEnvironmentKeys.delete(threadId);},
      retire:live=>{this.retirements.set(threadId,live);this.pendingSettings.set(threadId,live);},unsubscribed:()=>{},clearRetirement:()=>{this.retirements.delete(threadId);},
    }, environmentLaunch);
    this.appliedConfigurations.set(threadId, structuredClone(desiredConfig));
    this.appliedEnvironmentKeys.set(threadId, desiredEnvironmentKey);
    this.pendingSettings.delete(threadId);
    this.uncertainConfigurations.delete(threadId);
  }
  /** Only the policy the native owner acknowledged. Never expose a path or value. */
  executionShellCli(threadId: string) {
    const config = this.appliedConfigurations.get(threadId) ?? this.initialConfigurations.get(threadId)?.config;
    if (!config) return undefined;
    const env = config['shell_environment_policy.set'] as Record<string, unknown> | undefined;
    return {
      launcher: Object.hasOwn(env ?? {}, 'OPENCRAFT_THREAD_CLI'),
      connection: Object.hasOwn(env ?? {}, 'OPENCRAFT_THREAD_CLI_CONNECTION'),
      pathEntry: typeof env?.PATH === 'string' && env.PATH.split(':').some(path => /(?:^|\/)(?:connected-execution-cli|thread-cli|codex-bridge\/cli|execution\/cli)(?:\/|$)/u.test(path)),
    };
  }
  private receive(frame: unknown): void {
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) throw Error('Invalid native frame');
    const p = frame as Record<string, unknown>;
    if (p.method === 'account/chatgptAuthTokens/refresh' && (typeof p.id === 'string' || typeof p.id === 'number')) {
      const requestId = p.id;
      const resolveAuth = this.initialAuthFresh
        ? ((this.initialAuthFresh = false), Promise.resolve(this.brokerAuth))
        : this.control
          ? this.control.brokerAuth().then(fresh => (this.brokerAuth = fresh), () => this.brokerAuth)
          : Promise.resolve(this.brokerAuth);
      void resolveAuth
        .then(auth => {
          if (this.failed) return;
          if (!auth) {
            this.fail({ method: 'unknown', reason: 'connection' });
            return;
          }
          try { this.resolve(requestId, auth); } catch { this.fail(); }
        });
      return;
    }
    if (typeof p.method === 'string') {
      if (p.method === 'thread/settings/updated') {
        const event = p.params as { threadId?: string; threadSettings?: Record<string, unknown> } | undefined;
        const initial = event?.threadId ? this.initialConfigurations.get(event.threadId) : undefined;
        const settings = event?.threadSettings;
        if (initial && settings && Object.hasOwn(settings, 'sandboxPolicy')) {
          // The creation reply is only a baseline. A Native settings update
          // before the first input supersedes its permission and model fields.
          initial.settings = { ...initial.settings, ...settings, sandbox: settings.sandboxPolicy, reasoningEffort: settings.effort };
        }
      }
      if(p.method==='turn/started'){this.activityRevision++;const threadId=(p.params as any)?.threadId;if(typeof threadId==='string'){this.initialConfigurations.delete(threadId);for(const request of this.pending.values())if(request.method==='turn/start'&&request.threadId===threadId)request.observedTurn=true;}}
      if (typeof p.id === 'number' || typeof p.id === 'string') this.interaction(p.id, p.method, p.params);
      else this.notify(p.method, p.params);
      return;
    }
    if (typeof p.id !== 'number') return;
    const pending = this.pending.get(p.id);
    if (!pending) return;
    this.pending.delete(p.id); clearTimeout(pending.timer);
    if ('result' in p) { pending.resolve(p.result); return; }
    const error = p.error as { code?: number; message?: string } | undefined;
    if (error?.code === -32072) {
      pending.reject(new CodexBridgeError('frame-too-large', 'History response is too large; use a smaller history page'));
      return;
    }
    if (error?.code === -32084) {
      pending.reject(new NativePreparationFault('explicit-reject', 'Execution environment unavailable', 'environment-rejected'));
      return;
    }
    const message = typeof error?.message === 'string' ? error.message : '';
    // Fixed native stale diagnostics; no substring inference for auth/quota or
    // transport failures. A native stale reply is a definitive rejection.
    const stale = pending.method === 'turn/steer' && (/^no active turn to steer[.!]?$/i.test(message) || /^expected active turn id\b/i.test(message));
    const unmaterialized=['thread/read','thread/turns/list'].includes(pending.method)&&(pending.includeTurns===true||pending.method==='thread/turns/list')&&typeof pending.threadId==='string'&&error?.code===-32600
      &&message===`thread ${pending.threadId} is not materialized yet; ${pending.method==='thread/turns/list'?'thread/turns/list':'includeTurns'} is unavailable before first user message`;
    // Early in a new session native can also report its turn listing as not supported yet
    // (-32601); the history is not readable yet, but this is no evidence the session is new.
    // On Windows the new session's rollout file can exist before its first line is written.
    // Its metadata is unreadable then too, whether or not turns were asked for.
    const turnsUnavailable=!unmaterialized&&['thread/read','thread/turns/list'].includes(pending.method)&&(
      (pending.includeTurns===true||pending.method==='thread/turns/list')&&error?.code===-32601&&message==='list_turns is not supported yet'
      ||error?.code===-32603&&/^failed to read thread: thread-store internal error: failed to read session metadata [^\n]+: rollout at [^\n]+ is empty$/.test(message));
    const kind=stale?'stale-target':[-32600,-32601,-32602].includes(error?.code??0)?'explicit-reject':'unknown-outcome';
    if(kind==='explicit-reject'&&pending.initial&&!pending.observedTurn&&typeof pending.threadId==='string')this.initialConfigurations.set(pending.threadId,pending.initial);
    const createFailure = pending.method === "thread/start" ? nativeCreateDiagnostic(error?.code, message) : undefined;
    if (createFailure) {
      try { console.warn("[codex-native]", JSON.stringify({ event: "thread-start-rejected", requestId: p.id, ...createFailure })); }
      catch { /* Diagnostics must not turn a native reply into a transport loss. */ }
    }
    pending.reject(new CodexBridgeError(kind, stale ? 'Target turn is no longer active' : createFailure?.reason === 'model-catalog-unavailable' ? 'Models are temporarily unavailable. Try again later.' : 'Native request refused; query its outcome',unmaterialized?'unmaterialized':turnsUnavailable?'turns-unavailable':undefined,createFailure));
  }
  private write(value: unknown): void {
    if (this.failed || this.socket?.readyState !== WebSocket.OPEN) throw new NativePreparationFault('unknown-outcome', 'Core connection unavailable', 'connection-unavailable');
    this.socket.send(JSON.stringify(value));
  }
  private async turnHeaderIds(threadId: string, timeoutMs: number): Promise<string[]> {
    const ids: string[] = [], seen = new Set<string>(); let cursor: string | null = null;
    const deadline = performance.now() + timeoutMs;
    do {
      if (this.failed || performance.now() >= deadline) throw new CodexBridgeError('unsupported', 'History header deadline expired');
      const params = { threadId, cursor, limit: 100, itemsView: 'notLoaded', sortDirection: 'asc' };
      const page = await (this.historyReads ? this.readHistory('thread/turns/list', params, Math.max(1, deadline - performance.now()))
        : this.request('thread/turns/list', params, Math.max(1, deadline - performance.now()))) as any;
      if (!Array.isArray(page?.data) || page.data.some((turn: any) => typeof turn?.id !== 'string')) throw new CodexBridgeError('unsupported', 'Invalid native Turn headers');
      ids.push(...page.data.map((turn: any) => turn.id));cursor = page.nextCursor;
      if (cursor !== null && (typeof cursor !== 'string' || seen.has(cursor))) throw new CodexBridgeError('unsupported', 'Invalid native Turn cursor');
      if (cursor !== null) seen.add(cursor);
    } while (cursor !== null);
    return ids;
  }
  readHistory(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<unknown> {
    if (!this.historyReads || this.failed)
      return Promise.reject(new NativePreparationFault('unknown-outcome', 'History read connection is unavailable', 'connection-unavailable'));
    return this.requestNative(method, params, timeoutMs, this.historyReads, AbortSignal.timeout(Math.max(1, Math.ceil(timeoutMs))));
  }
  request(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<unknown> {
    return this.requestNative(method, params, timeoutMs);
  }
  private requestNative(method: string, params: Record<string, unknown>, timeoutMs: number, historyReads?: CodexCoreReadIsolation, signal?: AbortSignal): Promise<unknown> {
    if (method === 'thread/resume' || method === 'thread/fork') params = { ...params, excludeTurns: true };
    if (this.pending.size >= 256) return Promise.reject(new NativePreparationFault('explicit-reject', 'Native request capacity reached', 'rpc-capacity'));
    const initial=method==='turn/start'&&typeof params.threadId==='string'?this.initialConfigurations.get(params.threadId):undefined;
    if(method==='turn/start'&&typeof params.threadId==='string')this.initialConfigurations.delete(params.threadId);
    if((method==='thread/unsubscribe'||method==='thread/delete'||(method==='thread/resume'&&params.config!==undefined))&&typeof params.threadId==='string'){
      this.initialConfigurations.delete(params.threadId);
      this.appliedConfigurations.delete(params.threadId);
      this.appliedEnvironmentKeys.delete(params.threadId);
    }
    const activityRevision = this.activityRevision;
    const initialConfig=(method==='thread/start'||method==='thread/fork')&&((params.config&&typeof params.config==='object'&&!Array.isArray(params.config))||params.__opencraftEnvironmentLaunch!==undefined)
      ?structuredClone(params.config&&typeof params.config==='object'&&!Array.isArray(params.config)?params.config:{}) as Record<string,unknown>
      :undefined;
    const initialEnvironmentKey=initialConfig&&typeof (params.__opencraftEnvironmentLaunch as {key?:unknown}|undefined)?.key==='string'
      ?(params.__opencraftEnvironmentLaunch as {key:string}).key
      :null;
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = historyReads ? undefined : setTimeout(() => { this.pending.delete(id); reject(new NativePreparationFault('unknown-outcome', 'Native request outcome unknown', 'rpc-timeout')); }, timeoutMs);
      this.pending.set(id, { resolve:value=>{
        if((method==='thread/unsubscribe'||method==='thread/delete')&&typeof params.threadId==='string'){
          this.initialConfigurations.delete(params.threadId);
          this.appliedConfigurations.delete(params.threadId);
          this.appliedEnvironmentKeys.delete(params.threadId);
        }
        const nativeId=(value as any)?.thread?.id;
        if(initialConfig&&typeof nativeId==='string'){
          const rawTurns=(value as any)?.thread?.turns;
          const turnIds=method==='thread/fork'&&params.excludeTurns!==true&&Array.isArray(rawTurns)&&rawTurns.every((t:any)=>typeof t?.id==='string')
            ?rawTurns.map((t:any)=>t.id as string)
            :undefined;
          const created: InitialConfiguration = {
            origin:method==='thread/fork'?'fork':'start',
            config:initialConfig,
            settings:value as Record<string,unknown>,
            environmentKey:initialEnvironmentKey,
            ...(turnIds!==undefined?{turnIds}:{}),
          };
          this.initialConfigurations.set(nativeId, created);
          if (method === 'thread/fork') created.historyProof = this.turnHeaderIds(nativeId, 5000).then(ids => {
            if (this.initialConfigurations.get(nativeId) === created && activityRevision === this.activityRevision) created.turnIds = ids;
          }).catch(() => { /* Missing history proof cannot revoke a known creation result. */ });
        }
        resolve(value);
      }, reject, timer, method,threadId:params.threadId,includeTurns:params.includeTurns,initial });
      const message = { id, method, params };
      if (historyReads) {
        // The dedicated reader owns this read's deadline and frame failure.
        void historyReads.read(message, signal).then(reply => this.receive(JSON.parse(reply))).catch(() => {
          if (this.pending.delete(id)) reject(new NativePreparationFault('unknown-outcome', 'History read connection is unavailable', 'connection-unavailable'));
        });
      } else {
        try { this.write(message); }
        catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
      }
    });
  }
  reject(id: string | number): void { this.write({ id, error: { code: -32601, message: 'Native method is not supported by this bridge' } }); }
  resolve(id: string | number, result: unknown): void { this.write({ id, result }); }
  private fail(fault?: { method: string; reason: 'invalid-frame' | 'translation' | 'connection' }): void {
    if (this.failed) return;
    this.failed = true;
    this.historyReads?.close();
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(new NativePreparationFault('unknown-outcome', 'Native connection lost', 'connection-unavailable')); }
    this.pending.clear(); this.initialConfigurations.clear(); this.appliedConfigurations.clear(); this.appliedEnvironmentKeys.clear(); this.socket?.terminate(); this.lost(fault ?? { method: 'unknown', reason: 'connection' });
  }
  close(): void { this.fail(); }
}

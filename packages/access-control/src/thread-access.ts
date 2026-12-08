import { TOKEN_USAGE_QUERY } from "@opencraft/appserver-protocol/token-usage";
import { PermissionReadCache, withPermissionWrite } from "./permission-read-cache.js";
import { AppServerRpcError, threadUnavailableReason } from '@opencraft/appserver-client';
import type { SqlDatabase } from '@opencraft/sql';
import { openServerRepository, type ServerDatabaseSource } from "@opencraft/storage-node/server-repository";
import type { ActorContext } from '@opencraft/identity-core/actors';
import type { ActorStore } from './actors.js';
import { ConversationServerUnavailable } from './conversation-server-unavailable.js';

import { THREAD_NOTE_EXCHANGE, THREAD_ACCESS_READ, THREAD_ACCESS_SET, THREAD_ACCESS_CHANGED, THREAD_ACCESS_REVOKED } from '@opencraft/appserver-protocol';
export { THREAD_ACCESS_READ, THREAD_ACCESS_SET, THREAD_ACCESS_CHANGED, THREAD_ACCESS_REVOKED };
type Value = Record<string, unknown>;
const object = (v: unknown): Value => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Value : {};
export interface ThreadAccessPolicy {
  serverId: string; threadId: string; creatorActorId: string | null;
  accessMode: 'shared' | 'private'; revision: number;
}
export class ThreadAccessError extends Error {
  constructor(readonly code: number, message: string) { super(message); }
}
const missing = () => new ThreadAccessError(-32004, 'Conversation not found or unavailable');
const validId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 4096;

/** Hub-owned access policy. Presentation visibility and derivation are independent. */
export class ThreadAccessStore {
  private readonly closeRepository: () => void;
  private readonly db: SqlDatabase;
  private readonly readCache: PermissionReadCache;
  private readonly spaceAccess?: {allows(actorId:string|undefined,serverId:string,threadId:string):boolean};
  private readonly readPolicy: ReturnType<SqlDatabase["prepare"]>;
  readonly outcome;
  private readonly listeners = new Set<(policy: ThreadAccessPolicy | null) => void>();
  private readonly unsubscribeSpaces?:()=>void;
  constructor(path: ServerDatabaseSource, readonly actors: ActorStore, options: { permissionOwner?: object; projection?: boolean; spaces?: {allows(actorId:string|undefined,serverId:string,threadId:string):boolean;subscribe?(listener:()=>void):()=>void} } = {}) {
    this.spaceAccess=options.spaces;
    this.unsubscribeSpaces=options.spaces?.subscribe?.(()=>{for(const listener of this.listeners)listener(null);});
    const managed = openServerRepository(path, "thread-access");
    this.closeRepository = managed.close;
    this.db = managed.database; this.outcome = managed.outcome;
    this.readCache = new PermissionReadCache(function* (this: ThreadAccessStore) {
      for (const row of this.db.prepare('SELECT * FROM thread_access').iterate()) yield [JSON.stringify([row.server_id,row.thread_id]),row] as const;
    }.bind(this), { enabled: options.projection !== false, owner: options.permissionOwner ?? this });
    this.readPolicy = this.db.prepare('SELECT * FROM thread_access WHERE server_id=? AND thread_id=?');
  }
  read(serverId: string, threadId: string): ThreadAccessPolicy {
    if (!validId(serverId) || !validId(threadId)) throw new ThreadAccessError(-32602,'Invalid conversation');
    const row = this.readCache.get(JSON.stringify([serverId,threadId]), () => this.readPolicy.get(serverId,threadId));
    return {serverId,threadId,creatorActorId:row?.creator_actor_id as string | null ?? null,
      accessMode:row?.access_mode as 'shared' | 'private' ?? 'shared',revision:Number(row?.revision ?? 0)};
  }
  created(serverId: string, threadId: string, context?: ActorContext, mode: 'shared'|'private' = 'shared'): void {
    this.read(serverId,threadId);
    // Null is durable too: a later viewer cannot claim an anonymous creation.
    const creator = context && this.actors.isCurrent(context) && this.actors.get(context.actorId)?.kind === 'human' ? context.actorId : null;
    withPermissionWrite(() => this.db.prepare("INSERT OR IGNORE INTO thread_access VALUES(?,?,?,?,1,?)").run(serverId,threadId,creator,mode,Date.now()), this.readCache);
  }
  acceptCreated(policy:ThreadAccessPolicy):void {
    this.readCache.seedMissing(JSON.stringify([policy.serverId,policy.threadId]),{server_id:policy.serverId,thread_id:policy.threadId,creator_actor_id:policy.creatorActorId,access_mode:policy.accessMode,revision:policy.revision});
  }
  readablePolicy(serverId: string, threadId: string, context?: ActorContext): ThreadAccessPolicy | null {
    const policy = this.read(serverId,threadId);
    if(this.spaceAccess && !this.spaceAccess.allows(context?.actorId,serverId,threadId))return null;
    return policy.accessMode === 'shared' || !!context && context.actorId === policy.creatorActorId && this.actors.isCurrent(context) ? policy : null;
  }
  allows(serverId: string, threadId: string, context?: ActorContext): boolean {
    return this.readablePolicy(serverId,threadId,context) !== null;
  }
  allowsActor(serverId: string, threadId: string, actorId: string): boolean {
    if(this.spaceAccess && !this.spaceAccess.allows(actorId,serverId,threadId))return false;
    const policy = this.read(serverId,threadId);
    return policy.accessMode === 'shared' || policy.creatorActorId === actorId && this.actors.get(actorId)?.enabled === true;
  }
  projection(serverId: string, threadId: string, context?: ActorContext) {
    const policy = this.readablePolicy(serverId,threadId,context);
    if (!policy) throw missing();
    return {...policy, canChangeAccess:!!context && context.actorId === policy.creatorActorId && this.actors.isCurrent(context)};
  }
  set(serverId: string, threadId: string, mode: unknown, expected: unknown, context?: ActorContext) {
    if (!['shared','private'].includes(String(mode)) || !Number.isSafeInteger(expected) || Number(expected) < 1) throw new ThreadAccessError(-32602,'Invalid access policy');
    const policy = this.projection(serverId,threadId,context);
    if (!policy.canChangeAccess) throw missing();
    const next = withPermissionWrite(() => this.db.transaction(() => {
      const result = this.db.prepare('UPDATE thread_access SET access_mode=?,revision=revision+1,updated_at=? WHERE server_id=? AND thread_id=? AND creator_actor_id=? AND revision=?')
        .run(String(mode),Date.now(),serverId,threadId,context!.actorId,Number(expected));
      if (!result.changes) throw new ThreadAccessError(-32009,'Access policy changed; refresh and retry');
      const next = this.read(serverId,threadId);
      this.db.prepare('INSERT INTO thread_access_audit(server_id,thread_id,actor_id,access_mode,revision,at) VALUES(?,?,?,?,?,?)')
        .run(serverId,threadId,context!.actorId,next.accessMode,next.revision,Date.now());
      return next;
    }), this.readCache);
    for (const listener of this.listeners) { try { listener(next); } catch { /* Observers cannot undo a committed policy. */ } }
    return this.projection(serverId,threadId,context);
  }
  subscribe(listener: (policy: ThreadAccessPolicy | null) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  close() { this.unsubscribeSpaces?.(); this.readCache.close(); this.listeners.clear(); this.closeRepository(); }
}

const PLATFORM_CONVERSATION_METHODS = new Set([
  "thread/read", "thread/resume", "thread/turns/list", "thread/items/list", "thread/searchOccurrences",
  "thread/unsubscribe", "turn/start", "turn/steer", "turn/interrupt",
  "thread/goal/get", "thread/goal/set", "thread/goal/clear",
  "thread/queue/list", "thread/queue/add", "thread/queue/steer",
]);
export const PLATFORM_COLLABORATION_ACTIONS = new Set([
  "read", "metadata", "send", "lookup", "archive", "unarchive", "delivery", "options", "platformMaintenance",
]);
export interface PlatformThreadAccess {
  allows(context: ActorContext): boolean;
  audit(context: ActorContext, ref: { serverId: string; threadId: string }, method: string): Promise<void>;
}
interface Pending { method: string; params: Value; platform?: ReadonlySet<string> }
/** One authenticated logical RPC lane; responses are checked again at delivery. */
export class ThreadAccessSession {
  private readonly pending = new Map<string,Pending>();
  private readonly serverRequests = new Map<string,{id:string;serverId?:string}[]>();
  private readonly seen = new Set<string>();
  private readonly platformSubscriptions = new Set<string>();
  private track(id: string, serverId?: string) { this.seen.add(JSON.stringify([this.server(id,serverId),id])); }
  private readonly unsubscribe: () => void;
  constructor(private readonly store: ThreadAccessStore, private readonly server: (threadId: string, serverId?: string, method?: string) => string,
    private readonly context: ActorContext | undefined, private readonly emit: (frame: string) => void,
    private readonly restoreCreator?: (threadId: string) => Promise<void>,
    private readonly assertCurrent: () => void = () => {},
    private readonly notes?: { exchange(serverId: string, threadId: string, update: string, vector: string): {update: string} | Promise<{update: string}> },
    private readonly admittedCatalogOwner = false,
    private readonly anonymousHandoff: () => boolean = () => false,
    private readonly platformAdmin?: PlatformThreadAccess) {
    this.unsubscribe = store.subscribe(policy => {
      const keys=policy?[JSON.stringify([policy.serverId,policy.threadId])]:[...this.seen];
      for(const key of keys) {
        const [serverId,threadId]=JSON.parse(key) as [string,string];
        if(this.seen.has(key)&&!this.store.allows(serverId,threadId,this.context)
          && !(this.platformCurrent() && this.platformSubscriptions.has(key))) {
          this.seen.delete(key);
          let local=false;try{local=this.server(threadId)===serverId;}catch{/* Foreign engine. */}
          this.emit(JSON.stringify({method:THREAD_ACCESS_REVOKED,params:{threadId,serverId,local}}));
        }
      }
      // A title-free invalidation is safe even for viewers who never saw this thread.
      this.emit(JSON.stringify({method:THREAD_ACCESS_CHANGED,params:{}}));
    });
  }
  private platformCurrent() { return !!this.context && this.platformAdmin?.allows(this.context) === true; }
  private key(packet: Value) { return JSON.stringify([packet.__opencraftClient ?? '',packet.id]); }
  private allowed(id: string, serverId?: string) { return this.store.allows(this.server(id,serverId),id,this.context); }
  private denial(packet: Value) { return JSON.stringify({id:packet.id, ...(packet.__opencraftClient === undefined ? {} : {__opencraftClient:packet.__opencraftClient}),error:{code:-32004,message:'Conversation not found or unavailable',data:{code:'THREAD_NOT_FOUND'}}}); }
  private refs(value: unknown, allowServer = true, inheritedServerId?: string): {id:string;serverId?:string}[] {
    if (Array.isArray(value)) return value.flatMap(v => this.refs(v,allowServer,inheritedServerId));
    const row = object(value), refs: {id:string;serverId?:string}[] = [];
    const serverId = allowServer ? (typeof row.serverId === 'string' ? row.serverId : inheritedServerId) : undefined;
    for (const key of ['threadId','thread_id']) if (validId(row[key])) refs.push({id:row[key],serverId});
    if (validId(object(row.thread).id)) refs.push({id:String(object(row.thread).id),serverId});
    if (Array.isArray(row.threadIds)) refs.push(...row.threadIds.filter(validId).map(id => ({id,serverId})));
    for (const [key,v] of Object.entries(row)) if (!['threadId','thread_id','threadIds','thread','input','content','turns','items'].includes(key)
      && v && typeof v === 'object') refs.push(...this.refs(v,allowServer,serverId));
    return refs;
  }
  private permits(ref: {id:string;serverId?:string}) { return this.allowed(ref.id,ref.serverId); }
  private requestRefs(method: string, params: Value) {
    // Native Thread RPCs do not take a serverId; an injected field cannot change their authority.
    const refs = this.refs(params,method.startsWith('opencraft/tasks/') || method === 'opencraft/collaboration' || method === TOKEN_USAGE_QUERY);
    // Deployment statistics can describe another engine, independent of this RPC lane.
    return method === TOKEN_USAGE_QUERY ? refs.map(ref => ({...ref,serverId:this.server(ref.id,ref.serverId,method)})) : refs;
  }
  async receive(frame: string): Promise<boolean> {
    this.assertCurrent();
    const packet = object(JSON.parse(frame)), params = object(packet.params);
    if (typeof packet.method !== 'string') {
      const refs = this.serverRequests.get(this.key(packet));
      this.serverRequests.delete(this.key(packet));
      // Only replies to requests actually delivered on this lane may reach the native owner.
      return !refs || refs.some(ref => !this.permits(ref));
    }
    if (packet.method === "thread/start" && params.handoffSource !== undefined) {
      const source = object(params.handoffSource);
      if (!validId(source.threadId) || Object.keys(source).some(key => key !== "threadId") || !(this.context ? this.store.actors.isCurrent(this.context) : this.anonymousHandoff())
        || !this.allowed(source.threadId)) {
        if (packet.id !== undefined) this.emit(this.denial(packet)); return true;
      }
    }
    const refs = [...this.requestRefs(packet.method, params),
      ...["parentThreadId", "ancestorThreadId"].map(key => params[key]).filter(validId).map(id => ({ id, serverId: undefined }))];
    const platform = new Set<string>();
    if (packet.id !== undefined && validId(params.threadId) && PLATFORM_CONVERSATION_METHODS.has(packet.method)
      && this.platformCurrent()) {
      const serverId = this.server(params.threadId);
      await this.platformAdmin!.audit(this.context!, { serverId, threadId: params.threadId }, packet.method);
      this.assertCurrent();
      if (this.platformCurrent()) {
        const key = JSON.stringify([serverId, params.threadId]);
        platform.add(key);
        if (packet.method === "thread/resume" || packet.method === "thread/read" && params.watch === true
          || packet.method === "turn/start" || packet.method === "turn/steer")
          this.platformSubscriptions.add(key);
        else if (packet.method === "thread/unsubscribe") this.platformSubscriptions.delete(key);
      }
    }
    // Collaboration admits and audits these operations itself. The RPC lane
    // may forward their target references but cannot authorize the operation.
    const platformCollaboration = packet.method === "opencraft/collaboration"
      && typeof params.action === "string" && PLATFORM_COLLABORATION_ACTIONS.has(params.action) && this.platformCurrent();
    if (platformCollaboration) {
      for (const ref of refs) platform.add(JSON.stringify([this.server(ref.id, ref.serverId), ref.id]));
    }
    if (refs.some(ref => !platform.has(JSON.stringify([this.server(ref.id, ref.serverId), ref.id]))
      && !this.permits(ref))) {
      if (packet.id !== undefined) this.emit(this.denial(packet));
      return true;
    }
    if (packet.method === THREAD_NOTE_EXCHANGE) {
      const envelope = {id:packet.id,...(packet.__opencraftClient === undefined ? {} : {__opencraftClient:packet.__opencraftClient})};
      try {
        if (!this.notes) throw new ThreadAccessError(-32601,'Shared notes unavailable');
        if (!validId(params.threadId) || typeof params.update !== 'string' || typeof params.vector !== 'string'
          || Object.keys(params).some(key => !['threadId','update','vector'].includes(key))) throw new ThreadAccessError(-32602,'Invalid note request');
        const serverId = this.server(params.threadId);
        this.store.projection(serverId,params.threadId,this.context);
        this.track(params.threadId);
        const result = await this.notes.exchange(serverId,params.threadId,params.update,params.vector);
        this.assertCurrent();
        this.emit(JSON.stringify({...envelope,result}));
      } catch (error) {
        this.emit(JSON.stringify({...envelope,error:{code:error instanceof ThreadAccessError ? error.code : -32602,message:error instanceof ThreadAccessError ? error.message : 'Invalid or oversized note update'}}));
      }
      return true;
    }
    if (packet.method === THREAD_ACCESS_READ || packet.method === THREAD_ACCESS_SET) {
      try {
        if (!validId(params.threadId) || Object.keys(params).some(key => !(packet.method === THREAD_ACCESS_READ ? ['threadId'] : ['threadId','accessMode','expectedRevision']).includes(key))) throw new ThreadAccessError(-32602,'Invalid access request');
        const serverId = this.server(params.threadId);
        if (this.store.read(serverId,params.threadId).revision === 0) await this.restoreCreator?.(params.threadId);
        this.assertCurrent();
        const result = packet.method === THREAD_ACCESS_READ ? this.store.projection(serverId,params.threadId,this.context)
          : this.store.set(serverId,params.threadId,params.accessMode,params.expectedRevision,this.context);
        this.emit(JSON.stringify({id:packet.id,...(packet.__opencraftClient === undefined ? {} : {__opencraftClient:packet.__opencraftClient}),result}));
      } catch (error) {
        this.emit(JSON.stringify({id:packet.id,error:{code:error instanceof ThreadAccessError ? error.code : -32004,message:error instanceof ThreadAccessError ? error.message : 'Conversation not found or unavailable'}}));
      }
      return true;
    }
    if (packet.id !== undefined) {
      if (this.pending.size >= 4096) throw new Error('Thread access request limit');
      this.pending.set(this.key(packet),{method:packet.method,params,platform});
    }
    return false;
  }
  project(frame: string): string | null {
    this.assertCurrent();
    // Permission rows come from the storage owner's current committed memory projection.
    const packet = object(JSON.parse(frame));
    const pending = packet.method === undefined ? this.pending.get(this.key(packet)) : undefined;
    let platform = this.platformCurrent() ? pending?.platform ?? (packet.method ? this.platformSubscriptions : undefined) : undefined;
    if (platform && pending?.method === "opencraft/collaboration" && pending.params.action === "platformMaintenance")
      platform = new Set([...platform, ...this.refs(packet.result).map(ref => JSON.stringify([this.server(ref.id, ref.serverId), ref.id]))]);
    const servers = new Map<string,string>();
    const policies = new Map<string,ThreadAccessPolicy | null>();
    const serverFor = (id: string, override?: string) => {
      const key=JSON.stringify([id,override]);
      if(!servers.has(key))servers.set(key,this.server(id,override));
      return servers.get(key)!;
    };
    const policyFor = (id: string, override?: string) => {
      const serverId=serverFor(id,override),key=JSON.stringify([serverId,id]);
      if(!policies.has(key))policies.set(key,platform?.has(key) ? this.store.read(serverId,id) : this.store.readablePolicy(serverId,id,this.context));
      return policies.get(key)!;
    };
    const allowed = (id: string, override?: string) => policyFor(id,override) !== null;
    const track = (id: string, override?: string) => this.seen.add(JSON.stringify([serverFor(id,override),id]));
    // An uncorrelated response has no method-specific projection authority.
    if (packet.id !== undefined && packet.method === undefined && !pending) return null;
    if (pending) {
      this.pending.delete(this.key(packet));
      if (this.requestRefs(pending.method,pending.params).some(ref => !allowed(ref.id,ref.serverId))) return this.denial(packet);
      const error = object(packet.error);
      if (this.requestRefs(pending.method,pending.params).length && typeof error.code === 'number' && typeof error.message === 'string'
        && threadUnavailableReason(new AppServerRpcError({code:error.code,message:error.message,data:error.data})) === 'not-found') return this.denial(packet);
      const threadId = object(object(packet.result).thread).id;
      if (!packet.error && ['thread/start','thread/fork'].includes(pending.method) && validId(threadId)) {
        const sourceId = object(pending.params.handoffSource).threadId;
        const source = validId(sourceId) ? this.store.projection(serverFor(sourceId),sourceId,this.context) : null;
        this.store.created(serverFor(threadId),threadId,this.context,source?.accessMode ?? "shared");
        policies.clear();
      }
    }
    const projectViewer = (target: Value, id: string, serverId?: string) => {
      // Never trust an engine or a different reader's cached relationship.
      delete target.createdByViewer;
      delete target.engineServerId;
      if (this.context) target.engineServerId = serverFor(id);
      const policy = policyFor(id,serverId);
      if (policy?.creatorActorId && this.context) target.createdByViewer = policy.creatorActorId === this.context.actorId;
    };
    const result = object(packet.result);
    if (pending?.method === 'initialize' && !packet.error) {
      const capabilities = object(result.capabilities), extensions = object(capabilities.extensions);
      extensions['opencraft/thread-access'] = {version:1,agentHandoff:this.context ? this.store.actors.isCurrent(this.context) : this.anonymousHandoff()};
      // Raw engine summaries can include inaccessible records. Only an admitted
      // history projection may expose a Merkle root through this lane.
      if (!this.admittedCatalogOwner || object(extensions['opencraft/thread-directory-merkle']).admission !== 'reader')
        delete extensions['opencraft/thread-directory-merkle'];
      if (this.notes) extensions['opencraft/thread-note'] = {version:1};
      const access = object(extensions['opencraft/method-access']);
      if (Array.isArray(access.methods)) access.methods = [...new Set([...access.methods,THREAD_ACCESS_READ,THREAD_ACCESS_SET,...(this.notes ? [THREAD_NOTE_EXCHANGE] : [])])];
      capabilities.extensions = extensions; result.capabilities = capabilities;
    }
    // Thread lists/searches use id on each row rather than threadId.
    if (pending?.method === 'thread/list' && result.catalogMerkle !== undefined
      && (!this.admittedCatalogOwner || object(result.catalogMerkle).projected !== true)) {
      result.catalogMerkle = {version:1,mode:'fallback',root:'0'.repeat(64),count:0};
      result.data = [];
      result.nextCursor = null;
    }
    if (pending && ['thread/list','thread/search','thread/loaded/list','opencraft/thread-pins/list'].includes(pending.method)) {
      for (const field of ['data','threads','threadIds','results','matches']) if (Array.isArray(result[field])) {
        result[field] = (result[field] as unknown[]).filter(value => {
          const row = object(value), id = typeof value === 'string' ? value : row.threadId ?? row.id ?? object(row.thread).id;
          if (!validId(id)) return false;
          if (!allowed(id)) return false;
          // Only the trusted policy owner classifies an authorized directory row.
          if (typeof value !== 'string') {
            const target = validId(object(row.thread).id) ? object(row.thread) : row;
            target.accessMode = policyFor(id)!.accessMode;
            projectViewer(target,id);
          }
          track(id); return true;
        });
      }
      // Counts from the shared directory must not reveal hidden rows.
      for (const key of ['total','totalCount','count']) delete result[key];
    }
    const prune = (value: unknown, inheritedServerId?: string): unknown => {
      if (Array.isArray(value)) return value.map(entry => prune(entry,inheritedServerId)).filter(v => v !== undefined);
      if (!value || typeof value !== 'object') return value;
      const row = object(value);
      // Structured responses bind nested rows to their owning Server, not the active engine.
      const serverId = typeof row.serverId === 'string' ? row.serverId : inheritedServerId;
      // Catalog upserts/read responses carry the same authoritative metadata.
      if (validId(row.id) && typeof row.cwd === 'string' && typeof row.updatedAt === 'number') {
        if (!allowed(row.id,serverId)) return undefined;
        row.accessMode = policyFor(row.id,serverId)!.accessMode;
        projectViewer(row,row.id,serverId);
      }
      const own = [row.threadId,row.thread_id,object(row.thread).id].filter(validId);
      try {
        if (own.some(id => !allowed(id,serverId))) return undefined;
      } catch (error) {
        // Stored links can outlive their execution Host. Omit the unresolved
        // reference just like an unreadable one, keeping the enclosing result.
        if (error instanceof ConversationServerUnavailable) return undefined;
        throw error;
      }
      for (const id of own) track(id,serverId);
      return Object.fromEntries(Object.entries(row).map(([key,v]) => [key, ['turns','items','input','content'].includes(key) ? v : prune(v,serverId)]).filter(([,v]) => v !== undefined));
    };
    const definitionTarget = object(result.target);
    const automationTarget = this.context && pending?.method === "opencraft/collaboration"
      && pending.params.action === "automation" && pending.params.command === "show" && !packet.error
      && result.id === object(pending.params.arguments).id
      && ["viewer", "editor", "owner"].includes(String(result.effectiveRole))
      && validId(definitionTarget.threadId) && typeof definitionTarget.kind === "string";
    if (automationTarget) {
      // A shared automation's definition has its own read authority. Keep its
      // target intact even when this Human cannot open the conversation's Space,
      // but recheck private standing in case it changed while show was in flight.
      const threadId = definitionTarget.threadId as string;
      const serverId = serverFor(threadId, typeof result.serverId === "string" ? result.serverId : undefined);
      const policy = this.store.read(serverId, threadId);
      if (policy.accessMode === "private" && this.context?.actorId !== policy.creatorActorId) return this.denial(packet);
    }
    const projected = prune(automationTarget ? { ...packet, result: { ...result, target: undefined } } : packet) as Value | undefined;
    if (automationTarget && projected?.result) object(projected.result).target = definitionTarget;
    if (projected === undefined || packet.result !== undefined && projected.result === undefined) return packet.id !== undefined && !packet.method ? this.denial(packet) : null;
    if (typeof packet.method === 'string' && this.refs(packet.params).some(ref => !allowed(ref.id,ref.serverId)) && !this.refs(projected.params).length) return null;
    if (packet.id !== undefined && typeof packet.method === 'string') {
      if (this.serverRequests.size >= 4096) throw new Error('Thread access server request limit');
      this.serverRequests.set(this.key(packet),this.refs(packet.params));
    }
    return JSON.stringify(projected);
  }
  close() { this.unsubscribe(); this.pending.clear(); this.serverRequests.clear(); this.seen.clear(); this.platformSubscriptions.clear(); }
}

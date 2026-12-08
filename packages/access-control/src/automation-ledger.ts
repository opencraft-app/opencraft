import { attachCrewRules } from './crew-work.js';
import { Collaboration } from './collaboration.js';
import { ActorStore } from './actors.js';
import { decodeBase64, encodeBase64Url, randomUUID, sha256Hex, utf8ByteLength, utf8Decode } from './portable-crypto.js';
import type { SqlDatabase } from '@opencraft/sql';
import { AUTOMATION_ACCESS_COMMANDS, conversationRef, type AutomationAccessResult, type AutomationRole, type ConversationInitialPermissionMode, type ConversationReceipt, type ConversationRef, type NewConversationAutomationTarget } from '@opencraft/appserver-protocol/collaboration';
import type { ActorContext } from '@opencraft/identity-core/actors';
import { automationAccess, automationRole, automationRoleRank, changeAutomationAccess } from './automation-access.js';
import { canonical } from './orchestration-ledger.js';
import { automationCreationKey, AutomationError, automationFields, automationRecord, automationRunKey, automationText, importedOccurrence, importedRunKey, importedWindowEnded, nextImportedOccurrence, parseAutomationSchedule,
  parseAutomationTarget, scheduledModesWithin, publicAutomationRun, type Automation, type AutomationRun, type AutomationTarget } from './automation.js';

export interface AutomationGrant {
  id: string; taskId?: string; serverId: string; projectId: string | null; actorId: string; generation: number;
  spaceId?: string;
  target: AutomationTarget; permissionOverrides?: Record<string, unknown>; permissionSnapshot: string; permissionProfile: string; revokedAt: number | null; createdAt: number;
}
/** An immutable occurrence binding, independent of the old grant catalog. */
export type AutomationRunExecution = Omit<AutomationGrant, 'createdAt' | 'revokedAt'> & { executorRevision?: number };
export type AutomationTargetScope = Pick<AutomationGrant, 'serverId' | 'projectId' | 'target' | 'spaceId' | 'permissionProfile' | 'permissionSnapshot' | 'permissionOverrides'>;
export interface AutomationAuthorityProjection {
  authorityId: string;
  grantId: string;
  actorId?: string;
  generation?: number;
  valid: boolean;
  permissionOverrides?: Record<string, unknown>;
}
export type AutomationDeliveryIntent = { mode: 'queue' } | { mode: 'steer'; expectedTurnId: string };
export type AutomationDelivery = AutomationDeliveryIntent & {
  serverId: string; threadId: string; requestId: string; inputId: string;
  deliveryState: ConversationReceipt['deliveryState']; targetTurnId: string | null;
};
function hasDelivery(value: unknown): boolean {
  return !!value && typeof value === 'object' && 'inputId' in value && typeof value.inputId === 'string';
}
const profilesByMode = {
  'read-only': ['opencraft:permission-mode:read-only', ':read-only', 'read-only'],
  'accept-edits': ['opencraft:permission-mode:accept-edits', ':workspace', ':workspace_roots', 'workspace-write'],
  full: ['opencraft:permission-mode:full', ':danger-full-access', 'danger-full-access'],
} as const;
const scopedProfiles = (sourceMode?: ConversationInitialPermissionMode): readonly string[] =>
  scheduledModesWithin(sourceMode).flatMap((mode): readonly string[] => profilesByMode[mode]);
export interface AutomationCaller {
  context: ActorContext;
  authorityId?: string;
  /** Only the execution Broker may attach this scope after direct Human input admission. */
  execution?: { source: ConversationRef; scheduledServerId: string; spaceId?: string };
  /**
   * Set only by the session MCP/CLI after the Broker verified a direct Human
   * turn. Such calls act with that Human's automation role instead of the
   * legacy execution-bound creator scope. Automated turns cannot set it.
   */
  humanSession?: boolean;
  /** Verified source settings at invocation time, not part of the request identity. */
  sourcePermissionMode?: ConversationInitialPermissionMode;
  /** Admission decision for the member named in an access mutation. */
  admittedMember?: string;
  scriptEditAllowed?: boolean;
}
/** Borrows the installation owner's migrated connection inside that owner
 * (`orchestrationRuntimeDomain`: a Node owner Worker or a single-writer
 * isolate), never a network thread; `check:main-thread-sync-io` keeps it off one. */
export class AutomationLedger {
  constructor(private readonly db: SqlDatabase, private readonly now: number) {}
  private row(sql: string, ...args: any[]) { return this.db.prepare(sql).get(...args); }
  private all(sql: string, ...args: any[]) { return this.db.prepare(sql).all(...args); }
  private run(sql: string, ...args: any[]) { return this.db.prepare(sql).run(...args); }
  private actor(context: ActorContext): void {
    const actor=this.row('SELECT kind,enabled,generation FROM actors WHERE id=?',context.actorId);
    if (actor?.kind!=='human' || actor.enabled!==1 || actor.generation!==context.generation || context.expiresAt<=this.now || context.credentialId!==null)
      throw new AutomationError('automation_human_authority_required',403);
  }
  private requireScriptEditor(caller: AutomationCaller): void {
    // The Gateway checks before asking the Host about its capabilities. Recheck
    // in the owner transaction, since an exact grant can change independently
    // of the Human's generation while that request is in flight.
    if (caller.scriptEditAllowed !== true) throw new AutomationError('automation_resource_denied', 403);
    const source = { database: this.db, outcome: {
      status: 'up-to-date' as const, appliedVersion: 0, movedAsidePaths: [],
    } };
    const actors = new ActorStore(source, () => this.now, { permissionProjection: false });
    try {
      const { actorId, generation } = caller.context;
      if (!actors.canAdmitted(actorId, generation, actors.managementResource, 'actors.manage'))
        throw new AutomationError('automation_resource_denied', 403);
    } finally { actors.close(); }
  }
  private grant(id: string): AutomationGrant {
    const row=this.row('SELECT * FROM automation_grants WHERE id=?',id);
    if (!row) throw new AutomationError('automation_grant_unavailable',404);
    return {id,serverId:String(row.server_id),projectId:String(row.project_id)||null,actorId:String(row.actor_id),generation:Number(row.generation),
      ...JSON.parse(String(row.scope_json)),revokedAt:row.revoked_at===null?null:Number(row.revoked_at),createdAt:Number(row.created_at)};
  }
  private currentGrant(id: string): AutomationGrant {
    const grant=this.grant(id), actor=this.row('SELECT kind,enabled,generation FROM actors WHERE id=?',grant.actorId);
    if(grant.revokedAt!==null || actor?.kind!=='human' || actor.enabled!==1 || actor.generation!==grant.generation)
      throw new AutomationError('automation_grant_revoked',403);
    return grant;
  }
  private executor(value: Automation, actorId = value.executorActorId ?? value.creatorActorId): ActorContext | undefined {
    const actor = this.row('SELECT kind,enabled,generation FROM actors WHERE id=?', actorId);
    if (actor?.kind === 'human' && actor.enabled === 1)
      return { actorId, generation: Number(actor.generation), credentialId: null, expiresAt: this.now + 3_600_000 };
  }
  private withoutGrant(value: Automation): boolean {
    return value.target.kind === 'existing-conversation' || value.target.kind === 'new-conversation';
  }
  private readDefinition(raw: unknown): Automation {
    const value = JSON.parse(String(raw)) as Automation;
    value.executorActorId ??= value.creatorActorId || null;
    value.privateTarget = this.privateTargetOwner(value) !== undefined;
    return value;
  }
  private runExecution(value: Automation, context: ActorContext): AutomationRunExecution {
    if (!value.serverId) throw new AutomationError('automation_unavailable', 404);
    return { id: value.id, taskId: value.id, actorId: context.actorId, generation: context.generation,
      executorRevision: value.executorRevision ?? 0,
      serverId: value.serverId, projectId: value.projectId, spaceId: value.spaceId, target: value.target,
      permissionProfile: value.permissionProfile, permissionSnapshot: '' };
  }
  prepareRun(key: string, scope: AutomationTargetScope): AutomationRunExecution {
    return this.db.transaction(() => {
      if (!this.checkRunExecution(key)) throw new AutomationError('automation_run_unavailable', 409);
      const row = this.row('SELECT value FROM automation_runs WHERE key=?', key)!;
      const run = JSON.parse(String(row.value)) as AutomationRun;
      if (!run.execution) throw new AutomationError('automation_run_unavailable', 409);
      // Only transient execution settings are refreshed; the claimed identity, prompt and target are fixed.
      const { permissionOverrides, permissionProfile, permissionSnapshot } = scope;
      run.execution = { ...run.execution, permissionOverrides, permissionProfile, permissionSnapshot };
      this.storeRun(run);
      return run.execution;
    });
  }
  pauseExecutor(id: string, revision: number): void {
    this.db.transaction(() => {
      const row = this.row('SELECT value FROM project_automations WHERE id=? AND deleted=0', id);
      if (!row) return;
      const value = this.readDefinition(row.value);
      if (value.revision !== revision || !value.enabled) return;
      value.enabled = false;
      value.blockedReason = 'executor_unavailable';
      value.revision++;
      this.write(value);
    });
  }
  private mutation<T>(caller: AutomationCaller, key: unknown, input: unknown, change:()=>T, checkReplay?: (receipt: T) => T): T {
    this.actor(caller.context);
    const id=automationText(key,128),digest=sha256Hex(JSON.stringify(canonical(input)));
    return this.db.transaction(()=>{
      const old=this.row('SELECT digest,result FROM automation_mutations WHERE actor_id=? AND key=?',caller.context.actorId,id);
      if(old) {
        if(old.digest!==digest)throw new AutomationError('automation_idempotency_conflict',409);
        const receipt = JSON.parse(String(old.result)) as T;
        return checkReplay ? checkReplay(receipt) : receipt;
      }
      const result=change();
      this.run('INSERT INTO automation_mutations VALUES(?,?,?,?)',caller.context.actorId,id,digest,JSON.stringify(result));
      return result;
    });
  }
  private definition(id: string, includeDeleted = false): Automation {
    const row = this.row('SELECT value FROM project_automations WHERE id=? AND (deleted=0 OR ?)', id, includeDeleted ? 1 : 0);
    if (!row) throw new AutomationError('automation_unavailable', 404);
    return this.readDefinition(row.value);
  }
  private privateTargetOwner(value: Automation): string | null | undefined {
    const target = value.target;
    if (target.kind === 'script' || target.kind === 'new-conversation') return undefined;
    const threadId = target.kind === 'once' ? target.sourceThreadId : target.threadId;
    const serverId = value.serverId ?? this.row('SELECT server_id FROM automation_grants WHERE id=?', value.grantId)?.server_id;
    const row = this.row("SELECT creator_actor_id FROM thread_access WHERE server_id=? AND thread_id=? AND access_mode='private'", serverId ?? '', threadId);
    return row?.creator_actor_id as string | null | undefined;
  }
  private accessView(value: Automation, privateOwner = this.privateTargetOwner(value)) {
    const executor = value.executorActorId ?? value.creatorActorId;
    // A creator-less import has no executor until takeover. Use the private
    // conversation's recorded creator for access, without assigning execution.
    const unclaimedImport = value.schedule.kind === 'imported' && !!value.legacy && !executor;
    if (privateOwner !== undefined) return {
      generalAccess: { mode: 'added-members' } as const,
      members: privateOwner && (privateOwner === executor || unclaimedImport)
        ? [{ actorId: privateOwner, role: 'owner' as const }] : [],
    };
    return automationAccess(value);
  }
  private effectiveRole(caller: AutomationCaller, value: Automation): AutomationRole | undefined {
    const actorId = caller.context.actorId;
    // A direct Human session call carries the Human's automation role. Legacy
    // execution-bound callers keep their creator scope until the session
    // surface is explicitly admitted by its Broker.
    if (caller.authorityId && !caller.humanSession
      && (value.creatorActorId !== actorId || !this.scopedTargetAllowed(caller, value))) return undefined;
    const privateOwner = this.privateTargetOwner(value);
    if ((privateOwner === undefined || !caller.authorityId || caller.humanSession) && this.isAdministrator(actorId))
      return 'owner';
    return automationRole(privateOwner === undefined ? automationAccess(value) : this.accessView(value, privateOwner), actorId);
  }
  private isAdministrator(actorId: string): boolean {
    return !!this.row("SELECT 1 FROM actor_members WHERE actor_id=? AND role='admin' AND enabled=1", actorId);
  }
  private canStopWithoutReading(caller: AutomationCaller, value: Automation, command: string): boolean {
    if (caller.authorityId && !caller.humanSession || command !== 'pause' && command !== 'delete') return false;
    const privateOwner = this.privateTargetOwner(value);
    const actorId = caller.context.actorId;
    if (privateOwner === undefined || automationRole(this.accessView(value, privateOwner), actorId)) return false;
    // Preserve the stop receipt and allow retiring unresolved work when the
    // caller can manage the automation but cannot inspect the private target.
    return this.isAdministrator(actorId) || automationRole(automationAccess(value), actorId) === 'owner';
  }
  private stopReceipt(value: Pick<Automation, 'id' | 'revision' | 'enabled'>) {
    return { id: value.id, revision: value.revision, enabled: value.enabled };
  }
  private requireRole(caller: AutomationCaller, value: Automation, minimum: AutomationRole): AutomationRole {
    const role = this.effectiveRole(caller, value);
    if (!role) throw new AutomationError('automation_unavailable', 404);
    if (automationRoleRank[role] < automationRoleRank[minimum]) throw new AutomationError('automation_role_denied', 403);
    return role;
  }
  private minimumMutationRole(command: string): AutomationRole {
    return command !== 'access.take-over' && (command.startsWith('access.') || ['delete', 'revoke'].includes(command)) ? 'owner' : 'editor';
  }
  private accessResult(value: Automation, effectiveRole: AutomationRole | null): AutomationAccessResult {
    return { id: value.id, ...this.accessView(value), effectiveRole };
  }
  private scopedTargetAllowed(caller: AutomationCaller, value: Pick<Automation, 'target' | 'serverId' | 'spaceId' | 'permissionProfile'>): boolean {
    const scope = caller.execution;
    // The legacy grant-based launcher is a separate entry point.
    if (!scope) return value.target.kind !== 'new-conversation' && value.target.kind !== 'existing-conversation'
      && (value.target.kind !== 'script' || value.serverId === undefined);
    if (value.target.kind === 'new-conversation')
      return scope.scheduledServerId === value.serverId && scope.spaceId === value.spaceId
        && scheduledModesWithin(caller.sourcePermissionMode).includes(value.target.initialPermissionMode ?? 'read-only');
    // A Host script profile is not a conversation permission mode. A Human
    // can still manage it from the direct HTTP/SSH paths.
    if (value.target.kind === 'script' || !scopedProfiles(caller.sourcePermissionMode).includes(value.permissionProfile))
      return false;
    if (value.target.kind === 'existing-conversation')
      return scope.source.serverId === value.serverId && scope.source.threadId === value.target.threadId;
    return true;
  }
  private commandIdentity(caller: AutomationCaller, command: string, body: Record<string, unknown>): unknown[] {
    const execution = caller.execution;
    if (execution) {
      const kind = command === 'create' ? (body.target as {kind?: unknown} | undefined)?.kind
        : typeof body.id === 'string' ? this.row("SELECT json_extract(value, '$.target.kind') AS kind FROM project_automations WHERE id=?",body.id)?.kind
        : undefined;
      // Keep past receipts for the grant-based launcher. New task-scoped
      // receipts cannot be read through another conversation's delegation.
      if (kind === 'new-conversation' && command === 'create') {
        const target = body.target as NewConversationAutomationTarget;
        // Older session tools always emitted read-only with the user's
        // implicit request. Keep those keys replayable after an upgrade.
        if (target.initialPermissionMode === undefined)
          return ['automation', command, { ...body, target: { ...target, initialPermissionMode: 'read-only' } }, execution];
        return ['automation', command, body, execution, 'explicit-permission-mode'];
      }
      if (kind === 'new-conversation' || kind === 'existing-conversation') return ['automation', command, body, execution];
    }
    return ['automation', command, body];
  }
  private canReadTargetRuns(caller: AutomationCaller, value: Automation): boolean {
    const privateOwner = this.privateTargetOwner(value);
    return privateOwner === undefined || privateOwner === caller.context.actorId;
  }
  private definitionView(caller: AutomationCaller, value: Automation): Automation {
    const { executorRevision: _executorRevision, ...view } = value;
    if (view.reviewRunKey) {
      const row = this.row("SELECT json_extract(value,'$.privateTargetActorId') AS owner FROM automation_runs WHERE key=?", view.reviewRunKey);
      if (!this.canReadTargetRuns(caller, value) || typeof row?.owner === 'string' && row.owner !== caller.context.actorId) {
        delete view.reviewRunKey;
        view.reviewRequired = true;
      }
    }
    return view;
  }
  private replayReceipt(caller: AutomationCaller, command: string, body: Record<string, unknown>, receipt: unknown): unknown {
    const value = receipt as Automation & Partial<AutomationAccessResult> & { automation?: Automation };
    const task = value.automation ?? value;
    const current = this.definition(task.id, command === 'delete');
    if (this.canStopWithoutReading(caller, current, command)) return this.stopReceipt(task);
    // Only this exact previously authorized change can replay after it removed
    // its own authority. The access receipt contains no conversation or run data.
    if ((!caller.authorityId || caller.humanSession) && (command === 'access.remove-member' || command === 'access.set-role')
      && body.actorId === caller.context.actorId && value.effectiveRole !== undefined && value.effectiveRole !== 'owner') return receipt;
    const role = command === 'create' ? 'viewer' : this.minimumMutationRole(command);
    this.requireRole(caller, current, role);
    if (command === 'update' && current.target.kind === 'script' && caller.scriptEditAllowed !== true)
      throw new AutomationError('automation_resource_denied', 403);
    if (task.target && (this.privateTargetOwner(task) !== undefined || caller.authorityId))
      this.requireRole(caller, task, 'viewer');
    if (value.automation) return { ...value, automation: this.definitionView(caller, value.automation) };
    return task.target ? this.definitionView(caller, task) : receipt;
  }
  private write(value: Automation): void {
    this.run('UPDATE project_automations SET grant_id=?,project_id=?,actor_id=?,revision=?,enabled=?,value=? WHERE id=?',
      value.grantId,value.projectId??'',value.creatorActorId,value.revision,value.enabled?1:0,JSON.stringify(value),value.id);
  }
  private derived(authorityId?: string): boolean {
    if (!authorityId) return false;
    const root=this.row('SELECT root_authority_id FROM opencraft_delegation_roots WHERE authority_id=?',authorityId)?.root_authority_id??authorityId;
    return !!this.row('SELECT 1 FROM automation_delegations WHERE authority_id=?',String(root));
  }
  replay(caller: AutomationCaller, scope: 'grant' | 'automation', command: string, body: Record<string, unknown>, key: unknown): unknown {
    this.actor(caller.context);
    if (caller.authorityId && (scope === 'grant' || !caller.execution || this.derived(caller.authorityId)))
      throw new AutomationError('automation_human_authority_required', 403);
    const id=automationText(key,128),old=this.row('SELECT digest,result FROM automation_mutations WHERE actor_id=? AND key=?',caller.context.actorId,id);
    if(!old)return null;
    const digest=sha256Hex(JSON.stringify(canonical(scope === 'automation'
      ? this.commandIdentity(caller, command, body) : [scope, command, body])));
    if(old.digest!==digest)throw new AutomationError('automation_idempotency_conflict',409);
    const receipt = JSON.parse(String(old.result));
    return scope === 'automation' ? this.replayReceipt(caller, command, body, receipt) : receipt;
  }
  grantCommand(caller: AutomationCaller, command: string, body: Record<string,unknown>, key: unknown): unknown {
    // Only the authenticated human HTTP surface can invoke this method.
    if(caller.authorityId)throw new AutomationError('automation_human_authority_required',403);
    const {permissionSnapshot:_snapshot,...identity}=body;
    return this.mutation(caller,key,['grant',command,identity],()=>{
      if(command==='revoke') {
        automationFields(body,['id']);
        const grant=this.grant(automationText(body.id));
        if(grant.actorId!==caller.context.actorId || grant.taskId)throw new AutomationError('automation_grant_unavailable',404);
        this.run('UPDATE automation_grants SET revoked_at=COALESCE(revoked_at,?) WHERE id=?',this.now,grant.id);
        return {...grant,revokedAt:grant.revokedAt??this.now};
      }
      if(command!=='create')throw new AutomationError('unknown_grant_command');
      automationFields(body,['serverId','projectId','target','permissionProfile','permissionSnapshot']);
      const grant:AutomationGrant={id:randomUUID(),serverId:automationText(body.serverId),projectId:automationText(body.projectId),
        actorId:caller.context.actorId,generation:caller.context.generation,target:parseAutomationTarget(body.target),
        permissionProfile:automationText(body.permissionProfile),permissionSnapshot:automationText(body.permissionSnapshot,4096),revokedAt:null,createdAt:this.now};
      this.insertGrant(grant);
      return grant;
    });
  }
  private insertGrant(grant: AutomationGrant): void {
    this.run('INSERT INTO automation_grants VALUES(?,?,?,?,?,?,NULL,?)',
      grant.id, grant.serverId, grant.projectId ?? '', grant.actorId, grant.generation,
      JSON.stringify({ target: grant.target, permissionProfile: grant.permissionProfile, permissionSnapshot: grant.permissionSnapshot,
        ...(grant.permissionOverrides ? { permissionOverrides: grant.permissionOverrides } : {}),
        ...(grant.spaceId !== undefined ? { spaceId: grant.spaceId } : {}),
        ...(grant.taskId ? { taskId: grant.taskId } : {}) }), this.now);
  }
  private cursor(caller: AutomationCaller, command: string, scope: string | null, reference: ConversationRef | null, after: string): string {
    return encodeBase64Url(JSON.stringify({ command, scope, ...(reference ? { reference } : {}),
      actor: caller.context.actorId, after }));
  }
  private list(caller: AutomationCaller, projectId: string | null, reference: ConversationRef | null, after: string, limit: number) {
    const items: (Automation & { effectiveRole: AutomationRole })[] = [];
    let bytes = 0;
    // Scan bounded batches so invisible rows never consume a public page slot.
    for (;;) {
      const rows = this.all(`SELECT id,value FROM project_automations WHERE (? IS NULL OR project_id=?) AND deleted=0 AND id>?
        AND (? IS NULL OR (json_extract(value, '$.target.kind')='existing-conversation'
          AND json_extract(value, '$.serverId')=? AND json_extract(value, '$.target.threadId')=?))
        ORDER BY id LIMIT 100`, projectId, projectId, after, reference?.serverId ?? null, reference?.serverId ?? null, reference?.threadId ?? null);
      for (const row of rows) {
        const value = this.readDefinition(row.value);
        const effectiveRole = this.effectiveRole(caller, value);
        if (effectiveRole) {
          const access = this.accessView(value);
          const item = { ...this.definitionView(caller, value), access, effectiveRole };
          const size = utf8ByteLength(JSON.stringify(item));
          if (items.length >= limit || items.length && bytes + size > 24 * 1024)
            return { items, nextCursor: this.cursor(caller, 'list', projectId, reference, items.at(-1)!.id) };
          items.push(item);
          bytes += size;
        }
        after = value.id;
      }
      if (rows.length < 100) return { items, nextCursor: null };
    }
  }
  command(caller: AutomationCaller, command: string, body: Record<string,unknown>, key?: unknown, scope?: AutomationTargetScope): unknown {
    this.actor(caller.context);
    if(command==='list'||command==='runs') {
      automationFields(body,command==='list'?['projectId','reference','cursor','limit']:['id','cursor','limit']);
      const filter=command==='list' ? body.projectId===undefined ? null : automationText(body.projectId) : automationText(body.id);
      let reference: ConversationRef | null = null;
      if (command === 'list' && body.reference !== undefined) {
        try { reference = conversationRef(body.reference); }
        catch { throw new AutomationError('invalid_reference'); }
      }
      const task = command === 'runs' ? this.definition(filter!) : undefined;
      const runsRole = task ? this.requireRole(caller, task, 'viewer') : undefined;
      // Pre-upgrade history may not have a per-run private owner marker.
      if (task && !this.canReadTargetRuns(caller, task)) throw new AutomationError('automation_unavailable', 404);
      const limit=body.limit??20;
      if(!Number.isSafeInteger(limit)||Number(limit)<1||Number(limit)>100)throw new AutomationError('invalid_automation_limit');
      let after='';
      if(body.cursor!==undefined) {
        try { const value=JSON.parse(utf8Decode(decodeBase64(automationText(body.cursor,2048))));
          if(value.command!==command || value.scope!==filter || value.actor!==caller.context.actorId
            || JSON.stringify(value.reference ?? null) !== JSON.stringify(reference))throw Error();
          after=automationText(value.after);
        } catch {throw new AutomationError('invalid_automation_cursor');}
      }
      if (command === 'list') return this.list(caller, filter, reference, after, Number(limit));
      const rows = this.all(`SELECT key AS cursor,value FROM automation_runs WHERE automation_id=? AND key>?
        AND (json_extract(value,'$.privateTargetActorId') IS NULL OR json_extract(value,'$.privateTargetActorId')=?)
        ORDER BY key LIMIT ?`, filter, after, caller.context.actorId, Number(limit) + 1);
      const items: AutomationRun[] = [];
      let bytes = 0;
      for (const row of rows.slice(0, Number(limit))) {
        const value = publicAutomationRun(JSON.parse(String(row.value)) as AutomationRun);
        const size = utf8ByteLength(JSON.stringify(value));
        if (items.length && bytes + size > 24 * 1024) break;
        if (size > 20 * 1024) value.result = { truncated: true, reason: 'output_exceeds_page_limit' };
        items.push(value);
        bytes += size;
      }
      return { items, effectiveRole: runsRole, nextCursor: rows.length > items.length
        ? this.cursor(caller, command, filter, reference, items.at(-1)!.key) : null };
    }
    if (command === 'show' || command === 'access.read') {
      automationFields(body, ['id']);
      const value = this.definition(automationText(body.id));
      const effectiveRole = this.requireRole(caller, value, 'viewer');
      return command === 'show' ? { ...this.definitionView(caller, value), access: this.accessView(value), effectiveRole }
        : this.accessResult(value, effectiveRole);
    }
    if(this.derived(caller.authorityId))throw new AutomationError(command==='create'?'automation_recursive_creation_denied':'automation_recursive_mutation_denied',403);
    return this.mutation<unknown>(caller,key,this.commandIdentity(caller,command,body),()=>{
      if(command==='create') {
        const id = randomUUID(), schedule = parseAutomationSchedule(body.schedule);
        const name = body.name === undefined ? undefined : automationText(body.name, 120).trim();
        let grant: AutomationGrant;
        if (scope) {
          if (caller.authorityId && !caller.humanSession && !this.scopedTargetAllowed(caller, scope))
            throw new AutomationError('automation_human_authority_required', 403);
          grant = { ...scope, id: scope.target.kind === 'script' ? randomUUID() : '', taskId: id,
            actorId: caller.context.actorId, generation: caller.context.generation, createdAt: this.now, revokedAt: null };
          if (grant.id) {
            this.requireScriptEditor(caller);
            this.insertGrant(grant);
          }
        } else {
          automationFields(body,['grantId','schedule']);
          grant = this.currentGrant(automationText(body.grantId));
          if (grant.actorId !== caller.context.actorId || grant.taskId) throw new AutomationError('automation_grant_unavailable',404);
          if (grant.target.kind !== 'script' && grant.target.kind !== schedule.kind)
            throw new AutomationError('automation_schedule_target_mismatch');
        }
        const value: Automation = { id, projectId: grant.projectId, ...(scope ? { serverId: grant.serverId } : {}),
          ...(grant.spaceId !== undefined ? { spaceId: grant.spaceId } : {}),
          creatorActorId: grant.actorId, executorActorId: grant.actorId, revision: 1, enabled: true, schedule, target: grant.target, ...(name ? { name } : {}),
          permissionProfile: grant.permissionProfile, grantId: grant.id, concurrencyPolicy: 'skip', failurePolicy: { consecutiveFailures: 3 }, createdAt: this.now };
        value.privateTarget = this.privateTargetOwner(value) !== undefined;
        if (value.privateTarget && this.privateTargetOwner(value) !== value.executorActorId)
          throw new AutomationError('automation_private_target', 409);
        value.access = this.accessView(value);
        this.run('INSERT INTO project_automations(id,grant_id,project_id,actor_id,revision,enabled,value) VALUES(?,?,?,?,1,1,?)',
          value.id, value.grantId, value.projectId ?? '', value.creatorActorId, JSON.stringify(value));
        return value;
      }
      const value = this.definition(automationText(body.id));
      const minimum = this.minimumMutationRole(command);
      const stopOnly = this.canStopWithoutReading(caller, value, command);
      if (!stopOnly) this.requireRole(caller, value, minimum);
      if (command === 'update' && value.target.kind === 'script') this.requireScriptEditor(caller);
      if (AUTOMATION_ACCESS_COMMANDS.some(accessCommand => accessCommand === command)) {
        if (caller.authorityId && !caller.humanSession)
          throw new AutomationError('automation_human_authority_required', 403);
        if (value.privateTarget) throw new AutomationError('automation_private_target', 409);
        value.access = changeAutomationAccess(automationAccess(value), command, body, actorId =>
          caller.admittedMember === actorId && !!this.row("SELECT 1 FROM actors WHERE id=? AND kind='human' AND enabled=1", actorId));
        value.revision++;
        this.write(value);
        return this.accessResult(value, this.effectiveRole(caller, value) ?? null);
      }
      if (command === 'access.take-over') {
        automationFields(body, ['id']);
        if (caller.authorityId && !caller.humanSession)
          throw new AutomationError('automation_human_authority_required', 403);
        const actorId = caller.context.actorId;
        const privateOwner = this.privateTargetOwner(value);
        if (privateOwner !== undefined && privateOwner !== actorId) throw new AutomationError('automation_private_target', 409);
        if (value.reviewRunKey) throw new AutomationError('automation_reconciliation_required', 409);
        if (value.target.kind === 'script') this.requireScriptEditor(caller);
        if (!this.withoutGrant(value)) {
          const previous = this.grant(value.grantId);
          const grant = { ...previous, id: randomUUID(), actorId, generation: caller.context.generation, createdAt: this.now, revokedAt: null };
          this.revokeTaskGrant(value);
          this.insertGrant(grant);
          value.grantId = grant.id;
        }
        value.executorActorId = actorId;
        value.executorRevision = (value.executorRevision ?? 0) + 1;
        if (value.schedule.kind === 'imported') this.resumeImported(value);
        value.scheduledAfter = this.now;
        value.enabled = true;
        delete value.blockedReason;
        value.revision++;
        this.run('UPDATE project_automations SET failures=0 WHERE id=?', value.id);
        this.write(value);
        return { ...this.accessResult(value, this.effectiveRole(caller, value) ?? null), executorActorId: actorId, enabled: value.enabled };
      }
      if (command === 'revoke') {
        if (this.withoutGrant(value)) throw new AutomationError('unknown_automation_command');
        automationFields(body, ['id']);
        if (caller.authorityId) throw new AutomationError('automation_human_authority_required', 403);
        const grant = this.grant(value.grantId);
        if (grant.taskId !== value.id) throw new AutomationError('automation_grant_unavailable', 404);
        this.run('UPDATE automation_grants SET revoked_at=COALESCE(revoked_at,?) WHERE id=?', this.now, grant.id);
        value.enabled = false;
        if (value.blockedReason !== 'grant_revoked') value.revision++;
        value.blockedReason = 'grant_revoked';
        this.write(value);
        return value;
      }
      if (command === 'review') {
        automationFields(body, ['id', 'runKey']);
        if (value.target.kind !== 'existing-conversation') throw new AutomationError('unsupported_capability', 409);
        const key = automationText(body.runKey, 128);
        const row = this.row("SELECT value FROM automation_runs WHERE key=? AND automation_id=? AND state='unknown'", key, value.id);
        if (!row || value.reviewRunKey !== key) throw new AutomationError('automation_review_conflict', 409);
        const run = JSON.parse(String(row.value)) as AutomationRun;
        if (!this.canReadTargetRuns(caller, value)
          || run.privateTargetActorId !== undefined && run.privateTargetActorId !== caller.context.actorId)
          throw new AutomationError('automation_review_conflict', 409);
        this.storeRun({ ...run, reviewedAt: this.now });
        this.nextReview(value);
        value.enabled = false;
        if (value.legacy?.status === 'active') value.legacy.status = 'paused';
        value.revision++;
        this.write(value);
        return this.definitionView(caller, value);
      }
      if(command==='run') {
        if (body.runKey === undefined && (body.occurrenceId === undefined
          || value.target.kind === 'existing-conversation' || value.target.kind === 'new-conversation')) {
          automationFields(body, ['id']);
          if (value.reviewRunKey) throw new AutomationError('automation_reconciliation_required', 409);
          if (!value.enabled) throw new AutomationError('automation_paused', 409);
          const occurrenceId = 'manual-' + sha256Hex(automationText(key, 128)).slice(0, 32);
          return { automation: value, occurrenceId };
        }
        automationFields(body,['id','runKey','occurrenceId']);
        const occurrenceId=automationText(body.occurrenceId),expected=automationRunKey(value.id,value.revision,occurrenceId);
        if(body.runKey!==expected)throw new AutomationError('automation_run_key_required');
        // Claim separately after the mutation receipt commits. Reusing the key
        // finds this same immutable occurrence, never creates a replacement.
        return {automation:value,occurrenceId,runKey:expected};
      }
      if (command === 'update') {
        const existing = value.target.kind === 'existing-conversation';
        const conversation = this.withoutGrant(value);
        automationFields(body, existing ? ['id', 'revision', 'schedule', 'reference', 'prompt', 'name']
          : conversation ? ['id', 'revision', 'schedule', 'prompt', 'initialPermissionMode', 'name']
            : value.target.kind === 'script' ? ['id', 'revision', 'schedule', 'target'] : ['id', 'revision', 'schedule']);
        if (body.revision !== value.revision) throw new AutomationError('automation_revision_conflict', 409);
        if (body.schedule === undefined && body.name === undefined && !scope) throw new AutomationError('invalid_automation_schedule');
        if (body.name === null) delete value.name;
        else if (body.name !== undefined) value.name = automationText(body.name, 120).trim();
        if (body.schedule !== undefined) value.schedule = parseAutomationSchedule(body.schedule);
        if ((value.target.kind === 'once' || value.target.kind === 'cron') && value.target.kind !== value.schedule.kind)
          throw new AutomationError('automation_schedule_target_mismatch');
        if (scope) {
          if (scope.target.kind !== value.target.kind
            || caller.authorityId && !caller.humanSession && !this.scopedTargetAllowed(caller, scope))
            throw new AutomationError('automation_resource_denied', 403);
          if (scope.target.kind === 'script') {
            const context = this.executor(value);
            if (!context) throw new AutomationError('executor_unavailable', 409);
            this.revokeTaskGrant(value);
            const grant = { ...scope, id: randomUUID(), taskId: value.id, actorId: context.actorId,
              generation: context.generation, createdAt: this.now, revokedAt: null };
            this.insertGrant(grant);
            value.grantId = grant.id;
          } else {
            value.grantId = '';
          }
          const previousPrivateOwner = this.privateTargetOwner(value);
          if (previousPrivateOwner && this.privateTargetOwner({ ...value, target: scope.target, serverId: scope.serverId }) === undefined) {
            value.access = this.accessView(value);
            // A later access change can share the new target. Keep any old
            // private history, including receipts written before this version, exclusive.
            this.run(`UPDATE automation_runs SET value=json_set(value,'$.privateTargetActorId',?)
              WHERE automation_id=? AND json_extract(value,'$.privateTargetActorId') IS NULL`, previousPrivateOwner, value.id);
          }
          value.target = scope.target;
          value.serverId = scope.serverId;
          value.projectId = scope.projectId;
          value.permissionProfile = scope.permissionProfile;
          const privateOwner = this.privateTargetOwner(value);
          if (privateOwner !== undefined && (privateOwner !== value.executorActorId || privateOwner !== caller.context.actorId))
            throw new AutomationError('automation_resource_denied', 403);
          if (privateOwner !== undefined) value.access = this.accessView(value);
          value.privateTarget = privateOwner !== undefined;
          if (value.blockedReason === 'target_access_revoked') delete value.blockedReason;
        }
        if (conversation) {
          value.scheduledAfter = this.now;
          if (value.schedule.kind === 'once' && value.schedule.at <= this.now) value.enabled = false;
        }
      } else {
        automationFields(body,['id']);
        if(!['pause','resume','delete'].includes(command))throw new AutomationError('unknown_automation_command');
        if (value.target.kind === 'existing-conversation' || value.target.kind === 'new-conversation') {
          if (value.reviewRunKey && command !== 'pause' && !stopOnly) throw new AutomationError('automation_reconciliation_required', 409);
          if (command === 'resume') {
            if (value.enabled) return this.definitionView(caller, value);
            if (value.schedule.kind === 'once' && value.schedule.at <= this.now)
              throw new AutomationError('automation_no_future_occurrence', 409);
            value.scheduledAfter = this.now;
          }
          if (command === 'delete') {
            if (stopOnly && value.reviewRunKey) this.acknowledgeRetiredRuns(value.id);
            this.revokeTaskGrant(value);
          }
        }
        value.enabled=command==='resume';
        if(command==='resume'){if (value.blockedReason) throw new AutomationError(value.blockedReason, 409);if (this.withoutGrant(value)) { if (!this.executor(value)) throw new AutomationError('executor_unavailable', 409); } else this.currentGrant(value.grantId);this.run('UPDATE project_automations SET failures=0 WHERE id=?',value.id);}
        if (value.legacy && value.schedule.kind === 'imported') {
          if (command === 'resume') {
            if (value.reviewRunKey) throw new AutomationError('automation_reconciliation_required', 409);
            this.resumeImported(value);
          } else if (command === 'pause' && value.legacy.status === 'active') {
            value.legacy.status = 'paused';
          }
        }
        if(command==='delete')this.run('UPDATE project_automations SET deleted=1 WHERE id=?',value.id);
      }
      value.revision++;
      this.write(value);
      return stopOnly ? this.stopReceipt(value) : this.definitionView(caller, value);
    // A replayed manual-run receipt may still reach claim() after a lost reply.
    }, receipt => this.replayReceipt(caller, command, body, receipt));
  }
  prepareEdit(caller: AutomationCaller, id: string, revision: unknown, _command: string) {
    this.actor(caller.context);
    const value = this.definition(id);
    this.requireRole(caller, value, 'editor');
    if (value.target.kind === 'script' && caller.scriptEditAllowed !== true)
      throw new AutomationError('automation_resource_denied', 403);
    if (value.revision !== revision) throw new AutomationError('automation_revision_conflict', 409);
    return { value, executor: this.executor(value) };
  }
  private resumeImported(value: Automation): void {
    if (!value.legacy || value.schedule.kind !== 'imported') return;
    const at = value.schedule.nextRunAt;
    if (value.legacy.status === 'completed' || at === null || importedWindowEnded(value.schedule, this.now))
      throw new AutomationError('automation_no_future_occurrence', 409);
    const oneShot = !value.schedule.calendar && value.schedule.intervalMinutes === null;
    const next = at >= this.now || oneShot ? at : nextImportedOccurrence(value.schedule, this.now);
    if (next === null) throw new AutomationError('automation_no_future_occurrence', 409);
    value.schedule.nextRunAt = next;
    value.legacy.status = 'active';
  }
  private revokeTaskGrant(value: Automation): void {
    if (!value.grantId) return;
    const grant = this.grant(value.grantId);
    if (grant.taskId === value.id) this.run('UPDATE automation_grants SET revoked_at=COALESCE(revoked_at,?) WHERE id=?', this.now, grant.id);
  }
  private acknowledgeRetiredRuns(id: string): void {
    // The private target can no longer be inspected by the deleting Owner.
    // Stop reconciliation without inventing a final execution outcome.
    const rows = this.all(`SELECT value FROM automation_runs WHERE automation_id=? AND state='unknown'
      AND json_extract(value, '$.reviewedAt') IS NULL`, id);
    for (const row of rows) this.storeRun({ ...JSON.parse(String(row.value)) as AutomationRun, reviewedAt: this.now });
  }
  private nextReview(value: Automation): void {
    delete value.reviewRunKey;
    if (!value.legacy) return;
    const next = this.row(`SELECT key FROM automation_runs WHERE automation_id=? AND state='unknown'
      AND json_extract(value, '$.reviewedAt') IS NULL ORDER BY key LIMIT 1`, value.id);
    if (next) value.reviewRunKey = String(next.key);
  }
  private pauseForReview(run: AutomationRun): void {
    const row = this.row('SELECT value FROM project_automations WHERE id=? AND deleted=0', run.automationId);
    if (!row) return;
    const value = JSON.parse(String(row.value)) as Automation;
    if (value.target.kind !== 'existing-conversation' || value.reviewRunKey === run.key
      || value.legacy && value.reviewRunKey) return;
    value.enabled = false;
    if (value.legacy?.status === 'active') value.legacy.status = 'paused';
    value.reviewRunKey = run.key;
    value.revision++;
    this.write(value);
  }
  private expireImportedWindow(value: Automation): boolean {
    if (!value.legacy || !importedWindowEnded(value.schedule, this.now)) return false;
    // Claims made within the window may still complete; no new claim is eligible.
    if (this.row("SELECT 1 FROM automation_runs WHERE automation_id=? AND state IN ('admitted','running') LIMIT 1", value.id))
      return false;
    const active = value.legacy.status === 'active';
    if (active) {
      value.enabled = false;
      value.legacy.status = 'completed';
    }
    // An old waiting occurrence had not been admitted. End it with the plan
    // while preserving its source receipt. Other uncertain runs still need review.
    const waiting = this.all(`SELECT value FROM automation_runs WHERE automation_id=? AND state='unknown'
      AND json_extract(value, '$.reviewedAt') IS NULL AND json_extract(value, '$.result.legacy.state')='waiting'`, value.id);
    for (const row of waiting) {
      const run = JSON.parse(String(row.value)) as AutomationRun;
      this.storeRun({ ...run, state: 'failed', result: { ...automationRecord(run.result), reason: 'schedule_window_ended' } });
    }
    if (value.reviewRunKey && !this.row("SELECT 1 FROM automation_runs WHERE key=? AND state='unknown'", value.reviewRunKey))
      this.nextReview(value);
    return active || waiting.length > 0;
  }
  eligible(): Automation[] {
    return this.all(`SELECT a.value FROM project_automations a WHERE a.deleted=0 AND (a.enabled=1 OR (
      json_extract(a.value, '$.schedule.kind')='imported' AND json_extract(a.value, '$.schedule.window.endAt')<=?
      AND (json_extract(a.value, '$.legacy.status')='active' OR EXISTS (
        SELECT 1 FROM automation_runs r WHERE r.automation_id=a.id AND r.state='unknown'
        AND json_extract(r.value, '$.reviewedAt') IS NULL AND json_extract(r.value, '$.result.legacy.state')='waiting'))))`, this.now)
      .map(row => this.readDefinition(row.value))
      .filter(value => {
        if (!importedWindowEnded(value.schedule, this.now)) return true;
        this.db.transaction(() => {
          if (this.expireImportedWindow(value)) {
            value.revision++;
            this.write(value);
          }
        });
        return false;
      });
  }
  recover(): void {
    this.db.transaction(()=>{
      for (const row of this.all(`SELECT value FROM project_automations WHERE deleted=0 AND
        json_extract(value, '$.target.kind') IN ('existing-conversation','new-conversation') AND
        json_extract(value, '$.blockedReason') IN ('authorization_required','grant_revoked','permissions_changed')`)) {
        const value = this.readDefinition(row.value);
        delete value.blockedReason;
        value.enabled = !!value.executorActorId && !value.reviewRunKey
          && (!value.legacy || value.legacy.status === 'active' && !importedWindowEnded(value.schedule, this.now));
        if (!value.executorActorId) value.blockedReason = 'executor_unavailable';
        // Keep the existing revision and occurrence fence. History still refers to its original grant.
        this.write(value);
      }
      for(const row of this.all("SELECT value FROM automation_runs WHERE state IN ('admitted','running','unknown')")) {
        const value=JSON.parse(String(row.value)) as AutomationRun;
        if (value.reviewedAt !== undefined) continue;
        if (value.state !== 'unknown') this.storeRun({...value,state:'unknown'});
        this.pauseForReview(value);
      }
    });
  }
  private storeRun(run: AutomationRun): void {
    this.run('INSERT INTO automation_runs VALUES(?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET state=excluded.state,value=excluded.value',
      run.key,run.automationId,run.revision,run.occurrenceId,run.state,run.at,JSON.stringify(run));
  }
  claim(id: string, revision: number, occurrenceId: string): { run: AutomationRun; fresh: boolean; grant?: AutomationRunExecution; automation?: Automation } {
    return this.db.transaction(()=>{
      const naturalImport = occurrenceId.startsWith('schedule:');
      const key = naturalImport ? importedRunKey(id, occurrenceId) : automationRunKey(id, revision, occurrenceId);
      const old = this.row('SELECT value FROM automation_runs WHERE key=?',key);
      if (old && !naturalImport) return { run: JSON.parse(String(old.value)), fresh: false };
      const value=this.definition(id);
      if (old) {
        if (value.schedule.kind === 'imported' && importedOccurrence(value, this.now) === occurrenceId
          && value.enabled && value.revision === revision) {
          value.schedule.nextRunAt = nextImportedOccurrence(value.schedule, this.now + 1);
          if (value.schedule.nextRunAt === null && value.legacy) {
            value.enabled = false;
            value.legacy.status = 'completed';
          }
          this.write(value);
        }
        return { run: JSON.parse(String(old.value)), fresh: false };
      }
      if(value.revision!==revision || !value.enabled || importedWindowEnded(value.schedule, this.now)
        || value.scheduledAfter !== undefined && occurrenceId.startsWith('utc-') && Number(occurrenceId.slice(4)) <= value.scheduledAfter)
        throw new AutomationError('automation_revision_conflict',409);
      if (naturalImport && (importedOccurrence(value, this.now) !== occurrenceId || value.reviewRunKey))
        throw new AutomationError('automation_revision_conflict', 409);
      const active=this.row("SELECT state FROM automation_runs WHERE automation_id=? AND state IN ('planned','admitted','running','unknown') AND json_extract(value, '$.reviewedAt') IS NULL LIMIT 1",id);
      const run:AutomationRun={key,automationId:id,revision,occurrenceId,state:active?'skipped':'admitted',at:this.now,grantId:value.grantId,
        ...(value.target.kind === 'new-conversation' ? { initialPermissionMode: value.target.initialPermissionMode ?? 'read-only' } : {}),
        ...(active?{result:{reason:active.state==='unknown'?'reconciliation_required':'overlap'}}:{})};
      let grant: AutomationRunExecution;
      if (this.withoutGrant(value)) {
        const executor = this.executor(value);
        if (!executor) {
          this.pauseExecutor(value.id, value.revision);
          run.state = 'skipped';
          run.result = { reason: 'executor_unavailable' };
          this.storeRun(run);
          return { run, fresh: false };
        }
        grant = this.runExecution(value, executor);
        run.execution = grant;
        delete run.grantId;
        const privateOwner = this.privateTargetOwner(value);
        if (privateOwner) run.privateTargetActorId = privateOwner;
      } else try {grant=this.currentGrant(value.grantId);if(grant.taskId && grant.taskId!==id)throw new AutomationError('automation_grant_unavailable');} catch {
        run.state='skipped';run.result={reason:'grant_revoked'};value.enabled=false;value.blockedReason='grant_revoked';this.write(value);this.storeRun(run);return {run,fresh:false};
      }
      if (naturalImport && value.schedule.kind === 'imported') {
        value.schedule.nextRunAt = nextImportedOccurrence(value.schedule, this.now + 1);
        this.write(value);
      }
      this.storeRun(run);
      return {run,fresh:!active,grant,automation:value};
    });
  }
  settle(key: string, state: AutomationRun['state'], result?: unknown, proof?: string, blockedReason?: Automation['blockedReason']): AutomationRun {
    return this.db.transaction(()=>{
      const row=this.row('SELECT value FROM automation_runs WHERE key=?',key);
      if(!row)throw new AutomationError('automation_run_unavailable',404);
      const run=JSON.parse(String(row.value)) as AutomationRun;
      if(['completed','failed','skipped'].includes(run.state))return run;
      if(run.state==='unknown' && !proof)throw new AutomationError('automation_reconciliation_required',409);
      if(!['running','completed','failed','unknown'].includes(state))throw new AutomationError('invalid_automation_settlement');
      // An allocation observation cannot overwrite the first input committed
      // by a concurrent recovery or by an enqueue whose response was lost.
      if (state === 'unknown' && proof && run.state !== 'unknown') return run;
      run.state = state;
      if (result !== undefined && !(state === 'unknown' && hasDelivery(run.result) && !hasDelivery(result))) run.result = result;
      this.storeRun(run);
      if (state === 'unknown' && run.reviewedAt === undefined) this.pauseForReview(run);
      if(state==='completed'||state==='failed') {
        const owner=this.row('SELECT value,failures FROM project_automations WHERE id=?',run.automationId)!;
        const value=JSON.parse(String(owner.value)) as Automation;
        if (value.reviewRunKey === run.key) {
          this.nextReview(value);
          this.write(value);
        }
        if (value.revision !== run.revision || run.grantId && value.grantId !== run.grantId) return run;
        if (blockedReason) {
          value.enabled = false;
          value.blockedReason = blockedReason;
        }
        const failures=state==='completed'?0:Number(owner.failures)+1;
        if (value.schedule.kind === 'imported' && value.schedule.nextRunAt === null && value.legacy) {
          value.legacy.status = 'completed';
          value.enabled = false;
        }
        if (failures >= 3 || value.schedule.kind === 'once'
          && !((value.target.kind === 'existing-conversation' || value.target.kind === 'new-conversation') &&
            run.occurrenceId.startsWith('manual-'))) value.enabled = false;
        if (failures >= 3 && value.legacy?.status === 'active') value.legacy.status = 'paused';
        this.run('UPDATE project_automations SET failures=? WHERE id=?',failures,value.id);this.write(value);
      }
      return run;
    });
  }
  private newConversationThread(grant: AutomationRunExecution, key: string): unknown {
    return this.row("SELECT thread_id FROM conversation_creation_receipts WHERE actor_id=? AND operation_key=? AND server_id=? AND state='created'",
      grant.actorId, automationCreationKey(key), grant.serverId)?.thread_id;
  }
  resumeNewConversationDelivery(key: string, threadId: string): boolean {
    return this.db.transaction(() => {
      const row = this.row("SELECT value FROM automation_runs WHERE key=? AND state='unknown'", key);
      if (!row) return false;
      const run = JSON.parse(String(row.value)) as AutomationRun;
      if (hasDelivery(run.result)) return false;
      const value = this.definition(run.automationId);
      if (!value.enabled || value.revision !== run.revision || !this.currentExecution(run, value))
        throw new AutomationError('automation_run_unavailable', 403);
      const grant = this.runExecutionBinding(key);
      if (grant.target.kind !== 'new-conversation' || grant.taskId !== value.id || this.newConversationThread(grant, key) !== threadId)
        throw new AutomationError('automation_target_changed', 403);
      // A known allocation and no durably enqueued input allow a continuation.
      // Recover will fence this same claim again if the Gateway exits early.
      this.storeRun({ ...run, state: 'admitted', result: { serverId: grant.serverId, threadId } });
      return true;
    });
  }
  delegation(key: string, sourceThreadId: string): {id:string;context:ActorContext;sourceThreadId:string;expiresAtMs:number} {
    return this.db.transaction(()=>{
      const run=this.row("SELECT * FROM automation_runs WHERE key=? AND state='admitted'",key);
      if(!run)throw new AutomationError('automation_run_not_admitted',409);
      if (!this.checkRunExecution(key)) throw new AutomationError('automation_run_unavailable', 403);
      const grant = this.runExecutionBinding(key);
      const target = grant.target;
      const approvedThread = target.kind === 'new-conversation' ? this.newConversationThread(grant, key)
        : target.kind === 'once' ? target.sourceThreadId : target.kind !== 'script' ? target.threadId : undefined;
      if (sourceThreadId !== approvedThread) throw new AutomationError('automation_target_changed', 403);
      const id=randomUUID(),expiresAt=this.now+3_600_000;
      this.run('INSERT INTO conversation_authorities VALUES(?,?,NULL,?,?,?,?,?,?)',id,sourceThreadId,`automation-${key}`,grant.actorId,grant.generation,null,expiresAt,this.now);
      this.run('INSERT INTO automation_delegations VALUES(?,?,?)',id,key,grant.id);
      return {id,sourceThreadId,context:{actorId:grant.actorId,generation:grant.generation,credentialId:null,expiresAt},expiresAtMs:expiresAt};
    });
  }
  enqueue(key: string, id: string, threadId: string, intent: AutomationDeliveryIntent): AutomationDelivery {
    return this.db.transaction(() => {
      const grantCheck = this.checkDelegation(id);
      if (!grantCheck.valid || !grantCheck.grant || grantCheck.runKey !== key || !this.checkRunExecution(key))
        throw new AutomationError('automation_run_unavailable', 403);
      const grant = grantCheck.grant, target = grant.target;
      const approvedThread = target.kind === 'new-conversation' && intent.mode === 'queue' ? this.newConversationThread(grant, key)
        : target.kind === 'cron' || target.kind === 'existing-conversation' ? target.threadId : undefined;
      if (target.kind === 'script' || approvedThread !== threadId)
        throw new AutomationError('automation_target_changed', 403);
      const authority = this.row('SELECT * FROM conversation_authorities WHERE id=?', id)!;
      const context = { actorId: grant.actorId, generation: grant.generation, credentialId: null, expiresAt: Number(authority.expires_at) };
      const source = { database: this.db, outcome: { status: 'up-to-date', path: '' } as any };
      const actors = new ActorStore(source, () => this.now);
      const collaboration = new Collaboration(source, actors, { serverId: grant.serverId, hostId: target.environment,
        async validate() {}, async receipt() { return null; }, async add() { return null; }, async steer() {}, async cancel() { return false; },
      }, () => this.now);
      attachCrewRules(collaboration, this.db, actors, () => this.now);
      try {
        const sent = collaboration.sendConversation(context, { reference: { serverId: grant.serverId, threadId },
          content: target.prompt, idempotencyKey: key, execution: intent }, null, id, true, key);
        if (!sent.requestId) throw new AutomationError('automation_input_unavailable', 503);
        const delivery: AutomationDelivery = { ...intent, serverId: grant.serverId, threadId,
          requestId: sent.requestId, inputId: 'actor-input:' + sent.requestId, deliveryState: 'accepted', targetTurnId: null };
        this.run('INSERT OR IGNORE INTO opencraft_input_authorities(thread_id,input_id,authority_id) VALUES(?,?,?)', threadId, delivery.inputId, id);
        const row = this.row('SELECT value FROM automation_runs WHERE key=?', key)!;
        const run = JSON.parse(String(row.value)) as AutomationRun;
        run.result = delivery;
        this.storeRun(run);
        return delivery;
      } finally { actors.close(); void collaboration.close(); }
    });
  }
  projection(): AutomationAuthorityProjection[] {
    // Only live run authorities participate. Historical audit rows stay durable
    // without entering the per-second projection or the main-thread Map.
    return this.db.transaction(()=>this.all(`SELECT d.authority_id,d.grant_id FROM automation_runs r
      JOIN automation_delegations d ON d.run_key=r.key WHERE r.state IN ('admitted','running','unknown') AND json_extract(r.value, '$.reviewedAt') IS NULL`).map(row=>{
      const id = String(row.authority_id), { valid, grant } = this.checkDelegation(id);
      if(valid){
        const authority=this.row('SELECT expires_at FROM conversation_authorities WHERE id=?',id);
        if(authority && Number(authority.expires_at)<this.now+900_000){
          const pending=this.all(`SELECT r.id FROM actor_execution_requests r JOIN opencraft_input_origins o
            ON o.thread_id=r.thread_id AND o.input_id='actor-input:'||r.id
            WHERE json_extract(o.origin_json,'$.delegationId')=? AND r.state IN ('accepted','transferring','queued')`,id);
          if(pending.length){
            const expiresAt=this.now+3_600_000;
            this.run('UPDATE conversation_authorities SET expires_at=? WHERE id=?',expiresAt,id);
            for(const request of pending)this.run('UPDATE actor_execution_requests SET expires_at=? WHERE id=?',expiresAt,String(request.id));
            this.run(`UPDATE conversation_authorities SET expires_at=? WHERE id IN
              (SELECT authority_id FROM opencraft_delegation_roots WHERE root_authority_id=?)`,expiresAt,id);
          }
        }
      }
      return { authorityId: id, grantId: String(row.grant_id), actorId: grant?.actorId, generation: grant?.generation, valid,
        permissionOverrides: grant?.permissionOverrides };
    }));
  }
  unknownRuns():AutomationRun[] {return this.all("SELECT value FROM automation_runs WHERE state='unknown'").map(row=>JSON.parse(String(row.value)));}
  runExecutionBinding(key:string):AutomationRunExecution {
    const run=this.row('SELECT automation_id,value FROM automation_runs WHERE key=?',key);
    if(!run)throw new AutomationError('automation_run_unavailable',404);
    const execution = (JSON.parse(String(run.value)) as AutomationRun).execution;
    if (execution) return execution;
    const owner=this.row('SELECT grant_id FROM project_automations WHERE id=?',String(run.automation_id));
    if(!owner)throw new AutomationError('automation_unavailable',404);
    return this.grant((JSON.parse(String(run.value)) as AutomationRun).grantId ?? String(owner.grant_id));
  }
  checkRunExecution(key: string): boolean {
    const row = this.row("SELECT value FROM automation_runs WHERE key=? AND state='admitted'", key);
    if (!row) return false;
    const run = JSON.parse(String(row.value)) as AutomationRun;
    const value = this.definition(run.automationId);
    return value.enabled && value.revision === run.revision && this.currentExecution(run, value);
  }
  private currentExecution(run: AutomationRun, value: Automation): boolean {
    if (run.execution) return this.executorBindingMatches(value, run.execution);
    if (value.grantId !== run.grantId) return false;
    const grant = this.currentGrant(value.grantId);
    return (!grant.taskId || grant.taskId === value.id)
      && (!this.withoutGrant(value) || this.executorBindingMatches(value, grant));
  }
  private executorBindingMatches(value: Automation, binding: AutomationRunExecution): boolean {
    const executor = this.executor(value);
    const privateOwner = this.privateTargetOwner(value);
    return !!executor && executor.actorId === binding.actorId && executor.generation === binding.generation
      && (binding.executorRevision ?? 0) === (value.executorRevision ?? 0)
      && (privateOwner === undefined || privateOwner === executor.actorId);
  }
  checkDelegation(id: string): {derived:boolean; valid:boolean; grant?:AutomationRunExecution; runKey?:string} {
    const root=String(this.row('SELECT root_authority_id FROM opencraft_delegation_roots WHERE authority_id=?',id)?.root_authority_id??id);
    const derived = this.row(`SELECT d.grant_id,d.run_key,json_extract(r.value,'$.reviewedAt') AS reviewed,r.value AS run_value
      FROM automation_delegations d LEFT JOIN automation_runs r ON r.key=d.run_key WHERE d.authority_id=?`, root);
    if (!derived) return { derived: false, valid: true };
    const runKey = String(derived.run_key);
    if (derived.reviewed != null) return { derived: true, valid: false, runKey };
    try {
      const run = derived.run_value ? JSON.parse(String(derived.run_value)) as AutomationRun : undefined;
      if (run?.execution) return { derived: true, valid: this.currentExecution(run, this.definition(run.automationId)), grant: run.execution, runKey };
      const grant = this.currentGrant(String(derived.grant_id));
      const conversation = grant.target.kind === 'existing-conversation' || grant.target.kind === 'new-conversation';
      const valid = !conversation || !!run && this.executorBindingMatches(this.definition(run.automationId), grant);
      return { derived: true, valid, grant, runKey };
    }
    catch { return { derived: true, valid: false, runKey }; }
  }
}

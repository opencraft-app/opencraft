import { conversationRef, type ConversationRef, type ExistingConversationAutomationTarget, type NewConversationAutomationTarget, type ScriptAutomationTarget } from '@opencraft/appserver-protocol/collaboration';
import type { ActorContext } from '@opencraft/identity-core/actors';
import type { BoundedThreadDelegation } from './orchestration-authority.js';
import type { AutomationAuthorityProjection, AutomationCaller, AutomationGrant, AutomationTargetScope, AutomationRunExecution } from './automation-ledger.js';
import type { AutomationInput, AutomationOperation, AutomationResult } from './orchestration-runtime-contract.js';
import { parseNewConversationTarget, AutomationError, automationOccurrence, importedOccurrence, automationRecord, automationText, automationFields, parseAutomationSchedule, parseAutomationTarget, parseExistingConversationTarget, parseScriptAutomationTarget, scheduledModesWithin, publicAutomationRun, type Automation, type AutomationRun } from './automation.js';
export { AutomationError };

export interface AutomationStorage {
  automation<O extends AutomationOperation>(operation: O, input: AutomationInput<O>, now: number): Promise<AutomationResult<O>>;
}
export type AutomationInspection = {
  state: 'running' | 'completed' | 'failed' | 'unknown';
  result?: unknown;
  observedAllocation?: ConversationRef;
  observedDelivery?: true;
};
export interface AutomationExecution {
  /** Release harness only: authorize an isolated fixture automation under maintenance. */
  allowsMaintenanceProbe?(automation: Automation): boolean;
  admitsMember?(actorId: string): boolean;
  allowsScriptEdit?(context: ActorContext): boolean;
  executorContext?(actorId: string): ActorContext | undefined;
  targets?(context: ActorContext, caller: ActorContext, serverId: string, cursor?: string, limit?: number): Promise<unknown>;
  resolveExisting?(serverId: string, target: ExistingConversationAutomationTarget, context: ActorContext,
    assertCurrent: () => void): Promise<AutomationTargetScope>;
  resolveNew?(serverId: string, target: NewConversationAutomationTarget, context: ActorContext,
    assertCurrent: () => void, spaceId?: string): Promise<AutomationTargetScope>;
  authorizeScript?(target: ScriptAutomationTarget, context: ActorContext): Promise<AutomationTargetScope>;
  /** Validate project membership, effective permissions and current resource access. */
  validate(grant: AutomationRunExecution, context: ActorContext): Promise<string>;
  prepareConversation?(execution: AutomationRunExecution, context: ActorContext): Promise<AutomationTargetScope>;
  dispatch(automation: Automation, run: AutomationRun, grant: AutomationRunExecution, delegation?: BoundedThreadDelegation): Promise<{state:'running'|'completed'|'failed'|'unknown';result?:unknown}>;
  projection?(values: AutomationAuthorityProjection[]): void;
  revoke?(grantId:string):void;
  inspect(run: AutomationRun): Promise<AutomationInspection>;
  resumeNewConversation?(run: AutomationRun, ref: ConversationRef): Promise<AutomationInspection | null>;
}
/** The Server owns the timer. The serialized Worker owns all claims and receipts. */
export class ProjectAutomations {
  private timer?: ReturnType<typeof setInterval>;
  private sweep?: Promise<void>;
  private followUp?: Promise<void>;
  private closing = false;
  private started?:Promise<void>;
  private readonly active = new Map<string,AutomationRun>();
  private readonly dispatches = new Set<Promise<unknown>>();
  private maintenancePaused = false;
  private readonly launches = new Set<Promise<unknown>>();

  /** Stop new work without changing the enabled state of any automation. */
  async setMaintenancePaused(paused: boolean): Promise<void> {
    this.maintenancePaused = paused;
    if (!paused) return;
    // Claims admitted before the fence may still be preparing execution.
    await Promise.allSettled([...this.launches]);
    await Promise.allSettled([...this.dispatches]);
  }

  private track<T>(set: Set<Promise<unknown>>, task: Promise<T>): Promise<T> {
    set.add(task);
    void task.finally(() => set.delete(task)).catch(() => {});
    return task;
  }
  constructor(private readonly storage: AutomationStorage, private readonly execution: AutomationExecution, private readonly now=Date.now) {}
  private call<O extends AutomationOperation>(operation: O, input: AutomationInput<O>): Promise<AutomationResult<O>> {return this.storage.automation(operation,input,this.now());}
  start(): Promise<void> {
    return this.started??=(async()=>{await this.call('recover',{});await this.refreshProjection();if(this.closing)return;this.timer=setInterval(()=>{void this.tick().catch(()=>{});},1000);this.timer.unref();})();
  }
  private async refreshProjection():Promise<void>{this.execution.projection?.(await this.call('projection',{}));}
  get supportsScriptCreation(): boolean { return this.execution.authorizeScript !== undefined; }
  async grant(caller: AutomationCaller, command: string, input: unknown, key: unknown): Promise<unknown> {
    const body=automationRecord(input);
    const previous=await this.call('automationReplay',{caller,scope:'grant',command,body,key});if(previous)return previous;
    if(command==='create') {
      // Validation consumes a synthetic grant shape only after the human HTTP
      // caller was authenticated. SQL validates that human again at commit.
      automationFields(body,['serverId','projectId','target','permissionProfile']);
      const grant={...body,target:parseAutomationTarget(body.target),id:'pending',actorId:caller.context.actorId,generation:caller.context.generation,revokedAt:null,createdAt:this.now()} as unknown as AutomationGrant;
      const permissionSnapshot=await this.execution.validate(grant,caller.context);
      return this.call('grant',{caller,command,body:{...body,permissionSnapshot},key});
    }
    // Grant commands return the stored grant.
    const result=await this.call('grant',{caller,command,body,key}) as AutomationGrant;
    if(command==='revoke'){this.execution.revoke?.(result.id);await this.refreshProjection();}
    return result;
  }
  async delegateNewConversation(runKey: string, threadId: string): Promise<BoundedThreadDelegation> {
    const delegation = await this.call('delegation', { key: runKey, sourceThreadId: threadId });
    await this.refreshProjection();
    return delegation;
  }
  async checkDelegation(id:string):Promise<{derived:boolean;valid:boolean;grant?:AutomationRunExecution}> {
    return this.call('checkDelegation',{id});
  }
  async command(caller: AutomationCaller, command: string, input: unknown, key?: unknown, assertCurrent = () => {}): Promise<unknown> {
    if(this.closing)throw new AutomationError('automation_closed',503);
    const body = automationRecord(input);
    let scope: AutomationTargetScope | undefined;
    let runDefinition: Automation | undefined;
    if (['update', 'access.take-over', 'create'].includes(command) && this.execution.allowsScriptEdit)
      caller = { ...caller, scriptEditAllowed: this.execution.allowsScriptEdit(caller.context) };
    if (command === 'targets') {
      automationFields(body, ['serverId', 'id', 'cursor', 'limit']);
      const limit = body.limit ?? 30;
      if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100)
        throw new AutomationError('invalid_automation_limit');
      if (!this.execution.targets) throw new AutomationError('unsupported_capability', 409);
      const id = body.id === undefined ? undefined : automationText(body.id);
      const definition = id === undefined ? undefined : await this.command(caller, 'show', { id }) as Automation;
      if (definition?.effectiveRole === 'viewer') throw new AutomationError('automation_role_denied', 403);
      const context = definition ? this.executorContext(definition) : caller.context;
      if (!context) throw new AutomationError('executor_unavailable', 409);
      const result = await this.execution.targets(context, caller.context, automationText(body.serverId),
        body.cursor === undefined ? undefined : automationText(body.cursor, 4096), limit);
      assertCurrent();
      if (definition) {
        const current = await this.command(caller, 'show', { id }) as Automation;
        if (current.executorActorId !== definition.executorActorId || current.effectiveRole === 'viewer')
          throw new AutomationError('automation_role_denied', 403);
      }
      return result;
    }
    if (command === 'access.add-member' || command === 'access.set-role') {
      const actorId = automationText(body.actorId);
      if (this.execution.admitsMember?.(actorId) ?? true) caller = { ...caller, admittedMember: actorId };
    }
    if (command === 'update' && (body.reference !== undefined || body.prompt !== undefined
      || body.initialPermissionMode !== undefined || body.target !== undefined)) {
      if (body.schedule !== undefined) parseAutomationSchedule(body.schedule);
      const previous = await this.call('automationReplay', { caller, scope: 'automation', command, body, key });
      assertCurrent();
      if (previous) return previous;
      const { value, executor: storedExecutor } = await this.call('prepareEdit', {
        caller, id: automationText(body.id), revision: body.revision, command,
      });
      const executor = this.execution.executorContext ? this.executorContext(value) : storedExecutor;
      if (!executor) throw new AutomationError('executor_unavailable', 409);
      if (body.target !== undefined && value.target.kind === 'script' && this.execution.authorizeScript) {
        scope = await this.execution.authorizeScript(parseScriptAutomationTarget(body.target), caller.context);
      } else if (value.serverId && value.target.kind === 'new-conversation' && this.execution.resolveNew) {
        const { environment: _environment, ...target } = value.target;
        const nextTarget = parseNewConversationTarget({ ...target,
          ...(body.prompt !== undefined ? { prompt: body.prompt } : {}),
          ...(body.initialPermissionMode !== undefined ? { initialPermissionMode: body.initialPermissionMode } : {}),
        });
        // A direct Human session cannot raise the new conversation's permission
        // beyond the mode of the conversation that originated the edit.
        if (caller.authorityId && body.initialPermissionMode !== undefined
          && !scheduledModesWithin(caller.sourcePermissionMode).includes(nextTarget.initialPermissionMode ?? 'read-only'))
          throw new AutomationError('automation_permission_exceeds_source', 403);
        scope = await this.execution.resolveNew(value.serverId, nextTarget, executor, assertCurrent, value.spaceId);
      } else if (value.serverId && value.target.kind === 'existing-conversation' && this.execution.resolveExisting) {
        let ref = { serverId: value.serverId, threadId: value.target.threadId };
        if (body.reference !== undefined) {
          try { ref = conversationRef(automationRecord(body.reference)); }
          catch { throw new AutomationError('invalid_reference'); }
        }
        const target = parseExistingConversationTarget({
          kind: value.target.kind, threadId: ref.threadId, prompt: body.prompt === undefined ? value.target.prompt : body.prompt,
        });
        if (body.reference !== undefined && executor.actorId !== caller.context.actorId)
          await this.execution.resolveExisting(ref.serverId, target, caller.context, assertCurrent);
        scope = await this.execution.resolveExisting(ref.serverId, target, executor, assertCurrent);
      } else throw new AutomationError('unsupported_capability', 409);
    }
    if (command === 'resume' || command === 'run') {
      const value = await this.command(caller, 'show', { id: body.id }) as Automation;
      if (value.effectiveRole === 'viewer') throw new AutomationError('automation_role_denied', 403);
      if (await this.noteUnavailableExecutor(value)) throw new AutomationError('executor_unavailable', 409);
      if (command === 'run') runDefinition = value;
    }
    if (command === 'create' && body.target !== undefined) {
      const kind = automationRecord(body.target).kind;
      if (caller.authorityId && (!caller.execution || kind !== 'new-conversation' && kind !== 'existing-conversation'))
        throw new AutomationError('automation_human_authority_required', 403);
      const script = kind === 'script';
      automationFields(body, script ? ['target', 'schedule'] : ['serverId', 'target', 'schedule', 'name']);
      parseAutomationSchedule(body.schedule);
      const serverId = script ? undefined : automationText(body.serverId);
      const target = script ? parseScriptAutomationTarget(body.target)
        : kind === 'new-conversation' ? parseNewConversationTarget(body.target) : parseExistingConversationTarget(body.target);
      const previous = await this.call('automationReplay', { caller, scope: 'automation', command, body, key });
      if (previous) {
        assertCurrent();
        return previous;
      }
      if (target.kind === 'script' && this.execution.authorizeScript)
        scope = await this.execution.authorizeScript(target, caller.context);
      else if (serverId !== undefined && target.kind === 'new-conversation' && this.execution.resolveNew) {
        if (caller.authorityId) {
          const mode = caller.sourcePermissionMode;
          // Resolve the default only for a fresh create. Replaying the request
          // must not create a different grant if the conversation mode changed.
          if (automationRecord(body.target).initialPermissionMode === undefined) {
            if (!mode) throw new AutomationError('automation_permission_inspection_unavailable', 503);
            target.initialPermissionMode = mode;
          }
          if (!scheduledModesWithin(mode).includes(target.initialPermissionMode ?? 'read-only'))
            throw new AutomationError('automation_permission_exceeds_source', 403);
        }
        scope = await this.execution.resolveNew(serverId, target, caller.context, assertCurrent, caller.execution?.spaceId);
      } else if (serverId !== undefined && target.kind === 'existing-conversation' && this.execution.resolveExisting)
        scope = await this.execution.resolveExisting(serverId, target, caller.context, assertCurrent);
      else throw new AutomationError('unsupported_capability', 409);
    }
    assertCurrent();
    if (runDefinition && this.maintenancePaused && !this.execution.allowsMaintenanceProbe?.(runDefinition))
      throw new AutomationError('site_maintenance', 503);
    const result = await this.call('command', { caller, command, body, key, scope });
    if (command === 'revoke') this.execution.revoke?.((result as Automation).grantId);
    if (['revoke', 'review', 'delete', 'update', 'access.take-over'].includes(command)) await this.refreshProjection();
    if(command==='run') {
      // `run` returns the definition and the occurrence it fixed.
      const run=result as {automation:Automation;occurrenceId:string};
      const launched = await this.launch(run.automation, run.occurrenceId);
      return publicAutomationRun(launched);
    }
    return result;
  }
  private executorContext(value: Automation): ActorContext | undefined {
    const actorId = value.executorActorId ?? value.creatorActorId;
    return actorId ? this.execution.executorContext?.(actorId) : undefined;
  }
  private executorUnavailable(value: Automation): boolean {
    return !!(this.execution.executorContext && value.serverId && value.executorActorId && !this.executorContext(value));
  }
  private async noteUnavailableExecutor(value: Automation): Promise<boolean> {
    if (!this.executorUnavailable(value)) return false;
    await this.call('pauseExecutor', { id: value.id, revision: value.revision });
    return true;
  }
  private launch(automation: Automation, occurrenceId: string): Promise<AutomationRun> {
    if (this.maintenancePaused && !this.execution.allowsMaintenanceProbe?.(automation))
      return Promise.reject(new AutomationError('site_maintenance', 503));
    return this.track(this.launches, this.claimAndDispatch(automation, occurrenceId));
  }
  private async claimAndDispatch(automation: Automation, occurrenceId: string): Promise<AutomationRun> {
    const claim=await this.call('claim',{id:automation.id,revision:automation.revision,occurrenceId});
    if(!claim.fresh)return claim.run;
    // A fresh claim carries the definition and the fixed occurrence identity.
    this.track(this.dispatches, this.dispatch(claim.automation!, claim.run, claim.grant!));
    return claim.run;
  }
  private async dispatch(automation: Automation, run: AutomationRun, grant: AutomationRunExecution): Promise<void> {
    const context:ActorContext={actorId:grant.actorId,generation:grant.generation,credentialId:null,expiresAt:this.now()+3_600_000};
    try {
      const direct = run.execution !== undefined;
      if (this.executorUnavailable(automation)) throw new AutomationError('executor_unavailable', 403);
      if (direct && this.execution.prepareConversation) {
        const scope = await this.execution.prepareConversation(grant, context);
        grant = await this.call('prepareRun', { key: run.key, scope });
      } else {
        await this.execution.validate(grant, context);
      }
      if(this.closing)throw new AutomationError('automation_closed',503);
    } catch (error) {
      const code = await this.noteUnavailableExecutor(automation)
        ? 'executor_unavailable' : (error as { code?: string }).code;
      const blockedReason = code === 'automation_resource_denied' || code === 'automation_project_environment_mismatch'
        ? 'target_access_revoked' : !run.execution && code === 'automation_permissions_changed' ? 'permissions_changed' : undefined;
      await this.call('settle', { key: run.key, state: 'failed', result: { reason: blockedReason ?? (run.execution ? code ?? 'preparation_refused' : 'authorization_refused') }, blockedReason });
      return;
    }
    const target=automation.target;
    const sourceThreadId=target.kind==='once'?target.sourceThreadId:target.kind==='cron'||target.kind==='existing-conversation'?target.threadId:null;
    let delegation:BoundedThreadDelegation|undefined;
    try {
      delegation=sourceThreadId?await this.call('delegation',{key:run.key,sourceThreadId}):undefined;
      await this.refreshProjection();
      if (!await this.call('checkRunExecution', { key: run.key }))
        throw new AutomationError(run.execution ? 'automation_run_unavailable' : 'automation_grant_revoked', 403);
    } catch (error) {
      const executorUnavailable = await this.noteUnavailableExecutor(automation);
      await this.call('settle', { key: run.key, state: 'failed',
        result: { reason: executorUnavailable ? 'executor_unavailable'
          : error instanceof AutomationError && error.code === 'automation_grant_revoked' ? 'grant_revoked' : 'preparation_refused' } });
      return;
    }
    try {
      const outcome=await this.execution.dispatch(automation,run,grant,delegation);
      const settled=await this.call('settle',{key:run.key,...outcome});
      if(settled.state==='running')this.active.set(run.key,settled);
    } catch(error) {
      await this.noteUnavailableExecutor(automation);
      // Any error after execution may have been attempted is ambiguous.
      const denied = target.kind === 'script' && error instanceof AutomationError && error.code === 'automation_resource_denied';
      await this.call('settle', { key: run.key, state: error instanceof AutomationError ? 'failed' : 'unknown',
        result: denied ? { reason: 'target_access_revoked' }
          : error instanceof AutomationError ? { reason: error.code }
          : target.kind === 'script' ? { kind: 'script', key: run.key, reason: 'execution_outcome_unknown' } : undefined,
        ...(denied ? { blockedReason: 'target_access_revoked' as const } : {}) });
    }
  }
  /** Resolves after a sweep that started at or after this call. A running sweep
   * may already have read the clock and the ledger, so a request that arrives
   * while one runs is served by a single shared follow-up sweep, never by it. */
  tick(): Promise<void> {
    if(this.closing)return Promise.resolve();
    if(this.sweep)return this.followUp??=this.sweep.catch(()=>{}).then(()=>{this.followUp=undefined;return this.tick();});
    return this.sweep=(async()=>{
      await this.refreshProjection();
      for(const run of this.active.values()) {
        let outcome:Awaited<ReturnType<AutomationExecution['inspect']>>;
        try {outcome=await this.execution.inspect(run);}catch{outcome={state:'unknown'};}
        if (outcome.state !== 'running' || outcome.result !== undefined && JSON.stringify(outcome.result) !== JSON.stringify(run.result)) {
          const settled = await this.call('settle', { key: run.key, ...outcome });
          if (settled.state === 'running') this.active.set(run.key, settled);
          else this.active.delete(run.key);
        }
      }
      for(const run of await this.call('unknownRuns',{})){
        if (run.reviewedAt !== undefined) continue;
        try { await this.reconcileRun(run, true); } catch { /* Keep the durable fence until native evidence is available. */ }
      }
      const now=this.now(),values=await this.call('eligible',{});
      for(const value of values) {
        if (this.closing) break;
        if (this.maintenancePaused && !this.execution.allowsMaintenanceProbe?.(value)) continue;
        if (await this.noteUnavailableExecutor(value)) continue;
        const occurrence = value.schedule.kind === 'imported'
          ? importedOccurrence(value, now) : automationOccurrence(value.schedule, now, value.scheduledAfter);
        if (occurrence) {
          try { await this.launch(value, occurrence); }
          catch (error) {
            if (!(error instanceof AutomationError && ['automation_unavailable', 'automation_revision_conflict', 'site_maintenance'].includes(error.code))) throw error;
          }
        }
      }
    })().finally(()=>{this.sweep=undefined;});
  }
  /** Authenticated owner asks for provider proof. This path never dispatches. */
  async reconcile(caller:AutomationCaller,id:string):Promise<unknown> {
    const value = await this.command(caller, 'show', { id }) as Automation & { effectiveRole: string };
    if (value.effectiveRole === 'viewer') throw new AutomationError('automation_role_denied', 403);
    // The private access view only names the conversation creator. Admin
    // access to the automation definition does not carry access to its runs.
    if (value.privateTarget && !value.access?.members.some(member => member.actorId === caller.context.actorId))
      throw new AutomationError('automation_unavailable', 404);
    const runs=await this.call('unknownRuns',{});
    const results=[];
    for (const run of runs.filter(run => run.automationId === value.id
      && (run.privateTargetActorId === undefined || run.privateTargetActorId === caller.context.actorId)))
      results.push(await this.reconcileRun(run));
    return { items: results.map(publicAutomationRun) };
  }
  private async reconcileRun(run: AutomationRun, resumeDelivery = false): Promise<AutomationRun> {
    if (!run.grantId && !run.execution && run.result && typeof run.result === 'object' && 'legacy' in run.result) return run;
    const outcome = await this.execution.inspect(run).catch(() => null);
    if (outcome?.observedAllocation && resumeDelivery && !this.closing && !this.maintenancePaused && this.execution.resumeNewConversation) {
      const resumed = await this.track(this.dispatches, this.execution.resumeNewConversation(run, outcome.observedAllocation));
      if (resumed) {
        const settled = await this.call('settle', { key: run.key, state: resumed.state, result: resumed.result,
          proof: resumed.state === 'failed' ? 'allocation-inspection' : undefined });
        if (settled.state === 'running') this.active.set(run.key, settled);
        return settled;
      }
    }
    if (outcome?.state === 'completed' || outcome?.state === 'failed')
      return this.call('settle', { key: run.key, state: outcome.state, result: outcome.result, proof: 'native-inspection' });
    // Delivery confirms the input's exact Turn, while execution may still
    // lack a terminal receipt. Keep the recovery fence until that is known.
    if ((outcome?.observedDelivery || outcome?.observedAllocation)
      && JSON.stringify(outcome.result) !== JSON.stringify(run.result))
      return this.call('settle', { key: run.key, state: 'unknown', result: outcome.result, proof: 'native-inspection' });
    return run;
  }
  async close(): Promise<void> {
    this.closing=true;if(this.timer)clearInterval(this.timer);
    await this.sweep;await this.followUp;await Promise.allSettled([...this.dispatches]);
  }
}

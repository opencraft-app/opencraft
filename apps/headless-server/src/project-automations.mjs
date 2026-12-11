import { createHash } from 'node:crypto';
import { AutomationError, ProjectAutomations } from '@opencraft/access-control/automation-runtime';

/** Assembly only. Server Worker stores runs, Broker owns agent operations, Host owns scripts. */
export function createProjectAutomations(storage, broker, collaboration, legacyBridge, scriptBridge, allowsMaintenanceProbe) {
  // Task-scoped script grants use the explicit attachment. A legacy grant
  // keeps the Host attachment it used before SSH script creation was added.
  const bridgeFor = (grant) => grant.taskId ? scriptBridge : legacyBridge;
  const rpc=async(bridge,path,body)=>{
    if(!bridge)throw Error('Automation Host attachment is not configured');
    const response=await fetch(new URL(path,bridge.url),{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+bridge.token,'content-type':'application/json'},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(10_000)});
    if(!response.ok)throw Error('Automation Host request refused');return response.json();
  };
  const projection=new Map();
  collaboration.automationAuthorityAllowed = id => {
    const authority = projection.get(id);
    if (!authority?.valid || !authority.actorId || !collaboration.admittedActor(authority.actorId)) return false;
    const actor = collaboration.actors.get(authority.actorId);
    return actor?.enabled === true && actor.generation === authority.generation;
  };
  collaboration.automationPermissionOverrides = id => {
    const authority = projection.get(id);
    return collaboration.automationAuthorityAllowed(id) ? authority.permissionOverrides : undefined;
  };
  const scriptAuthorizationError = (taskScoped, code) =>
    new AutomationError(taskScoped ? code : 'authorization_refused', 403);
  const assertScriptAccess = (actorId, generation, taskScoped) => {
    const actors = collaboration.actors;
    if (!collaboration.admittedActor(actorId) || !actors.canAdmitted(actorId, generation, actors.managementResource, 'actors.manage'))
      throw scriptAuthorizationError(taskScoped, 'automation_resource_denied');
  };
  async function scriptScope(bridge, target, context, taskScoped) {
    assertScriptAccess(context.actorId, context.generation, taskScoped);
    const capabilities = await rpc(bridge, '/script/capabilities');
    assertScriptAccess(context.actorId, context.generation, taskScoped);
    if (!capabilities || capabilities.hostId !== target.hostId || capabilities.environment !== target.environment ||
        typeof capabilities.permissionProfile !== 'string' || !capabilities.permissionProfile)
      throw new AutomationError('automation_script_environment_unavailable', 409);
    return { permissionProfile: capabilities.permissionProfile,
      permissionSnapshot: createHash('sha256').update(JSON.stringify(capabilities)).digest('hex') };
  }
  function scriptOutcome(key, receipt) {
    const state = ['completed', 'failed', 'unknown'].includes(receipt.state) ? receipt.state : 'running';
    const output = receipt.result;
    // The run catalog budgets by serialized bytes. Keep exit evidence and a
    // prefix of each stream even when the Host's receipt exceeds that budget.
    if (typeof output?.stdout === 'string' && typeof output.stderr === 'string' &&
        Buffer.byteLength(JSON.stringify(output)) > 16 * 1024) {
      receipt = { ...receipt, result: { ...output, stdout: output.stdout.slice(0, 1024),
        stderr: output.stderr.slice(0, 1024), truncated: true } };
    }
    return { state, result: { kind: 'script', key, receipt } };
  }
  const runtime=new ProjectAutomations(storage,{
    allowsMaintenanceProbe,
    projection:values=>{projection.clear();for(const value of values)projection.set(value.authorityId,value);},
    revoke:grantId=>{for(const value of projection.values())if(value.grantId===grantId)value.valid=false;},
    admitsMember: actorId => collaboration.admittedActor(actorId),
    allowsScriptEdit: context => collaboration.actors.can(context, collaboration.actors.managementResource, 'actors.manage'),
    executorContext: actorId => {
      const actor = collaboration.actors.get(actorId);
      if (actor?.kind === 'human' && actor.enabled && collaboration.admittedActor(actorId))
        return { actorId, generation: actor.generation, credentialId: null, expiresAt: Date.now() + 3_600_000 };
    },
    targets: (context, caller, serverId, cursor, limit) => broker.automationTargets(context, caller, serverId, cursor, limit),
    prepareConversation: (execution, context) => broker.prepareConversationAutomation(execution, context),
    resolveExisting: (serverId, target, context, assertCurrent) => broker.resolveExistingAutomation(serverId, target, context, assertCurrent),
    resolveNew: (serverId, target, context, assertCurrent, spaceId) => broker.resolveNewAutomation(serverId, target, context, assertCurrent, spaceId),
    ...(scriptBridge ? {
      async authorizeScript(target, context) {
        return { serverId: collaboration.execution.serverId, projectId: null, target, ...await scriptScope(scriptBridge, target, context, true) };
      },
    } : {}),
    async validate(grant,context) {
      if (!collaboration.actors.isCurrent(context) || !collaboration.admittedActor(context.actorId)
        || (grant.target.kind === 'existing-conversation' || grant.target.kind === 'new-conversation') && !collaboration.actors.allows(context, 'automation.manage'))
        throw Object.assign(new Error('Automation Human authority was revoked'), { code: 'automation_resource_denied' });
      if(grant.target.kind!=='script')return broker.prepareAutomation(grant,context);
      const taskScoped = grant.taskId !== undefined;
      const { permissionProfile, permissionSnapshot } = await scriptScope(bridgeFor(grant), grant.target, context, taskScoped);
      if (permissionProfile !== grant.permissionProfile || grant.permissionSnapshot && grant.permissionSnapshot !== permissionSnapshot)
        throw scriptAuthorizationError(taskScoped, 'automation_permissions_changed');
      return permissionSnapshot;
    },
    async dispatch(value,run,grant,delegation) {
      if(value.target.kind!=='script')return broker.dispatchAutomation(value,run,grant,delegation);
      const target = grant.target;
      assertScriptAccess(grant.actorId, grant.generation, grant.taskId !== undefined);
      const receipt=await rpc(bridgeFor(grant),'/script/run',{key:run.key,hostId:target.hostId,environment:target.environment,permissionProfile:grant.permissionProfile,cwd:target.cwd,argv:target.argv});
      return scriptOutcome(run.key, receipt);
    },
    resumeNewConversation: (run, ref) => broker.resumeNewConversation(run, ref),
    async inspect(run) {
      const grant=await storage.automation('runExecutionBinding',{key:run.key},Date.now());
      if(grant.target.kind!=='script')return broker.inspectAutomation(run);
      const receipt=await rpc(bridgeFor(grant),'/script/show?key='+encodeURIComponent(run.key));
      if(!receipt)return {state:'unknown',result:run.result};
      return scriptOutcome(run.key, receipt);
    },
  });
  broker.automations=runtime;
  collaboration.automations=runtime;
  return runtime;
}

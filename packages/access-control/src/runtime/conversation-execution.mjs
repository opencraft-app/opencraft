import { conversationFailure } from '../conversation-failure-diagnostics.mjs';
import { ConversationServerUnavailable } from '../conversation-server-unavailable.js';
import { randomUUID, createHash } from 'node:crypto';
import { normalize, isAbsolute, relative, sep } from 'node:path';
import { realpath, stat } from 'node:fs/promises';
import { APP_HOST_PROTOCOL_VERSION } from '@opencraft/app-host-protocol/version';
import { projectConversationMetadata, readConversationPage, readConversationTail, readConversationProjectPage, readConversationModelPage, readConversationOptions, readConversationPermissionModes } from './conversation-projections.mjs';
import { codexPermissionMode, dshPermissionMode, OPENCRAFT_THREAD_LIFECYCLE_EXTENSION, parseThreadLifecycleCapability, parseTurnRecoveryNotice, permissionModeProfileId, threadDirectoryIncomplete } from '@opencraft/appserver-protocol';
import { executionEngineExtension } from '@opencraft/appserver-client';

/** Resource identity is broader than delegated execution support. The Host is
 * selected by the trusted transport, never by a model-supplied thread ID. */
export function conversationAccessServer(execution, machineId, hostId, threadId) {
  return hostId === 'local-codex' || hostId === 'opencraft-server'
    ? execution.serverForHost(hostId, threadId)
    : `server:${machineId}:remote:${createHash('sha256').update(hostId).digest('hex')}`;
}

/** Narrow internal logical-client lane; no client-supplied RPC method or Host is forwarded. */
export function callConversationHost(appHost, binding, requestId, method, params, submissionContext, timeoutMs = 35_000, selectRequest, followRequest, queueDiscardOrigin) {
  const clientId = `actor-service:${randomUUID()}`, leaseId = randomUUID();
  const controls = new Set(['prepare','create','publish','finalize','ack','status','inspect','interrupt'].map(name=>'opencraft/orchestration/'+name));
  controls.add('thread/name/set');
  // Only a server-created, operation-bound admission may use the existing service
  // lane. A null Human sender is not an anonymous browser or a new Thread grant.
  const trustedOrchestration = controls.has(method) && submissionContext?.orchestrationOperationId === requestId
    && params?.operationId === requestId && typeof submissionContext?.orchestrationCanAdmit === 'function';
  return new Promise((resolve, reject) => {
    let connection, receive, generation, finished = false, stage = 'connect', engineMessage;
    const finish = (error, result) => {
      if (finished) return; finished = true; clearTimeout(timer);
      if (error) { try { error.conversationDiagnostic = conversationFailure(error, stage, engineMessage); } catch { /* Diagnostics never change the rejection. */ } }
      if (error && method.startsWith('opencraft/orchestration/')) {
        console.error('[thread-orchestration]', JSON.stringify({event:'host-request-failed',method,operationId:requestId,
          status:error.status ?? 503,rpcCode:typeof error.code==='number'?error.code:null,
          outcome:error.status===undefined?'unknown':'rejected'}));
      }
      try { connection?.close(); } catch { /* Lease cleanup cannot rewrite the engine result. */ }
      error ? reject(error) : resolve(result);
    };
    const timer = setTimeout(() => finish(new Error('Actor execution outcome unknown')), timeoutMs); timer.unref();
    const owner = submissionContext?.resourceOwner;
    let writeAuthorized = false;
    // This callback is in process. A rejection before dispatch remains known
    // even if the revoked logical lane can no longer deliver a Host response.
    const context = owner?.authorizeWrite ? { ...submissionContext, resourceOwner: {
      ...owner,
      assertCurrent() {
        try { owner.assertCurrent(); }
        catch (error) {
          if (!writeAuthorized) finish(error);
          throw error;
        }
      },
      async authorizeWrite() {
        try {
          const assertWrite = await owner.authorizeWrite();
          return () => {
            try {
              if (finished) throw new Error('Conversation write admission expired');
              assertWrite();
              writeAuthorized = true;
            } catch (error) {
              finish(error);
              throw error;
            }
          };
        } catch (error) {
          finish(error);
          throw error;
        }
      },
    } } : submissionContext;
    const send = (id, operation, arguments_) => receive?.({ type: 'host/send', requestId: `send-${id}`, hostId: binding.hostId, leaseId, generation,
      frame: JSON.stringify({ id, method: operation, params: arguments_ }) });
    try {
      if(trustedOrchestration && submissionContext.orchestrationCanAdmit()!==true)throw Object.assign(new Error('Orchestration delegation was revoked'),{code:403,status:403});
      connection = appHost.accept({
        subscribe(listener) { receive = listener; return () => { receive = undefined; }; }, start() {}, close() {},
        postMessage(message) {
          if (finished) return;
          if (message.type === 'ready') receive?.({ type: 'host/connect', requestId: 'connect', hostId: binding.hostId, leaseId });
          else if (message.type === 'response' && message.requestId === 'connect') {
            if (!message.ok || !Number.isSafeInteger(message.result?.generation)) return finish(new Error('Actor Host unavailable'));
            generation = message.result.generation; stage = 'initialize';
            send('init', 'initialize', { clientInfo: { name: 'opencraft-actor-service', version: '1' }, capabilities: { experimentalApi: true } });
          } else if (message.type === 'response' && !message.ok) finish(new Error('Actor Host admission failed'));
          else if (message.type === 'host/frame' && message.hostId === binding.hostId && message.generation === generation) {
            try {
              const frame = JSON.parse(message.frame);
              if (frame.method || !['init', 'operation', 'follow-up'].includes(frame.id)) return;
              if (frame.error) { engineMessage = frame.error.message;
                if (frame.id === 'follow-up') return finish(null, {
                  firstMessageState: frame.error.data?.resultUnknown !== true && frame.error.data?.submissionOutcome !== 'unknown'
                    && (frame.error.data?.submissionOutcome === 'rejected'
                    || [400, 401, 403, 404, -32600, -32601, -32602].includes(frame.error.code)) ? 'rejected' : 'unknown',
                });
                if (frame.id === 'operation' && (method === 'thread/archive' || method === 'thread/unarchive'))
                  return finish(archiveFailure(frame.error));
                return finish(Object.assign(new Error('Actor engine request rejected'), {
                code: frame.error.code,
                ...(frame.id === 'operation' && method === 'thread/queue/add' && frame.error.code === -32600
                  && frame.error.data?.submissionOutcome === 'rejected' && frame.error.data.code === 'ACTOR_QUEUE_AUTHORIZATION_CHANGED'
                  ? { actorQueueAuthorizationRejected: true } : {}),
                ...(method === 'thread/queue/steer' && frame.error.data?.submissionOutcome === 'rejected'
                  ? { submissionOutcome: 'rejected' } : {}),
                ...(['thread/read','thread/items/list','thread/turns/list'].includes(method) && frame.error.code === -32072 && frame.error.data?.code === 'HISTORY_RESPONSE_TOO_LARGE'
                  ? {code: 'HISTORY_RESPONSE_TOO_LARGE', status: 413, retryable: false} : {}),
                ...(frame.id === "operation" && method === "thread/start" && frame.error.code === -32006
                  && frame.error.data?.resultUnknown !== true && frame.error.data?.submissionOutcome === "rejected"
                  && frame.error.data?.bridgeErrorKind === "explicit-reject" && frame.error.data?.creationOutcome === "not-allocated"
                  ? { status: 400, ...(frame.error.data?.creationRejectionCode === "model_catalog_unavailable"
                    ? { code: "model_catalog_unavailable" } : {}) } : {}),
                // Creation may already have happened (for example a lost stable ID
                // or a replaced Host). Only the Broker's committed rejection
                // receipt can declare that mutation rejected.
                ...(method!=='opencraft/orchestration/create' && frame.error.data?.resultUnknown!==true
                  ? (typeof frame.error.code==='number' && frame.error.code>=400 && frame.error.code<=599)
                    ? {status:frame.error.code}
                    : [-32600,-32601,-32602].includes(frame.error.code) ? {status:400} : {}
                  : {}) })); }
              if (frame.id === 'init') {
                if (method === 'initialize' && !selectRequest && !followRequest) return finish(null, frame.result);
                if(trustedOrchestration && method==='thread/name/set' && !submissionContext.orchestrationCanAdmit())
                  return finish(Object.assign(new Error('Orchestration delegation revoked'),{status:403}));
                const selected = selectRequest?.(frame.result) ?? { method, params };
                const submit = request => {
                  if (finished) return;
                  stage = 'request';
                  send('operation', request.method, { ...request.params, ...(binding.threadId ? {threadId: binding.threadId} : {}) });
                };
                if (selected instanceof Promise) void selected.then(submit).catch(finish);
                else submit(selected);
              }
              // A successful allocation is custody evidence, not permission for further work.
              // Core must retain its identity even if the grant was revoked in flight.
              else if(trustedOrchestration && method!=='opencraft/orchestration/create' && submissionContext.orchestrationCanAdmit()!==true)
                finish(Object.assign(new Error('Orchestration delegation was revoked'),{code:403,...(method==='opencraft/orchestration/create'?{}:{status:403})}));
              else if (frame.id === 'operation' && followRequest) {
                stage = 'preparing-follow-up';
                void Promise.resolve().then(() => followRequest(frame.result)).then(next => {
                  if (finished) return;
                  if (!next) return finish(null, { firstMessageState: 'unknown' });
                  stage = 'follow-up';
                  send('follow-up', next.method, next.params);
                }).catch(finish);
              }
              else if (frame.id === 'follow-up') finish(null, {
                firstMessageState: typeof frame.result?.turn?.id === 'string' && frame.result.turn.id ? 'submitted' : 'unknown',
              });
              else finish(null, frame.result);
            } catch (error) { finish(error); }
          } else if (message.type === 'fatal' || message.type === 'host/status' && ['failed', 'closed'].includes(message.status.state)) finish(new Error('Actor Host closed'));
        },
      }, clientId, context ?? { sender: null, collaborationRequestId: requestId, ...(queueDiscardOrigin ? { queueDiscardOrigin } : {}) }, submissionContext === undefined || trustedOrchestration);
      receive?.({ type: 'hello', protocolVersion: APP_HOST_PROTOCOL_VERSION, rendererId: clientId });
    } catch (error) { finish(error); }
  });
}

/** Negotiate the read with this exact logical connection; never fall back from
 * an unavailable/unconfirmed current fact to potentially stale history. */
export async function readConversationCurrentTurn(appHost, binding, submissionContext, timeoutMs = 2000) {
  let projection = false;
  const result = await callConversationHost(appHost, binding, 'browser-execution-inspect', 'opencraft/execution/current',
    { threadId: binding.threadId }, submissionContext, timeoutMs, initialized => {
      projection = executionEngineExtension(initialized?.capabilities?.extensions, binding.threadId, 'opencraft/execution-current')?.version === 1;
      return projection ? { method: 'opencraft/execution/current', params: {} }
        : { method: 'thread/turns/list', params: { limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' } };
    });
  if (!projection && (!Array.isArray(result?.data) || result.data.length > 1)) throw Error('Invalid latest execution page');
  if (projection && (!result || !Object.hasOwn(result, 'turn'))) throw Error('Invalid current execution projection');
  const turn = projection ? result.turn : result.data[0] ?? null;
  if (turn === null) return null;
  if (!turn || typeof turn.id !== 'string' || !turn.id || turn.id.length > 1024
    || typeof turn.status !== 'string' || !turn.status || turn.status.length > 128) throw Error('Invalid current execution identity');
  return { id: turn.id, status: turn.status };
}

/** An override-free resume reads the owning engine's effective Thread settings.
 * A custom profile is not interchangeable with an OpenCraft permission mode. */
export async function readConversationAutomationMode(appHost, binding, submissionContext, engine, timeoutMs = 2000) {
  const settings = await callConversationHost(appHost, binding, 'automation-source-permissions',
    'thread/resume', { excludeTurns: true }, submissionContext, timeoutMs);
  if (settings?.thread?.id !== binding.threadId) return undefined;
  if (engine === 'dsh') return dshPermissionMode(settings.dshPermissions) ?? undefined;
  const sandbox = settings.sandbox?.type;
  const profile = settings.activePermissionProfile?.id;
  if (engine === 'pi')
    return sandbox === 'dangerFullAccess' && profile === permissionModeProfileId('full') && settings.approvalPolicy === 'never'
      ? 'full' : undefined;
  if (engine !== 'codex') return undefined;
  const scoped = process.env.OPENCRAFT_CODEX_WORKSPACE_PERMISSIONS === '1';
  const mode = typeof profile === 'string' ? codexPermissionMode(profile, scoped) : undefined;
  if (sandbox === 'readOnly' && (mode === 'read-only' || profile == null)) return 'read-only';
  if (sandbox === 'workspaceWrite' && (mode === 'accept-edits' || profile == null) && settings.approvalPolicy === 'on-request') return 'accept-edits';
  if (settings.approvalPolicy === 'never' &&
      (scoped ? mode === 'full' && sandbox === 'workspaceWrite' : sandbox === 'dangerFullAccess' && (mode === 'full' || profile == null))) return 'full';
  return undefined;
}
const fault = (status, code) => Object.assign(new Error(code === 'model_catalog_unavailable'
  ? 'Models are temporarily unavailable. Try again later.' : code), { status, code });

function archiveFailure(error) {
  if (error.data?.resultUnknown === true || error.data?.submissionOutcome === 'unknown')
    return fault(503, 'archive_outcome_unknown');
  if (error.code === 401 || error.code === 403) return fault(error.code, 'conversation_action_denied');
  if (error.code === -32601 || error.data?.bridgeErrorKind === 'unsupported')
    return fault(409, 'unsupported_capability');
  if (error.code === -32004 || error.code === 404) return fault(404, 'conversation_unavailable');
  if ([-32600, -32602, 400, 409].includes(error.code) || error.data?.submissionOutcome === 'rejected')
    return fault(409, 'archive_state_conflict');
  return fault(503, 'archive_outcome_unknown');
}

async function prepareCreation(invokeProject, { projectId, cwd }) {
  let roots;
  if (projectId) {
    let cursor = null, project;
    for (let page = 0; page < 20; page++) {
      const result = await invokeProject({ limit: 100, cursor });
      if (!Array.isArray(result?.data)) throw fault(503, 'project_catalog_unavailable');
      project = result.data.find(row => row.id === projectId);
      if (project || result.nextCursor == null) break;
      if (typeof result.nextCursor !== 'string' || result.nextCursor === cursor) throw fault(503, 'project_catalog_unavailable');
      cursor = result.nextCursor;
      if (page === 19) throw fault(503, 'project_catalog_unavailable');
    }
    if (!project) throw fault(404, 'conversation_unavailable');
    if (!Array.isArray(project.roots) || !project.roots.length) throw fault(400, 'invalid_cwd');
    roots = project.roots.map(root => root?.path);
  }

  const directory = async path => {
    if (typeof path !== 'string' || !isAbsolute(path)) throw fault(400, 'invalid_cwd');
    const canonical = await realpath(path);
    if (!(await stat(canonical)).isDirectory()) throw fault(400, 'invalid_cwd');
    return canonical;
  };
  try {
    const path = await directory(cwd ?? roots?.[0]);
    const runtimeWorkspaceRoots = roots ? [...new Set(await Promise.all(roots.map(directory)))] : [path];
    if (!runtimeWorkspaceRoots.some(root => {
      const fromRoot = relative(root, path);
      return fromRoot !== '..' && !fromRoot.startsWith('..' + sep) && !isAbsolute(fromRoot);
    })) throw fault(400, 'invalid_cwd');
    return { cwd: path, runtimeWorkspaceRoots, ...(projectId ? { projectId } : {}) };
  } catch {
    throw fault(400, 'invalid_cwd');
  }
}

const supportsEmployeeCli = engine => !engine || engine === 'dsh' || engine === 'pi';

function ownsManagedModel(engine, model) {
  return typeof model === 'string' && model.startsWith(engine === 'pi' ? 'pi:' : 'dsh-model:');
}

async function requireManagedModel(invoke, engine, model) {
  if (!ownsManagedModel(engine, model)) throw fault(400, 'creation_rejected');
  let cursor = null;
  const seen = new Set();
  for (let page = 0; page < 20; page++) {
    const result = await invoke('model/list', { cursor, limit: 100, includeHidden: false });
    if (!Array.isArray(result?.data) || result.data.length > 100 || result.unavailableEngines?.includes(engine))
      throw fault(503, 'model_catalog_unavailable');
    if (result.data.some(row => row.model === model && ownsManagedModel(engine, row.model)
      && row.agentId === engine
      && row.hidden !== true && row.policySelectable !== false)) return;
    if (result.nextCursor == null) throw fault(400, 'creation_rejected');
    if (typeof result.nextCursor !== 'string' || seen.has(result.nextCursor)) break;
    cursor = result.nextCursor;
    seen.add(cursor);
  }
  throw fault(503, 'model_catalog_unavailable');
}

function managedCreationCapabilities(initialized, engine) {
  const extensions = initialized?.capabilities?.extensions;
  const routing = extensions?.['opencraft/execution-engines'];
  const canSelectEngine = routing?.version === 1 && routing.threadStartRouting === true;
  const nativeDsh = engine === 'dsh' && extensions?.['opencraft/dsh-thread-start']?.version === 1
    && (routing === undefined || routing?.version === 1 && routing.defaultEngine === 'dsh');
  const canSelectModel = (canSelectEngine || nativeDsh) && extensions?.['opencraft/scoped-model-catalog']?.version === 1
    && (engine === 'pi'
      ? Array.isArray(routing?.providers) && routing.providers.some(provider => provider?.id === engine && provider.modelPrefix === 'pi:')
      : engine === 'dsh' && extensions?.['opencraft/dsh-thread-start']?.version === 1);
  return { canSelectEngine, nativeDsh, canSelectModel };
}

function managedThreadStart(initialized, workspace, permission, engine, model) {
  const { canSelectEngine, nativeDsh, canSelectModel } = managedCreationCapabilities(initialized, engine);
  if (model !== undefined && !canSelectModel)
    throw fault(409, 'unsupported_capability');
  if (!canSelectEngine && !nativeDsh)
    throw fault(400, 'creation_rejected');
  return { method: 'thread/start', params: {
    ...workspace, permissions: permission,
    ...(engine === 'pi' ? { runtimeWorkspaceRoots: [workspace.cwd] } : {}),
    ...(model !== undefined ? { model } : canSelectEngine ? { opencraftExecutionEngine: engine } : {}),
  } };
}

async function createManagedConversation({
  getAppHost, binding, context, assertCurrent, workspace, permission, firstInput,
  reference, rememberThread, engine, operationKey, model,
}) {
  let ref = null, allocationError;
  let firstMessageState = 'unknown';
  try {
    const result = await callConversationHost(getAppHost(), binding(''), 'create', 'thread/start', {}, context, 35_000,
      initialized => {
        assertCurrent();
        return managedThreadStart(initialized, workspace, permission, engine, model);
      }, async result => {
        const allocated = reference(result);
        if (!allocated) return null;
        try {
          await rememberThread?.(allocated);
          ref = allocated;
          assertCurrent();
        } catch (error) {
          allocationError = error;
          throw error;
        }
        return { method: 'turn/start', params: { threadId: ref.threadId, ...firstInput } };
      });
    firstMessageState = result.firstMessageState;
  } catch (error) {
    if (allocationError) throw allocationError;
    if (!ref && error.status === 403) throw fault(403, 'creation_forbidden');
    if (!ref && error.status === 401) throw error;
    if (!ref && error.status === 400) throw fault(400, 'creation_rejected');
    if (!ref && error.status === 409 && error.code === 'unsupported_capability') throw error;
  }
  return { operationKey, ref, creationState: ref ? 'created' : 'unknown', firstMessageState };
}

export function createConversationExecution(getAppHost, {serverId, hostId, engine, projectHostId = hostId, readProjects, modelCatalog = false, allocatePrivateWorkspace, authorizePrivateWorkspace, ownsThread = () => true}) {
  if (typeof hostId !== 'string' || !hostId.trim() || hostId.length > 256 || /[\x00-\x1f]/u.test(hostId)) throw new Error('Conversation execution Host required');
  const invoke = (binding, id, method, params, timeoutMs, queueDiscardOrigin) => {
    if (binding.hostId !== hostId) throw new Error('Unsupported Actor execution Host');
    const host = getAppHost(); if (!host) throw new Error('Actor Host unavailable');
    return callConversationHost(host, binding, id, method, params, undefined, timeoutMs, undefined, undefined, queueDiscardOrigin);
  };
  const binding = threadId => ({hostId, threadId});
  return {
    serverId, hostId,
    ...(!engine ? {
      async setArchived(ref, action, context) {
        if (ref.serverId !== serverId) throw fault(404, 'conversation_unavailable');
        const archived = action === 'archive';
        const method = archived ? 'thread/archive' : 'thread/unarchive';
        const result = await callConversationHost(getAppHost(), binding(ref.threadId), action, method, {}, context, 35_000, initialized => {
          context.resourceOwner?.assertCurrent();
          const lifecycle = parseThreadLifecycleCapability(initialized?.capabilities?.extensions?.[OPENCRAFT_THREAD_LIFECYCLE_EXTENSION]);
          if (lifecycle?.archive !== true) throw fault(409, 'unsupported_capability');
          return { method, params: {} };
        }).catch(error => {
          if (typeof error.code === 'string' && [401, 403, 404, 409, 503].includes(error.status)) throw error;
          throw fault(503, 'archive_outcome_unknown');
        });
        if (archived ? (!result || typeof result !== 'object' || Array.isArray(result) || Object.keys(result).length)
          : result?.thread?.id !== ref.threadId)
          throw fault(503, 'archive_outcome_unknown');
        return { ref, archived };
      },
    } : {}),
    async metadata(ref) {
      if (ref.serverId !== serverId) throw Object.assign(new Error('Unknown conversation server'), {status:404,code:'conversation_unavailable'});
      const { thread } = await invoke(binding(ref.threadId), 'metadata', 'thread/read', { includeTurns: false });
      if (thread?.id !== ref.threadId) throw Object.assign(new Error('Conversation unavailable'), {status:404,code:'conversation_unavailable'});
      let recovery = null;
      if (!engine) {
        try { recovery = parseTurnRecoveryNotice((await invoke(binding(ref.threadId), 'metadata-recovery', 'opencraft/turn-recovery/read', {}, 1000)).recovery); }
        catch { /* Missing or unavailable recovery metadata does not invalidate native thread metadata. */ }
      }
      return projectConversationMetadata(serverId, thread, false, recovery);
    },
    currentTurn(ref) {
      if (ref.serverId !== serverId) throw fault(404, 'conversation_unavailable');
      return readConversationCurrentTurn(getAppHost(), binding(ref.threadId));
    },
    async activeThreadPage(_serverId, position, limit, includeTitle) {
      const cursor = position?.startsWith('n:') ? position.slice(2) : null;
      const offset = position?.startsWith('f:') ? Number(position.slice(2)) : 0;
      const result = await invoke(binding(''), 'active-thread-list', 'thread/list', {
        cursor, limit, archived: false, useStateDbOnly: true, sortKey: 'updated_at', sortDirection: 'desc',
      }, 10_000).catch(() => { throw fault(503, 'thread_catalog_unavailable'); });
      const next = result?.nextCursor;
      // A partial mixed-Host page cannot establish the end of enumeration.
      if (!Array.isArray(result?.data) || (cursor !== null && result.data.length > limit) || threadDirectoryIncomplete(result)
        || (result.unavailableEngines !== undefined && (!Array.isArray(result.unavailableEngines) || result.unavailableEngines.length > 0))
        || (next !== null && (typeof next !== 'string' || !next || Buffer.byteLength(next) > 2048 || next === cursor)))
        throw fault(503, 'thread_catalog_unavailable');
      // The Host may add committed but not yet indexed creations to its first
      // page. Page those rows before advancing to the native continuation.
      const following = offset + limit < result.data.length ? 'f:' + (offset + limit) : next === null ? null : 'n:' + next;
      const conversations = result.data.slice(offset, offset + limit).flatMap(thread => {
        if (typeof thread?.id !== 'string' || !thread.id.trim() || thread.id.length > 256 || /[\x00-\x20\x7f]/u.test(thread.id))
          throw fault(503, 'thread_catalog_unavailable');
        if (thread.archived === true || thread.ephemeral === true || !ownsThread(thread.id)) return [];
        return [{ ref: { serverId, threadId: thread.id }, updatedAt: Number.isFinite(thread.updatedAt) ? thread.updatedAt : null,
          cwd: typeof thread.cwd === 'string' ? thread.cwd : null,
          ...(includeTitle && typeof thread.name === 'string' ? { title: thread.name } : {}) }];
      });
      return { conversations, nextCursor: following };
    },
    async discoverMetadata(options) {
      const result = await invoke(binding(''), 'catalog-metadata', 'thread/list', {
        limit:options.limit ?? 30, archived:false, useStateDbOnly:true, cursor:options.cursor ?? null,
        ...(options.projectId === undefined ? {} : { projectId: options.projectId }), ...(options.cwd === undefined ? {} : { cwd: normalize(options.cwd) }),
      });
      return { conversations: result.data.map(thread => projectConversationMetadata(serverId, thread, options.includeTitle)), nextCursor:result.nextCursor ?? null };
    },
    async discover(search, cursor, suggestions) {
      const result = await invoke(binding(''), 'catalog', 'thread/list', {limit:suggestions?.limit ?? 30, searchTerm:search.trim() || null, archived:false, cursor,
        ...(suggestions ? {useStateDbOnly:true, sortKey:'updated_at', sortDirection:'desc'} : {})});
      const rows = suggestions ? result.data.slice(0,suggestions.limit) : result.data;
      return {conversations:rows.map(t=>({ref:{serverId,threadId:t.id},title:String(t.name || t.preview || t.id).slice(0,240),
        ...(suggestions ? {cwd:typeof t.cwd==='string'?t.cwd.slice(0,1024):null,updatedAt:t.updatedAt} : {})})),nextCursor:suggestions ? null : result.nextCursor ?? null};
    },
    async projects(requestedServer, cursor, context) {
      if (requestedServer !== serverId || engine) throw fault(409, 'unsupported_capability');
      return readConversationProjectPage((method, params) =>
        readProjects ? readProjects(params) :
        callConversationHost(getAppHost(), { hostId: projectHostId, threadId: '' }, 'project-discovery', method, params, context, 10_000)
          .catch(error => { if (error.code === -32601) throw fault(409, 'unsupported_capability'); throw error; }),
        serverId, cursor);
    },
    ...(modelCatalog && !engine ? {
      async models(requestedServer, cursor, context) {
        if (requestedServer !== serverId) throw fault(409, 'unsupported_capability');
        return readConversationModelPage((method, params) =>
          callConversationHost(getAppHost(), binding(''), 'model-discovery', method, params, context, 10_000), serverId, cursor);
      },
      async options(ref, context) {
        if (ref.serverId !== serverId) throw fault(409, 'unsupported_capability');
        const deadline = performance.now() + 11_000;
        return readConversationOptions((method, params) => {
          const left = Math.ceil(deadline - performance.now());
          if (left <= 0) throw fault(503, 'discovery_unavailable');
          context.resourceOwner.assertCurrent();
          return callConversationHost(getAppHost(), binding(method === 'thread/read' ? ref.threadId : ''),
            'execution-options', method, params, context, left);
        }, ref);
      },
    } : {}),
    async prepareScheduledCreation(target, context) {
      if (engine) throw fault(409, 'unsupported_capability');
      const invoke = (host, method, params) =>
        callConversationHost(getAppHost(), { hostId: host, threadId: '' }, 'automation-prepare-creation', method, params, context, 5_000);
      if (target.workspace === 'empty' && !allocatePrivateWorkspace) throw fault(409, 'unsupported_capability');
      const workspace = target.workspace === 'empty' ? { workspace: 'empty' }
        : await prepareCreation(params => readProjects ? readProjects(params) : invoke(projectHostId, 'project/list', params), target);
      if (target.workspace !== 'empty' && authorizePrivateWorkspace) {
        try { await authorizePrivateWorkspace(workspace); }
        catch { throw fault(400, 'invalid_cwd'); }
      }
      const mode = target.initialPermissionMode ?? 'read-only';
      const { permissionModes } = await readConversationPermissionModes((method, params) => invoke(hostId, method, params), workspace.cwd);
      const profile = permissionModes?.find(item => item.mode === mode);
      if (profile?.allowed !== true) throw fault(403, 'automation_permissions_changed');
      return { ...workspace, permissions: profile.nativeProfileId, approvalPolicy: profile.approvalPolicy };
    },
    async allocateScheduledConversation(settings, context, authorize, runKey) {
      if (engine) throw fault(409, 'unsupported_capability');
      const { workspace, ...declared } = settings;
      let params = declared, managedCodexWorkspace;
      if (workspace === 'empty') {
        if (!allocatePrivateWorkspace || typeof runKey !== 'string' || !runKey || settings.cwd != null || settings.projectId != null)
          throw fault(409, 'unsupported_capability');
        await authorize();
        context.resourceOwner.assertCurrent();
        const cwd = await allocatePrivateWorkspace(JSON.stringify(['scheduled', serverId, context.actorContext.actorId, runKey]));
        context.resourceOwner.assertCurrent();
        const { permissionModes } = await readConversationPermissionModes((method, value) =>
          callConversationHost(getAppHost(), binding(''), 'automation-check-workspace', method, value, context, 5000), cwd);
        if (!permissionModes?.some(mode => mode.allowed && mode.nativeProfileId === settings.permissions &&
          mode.approvalPolicy === settings.approvalPolicy)) throw fault(403, 'automation_permissions_changed');
        params = { ...declared, cwd, runtimeWorkspaceRoots: [cwd] };
        managedCodexWorkspace = cwd;
      }
      const submission = managedCodexWorkspace ? { ...context, managedCodexWorkspace }
        : typeof params.projectId === 'string' ? { ...context, serverProjectId: params.projectId } : context;
      const result = await callConversationHost(getAppHost(), binding(''), 'automation-create', 'thread/start', params, submission,
        35_000, async () => {
          await authorize();
          return { method: 'thread/start', params };
        });
      const thread = result?.thread;
      if (typeof thread?.id === 'string' && thread.id && thread.ephemeral !== true && ownsThread(thread.id))
        return { serverId, threadId: thread.id };
      return null;
    },
    async create(target, content, operationKey, context, rememberThread) {
      if (target.serverId !== serverId || !supportsEmployeeCli(engine)) throw fault(409, 'unsupported_capability');
      if (engine === 'pi' && target.initialPermissionMode !== 'full') throw fault(400, 'creation_rejected');
      const assertCurrent = () => context.resourceOwner.assertCurrent();
      const scoped = (hostId, threadId, control, method, params, timeoutMs) =>
        callConversationHost(getAppHost(), { hostId, threadId }, control, method, params, context, timeoutMs);
      const workspace = await prepareCreation(params => readProjects ? readProjects(params) : scoped(projectHostId, '', 'create-project', 'project/list', params, 5_000), target);
      assertCurrent();
      const permission = permissionModeProfileId(target.initialPermissionMode ?? 'read-only');
      const firstInput = { clientUserMessageId: 'input:' + randomUUID(), input: [{ type: 'text', text: content }] };
      const reference = result => {
        const thread = result?.thread;
        if (typeof thread?.id === 'string' && thread.id && thread.ephemeral !== true && ownsThread(thread.id))
          return { serverId, threadId: thread.id };
      };
      let ref;
      if (engine) {
        if (target.model !== undefined) {
          await requireManagedModel((method, params) => scoped(hostId, '', 'managed-model', method, params, 5000), engine, target.model);
          assertCurrent();
        }
        return createManagedConversation({
          getAppHost, binding, context, assertCurrent, workspace, permission, firstInput,
          reference, rememberThread, engine, operationKey, model: target.model,
        });
      }
      try {
        const result = await scoped(hostId, '', 'create', 'thread/start', { ...workspace, permissions: permission, ...(target.model ? { model: target.model } : {}) });
        ref = reference(result);
      } catch (error) {
        if (error.status === 400) throw fault(400, error.code === 'model_catalog_unavailable' ? error.code : 'creation_rejected');
        if (error.status === 403) throw fault(403, 'creation_forbidden');
      }
      if (!ref) return { operationKey, ref: null, creationState: 'unknown', firstMessageState: 'unknown' };
      await rememberThread?.(ref);
      let firstMessageState = 'unknown';
      assertCurrent();
      try {
        const result = await scoped(hostId, ref.threadId, 'create-first-message', 'turn/start', firstInput);
        if (typeof result?.turn?.id === 'string' && result.turn.id) firstMessageState = 'submitted';
      } catch (error) {
        if ([400, 401, 403, 404].includes(error.status)) firstMessageState = 'rejected';
      }
      return { operationKey, ref, creationState: 'created', firstMessageState };
    },
    async readTail(ref, limit) {
      if (ref.serverId !== serverId || !supportsEmployeeCli(engine)) throw fault(409, 'unsupported_capability');
      const deadline = performance.now() + 10_000;
      return readConversationTail((method, params) => {
        const left = Math.ceil(deadline - performance.now());
        if (left <= 0) throw fault(503, 'history_unavailable');
        return invoke(binding(ref.threadId), 'history-tail', method,
          engine && method === 'thread/items/list' ? { ...params, itemsView: 'text' } : params, left);
      }, ref, limit);
    },
    async read(ref, cursor) {
      if(ref.serverId !== serverId) throw new Error('Unknown conversation server');
      const result = await invoke(binding(ref.threadId), 'history', 'thread/read', {includeTurns:true});
      const thread = result.thread;
      if(thread?.id !== ref.threadId) throw new Error('Conversation is unavailable');
      const entries=[];
      for(const turn of thread.turns ?? []) for(const item of turn.items ?? []) {
        if(!['userMessage','agentMessage'].includes(item.type)) continue;
        const content=item.type==='agentMessage' ? item.text : (item.content ?? []).filter(p=>p.type==='text').map(p=>p.text).join('\n');
        if(typeof content !== 'string') continue;
        // A bounded page also handles one very long native message without losing its tail.
        const chunks=Array.from(content); for(let offset=0;offset<chunks.length;offset+=2000)
          entries.push({turnId:turn.id,itemId:item.id,role:item.type==='userMessage'?'user':'assistant',offset,text:chunks.slice(offset,offset+2000).join('')});
      }
      const watermark=createHash('sha256').update(JSON.stringify(entries)).digest('hex');
      let offset=0;
      if(cursor) {const c=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8')); if(c.watermark!==watermark || !Number.isSafeInteger(c.offset) || c.offset<0 || c.offset>entries.length) throw new Error('History changed; read again without cursor');offset=c.offset;}
      const page=[]; let bytes=0;
      while(offset<entries.length && page.length<30) {const entry=entries[offset], size=Buffer.byteLength(JSON.stringify(entry));if(bytes+size>24000 && page.length) break;page.push(entry);bytes+=size;offset++;}
      return {entries:page,watermark,latestTurnId:thread.turns?.at(-1)?.id ?? null,truncated:offset<entries.length,nextCursor:offset<entries.length?Buffer.from(JSON.stringify({watermark,offset})).toString('base64url'):null};
    },
    async readBounded(ref, cursor) {
      if(ref.serverId !== serverId) throw new Error('Unknown conversation server');
      return readConversationPage((method, params) => invoke(binding(ref.threadId), 'history', method,
        engine && method === 'thread/items/list' ? { ...params, itemsView: 'text' } : params), ref, cursor);
    },
    async validate(binding) {
      const result = await invoke(binding, 'binding-validation', 'thread/read', { includeTurns: false });
      if (result?.thread?.id !== binding.threadId || result.thread.ephemeral === true) throw new Error('Durable Thread required');
    },
    async receipt(binding, id, options) { return (await invoke(binding, id, 'thread/queue/collaborationReceipt', options?.includeCompletion ? {includeCompletion:true} : {})).receipt; },
    async add(binding, id, input) {
      const result = await invoke(binding, id, 'thread/queue/add', { clientUserMessageId: `actor-input:${id}`, input: [{ type: 'text', text: input }] });
      return { id: result.queuedSubmission.id, state: 'queued', targetTurnId: null };
    },
    async steer(binding, id, queueId, expectedTurnId) {
      const result = await invoke(binding, id, 'thread/queue/steer', { queuedSubmissionId: queueId, expectedTurnId });
      if (result?.turnId !== expectedTurnId) throw Error('Steer acknowledgment did not confirm the expected turn');
    },
    async cancel(binding, id, queueId, origin) { return (await invoke(binding, id, 'thread/queue/delete', { queuedSubmissionId: queueId }, undefined, origin)).deleted === true; },
  };
}

/** Full conversation identity selects the native engine. Actor run bindings and
 * delegation stay on the default Codex authority until explicitly extended. */
export function createRoutedConversationExecution(getAppHost, { machineId, engines, getInputs, connectedAgentsOwner, agentHostId = 'opencraft-server', readProjects, modelCatalog = false, allocatePrivateWorkspace, authorizePrivateWorkspace }) {
  const agentEngine = threadId => threadId.startsWith('dsh_acp_') ? 'dsh-acp' : threadId.startsWith('pi_') ? 'pi'
    : threadId.startsWith('claude_') ? 'claude-code' : threadId.startsWith('acp_') ? 'acp' : 'dsh';
  const descriptors = [{ serverId: `server:${machineId}:codex`, hostId: 'local-codex', projectHostId: agentHostId, readProjects, modelCatalog, allocatePrivateWorkspace, authorizePrivateWorkspace, label:'Codex' },
    ...engines.map(engine => ({ serverId: `server:${machineId}:${engine}`, hostId: agentHostId, engine, label:engine==='pi'?'Pi':'DSH' }))];
  const ports = new Map(descriptors.map(server => [server.serverId, createConversationExecution(getAppHost, {
    ...server, ownsThread: threadId => serverForHost(server.hostId, threadId) === server.serverId,
  })]));
  const primary = ports.get(descriptors[0].serverId);
  const reject = () => { throw Object.assign(new Error('Unsupported conversation execution'), {code:-32602}); };
  const serverForHost = (hostId, threadId) => {
    if (hostId === 'local-codex') return descriptors[0].serverId;
    if (hostId !== agentHostId) throw new ConversationServerUnavailable();
    const requested = agentEngine(threadId);
    const connected = /^(?:codex_|cursor_|codebuddy_|claude_|pi_)/u.test(threadId);
    const owner = engines.includes(requested) ? requested : connected ? connectedAgentsOwner : undefined;
    const route = descriptors.find(server => server.engine === (owner ?? requested));
    if (!route) throw new ConversationServerUnavailable();
    return route.serverId;
  };
  const select = binding => {
    const serverId = binding.serverId ?? primary.serverId, port = ports.get(serverId);
    if (!port || binding.hostId !== port.hostId || serverForHost(port.hostId, binding.threadId) !== serverId) return reject();
    return {port, engine: descriptors.find(server=>server.serverId===serverId).engine};
  };
  const native = async (binding,id,operation,input,canAdmit,permissionSnapshot) => {
    const {port,engine} = select(binding);
    if (!engine) return port[operation](binding,id,input,canAdmit);
    if (operation === 'add' && binding.mode === 'steer') return reject();
    const inputs = await getInputs(engine);
    if (!inputs) throw new Error('Native Host input unavailable');
    const inputId = `actor-input:${id}`;
    const receipt = operation === 'receipt' ? await inputs.receipt(binding.threadId, inputId, input?.includeCompletion)
      : await inputs.submit(binding.threadId, inputId, input, canAdmit ?? (()=>false), permissionSnapshot);
    if (!receipt) return null;
    return { id: inputId, state: receipt.state, targetTurnId: receipt.turnId,
      ...(receipt.state === 'discarded' && receipt.reason === 'steer_unavailable' ? { reason: receipt.reason } : {}),
      ...(receipt.completion ? { completion: { version: 1, turnId: receipt.turnId, status: receipt.completion, text: '' } } : {}) };
  };
  return { ...primary, servers:descriptors, owns:serverId=>ports.has(serverId), serverForHost,
    async selectableManagedModels(context) {
      const managed = descriptors.filter(server => server.engine && supportsEmployeeCli(server.engine));
      if (!managed.length) return new Set();
      const initialized = await callConversationHost(getAppHost(), { hostId: agentHostId, threadId: '' },
        'model-creation-capabilities', 'initialize', {}, context, 5_000).catch(() => undefined);
      return new Set(managed.filter(server => managedCreationCapabilities(initialized, server.engine).canSelectModel)
        .map(server => server.serverId));
    },
    directory: () => ({instanceId:machineId, servers:descriptors.map(server => ({serverId:server.serverId,label:server.label,
      engine:server.engine ?? 'codex', connectionState: ['recovering','unavailable'].includes(getAppHost()?.hostExecutionState?.(server.hostId))
        ? 'unavailable' : getAppHost()?.hostState(server.hostId) === 'open' ? 'ready' : 'unknown',
      capabilities:{metadata:true,read:supportsEmployeeCli(server.engine),boundedRead:supportsEmployeeCli(server.engine),
        tailRead:supportsEmployeeCli(server.engine),create:supportsEmployeeCli(server.engine),createModel:supportsEmployeeCli(server.engine),initialPermissionMode:supportsEmployeeCli(server.engine),
        projectDiscovery:!server.engine,modelDiscovery:!server.engine && modelCatalog,executionOptions:!server.engine && modelCatalog,
        archive:!server.engine,unarchive:!server.engine,queue:true,steer:!server.engine,discoverFilters:!server.engine}}))}),
    prepareScheduledCreation(target, ...args) {
      if (target.serverId !== primary.serverId) throw fault(409, 'unsupported_capability');
      return primary.prepareScheduledCreation(target, ...args);
    },
    allocateScheduledConversation(serverId, ...args) {
      if (serverId !== primary.serverId) throw fault(409, 'unsupported_capability');
      return primary.allocateScheduledConversation(...args);
    },
    create(target, ...args) {
      const port = ports.get(target.serverId);
      if (!port) throw fault(409, 'unsupported_capability');
      return port.create(target, ...args);
    },
    async setArchived(ref, action, context) {
      const port = ports.get(ref.serverId);
      if (!port?.setArchived) throw fault(409, 'unsupported_capability');
      return port.setArchived(ref, action, context);
    },
    activeThreadPage(serverId, cursor, limit, includeTitle) {
      const port = ports.get(serverId);
      if (!port) throw fault(404, 'conversation_unavailable');
      return port.activeThreadPage(serverId, cursor, limit, includeTitle);
    },
    async nativeAutomationPolicy(ref, legacyPermission) {
      const { engine } = select({ ...ref, hostId: ports.get(ref.serverId)?.hostId ?? reject() });
      if (engine !== 'pi' && engine !== 'dsh') return undefined;
      const policy = await (await getInputs(engine))?.policy?.(ref.threadId, engine === 'dsh' ? legacyPermission : undefined);
      return typeof policy?.profile === 'string' && policy.profile && /^[a-f0-9]{64}$/u.test(policy.snapshot) ? policy : undefined;
    },
    currentTurn(ref) { const hostId = ports.get(ref.serverId)?.hostId ?? reject(); return select({...ref,hostId}).port.currentTurn(ref); },
    metadata(ref) { const hostId = ports.get(ref.serverId)?.hostId ?? reject(); return select({...ref,hostId}).port.metadata(ref); },
    async discoverMetadata(options) {
      const port = ports.get(options.serverId); if (!port) return reject();
      if (descriptors.find(row => row.serverId === options.serverId)?.engine && (options.projectId !== undefined || options.cwd !== undefined))
        throw Object.assign(new Error('unsupported_capability'), {status:409,code:'unsupported_capability'});
      const result = await port.discoverMetadata(options);
      return {...result,conversations:result.conversations.filter(row => serverForHost(port.hostId,row.ref.threadId) === options.serverId)};
    },
    serverForThread: threadId => /^(?:pi_|dsh_acp_|claude_|acp_|codex_|cursor_|codebuddy_)/u.test(threadId) ? serverForHost(agentHostId, threadId) : primary.serverId,
    hostForServer: serverId => ports.get(serverId)?.hostId ?? reject(),
    async discover(search,cursor,suggestions) {
      if (suggestions) {
        // A composer browses one execution namespace, never every engine/Host.
        const server = suggestions.sourceThreadId ? this.serverForThread(suggestions.sourceThreadId) : primary.serverId;
        const port = ports.get(server); if (!port) return reject();
        const result = await port.discover(search,null,suggestions);
        return {...result,conversations:result.conversations.filter(row=>serverForHost(port.hostId,row.ref.threadId)===server)};
      }
      const positions = cursor ? JSON.parse(Buffer.from(cursor,'base64url').toString()) : { codex:null, agent:engines.length ? null : false };
      if (!positions || typeof positions !== 'object' || Array.isArray(positions)
        || Object.keys(positions).some(key=>!['codex','agent'].includes(key))
        || !['codex','agent'].every(key=>positions[key]===null || positions[key]===false || typeof positions[key]==='string')
        || !engines.length && positions.agent!==false) throw new Error('Invalid conversation cursor');
      // Both catalogs contribute to the first page; Pi/DSH must not be hidden
      // behind every page of a large Codex history.
      const [codex,agent] = await Promise.all([
        positions.codex===false ? null : primary.discover(search,positions.codex),
        positions.agent===false ? null : callConversationHost(getAppHost(),{hostId:agentHostId,threadId:''},'catalog','thread/list',
          {limit:30,searchTerm:search.trim()||null,archived:false,cursor:positions.agent}),
      ]);
      const conversations = [...(codex?.conversations ?? []), ...(agent?.data ?? []).map(thread=>({
        ref:{serverId:serverForHost(agentHostId,thread.id),threadId:thread.id},title:thread.name||thread.preview||thread.id,
      }))];
      const following={codex:codex?.nextCursor ?? false,agent:agent?.nextCursor ?? false};
      return {conversations,nextCursor:Object.values(following).some(value=>value!==false)?Buffer.from(JSON.stringify(following)).toString('base64url'):null};
    },
    read(ref,cursor) { const hostId=ports.get(ref.serverId)?.hostId ?? reject(); return select({...ref,hostId}).port.read(ref,cursor); },
    readBounded(ref,cursor) {
      const hostId=ports.get(ref.serverId)?.hostId ?? reject(), selected=select({...ref,hostId});
      if(!supportsEmployeeCli(selected.engine)) throw fault(409, 'unsupported_capability');
      return selected.port.readBounded(ref,cursor);
    },
    readTail(ref,limit) {
      const hostId = ports.get(ref.serverId)?.hostId ?? reject();
      return select({...ref,hostId}).port.readTail(ref,limit);
    },
    validate(binding) { return select(binding).port.validate(binding); },
    receipt:(binding,id,options)=>native(binding,id,'receipt',options),
    add:(binding,id,input,canAdmit,permissionSnapshot)=>native(binding,id,'add',input,canAdmit,permissionSnapshot),
    steer(binding,...args) { const {port,engine}=select(binding); if(engine) return reject(); return port.steer(binding,...args); },
    cancel(binding,...args) { const {port,engine}=select(binding); return engine?Promise.resolve(false):port.cancel(binding,...args); },
  };
}

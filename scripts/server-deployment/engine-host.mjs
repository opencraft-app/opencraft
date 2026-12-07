import {humanGitRuntimeDirectory} from '../../apps/headless-server/src/human-git-execution.ts';
import {createRemoteHumanGitExecution} from '../../apps/headless-server/src/remote-human-git-execution.ts';
import {observeNativeExecutionProcess} from '../../apps/opencraft-daemon/src/native-execution-origin.ts';
import { createHostFileSystem } from '../../apps/headless-server/src/host-filesystem.ts';
import { LocalAttachmentStagingService } from '@opencraft/local-agent-host/attachments/local-staging';
import { ModelPolicyStore } from '@opencraft/model-usage-policy';
import { ExecutionEnvironmentRuntime } from "@opencraft/execution-environment";
import { createRemoteEnvironmentLaunch } from '@opencraft/execution-environment/remote-environment-launch';
import { openExecutionAdmission } from '@opencraft/execution-environment/execution-admission';
import { existsSync as existsSyncEntry, realpathSync as realpathSyncEntry } from 'node:fs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { acquireLock, bootIdentity } from '../full-upgrade/durable.mjs';
import { inspectOwnerCgroup } from './owner-cgroup.mjs';
import { PiRemoteInputs } from './pi-remote-inputs.mjs';
import { PiOwnerHandoff } from './pi-owner-handoff.mjs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, join } from 'node:path';
import { acquireOwnerLock } from '@opencraft/sqlite-node/writer-lock';
import { startEngineHost } from '../../apps/local-agent-host/src/engine-host.ts';
import { RemoteEngineProvider } from '../../apps/local-agent-host/src/remote-engine-provider.ts';
import { attachEngineHost } from '../../apps/headless-server/src/server-deployment/engine-host-client.mjs';
import { handleHostInput } from '../../apps/local-agent-host/src/host-input-http.ts';
import { createPiModelConfiguration } from '../../apps/local-agent-host/src/model-config/pi-adapter.ts';
import { ModelConfigurationRepository } from '../../apps/local-agent-host/src/model-config/repository.ts';
import { engineModelCredentials } from '../../apps/local-agent-host/src/model-config/engine-credentials.ts';
import { fileStateDocumentStore } from '@opencraft/document-storage/state-file';
import { PiEngine, piHandoffReconciliation } from '../../plugins/pi-engine/src/index.ts';
import { BridgeEngineProvider } from '../../apps/local-agent-host/src/bridge-engine-provider.ts';
import { RemoteSessionCapabilities } from '../../packages/session-capabilities/src/remote.ts';
import { readDaemonMachineIdentity } from '../../apps/opencraft-daemon/src/machine-identity.ts';
import { attachDshHost, readPrivateJson } from '../../apps/headless-server/src/server-deployment/dsh-host-client.mjs';
import { pinPublishedEnvironmentIssuer } from './environment-issuer.mjs';

/** Owns Pi execution independently of a versioned gateway. DSH remains in its
 * existing pinned Host; this process only attaches to it. */
export async function startIndependentEngineHost(options) {
  const { descriptorPath, dataDirectory, dshDescriptorPath, runtimeDirectory, socketPath } = options;
  // socketPath: one private Unix socket for websocket and control (a workspace endpoint);
  // otherwise loopback TCP with a separate control port.
  if (socketPath !== undefined && (typeof socketPath !== 'string' || !isAbsolute(socketPath)))
    throw new Error('Engine Host socket must be an absolute path');
  if (
    ![descriptorPath, dataDirectory, runtimeDirectory].every((value) => typeof value === 'string' && isAbsolute(value))
  )
    throw new Error('Engine Host requires absolute descriptor, data and runtime paths');
  const engines = options.engines ?? ['dsh', 'pi'],
    defaultEngine = options.defaultEngine ?? engines[0];
  if (
    !engines.includes('pi') ||
    engines.some((engine) => !['dsh', 'pi', 'dsh-acp', 'acp', 'claude-code'].includes(engine)) ||
    new Set(engines).size !== engines.length ||
    !engines.includes(defaultEngine)
  )
    throw new Error('Invalid independent engine selection');
  if (engines.includes('dsh') && !isAbsolute(dshDescriptorPath ?? ''))
    throw new Error('Independent DSH descriptor required');
  // Missing mode is historical configuration compatibility. New installations
  // explicitly select Assets; legacy products retain their existing ENV owner.
  const executionContext=options.executionContext??'legacy';
  if(!['assets','legacy'].includes(executionContext))throw Error('Invalid execution context');
  // Opaque ENV delivery: the issuer key is pinned by this process's own trusted
  // configuration, never by the Gateway. It needs the Assets execution attachment.
  const gitWorkerFile=options.gitWorkerFile??fileURLToPath(new URL('../runtime/personal-git-worker.mjs',import.meta.url));
  const environmentIssuer=options.environmentIssuer;
  const admissionWorkerFile=options.admissionWorkerFile??join(dirname(gitWorkerFile),'execution-admission-worker.mjs');
  if(environmentIssuer!==undefined&&(executionContext!=='assets'||typeof environmentIssuer!=='string'
    ||!/^[A-Za-z0-9_-]{1,256}$/u.test(environmentIssuer)||typeof admissionWorkerFile!=='string'||!isAbsolute(admissionWorkerFile)))
    throw Error('Environment delivery requires the native execution attachment');
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  // Acquired before loading catalogs, schedules or sessions. Never share the Pi writer.
  const releaseKernel = await acquireLock(join(dataDirectory, 'pi-writer.lock')).catch(error => { throw new Error('Pi writer already being held or unavailable', { cause: error }); });
  let release;
  // The same Pi owner lock an in-process Headless Pi engine takes on this data directory.
  try { release = await acquireOwnerLock(join(dataDirectory, 'pi-owner.lock')); }
  catch (error) { await releaseKernel(); throw error; }
  const runtime = { entrySha256: createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex'), node: process.version, nodeAbi: process.versions.modules, sourceRevision:process.env.OPENCRAFT_OBSERVE_SOURCE_REVISION ?? null, buildId:process.env.OPENCRAFT_OBSERVE_BUILD_ID ?? null, configSha256:createHash('sha256').update(JSON.stringify(options)).digest('hex') };
  const bootId = await bootIdentity();
  const handoff = new PiOwnerHandoff(dataDirectory, runtime, inspectOwnerCgroup, { credentialsExternal: !!process.env.OPENCRAFT_PROXY_CALLER_FILE });
  let host, pi, server, closed, executionEnvironment, executionGit, executionAdmission, executionLaunch;
  const artifactFiles=options.fileSystemOwner?createHostFileSystem(options.fileSystemOwner):null;
  const artifactInputs=new LocalAttachmentStagingService(join(dataDirectory,"agent","attachments"),join(dataDirectory,"artifacts"));
  const temporary = `${descriptorPath}.${randomUUID()}.tmp`,
    token = randomUUID();
  try {
    await Promise.all(['pi','projects','models'].map(name => mkdir(join(dataDirectory,name), { recursive:true, mode:0o700 })));
    new ModelPolicyStore(join(dataDirectory, "model-usage-policy.sqlite")).close();
    await handoff.load();
    // Proxy mode (OPENCRAFT_PROXY_CALLER_FILE): Pi gets the account Core port, never a SecretStore over credentials.json.
    const modelCredentials = await engineModelCredentials(join(dataDirectory, 'models'));
    const machine = await readDaemonMachineIdentity(dataDirectory, options.machineName);
    const scope = `server:${machine.machineId}:pi`;
    const capabilities = new RemoteSessionCapabilities(dataDirectory, scope);
    const releaseSmoke = process.env.OPENCRAFT_RELEASE_SMOKE_MANAGED === "1";
    if (releaseSmoke && modelCredentials.caller?.caller !== "caller:pi")
      throw Error("Release smoke model requires the Pi proxy caller");
    if(executionContext==='assets')executionGit=createRemoteHumanGitExecution({
      directory:dataDirectory,runtimeDirectory:humanGitRuntimeDirectory(join(dataDirectory,'git-runtime'),'pi'),
      workerFile:gitWorkerFile,
      capabilities,inspect:async grant=>{
        if(!pi?.ownsThread(grant.scope.threadId))return false;
        return (await observeNativeExecutionProcess(process.pid)).incarnation===grant.native.incarnation;
      },
    });
    else executionEnvironment=await ExecutionEnvironmentRuntime.open(dataDirectory,{create:true});
    // This process owns the receiver key; the Gateway relays only a capsule. The
    // expected context is this owner's durable admission, read in a Worker, and
    // must name a Pi Thread of this live process.
    if(environmentIssuer!==undefined) {
      executionAdmission=openExecutionAdmission({workerFile:admissionWorkerFile,directory:dataDirectory});
      executionLaunch=createRemoteEnvironmentLaunch({purpose:'pi',instance:scope,issuer:environmentIssuer,capabilities,
        admission:async input=>{
          const owned=await executionAdmission.resolve(input);
          if(owned&&(!pi?.ownsThread(owned.scope.threadId)
            ||(await observeNativeExecutionProcess(process.pid)).incarnation!==owned.native.incarnation))
            throw Error('environment_launch_unavailable');
          return owned;
        },
      });
    }
    const retireExecution=async()=>{executionLaunch?.close();await executionAdmission?.close();await executionGit?.close();};
    const legacyConversationSchedules = options.cloudflareWorkspace === true ? undefined : false;
    pi = new PiEngine({
      legacyConversationSchedules,
      prepareAttachmentInput:(threadId,input)=>artifactInputs.prepareInput(input,threadId,artifactFiles?(artifact,owner,signal)=>artifactFiles.prepareArtifact(artifact,owner,signal):undefined),
      ...(await createPiModelConfiguration(new ModelConfigurationRepository(fileStateDocumentStore(join(dataDirectory, 'models'))), modelCredentials.credentials, fileStateDocumentStore(join(dataDirectory, 'pi')), modelCredentials.caller)),
      modelPolicyPath: join(dataDirectory, "model-usage-policy.sqlite"),
      executionEnvironment, executionGit, ...(executionLaunch ? { executionLaunch } : {}), admission: handoff, dataDirectory, directory: join(dataDirectory, 'pi'),
      attachmentDirectory: join(dataDirectory, 'agent', 'attachments'),
      cwd: runtimeDirectory,
      sessionCapabilities: capabilities,
      ...(releaseSmoke ? { releaseSmokeModelFetch: (threadId, inputId, send) =>
        capabilities.modelFetch(threadId, inputId, modelCredentials.caller.baseUrl, send) } : {}),
    });
    pi.setOrchestration({ tools: [],
      call: (threadId, turnId, callId, name, args, signal, inputId) => capabilities.orchestration(threadId, {
        turnId, callId, name, arguments: args, incarnation: pi.orchestrationIncarnation, ...(inputId ? { inputId } : {}),
      }, signal),
    });
    const bridge = (id, label, prefix, modelPrefix) => {
      const row = options.bridge?.[id];
      if (row === undefined) return undefined;
      if (!row || typeof row !== 'object' || Array.isArray(row)
        || !['url','token','serverId','inboxPath'].every(key => typeof row[key] === 'string'))
        throw new Error(`Invalid ${id} agent bridge configuration`);
      return new BridgeEngineProvider({
        id, label, engine: id === 'dsh-acp' ? 'dsh-acp' : 'pi',
        threadPrefix: row.threadPrefix ?? prefix, modelPrefix: row.modelPrefix ?? modelPrefix,
        defaultCwd: row.defaultCwd ?? runtimeDirectory,
        ...(typeof row.defaultModel === 'string' ? { defaultModel: row.defaultModel } : {}),
        ...(Array.isArray(row.models) ? { models: row.models } : {}),
        ...(typeof row.generation === 'string' ? { generation: row.generation } : {}),
        gateway: { url: row.url, token: row.token, serverId: row.serverId, inboxPath: row.inboxPath },
      });
    };
    const piBridge = bridge('pi-bridge', 'Pi', 'pi_bridge_', 'pi-bridge:');
    const dshBridge = bridge('dsh-acp', 'DSH', 'dsh_acp_', 'dsh-acp:');
    const remoteInputs = new Map(), remoteOrigins = new Map();
    const remotes = [];
    for (const id of engines.filter(id => !['pi', 'dsh'].includes(id) && !(id === 'dsh-acp' && dshBridge))) {
      const remote = options.remoteEngines?.find(remote => remote.id === id);
      if (!isAbsolute(remote?.descriptorPath ?? '') || !isAbsolute(remote?.dataDirectory ?? '')) throw new Error('Independent ACP descriptor and data directory required');
      const attachment = await attachEngineHost(remote.descriptorPath, remote.dataDirectory, machine.machineId, [id], id);
      const prefix = id === 'dsh-acp' ? 'dsh_acp_' : id === 'claude-code' ? 'claude_' : 'acp_';
      remotes.push(new RemoteEngineProvider(id, ({ "dsh-acp": "DSH", "claude-code": "Claude Code", codex: "Codex", cursor: "Cursor", codebuddy: "CodeBuddy" })[id] ?? id, prefix, `${id}:`, attachment)); remoteInputs.set(id, attachment.inputs); remoteOrigins.set(id, attachment.getExecutionIdentity);
    }
    const remoteInputCustody = new PiRemoteInputs(join(dataDirectory,'pi'), remoteInputs, handoff);
    await remoteInputCustody.load();
    const inputs = {
      policy: threadId => {
        if (!pi.ownsThread(threadId)) throw new Error("Native Pi conversation required");
        return pi.inputs.policy(threadId);
      },
      receipt: (threadId,inputId,includeCompletion) => threadId.startsWith('pi_') ? pi.inputs.receipt(threadId,inputId,includeCompletion) : remoteInputCustody.receipt(threadId,inputId),
      settleMaintenance: (threadId,inputId) => threadId.startsWith('pi_') ? pi.inputs.settleMaintenance(threadId,inputId) : null,
      submit: (threadId,inputId,text,admit,permissionSnapshot,releaseSmoke,maintenanceTurnId) => threadId.startsWith('pi_')
        ? pi.inputs.submit(threadId,inputId,text,admit,permissionSnapshot,releaseSmoke,maintenanceTurnId)
        : permissionSnapshot === undefined && !maintenanceTurnId ? remoteInputCustody.submit(threadId,inputId,text,admit) : { state: 'discarded', turnId: null },
    };
    const control = (request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/host-inputs') {
        void handleHostInput(request, response, token, inputs, (threadId, inputId) =>
          new RemoteSessionCapabilities(dataDirectory, `server:${machine.machineId}:${threadId.startsWith('pi_') ? 'pi' : threadId.startsWith('dsh_acp_') ? 'dsh-acp' : threadId.startsWith('claude_') ? 'claude-code' : 'acp'}`).authorizeInput(threadId, inputId),
        );
        return;
      }
      if (url.pathname === '/owner-handoff' && request.method === 'POST') {
        if (request.headers.origin !== undefined || request.headers.authorization !== `Bearer ${token}`) { response.writeHead(403); response.end(); return; }
        void (async () => {
          const chunks = []; let size = 0;
          for await (const chunk of request) { size += chunk.length; if (size > 4096) throw new Error('Control body too large'); chunks.push(chunk); }
          const { action, ...input } = JSON.parse(Buffer.concat(chunks).toString());
          if (!['fence','inspect','release','cold-ready','resume'].includes(action) || Object.keys(input).some(key => !['expectedOwner','expectedEpoch','operationId','fence','identity'].includes(key))) throw new Error('Invalid Pi control');
          const value = await handoff.control(action, input);
          response.writeHead(200, { 'content-type':'application/json', 'cache-control':'no-store' }); response.end(JSON.stringify({ ...value, runtime, bootId, pid:process.pid }));
        })().catch(() => { response.writeHead(409); response.end(JSON.stringify({ error:'owner_handoff_rejected' })); }); return;
      }
      if (url.pathname === '/execution-origin' && request.method === 'GET'
        && request.headers.origin === undefined && request.headers.authorization === `Bearer ${token}`) {
        void (async () => {
          const threadId = url.searchParams.get('threadId');
          if (!threadId || threadId.length > 512) throw new Error('Invalid Thread');
          // Every answer carries the incarnation its owner attested in its own PID namespace:
          // this process for its own engines, the DSH/ACP Host for theirs. The caller compares
          // that and never resolves the PID against its own /proc.
          let pid, incarnation = null, turn;
          if (piBridge?.ownsThread(threadId) || dshBridge?.ownsThread(threadId) || pi.ownsThread(threadId))
            ({ pid, incarnation } = await observeNativeExecutionProcess(process.pid));
          else {
            const id = threadId.startsWith('dsh_acp_') ? 'dsh-acp' : threadId.startsWith('claude_') ? 'claude-code' : threadId.startsWith('acp_') ? 'acp' : 'dsh';
            if (id === 'dsh' && engines.includes(id)) {
              const identity = await (await attachDshHost(dshDescriptorPath, join(dataDirectory,'agent'), machine.machineId)).engineExecutionIdentity();
              pid = identity?.pid ?? null; incarnation = identity?.incarnation ?? null;
            } else {
              const origin = remoteOrigins.get(id); if (!origin) throw new Error('Origin unavailable');
              const observation = await origin(threadId); pid = observation.pid; incarnation = observation.incarnation; turn = observation.turn;
            }
          }
          response.writeHead(200, {'content-type':'application/json','cache-control':'no-store'});
          response.end(JSON.stringify({threadId,pid,incarnation,...(turn === undefined ? {} : {turn})}));
        })().catch(() => { response.writeHead(404); response.end('{}'); });
        return;
      }
      if (
        url.pathname !== '/health' ||
        request.method !== 'GET' ||
        request.headers.origin !== undefined ||
        request.headers.authorization !== `Bearer ${token}`
      ) {
        response.writeHead(403);
        response.end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(
        JSON.stringify({
          ok: true,
          protocolVersion: 1,
          pid: process.pid,
          machineId: machine.machineId,
          engines,
          defaultEngine,
          storage: host.storageOutcomes, handoff: handoff.authority.snapshot(), runtime, bootId,
        }),
      );
    };
    host = await startEngineHost({
      legacyConversationSchedules,
      ...(socketPath ? { socketPath, handleRequest: control } : {}),
      providers: [...(piBridge ? [piBridge] : []), pi, ...remotes, ...(dshBridge ? [dshBridge] : [])],
      defaultEngine,
      machine, strictClose: true, admitRequest: (method, operation) => handoff.run(operation, piHandoffReconciliation(method)),
      resources: {
        projectDirectory: join(dataDirectory, 'projects'),
        attachmentDirectory: join(dataDirectory, 'agent', 'attachments'),
        artifactDirectory:join(dataDirectory,'artifacts'),
      },
      ...(engines.includes('dsh')
        ? {
            legacy: {
              id: 'dsh',
              label: 'DeepSeek Harness',
              models: ['claude-code:', 'codex:', 'cursor:', 'codebuddy:'],
              start: () => attachDshHost(dshDescriptorPath, join(dataDirectory, 'agent'), machine.machineId),
            },
          }
        : {}),
    });
    if(executionGit) {
      const closeHost=host.close.bind(host);
      host.close=async()=>{try {await closeHost();} finally {await retireExecution();}};
    }
    runtime.machineId = machine.machineId;
    handoff.attach(pi, host, remotes, remoteInputCustody);
    if (!host.ready) throw new Error('Independent execution engine did not become ready');
    if (!socketPath) {
      server = createServer(control);
      await new Promise((accept, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', accept);
      });
    }
    await mkdir(dirname(descriptorPath), { recursive: true, mode: 0o700 });
    await writeFile(
      temporary,
      JSON.stringify({
        schemaVersion: 1,
        pid: process.pid,
        machineId: machine.machineId,
        dataDirectory: resolve(dataDirectory),
        engines,
        defaultEngine,
        websocketUrl: host.websocketUrl,
        ...(server ? { controlUrl: `http://127.0.0.1:${server.address().port}` } : {}),
        token,
      }),
      { mode: 0o600 },
    );
    await rename(temporary, descriptorPath);
    return {
      websocketUrl: host.websocketUrl,
      pid: process.pid, pi, handoff,
      close() {
        return (closed ??= (async () => {
          server?.closeAllConnections();
          if (server) await new Promise((accept) => server.close(accept));
          if (!handoff.released) await host.close();
          await rm(descriptorPath, { force: true });
          await artifactInputs.close(); artifactFiles?.close();
          executionLaunch?.close(); await executionAdmission?.close();
          await executionGit?.close(); executionEnvironment?.close(); await release(); await releaseKernel();
        })());
      },
    };
  } catch (error) {
    server?.closeAllConnections();
    if (server?.listening) await new Promise((accept) => server.close(accept));
    if (host) await host.close();
    else await pi?.close();
    await rm(temporary, { force: true });
    await artifactInputs.close(); artifactFiles?.close();
    executionLaunch?.close(); await executionAdmission?.close();
    await executionGit?.close(); executionEnvironment?.close(); await release(); await releaseKernel();
    throw error;
  }
}

if (process.argv[1] && existsSyncEntry(process.argv[1]) && realpathSyncEntry(process.argv[1]) === realpathSyncEntry(new URL(import.meta.url))) {
  const host = await startIndependentEngineHost(await pinPublishedEnvironmentIssuer(await readPrivateJson(process.env.OPENCRAFT_ENGINE_HOST_CONFIG ?? '')));
  console.log('Independent execution Host ready');
  const stop = () =>
    void host.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

import { readProxyCaller } from '../../apps/local-agent-host/src/model-config/service.ts';
import { createHostFileSystem } from '../../apps/headless-server/src/host-filesystem.ts';
import { ModelPolicyStore } from '@opencraft/model-usage-policy';
import { existsSync as existsSyncEntry, realpathSync as realpathSyncEntry } from 'node:fs';
import { verifyDshOwnerAdmission } from '../postinstall/patch-dsh-owner-admission.mjs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { acquireLock, bootIdentity } from '../full-upgrade/durable.mjs';
import { inspectOwnerCgroup } from './owner-cgroup.mjs';
import { DshOwnerHandoff } from './dsh-owner-handoff.mjs';
import { readDshColdResources } from './dsh-cold-resources.mjs';
import { chmod, mkdir, rename, rm, writeFile, readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { acquireLocalAgentStorageOwner, startLocalAgentHost } from '../../apps/local-agent-host/src/main.ts';
import { readDaemonMachineIdentity } from '../../apps/opencraft-daemon/src/machine-identity.ts';
import { readPrivateJson } from '../../apps/headless-server/src/server-deployment/dsh-host-client.mjs';
import { readTaskCoreConversations } from '../../apps/headless-server/src/tasks-conversation-catalog.mjs';
import { RemoteSessionCapabilities } from '../../packages/session-capabilities/src/remote.ts';
import { pinPublishedEnvironmentIssuer } from './environment-issuer.mjs';

export async function startIndependentDshHost(configuration) {
  const {descriptorPath, machineIdentityDirectory, machineName, taskCodexCoreEndpoint, taskCodexCoreTokenFile, coldDependencyRoots = [], fileSystemOwner, controlSocketPath, environmentIssuer, ...options} = configuration;
  // Opaque ENV delivery: the issuer key is pinned by this process's own trusted
  // configuration (written by its supervisor), never by the Gateway.
  if (environmentIssuer !== undefined && ((options.executionContext ?? 'legacy') !== 'assets'
    || typeof environmentIssuer !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/u.test(environmentIssuer)))
    throw new Error('Environment delivery requires the native execution attachment');
  if (!isAbsolute(descriptorPath) || !isAbsolute(options.dataDirectory ?? ''))
    throw new Error('Independent DSH Host requires absolute descriptor and data paths');
  // Unix socket mode (a workspace endpoint): the Host and its owner-handoff control each
  // listen on a private socket instead of loopback TCP.
  if ((options.socketPath === undefined) !== (controlSocketPath === undefined)
    || options.socketPath !== undefined && (!isAbsolute(options.socketPath) || !isAbsolute(controlSocketPath)))
    throw new Error('Independent DSH Host sockets must both be absolute paths');
  if (process.env.OPENCRAFT_DSH_URL?.trim() || options.dshUrl)
    throw new Error('Independent DSH Host must own its engine');
  // Validate configured Core credentials before acquiring any native writer.
  let taskCoreToken;
  if (taskCodexCoreEndpoint || taskCodexCoreTokenFile) {
    if (!isAbsolute(taskCodexCoreEndpoint ?? '') || !isAbsolute(taskCodexCoreTokenFile ?? '')) throw new Error('Task Core catalog requires explicit absolute connection paths');
    const info = await stat(taskCodexCoreTokenFile);
    if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077)) throw new Error('Task Core catalog requires an owned private token file');
    taskCoreToken = (await readFile(taskCodexCoreTokenFile, 'utf8')).trim();
    if (!taskCoreToken) throw new Error('Task Core catalog token is empty');
  }
  if (!options.dshExecutable || !options.dshCapabilityPlugin) throw new Error("DSH handoff requires pinned executable and plugin paths");
  // OpenCraft bridges DSH but does not ship it. Only an installed runtime has a
  // native writer whose owner admission must be verified before handoff.
  if (existsSyncEntry(options.dshExecutable)) await verifyDshOwnerAdmission(resolve(dirname(options.dshExecutable),"../../../.."));
  await mkdir(join(options.dataDirectory,'owner-handoff'),{recursive:true,mode:0o700});
  const releaseKernel = await acquireLock(join(options.dataDirectory,'owner-writer.lock')).catch(error=>{throw new Error('DSH writer already owned or unavailable',{cause:error});});
  let release;
  try { release = await acquireLocalAgentStorageOwner(options.dataDirectory); }
  catch (error) { await releaseKernel(); throw error; }
  let controlServer;
  let agent;
  const artifactFiles=fileSystemOwner?createHostFileSystem(fileSystemOwner):null;
  if(artifactFiles) options.prepareArtifact=(artifact,owner,signal)=>artifactFiles.prepareArtifact(artifact,owner,signal);
  let closed;
  let handoff;
  const temporary = `${descriptorPath}.${randomUUID()}.tmp`;
  try {
  const runtime = {entrySha256:createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex'),
    node:process.version,nodeAbi:process.versions.modules,configSha256:createHash('sha256').update(JSON.stringify(configuration)).digest('hex'),
    sourceRevision:process.env.OPENCRAFT_OBSERVE_SOURCE_REVISION ?? null,buildId:process.env.OPENCRAFT_OBSERVE_BUILD_ID ?? null};
  const immutableAttachments = new Map();
  for (const path of [process.env.OPENCRAFT_DSH_HOST_CONFIG,taskCodexCoreTokenFile].filter(Boolean))
    immutableAttachments.set(path,createHash('sha256').update(await readFile(path)).digest('hex'));
  const bootId = await bootIdentity();
  handoff = new DshOwnerHandoff(options.dataDirectory,runtime,inspectOwnerCgroup);
    const machineIdentity = options.machineIdentity ?? await readDaemonMachineIdentity(
      machineIdentityDirectory ?? dirname(options.dataDirectory), machineName);
    options.modelPolicyPath ??= join(dirname(options.dataDirectory), "model-usage-policy.sqlite");
    new ModelPolicyStore(options.modelPolicyPath).close();
    options.machineIdentity = machineIdentity;
    const executionContext=options.executionContext??'legacy';
    if(!['assets','legacy'].includes(executionContext))throw Error('Invalid execution context');
    if(executionContext==='legacy')options.environmentDataDirectory ??= machineIdentityDirectory ?? dirname(options.dataDirectory);
    else {
      options.gitExecution??={directory:machineIdentityDirectory??dirname(options.dataDirectory),machineId:machineIdentity.machineId,
        workerFile:fileURLToPath(new URL('../runtime/personal-git-worker.mjs',import.meta.url))};
      if(environmentIssuer!==undefined)options.gitExecution={...options.gitExecution,environmentIssuer,
        admissionWorkerFile:options.gitExecution.admissionWorkerFile??join(dirname(options.gitExecution.workerFile),'execution-admission-worker.mjs')};
    }
    runtime.machineId = machineIdentity.machineId;
    const sessionCapabilities = new RemoteSessionCapabilities(dirname(options.dataDirectory), `server:${machineIdentity.machineId}:dsh`);
    options.sessionCapabilities ??= sessionCapabilities;
    if (process.env.OPENCRAFT_RELEASE_SMOKE_MANAGED === "1") {
      const caller = await readProxyCaller();
      if (caller?.caller !== "caller:dsh") throw Error("Release smoke model requires the DSH proxy caller");
      options.releaseSmokeModel = { dataDirectory: dirname(options.dataDirectory),
        serverId: `server:${machineIdentity.machineId}:dsh`, proxyOrigin: caller.baseUrl };
    }
    options.maintenanceDirectory ??= machineIdentityDirectory ?? dirname(options.dataDirectory);
    options.authorizeHostInput ??= (threadId, inputId) => sessionCapabilities.authorizeInput(threadId, inputId);
    options.taskServerId ??= "opencraft-server";
    options.taskSkillDirectories ??= [resolve(options.dataDirectory, "../codex/runtime/skills")];
    if (taskCodexCoreEndpoint || taskCodexCoreTokenFile) {
      options.taskConversationCatalog ??= (serverId, search, limit, cursor) => {
        if (serverId !== 'local-codex') throw new Error('Unknown task conversation server');
        return readTaskCoreConversations(taskCodexCoreEndpoint, taskCoreToken, search, limit, cursor);
      };
    }
    await handoff.load();
    agent = await startLocalAgentHost({...options, legacyConversationSchedules: false, ownerHandoff:handoff});
    handoff.attach({...agent,
      get engineProcessId() { return agent.engineProcessId; },
      coldReadResources: async () => {
        for (const [path,digest] of immutableAttachments) if (createHash('sha256').update(await readFile(path)).digest('hex') !== digest) throw new Error('DSH configured attachment changed');
        const attachments = {};
        for (const name of ['session-capabilities.json','session-capabilities.key']) {
          const path = join(dirname(options.dataDirectory),name);
          try { await stat(path);attachments[name] = path; } catch(error) {if(error.code !== 'ENOENT') throw error;}
        }
        return readDshColdResources({identity:join(machineIdentityDirectory ?? dirname(options.dataDirectory),"machine-id"),
          dependencyRoots:coldDependencyRoots,agent:options.dataDirectory,models:options.modelStorageDirectory,
          projects:options.projectStorageDirectory,skills:options.skillsDirectory,
          nativeRuntime:resolve(dirname(options.dshExecutable),"../../../.."),plugins:dirname(options.dshCapabilityPlugin),...attachments,
          // Proxy mode: model keys belong to the account Core; the DSH owner neither reads nor hashes them.
          excluded:process.env.OPENCRAFT_PROXY_CALLER_FILE&&options.modelStorageDirectory?[join(options.modelStorageDirectory,'credentials.json')]:[]});
      },
    });
    const controlToken = randomUUID();
    controlServer = createServer((request,response)=>{
      response.setHeader('content-type','application/json'); response.setHeader('cache-control','no-store');
      if (request.method !== 'POST' || request.url !== '/owner-handoff' || request.headers.origin !== undefined || request.headers.authorization !== 'Bearer '+controlToken) {
        response.writeHead(403).end('{}'); return;
      }
      void (async()=>{
        const chunks=[];let size=0;
        for await(const chunk of request) {size+=chunk.length;if(size>32768) throw new Error('Request too large');chunks.push(chunk);}
        const {action,...input}=JSON.parse(Buffer.concat(chunks).toString());
        response.end(JSON.stringify({pid:process.pid,bootId,runtime,...await handoff.control(action,input)}));
      })().catch(()=>{response.writeHead(409).end(JSON.stringify({error:'owner_handoff_rejected'}));});
    });
    if (controlSocketPath) await rm(controlSocketPath, { force: true });
    await new Promise((resolve,reject)=>{controlServer.once('error',reject);
      if (controlSocketPath) controlServer.listen(controlSocketPath,resolve); else controlServer.listen(0,'127.0.0.1',resolve);});
    if (controlSocketPath) await chmod(controlSocketPath, 0o600);
    const ownerHandoff = controlSocketPath ? {protocol:1,socketPath:controlSocketPath,path:'/owner-handoff',token:controlToken}
      : {protocol:1,url:'http://127.0.0.1:'+controlServer.address().port+'/owner-handoff',token:controlToken};
    await mkdir(dirname(descriptorPath), { recursive: true, mode: 0o700 });
    await writeFile(temporary, JSON.stringify({ schemaVersion: 1, pid: process.pid, machineId: machineIdentity.machineId,
      dataDirectory: resolve(options.dataDirectory), websocketUrl: agent.websocketUrl, ownerHandoff }), { mode: 0o600 });
    await rename(temporary, descriptorPath);
    return { ...agent, handoff,
      get engineProcessId() { return agent.engineProcessId; },
      get engineState() { return agent.engineState; },
      get dshUrl() { return agent.dshUrl; },
      close() {
        return closed ??= (async () => {
          try { await agent.close(); }
          finally { try { await handoff.receipts?.close(); } finally { artifactFiles?.close(); controlServer.closeAllConnections(); await new Promise(resolve=>controlServer.close(resolve)); await rm(descriptorPath, { force: true }); await release(); await releaseKernel(); } }
        })();
      } };
  } catch (error) {
    await rm(temporary, { force: true });
    try { await agent?.close(); } finally { try { await handoff?.receipts?.close(); } finally { artifactFiles?.close(); controlServer?.close(); await release(); await releaseKernel(); } }
    throw error;
  }
}

if (process.argv[1] && existsSyncEntry(process.argv[1]) && realpathSyncEntry(process.argv[1]) === realpathSyncEntry(new URL(import.meta.url))) {
  const config = await pinPublishedEnvironmentIssuer(await readPrivateJson(process.env.OPENCRAFT_DSH_HOST_CONFIG ?? ''));
  const host = await startIndependentDshHost({
    ...config,
    taskCodexCoreEndpoint: config.taskCodexCoreEndpoint ?? process.env.OPENCRAFT_CODEX_CORE_ENDPOINT,
    taskCodexCoreTokenFile: config.taskCodexCoreTokenFile ?? process.env.OPENCRAFT_DAEMON_TOKEN_FILE,
  });
  console.log('Independent OpenCraft DSH Host ready');
  const stop = () => void host.close().then(() => process.exit(0), () => process.exit(1));
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
}

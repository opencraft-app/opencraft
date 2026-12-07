import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chown, lstat, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareLayout, SERVICES } from '../../container-deployment/layout.mjs';
import { reserveHeadlessSmokePort } from './headless-smoke-process.mjs';
import { smokeCodexAppHost } from './smoke-headless-package.mjs';

const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
// The model proxy is one of the four Compose services; Brain reaches every model through it.
const composeFiles = ['-f', join(root, 'deploy/docker/compose.yaml')];
const services = SERVICES;
const image = process.env.OPENCRAFT_IMAGE ?? 'opencraft:local';
const name = `opencraft-smoke-${randomBytes(5).toString('hex')}`;
const directory = await mkdtemp(join(tmpdir(), name));
const data = join(directory, 'state'), workspace = join(directory, 'workspaces'), logs = join(directory, 'logs');
// Chromium deliberately keeps its sandbox enabled, so a root CI runner uses
// the image's unprivileged account unless the smoke caller selects another ID.
const deploymentUid = Number(process.env.OPENCRAFT_SMOKE_UID ?? (process.getuid() === 0 ? 1000 : process.getuid()));
const deploymentGid = Number(process.env.OPENCRAFT_SMOKE_GID ?? (process.getgid() === 0 ? 1000 : process.getgid()));
if (![deploymentUid, deploymentGid].every(Number.isInteger)) throw new Error('Smoke UID and GID must be integers');
const architecture = execFileSync('docker', ['image', 'inspect', image, '--format', '{{.Architecture}}'], { encoding: 'utf8' }).trim();
const env = { ...process.env, OPENCRAFT_IMAGE: image, OPENCRAFT_DATA_DIR: data,
  OPENCRAFT_HOST_DATA_DIR: data, OPENCRAFT_HOST_WORKSPACE_DIR: workspace,
  OPENCRAFT_HOST_LOG_DIR: logs, OPENCRAFT_LOG_DIR: '/var/log/opencraft',
  OPENCRAFT_HOST_EXECUTION_DIR: join(data, 'execution'), OPENCRAFT_EXECUTION_DIR: join(data, 'execution'),
  OPENCRAFT_BROWSER_DATA_DIR: join(data, 'execution', 'browser'),
  OPENCRAFT_CODEX_PROJECTLESS_DIR: join(workspace, 'sessions', 'codex'),
  OPENCRAFT_DSH_PROJECTLESS_DIR: join(workspace, 'sessions', 'dsh'),
  OPENCRAFT_GATEWAY_HOME: join(data, 'home', 'gateway'),
  OPENCRAFT_WORKSPACE_DIR: workspace, OPENCRAFT_UID: String(deploymentUid), OPENCRAFT_GID: String(deploymentGid),
  OPENCRAFT_PLATFORM: `linux/${architecture}` };
function docker(args, options = {}) {
  return (execFileSync('docker', args, { cwd: root, env, encoding: 'utf8', timeout: 600_000,
    stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], ...options }) ?? '').trim();
}
const compose = args => docker(['compose', '--env-file', '/dev/null', ...composeFiles, '-p', name, ...args]);
async function waitFor(read, predicate, description) {
  let last;
  for (let attempt = 0; attempt < 240; attempt++) {
    try { const value = await read(); if (predicate(value)) return value; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out: ${description}`, { cause: last });
}
const topPid = (service, pattern) => {
  const id = compose(['ps', '-q', service]);
  const line = docker(['top', id, '-eo', 'pid,args']).split('\n').find(value => value.includes(pattern));
  assert.ok(line, `${service} must run ${pattern}`);
  return Number(line.trim().split(/\s+/u)[0]);
};
const topIncludes = (service, pattern) =>
  docker(['top', compose(['ps', '-q', service]), '-eo', 'pid,args']).split('\n').some(value => value.includes(pattern));
const topIncludesNativeExecServer = service => {
  const id = compose(['ps', '-q', service]);
  return docker(['top', id, '-eo', 'pid,args']).split('\n').some(value =>
    value.includes('exec-server --listen stdio') && !value.includes('sandbox-command.mjs'));
};

let passed = false, origin;
try {
  if (process.env.OPENCRAFT_CONTAINER_SMOKE_NO_HANDS_APPARMOR === '1') {
    const overlay = join(directory, 'compose.ci-apparmor.yaml');
    await writeFile(overlay, 'services:\n  hands:\n    security_opt:\n      - apparmor=unconfined\n');
    composeFiles.push('-f', overlay);
  }
  const layout = await prepareLayout(env, { uid: process.getuid(), gid: process.getgid() });
  if (process.getuid() === 0) for (const path of [directory, layout.state, layout.execution, layout.gitCredentials, layout.workspace, layout.logs, ...SERVICES.map(service => join(logs, service))]) await chown(path, deploymentUid, deploymentGid);
  // The Gateway binds this port only after Brain and Hands are healthy, and they share
  // the host network. A kernel-assigned port is from the ephemeral range, so one of
  // them can be handed it in between; probe a free port below that range instead.
  const gatewayPort = await reserveHeadlessSmokePort();
  env.OPENCRAFT_PORT = String(gatewayPort.port);
  origin = `http://127.0.0.1:${env.OPENCRAFT_PORT}`;
  await gatewayPort.release();
  compose(['up', '-d', '--no-build', '--wait']);
  const health = async () => {
    const response = await fetch(origin + '/health', { signal: AbortSignal.timeout(12_000) });
    return { status: response.status, body: await response.json() };
  };
  const ready = () => waitFor(health, value => value.status === 200 && value.body.ok && value.body.hosts?.['local-codex']?.state === 'ready', `${services.length}-service readiness`);
  const first = await ready();
  await smokeCodexAppHost(origin, null, { legacyScheduleProbeOnly: true });
  for (const store of ['agent', 'codex', 'pi']) {
    await assert.rejects(lstat(join(data, store, 'conversation-schedules.sqlite')), { code: 'ENOENT' });
  }
  const scheduleArtifact = JSON.parse(compose(['exec', '-T', 'gateway', '/opt/opencraft/bin/node', '-e',
    "const fs=require('node:fs'),root='/opt/opencraft/';const files=JSON.parse(fs.readFileSync(root+'manifest.json')).files;" +
    "const migrator=files.some(({path})=>path==='runtime/automation-migrate.mjs');" +
    "const legacySettings=files.some(({path})=>path.startsWith('web/')&&path.endsWith('.js')&&fs.readFileSync(root+path,'utf8').includes('opencraft.schedules.app'));" +
    "console.log(JSON.stringify({migrator,legacySettings}))"]));
  assert.deepEqual(scheduleArtifact, { migrator: true, legacySettings: false });
  // No service shares another's PID namespace: the AppServer attests its native child in Brain
  // and the Gateway (which cannot see Brain's processes) only carries that report.
  for (const service of services)
    assert.equal(docker(['inspect', '-f', '{{.HostConfig.PidMode}}', compose(['ps', '-q', service])]), '', `${service} keeps its own PID namespace`);
  const processes = service => compose(['exec', '-T', service, '/opt/opencraft/bin/node', '-e',
    "const fs=require('node:fs');for(const p of fs.readdirSync('/proc').filter(n=>/^\\d+$/.test(n)))try{console.log(p,fs.readFileSync('/proc/'+p+'/cmdline','utf8').split('\\0').join(' '))}catch{}"]);
  const gatewayView = processes('gateway');
  // (The Gateway's own Codex bridge runs runtime/codex-bridge/engine-host.mjs.)
  assert.ok(!/codex-app-server|runtime\/engine-host\.mjs|dsh-host\.mjs|workspace-agent/u.test(gatewayView), `the Gateway sees no Brain process:\n${gatewayView}`);
  const attested = compose(['exec', '-T', 'brain', '/opt/opencraft/bin/node', '-e',
    `const fs=require('node:fs'),s=fs.readFileSync('/proc/${first.body.core.codexPid}/stat','utf8');console.log(JSON.stringify(['process',fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim(),${first.body.core.codexPid},s.slice(s.lastIndexOf(')')+1).trim().split(/\\s+/)[19]]))`]);
  assert.equal(first.body.core.executionIncarnation, attested, 'the reported incarnation is Brain\'s own attestation of its native child');
  // Brain and Hands each run one workspace agent with a container-private run directory.
  const agent = service => JSON.parse(docker(['exec', compose(['ps', '-q', service]), '/opt/opencraft/bin/opencraft-health', 'agent']));
  const agents = { brain: agent('brain'), hands: agent('hands') };
  assert.deepEqual(agents.brain.roles, ['brain']);
  assert.deepEqual(agents.hands.roles, ['hands', 'browser']);
  for (const value of Object.values(agents)) assert.equal(value.type, 'healthy');
  assert.deepEqual(agents.brain.components.map(c => c.name), ['codex-app-server', 'dsh-host', 'engine-host']);
  assert.deepEqual(agents.hands.components.map(c => c.name), ['exec', 'terminal', 'files', 'browser']);
  const sharedRun = await readdir(join(data, 'run'));
  for (const privateName of ['engine-host-config.json', 'dsh-host-config.json', 'codex-hands-sandbox.json', 'native-internal.sock', 'control.sock',
    // Step 4c: the Gateway reaches Brain owners as workspace endpoints, not through the shared run directory.
    'engine-host.json', 'dsh-host.json', 'codex-app-server.sock', 'native.sock', 'codex-app-server-environment.json'])
    assert.ok(!sharedRun.includes(privateName), `${privateName} must stay container-private`);
  const gatewayLinks = docker(['exec', compose(['ps', '-q', 'gateway']), 'ls', '/run/opencraft-links/brain', '/run/opencraft-links/hands']);
  assert.match(gatewayLinks, /link\.sock[\s\S]*link\.sock/, 'the Gateway reaches Brain and Hands through their static-docker links');
  assert.notEqual(spawnSync('docker', ['exec', compose(['ps', '-q', 'gateway']), 'test', '-e', '/run/opencraft-agent/control.sock']).status, 0,
    'Gateway cannot see an agent run directory');
  const terminalProbe = await readFile(join(root, 'scripts/smoke/server/hands-terminal-probe.mjs'), 'utf8');
  const gatewayContainer = compose(['ps', '-q', 'gateway']);
  const terminal = JSON.parse(docker(['exec', '-i', gatewayContainer, '/opt/opencraft/bin/node', '--input-type=module', '-', 'start', workspace], { input: terminalProbe }));
  // Namespace inode plus cgroup path: v2 gives each container a private namespace, v1 shares the host's.
  const cgroupNamespace = service => compose(['exec', '-T', service, '/opt/opencraft/bin/node', '-p',
    "const fs = require('node:fs'); fs.readlinkSync('/proc/self/ns/cgroup') + (fs.readFileSync('/proc/self/cgroup', 'utf8').split('\\n').find(line => /^0::|:memory:/.test(line)) ?? '::').split(':')[2]"]);
  assert.equal(terminal.cgroupNamespace, cgroupNamespace('hands'), 'PTY must run in the Hands container');
  for (const service of ['brain', 'gateway']) assert.notEqual(terminal.cgroupNamespace, cgroupNamespace(service), `PTY must not run in ${service}`);
  for (const service of SERVICES) {
    const records = (await readFile(join(logs, service, 'service.log'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.ok(records.length > 0 && records.every(record => record.time && record.stream));
  }
  const handsContainer = compose(['ps', '-q', 'hands']);
  const handsSecurity = JSON.parse(docker(['inspect', '-f', '{{json .HostConfig.SecurityOpt}}', handsContainer]));
  const profiles = handsSecurity.filter(option => option.startsWith('seccomp='));
  const expectedProfile = JSON.parse(await readFile(join(root, 'deploy/docker/seccomp/hands.json'), 'utf8'));
  assert.equal(profiles.length, 1);
  assert.deepEqual(JSON.parse(profiles[0].slice('seccomp='.length)), expectedProfile,
    'the real Hands container must run the shipped seccomp profile even with the CI AppArmor override');
  const sandboxProbe = await readFile(join(root, 'deploy/docker/seccomp/smoke.sh'), 'utf8');
  assert.equal(docker(['exec', '-i', handsContainer, '/bin/sh', '-s', '--', workspace], { input: sandboxProbe }),
    'read-only-ok\nworkspace-write-ok');
  docker(['exec', handsContainer, '/opt/opencraft/bin/opencraft-health', 'hands']);
  assert.ok(docker(['exec', handsContainer, 'cat', '/var/log/opencraft/brain/service.log']).length > 0);
  const denied = spawnSync('docker', ['exec', handsContainer, 'sh', '-c', 'echo forbidden >> /var/log/opencraft/brain/service.log'], { encoding: 'utf8' });
  assert.notEqual(denied.status, 0, 'Hands must not modify Brain logs');
  // core.pid is the proxy's account Core; Brain owns AppServer, native Codex and the engine Hosts.
  const proxyCore = first.body.core.pid;
  const brain = {
    core: first.body.core.appServerPid, codex: first.body.core.codexPid,
    engine: first.body.engineHost.pid, dsh: first.body.dsh.enginePid,
  };
  const hands = {
    owner: topPid('hands', 'owner.cjs'),
    worker: topPid('hands', 'worker.cjs'),
    exec: topPid('hands', 'exec-server --listen stdio'),
  };
  assert.equal(topIncludesNativeExecServer('brain'), false,
    'Brain must delegate Codex native execution to Hands');
  // The account Core runs only in the proxy service.
  const proxy = topPid('proxy', 'codex-core.cjs');
  assert.equal(topIncludes('brain', 'codex-core.cjs'), false, 'Brain must not start its own account Core');
  const marker = randomBytes(12).toString('hex');
  await writeFile(join(data, 'docker-smoke-marker'), marker);

  // Recreate only the stateless attachment. Both resource owners must survive.
  compose(['up', '-d', '--no-deps', '--force-recreate', 'gateway']);
  const second = await ready();
  const resumedTerminal = JSON.parse(docker(['exec', '-i', compose(['ps', '-q', 'gateway']), '/opt/opencraft/bin/node', '--input-type=module', '-', 'resume', workspace, JSON.stringify(terminal)], { input: terminalProbe }));
  assert.equal(resumedTerminal.preserved, true);
  assert.deepEqual({ core: second.body.core.appServerPid, codex: second.body.core.codexPid,
    engine: second.body.engineHost.pid, dsh: second.body.dsh.enginePid }, brain);
  assert.deepEqual({ owner: topPid('hands', 'owner.cjs'), worker: topPid('hands', 'worker.cjs'),
    exec: topPid('hands', 'exec-server --listen stdio') }, hands);
  assert.equal(await readFile(join(data, 'docker-smoke-marker'), 'utf8'), marker);
  assert.equal(topPid('proxy', 'codex-core.cjs'), proxy, 'Gateway recreation must keep the proxy');

  // Loss is reported; Gateway never starts an embedded fallback owner.
  compose(['stop', '-t', '30', 'brain']);
  await waitFor(health, value => value.status === 503 && !value.body.ok, 'Brain loss reported');
  compose(['start', 'brain']);
  const recovered = await ready();
  // A restarted Brain is a new PID namespace: its PIDs routinely repeat (they are namespace-local),
  // so replacement is proven by the reported incarnation, never by a PID.
  assert.equal(typeof recovered.body.core.executionIncarnation, 'string');
  assert.notEqual(recovered.body.core.executionIncarnation, first.body.core.executionIncarnation);
  assert.equal(recovered.body.core.pid, proxyCore, 'Brain restart must not restart the model proxy');
  assert.equal(topPid('proxy', 'codex-core.cjs'), proxy, 'Brain restart must keep the proxy');
  assert.deepEqual({ owner: topPid('hands', 'owner.cjs'), worker: topPid('hands', 'worker.cjs') },
    { owner: hands.owner, worker: hands.worker });
  assert.notEqual(topPid('hands', 'exec-server --listen stdio'), hands.exec,
    'Brain restart must replace its leased Hands execution process');
  assert.equal(topIncludesNativeExecServer('brain'), false,
    'Brain must not reacquire an embedded Codex exec-server');
  const restarted = agent('brain');
  assert.notEqual(restarted.incarnation.id, agents.brain.incarnation.id, 'a Brain restart is a new agent incarnation');
  assert.equal(agent('hands').incarnation.id, agents.hands.incarnation.id);

  // A critical child failure ends the whole agent; Docker restarts the container as a new incarnation.
  const brainId = compose(['ps', '-q', 'brain']);
  const startedAt = () => docker(['inspect', '-f', '{{.State.StartedAt}}', brainId]);
  const before = startedAt();
  process.kill(topPid('brain', 'runtime/engine-host.mjs'), 'SIGKILL');
  await waitFor(async () => startedAt(), value => value !== before, 'Brain agent exit and container restart');
  const replaced = await ready();
  assert.equal(replaced.body.core.pid, proxyCore, 'a Brain child failure must not restart the model proxy');
  const reincarnated = agent('brain');
  assert.notEqual(reincarnated.incarnation.id, restarted.incarnation.id);
  assert.match(await readFile(join(logs, 'brain', 'service.log'), 'utf8'), /workspace-agent-child-failed[^\n]*engine-host/);
  assert.equal(agent('hands').incarnation.id, agents.hands.incarnation.id, 'Hands is a separate agent');

  // Freeze rather than going straight to a clean stop: the old link can accept
  // connections but cannot confirm release. The same Gateway must recover.
  const liveGateway = compose(['ps', '-q', 'gateway']);
  const gatewayStartedAt = () => docker(['inspect', '-f', '{{.State.StartedAt}}', liveGateway]);
  const liveGatewayStart = gatewayStartedAt();
  const entry = () => fetch(origin, { redirect: 'manual', signal: AbortSignal.timeout(3_000) });
  const entryStatus = (await entry()).status;
  docker(['pause', handsContainer]);
  try {
    const unavailable = await waitFor(health, value => value.status === 503 && !value.body.ok, 'Hands loss reported');
    assert.equal(unavailable.body.buildId, replaced.body.buildId);
    assert.equal((await entry()).status, entryStatus, 'the workbench entry remains reachable during Hands loss');
    await waitFor(
      () => readFile(join(logs, 'gateway', 'service.log'), 'utf8'),
      text => text.split('\n').some(line => line.includes('static-docker://hands') && line.includes('released')),
      'Gateway releases a stalled Hands link',
    );
    await new Promise(resolve => setTimeout(resolve, 16_000));
  } finally {
    docker(['unpause', handsContainer]);
  }
  compose(['restart', '-t', '2', 'hands']);
  const handsRecovered = await ready();
  const reattachedTerminal = JSON.parse(docker(['exec', '-i', liveGateway, '/opt/opencraft/bin/node', '--input-type=module', '-', 'start', workspace], { input: terminalProbe }));
  assert.equal(reattachedTerminal.cgroupNamespace, cgroupNamespace('hands'));
  assert.notEqual(agent('hands').incarnation.id, agents.hands.incarnation.id);
  assert.equal(gatewayStartedAt(), liveGatewayStart, 'Hands recovery does not restart the Gateway');
  assert.notEqual(handsRecovered.body.core.executionIncarnation, replaced.body.core.executionIncarnation);
  const handsReleases = async () => (await readFile(join(logs, 'gateway', 'service.log'), 'utf8'))
    .split('\n').filter(line => line.includes('static-docker://hands') && line.includes('released')).length;
  const previousReleases = await handsReleases();
  docker(['pause', handsContainer]);
  try {
    await Promise.all([
      waitFor(health, value => value.status === 503 && !value.body.ok, 'Hands loss before Gateway shutdown'),
      waitFor(handsReleases, value => value > previousReleases, 'Gateway is releasing the frozen Hands link'),
    ]);
    compose(['stop', '-t', '30', 'gateway']);
    assert.notEqual(docker(['inspect', '-f', '{{.State.ExitCode}}', liveGateway]), '137',
      'Gateway must not wait for the stalled health observation until Docker kills it');
  } finally {
    docker(['unpause', handsContainer]);
  }
  // Docker reports the failed probes from the frozen period until it next
  // checks the dependencies. Compose rejects start while any is unhealthy.
  const dependencies = ['brain', 'hands', 'proxy'].map(service => compose(['ps', '-q', service]));
  await waitFor(async () => dependencies.map(id => docker(['inspect', '-f', '{{.State.Health.Status}}', id])),
    statuses => statuses.every(status => status === 'healthy'), 'dependencies recover after thawing Hands');
  compose(['start', 'gateway']);
  await ready();
  compose(['stop', '-t', '30', 'gateway']);
  assert.equal(docker(['inspect', '-f', '{{.State.ExitCode}}', liveGateway]), '0',
    'Gateway still shuts down cleanly when the workspace links respond');
  // Exercise the shipped offline command under the Compose deployment UID and
  // bind mount. The Host must leave the original legacy DB intact on restart.
  compose(['stop', '-t', '30']);
  const legacy = join(data, 'pi', 'conversation-schedules.sqlite');
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import { openConversationScheduleStore } from '@opencraft/host-schedules';
    const { database } = openConversationScheduleStore(process.argv[1], "write");
    const threadId = 'pi_cutover_fixture', at = Date.now();
    database.prepare('INSERT INTO schedules VALUES(?,?)').run(threadId, JSON.stringify({
      id:'compose-cutover', threadId, nextRunAt:at+3600000, intervalMinutes:60, timeZone:'UTC',
      status:'paused', revision:2, createdBy:'Legacy Display Name', updatedAt:at, prompt:'Compose cutover'
    }));
    database.close();
  `, legacy], { cwd: root });
  if (process.getuid() === 0) {
    await chown(dirname(legacy), deploymentUid, deploymentGid);
    await chown(legacy, deploymentUid, deploymentGid);
  }
  const fingerprint = async () => createHash('sha256').update(await readFile(legacy)).digest('hex');
  const beforeImport = await fingerprint();
  const importSchedules = () => JSON.parse(compose(['run', '--rm', '--no-deps', '-T', '--entrypoint',
    '/opt/opencraft/bin/node', 'gateway', '/opt/opencraft/runtime/automation-migrate.mjs', data, 'import']));
  const receipt = importSchedules();
  assert.deepEqual(receipt.plans, { imported: 1, archived: 0 });
  assert.deepEqual(receipt.runs, { imported: 0, archived: 0 });
  assert.deepEqual(importSchedules(), receipt);
  compose(['up', '-d', '--no-build', '--wait']);
  await ready();
  await smokeCodexAppHost(origin, null, { legacyScheduleProbeOnly: true });
  assert.equal(await fingerprint(), beforeImport);
  execFileSync('bash', [join(root, 'scripts/smoke/server/smoke-container-root-hands.sh')], {
    cwd: root, env, timeout: 120_000, stdio: 'inherit',
  });
  passed = true;
  console.log(JSON.stringify({ ok: true, origin, services, persistence: true, legacyImport: receipt.plans.imported,
    gatewayRestartKeepsBrain: true, gatewayRestartKeepsHands: true, brainUnavailable: 503, brainRecovery: true, handsRecovery: true,
    agentIncarnations: [agents.brain.incarnation.id, restarted.incarnation.id, reincarnated.incarnation.id], criticalChildExit: true }));
} catch (error) {
  const logs = spawnSync('docker', ['compose', '--env-file', '/dev/null', ...composeFiles, '-p', name, 'logs', '--tail=100'],
    { cwd: root, env, encoding: 'utf8' });
  process.stderr.write((logs.stdout ?? '') + (logs.stderr ?? ''));
  throw error;
} finally {
  if (!(passed && process.env.OPENCRAFT_CONTAINER_SMOKE_KEEP === '1')) {
    // --volumes: the static-docker link volumes are per project and hold no data.
    try { compose(['down', '--remove-orphans', '--volumes']); } catch {}
    await rm(directory, { recursive: true, force: true });
  }
}

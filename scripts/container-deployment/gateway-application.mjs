import { readFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseHeadlessArguments, startHeadlessServer } from '../../apps/headless-server/src/headless-application.mjs';
import { validateHeadlessExtensions } from '../../apps/headless-server/src/headless-extensions.mjs';
import { attachDshHost, readDshHostIdentity } from '../../apps/headless-server/src/server-deployment/dsh-host-client.mjs';
import { readEngineHostIdentity } from '../../apps/headless-server/src/server-deployment/engine-host-client.mjs';
import { codexBridgePrograms, observeExecutionHealth } from '../server-deployment/headless-gateway-application.mjs';
import { deploymentPaths, readPrivateToken } from './paths.mjs';
import { openGatewayWorkspace } from './gateway-workspace.mjs';
import { loadGatewayWebRelease } from './gateway-web-release.mjs';

export async function startContainerGateway(composition = {}, compositionSha256, workbenchAssetsPlugin) {
  // Malformed composition fails before any deployment owner is contacted.
  validateHeadlessExtensions(composition.extensions);
  // This delivery attaches existing owners. It never starts an execution engine.
  const paths = deploymentPaths();
  // AccountCore (§5) is the only owner still reached through the shared run directory.
  const token = await readPrivateToken(paths.tokenPath);
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
  const web = await loadGatewayWebRelease();
  const options = parseHeadlessArguments(process.argv.slice(2));
  const codexOnly = process.env.OPENCRAFT_GATEWAY_CODEX_ONLY === '1';
  if (options.help) throw new Error('Configure this deployment through deploy/docker/compose.yaml; see deploy/docker/README.md');
  if (options.dataDirectory !== paths.dataDirectory || (options.engines ?? ['dsh']).join() !== 'dsh,pi')
    throw new Error('The container gateway requires the shared data directory and external execution Hosts');
  const home = process.env.OPENCRAFT_GATEWAY_HOME ?? join(paths.dataDirectory, 'home', 'gateway');
  if (!home.startsWith('/')) throw new Error('Gateway home must be absolute');
  await mkdir(home, { recursive: true, mode: 0o700 });
  process.env.HOME = home;
  // Codex runs exclusively through the Gateway's own Engine Host. Its provider takes broker auth
  // from the account Core and reaches the workspace's native AppServer (Brain) through the
  // codex-native endpoint; native commands still run in Hands.
  const bridgePrograms = await codexBridgePrograms(root, options, process.env, 'runtime/codex-bridge');
  // Brain and Hands owners are workspace endpoints, reached through the configured
  // provider; a missing or unready workspace fails startup like a missing owner did.
  const workspace = await openGatewayWorkspace({ dataDirectory: paths.dataDirectory, codexOnly });
  const healthIdentity = { version: manifest.version, buildId: manifest.buildId };
  const unavailable = async () => { throw new Error('Execution health is unavailable'); };
  const unavailableHealth = await observeExecutionHealth({
    ...healthIdentity, core: unavailable,
    ...(!codexOnly ? { dsh: unavailable, engineHost: unavailable } : {}),
  });
  const observation = new AbortController();
  let lastHealth;
  const observe = async () => {
    while (!observation.signal.aborted) {
      const health = await observeExecutionHealth({
        ...healthIdentity,
        core: async () => { await workspace.observe(observation.signal); return workspace.executionHealth(paths.coreEndpoint, paths.tokenPath); },
        ...(!codexOnly ? {
          dsh: () => readDshHostIdentity(workspace.dshDescriptor),
          engineHost: () => readEngineHostIdentity(workspace.piDescriptor),
        } : {}),
      });
      lastHealth = { health, observedAt: performance.now() };
      await delay(5_000, undefined, { signal: observation.signal }).catch(() => {});
    }
  };
  let app;
  try {
    await Promise.all([workspace.codexHealth(), ...(!codexOnly
      ? [readEngineHostIdentity(workspace.piDescriptor), readDshHostIdentity(workspace.dshDescriptor)]
      : [])]);
    app = await startHeadlessServer({
      ...options, root, workbenchAssetsPlugin, webRoot: web?.webRoot ?? join(root, 'web'),
      ...(web ? { productPluginRelease: { root: web.root, metadata: web.productPlugins } } : {}),
      // The vault owner publishes its issuer where Brain pins it into DSH, Pi and the Codex AppServer.
      ...(paths.environmentDelivery ? { environmentIssuer: { ...options.environmentIssuer, publish: paths.environmentIssuerFile } } : {}),
      ...(paths.environmentDelivery ? { awaitEnvironmentPin: issuer => workspace.awaitEnvironmentPin(issuer) } : {}),
      runtimeDirectory: paths.runtimeDirectory,
      executionShellCli: false,
      automationSmokeDirectory: process.env.OPENCRAFT_GATEWAY_RUN_DIR || undefined,
      terminalOwner: { directory: join(home, 'terminal'), endpoint: workspace.sockets.terminal, tokenFile: workspace.tokenFiles.terminal },
      fileSystemOwner: { endpoint: workspace.sockets.files, tokenFile: workspace.tokenFiles.files },
      browserOwnerSocket: workspace.sockets.browser,
      ...(codexOnly ? { engines: [], defaultEngine: 'codex', engineHostDescriptor: undefined } : {
        engineHostDescriptor: workspace.piDescriptor,
        startAgentHost: options => attachDshHost(workspace.dshDescriptor, options.dataDirectory, options.machineIdentity.machineId),
      }),
      codexCoreEndpoint: paths.coreEndpoint,
      codexCoreAuthToken: token,
      codexRuntime: workspace.codexRuntime,
      ...(bridgePrograms ? { codexBridgePrograms: bridgePrograms } : {}),
      getExecutionHealth: async () => ({
        ...(lastHealth && performance.now() - lastHealth.observedAt < 12_000 ? lastHealth.health : unavailableHealth),
        ...(compositionSha256 ? { gatewayArtifacts: {
        compositionSha256,
        ...(web ? { webSha256: web.sha256, webBuildId: web.buildId } : {}),
      } } : {}) }),
    }, composition);
  } catch (error) {
    await workspace.close().catch(() => {});
    throw error;
  }
  void observe().catch(error => {
    if (!observation.signal.aborted) console.error('Gateway execution observation stopped', error);
  });
  console.log(`OpenCraft WebUI: ${app.url}`);
  let closing;
  const stop = () => closing ??= (async () => {
    observation.abort();
    // A stuck peer can leave cleanup unconfirmed. Leave time to report that
    // failure before Compose's 30s grace expires; still await the app's flush.
    const deadline = new AbortController();
    const closeWorkspace = Promise.race([
      workspace.close(),
      delay(25_000, undefined, { signal: deadline.signal }).then(() => {
        throw new Error('Gateway workspace shutdown is unconfirmed');
      }),
    ]).finally(() => deadline.abort());
    const results = await Promise.allSettled([app.close(), closeWorkspace]);
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  })().then(() => process.exit(0), () => {
    console.error('Gateway shutdown did not confirm cleanup');
    process.exit(1);
  });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return app;
}

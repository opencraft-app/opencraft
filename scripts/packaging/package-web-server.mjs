#!/usr/bin/env node
import { SOURCE_FALLBACK_SIBLINGS, verifySiblingFiles } from './verify-sibling-files.mjs';
import { buildOwnerWorkers, buildStartedOwnerWorkers } from './owner-workers.mjs';
import { buildTerminalOwnerRuntime } from './package-terminal-runtime.mjs';
import { buildConnectedAgentHistoryRuntime } from './package-connected-agent-history-runtime.mjs';
import { existsSync as existsSyncEntry, realpathSync as realpathSyncEntry } from 'node:fs';
import { packageBrowserRuntime } from './package-browser-runtime.mjs';
import { optimizeWebImages } from './optimize-web-images.mjs';
import { packageWebResources, copyPdfLicenses } from './package-web-resources.mjs';
import { splitProductPluginPacks } from '../../apps/headless-server/src/web-deployment/product-plugin-packs.mjs';
import { mkdir, readFile, writeFile, cp, rm, chmod, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { assertExecutionNativePayload } from '../server-deployment/native-preflight.mjs';
import { buildPiShellRuntime } from './package-pi-shell-runtime.mjs';
import { copyAllServerRuntime } from './package-mcp-app-runtime.mjs';
import { copySshRuntime } from './package-ssh-runtime.mjs';
import semver from 'semver';
import { assertHeadlessWebRelease } from '../../apps/headless-server/src/headless-web-release.mjs';
import { parseNpmPackResult } from '../web-deployment/npm-pack-result.mjs';
import { PACKAGE_NAME, PUBLIC_PACKAGE_NAME, RESOURCE_PACKAGE, assertPackageName } from '../web-deployment/package-identity.mjs';
import { sealPackage, npmPack } from '../full-release/producer.mjs';
import { fullComponents, prepareFullMetadata } from '../full-release/components.mjs';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { normalizeFullRuntimeEngines, packageFullRuntime } from '../full-release/package-runtime.mjs';
import { buildGitIdentityRuntime } from './package-git-identity-runtime.mjs';
import { buildConversationCli } from './build-conversation-cli.mjs';
import { verifyWorkspaceLinks } from './workspace-links.mjs';
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const temporaryWebPackagePrefix = () => join(tmpdir(), 'opencraft-web-package-');

export function executionModuleOptions(format) {
  return format === 'esm'
    ? { define: {}, banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" } }
    : { define: { 'import.meta.url': 'import_meta_url' }, banner: { js: "const import_meta_url = require('node:url').pathToFileURL(__filename).href;" } };
}
/**
 * The server's own Codex Engine Host and provider (startCodexEngineHost in
 * apps/opencraft-daemon/src/codex-bridge-stack.ts), in a directory beside the
 * release's execution programs: node-pty resolves to the release's native copy
 * (`nodePty`, relative to that directory).
 */
export async function buildCodexBridgeRuntime(directory, { nodePty = '../native/node-pty/lib/index.js' } = {}) {
  for (const [entry, target, format] of [
    ['apps/agent-bridge-host/src/main.ts', 'engine-host.mjs', 'esm'],
    ['apps/agent-bridge-host/src/storage.worker.ts', 'storage.worker.mjs', 'esm'],
    ['apps/agent-bridge-host/src/codex-main.ts', 'codex.cjs', 'cjs'],
  ]) await build({ nodePaths: [join(repositoryRoot, 'node_modules')], entryPoints: [resolve(repositoryRoot, entry)], outfile: join(directory, target),
    bundle: true, platform: 'node', format, target: 'node22', define: executionModuleOptions(format).define,
    external: ['bufferutil', 'utf-8-validate', 'cpu-features', '*.node'],
    plugins: [{ name: 'execution-pty', setup(builder) { builder.onResolve({ filter: /^node-pty$/ }, () => ({ path: nodePty, external: true })); } }],
    banner: executionModuleOptions(format).banner });
  await cp(join(repositoryRoot, 'apps/opencraft-daemon/src/codex-bridge-exit-with-parent.cjs'), join(directory, 'exit-with-parent.cjs'));
}

export async function packageWebServer({ version, webRoot = join(repositoryRoot, 'apps/workbench-web/dist'), output, execution = false, executionProfile = 'daemon', splitResources = process.env.OPENCRAFT_SPLIT_WEB_RESOURCES === '1', packageName = PACKAGE_NAME, resourcePackageName = RESOURCE_PACKAGE, registry = process.env.OPENCRAFT_NPM_REGISTRY, relayEntry = join(repositoryRoot, 'apps/relay-server/src/main.ts'), headlessGatewayEntry = join(repositoryRoot, 'scripts/server-deployment/headless-gateway.mjs'), additionalGitRuntimeEntries = [], additionalRuntimeAssets = [], fullUpgradeProfile = null, fullRelease = null, fullReleaseTrust = null, fullRuntimeEngines = undefined, completeRuntime = false, dryRun = false, prepareOnly = false }) {
  if (prepareOnly && !fullRelease) throw new Error('Prepared trees require a signed full release');
  if (completeRuntime && !fullRelease && !dryRun) throw new Error('Complete unsigned payloads are supported only for dry-run');
  assertPackageName(packageName); assertPackageName(resourcePackageName);
  if (packageName === resourcePackageName) throw new Error('Web and resource packages must have different names');
  if (!['daemon', 'headless'].includes(executionProfile) || (!execution && executionProfile !== 'daemon')) throw new Error('Invalid execution profile');
  if (executionProfile === 'headless') await assertHeadlessWebRelease(webRoot);
  if (!semver.valid(version)) throw new Error('Set OPENCRAFT_RELEASE_VERSION to an exact npm version');
  const directory = resolve(output ?? await mkdtemp(temporaryWebPackagePrefix()));
  const packageRoot = join(directory, 'package');
  await mkdir(directory, { recursive: true });
  await rm(packageRoot, { recursive: true, force: true });
  await mkdir(join(packageRoot, 'runtime'), { recursive: true });
  const manifest = JSON.parse(await readFile(join(repositoryRoot, 'deploy/web-server/package.json'), 'utf8'));
  manifest.name = packageName;
  if (registry) {
    const url = new URL(registry);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid npm registry');
    manifest.publishConfig.registry = registry;
  }
  const web = JSON.parse(await readFile(join(webRoot, 'version.json'), 'utf8'));
  if (typeof web.buildId !== 'string') throw new Error('Build the Web release before packaging');
  await cp(webRoot, join(packageRoot, 'web'), { recursive: true, filter: source => !source.endsWith('.map') });
  const productPlugins = await splitProductPluginPacks(join(packageRoot, 'web'), join(packageRoot, 'runtime/product-plugins'));
  for (const family of ['inter', 'jetbrains-mono']) {
    const target = join(packageRoot, 'web/licenses/fonts', family);
    await mkdir(target, { recursive: true });
    await cp(join(repositoryRoot, 'node_modules/@fontsource-variable', family, 'LICENSE'), join(target, 'LICENSE'));
  }
  const images = await optimizeWebImages(join(packageRoot, 'web/assets/skills'));
  const resources = splitResources ? await packageWebResources({ repositoryRoot, packageRoot, directory, version, buildId: web.buildId, packageName: resourcePackageName, registry }) : null;
  if (!resources) await copyPdfLicenses(repositoryRoot, packageRoot);
  await rm(join(packageRoot, 'web/optional-assets.json'), { force: true });
  const indexPath = join(packageRoot, 'web/index.html');
  const html = await readFile(indexPath, 'utf8');
  await writeFile(indexPath, html.replace('</head>', `<meta name="opencraft-web-updates" content="/__opencraft_updates">${resources ? `<meta name="opencraft-web-resources" content="${web.buildId}">` : ''}</head>`));
  manifest.version = version;
  await buildConversationCli(join(packageRoot, 'runtime/opencraft-cli.mjs'));
  manifest.opencraftWeb = { userPlugins: 1, schemaVersion: 1, workerProtocol: 1, buildId: web.buildId, ...(productPlugins ? { productPlugins } : {}), ...(resources ? { resources: { packageName: resources.packageName, version, buildId: web.buildId, integrity: resources.integrity } } : {}) };
  await writeFile(join(packageRoot, 'package.json'), JSON.stringify(manifest, null, 2));
  await cp(join(repositoryRoot, 'docs/operations/web-deployment.md'), join(packageRoot, 'README.md'));
  await cp(join(repositoryRoot, 'LICENSE'), join(packageRoot, 'LICENSE'));
  const unit = await readFile(join(repositoryRoot, 'deploy/web-server/opencraft-web.service'), 'utf8');
  await writeFile(join(packageRoot, 'opencraft-web.service'), unit.replace(`node_modules/${PUBLIC_PACKAGE_NAME}/`, `node_modules/${packageName}/`));
  for (const entry of ['cli', 'worker', 'controlled-registry', 'prefetch']) {
    await build({ entryPoints: [join(repositoryRoot, `scripts/web-deployment/${entry}.mjs`)], outfile: join(packageRoot, `runtime/${entry}.mjs`),
      bundle: true, platform: 'node', format: 'esm', target: 'node22',
      external: ['bufferutil', 'utf-8-validate', 'cpu-features', '*.node'],
      define: { 'process.env.OPENCRAFT_NPM_PACKAGE_NAME': JSON.stringify(packageName), 'process.env.OPENCRAFT_NPM_RESOURCE_PACKAGE_NAME': JSON.stringify(resourcePackageName), 'process.env.OPENCRAFT_FULL_RELEASE_TRUST_JSON': JSON.stringify(JSON.stringify(fullReleaseTrust)) },
      banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" } });
  }
  await build({ entryPoints: [join(repositoryRoot, 'scripts/full-upgrade/cli.mjs')], outfile: join(packageRoot, 'runtime/upgrade-inspect.mjs'),
    bundle: true, platform: 'node', format: 'esm', target: 'node24',
    define: { 'process.env.OPENCRAFT_FULL_RELEASE_TRUST_JSON': JSON.stringify(JSON.stringify(fullReleaseTrust)),
      'process.env.OPENCRAFT_FULL_UPGRADE_PROFILE_JSON': JSON.stringify(JSON.stringify(fullUpgradeProfile)) } });
  for (const entry of ['agent', 'helper', 'watchdog', 'control', 'parent', 'install', 'acp-host-owner', 'pi-host-owner']) {
    await build({ entryPoints: [join(repositoryRoot, `scripts/full-upgrade/${entry}.mjs`)], outfile: join(packageRoot, `runtime/upgrade-${entry}.mjs`),
      bundle: true, platform: 'node', format: 'esm', target: 'node24',
      define: { 'process.env.OPENCRAFT_FULL_RELEASE_TRUST_JSON': JSON.stringify(JSON.stringify(fullReleaseTrust)) } });
  }
  // Independent relay/admin entry points travel with the same fixed-source artifact;
  // they remain inactive unless the operator configures a separate deployment.
  for (const [entry, name] of [[resolve(relayEntry), 'relay'], ...['access-admin', 'automation-migrate', 'hub-admin', 'human-account', 'relay-cluster-admin', 'ssh-keys'].map(name => [join(repositoryRoot, `scripts/admin/${name}.ts`), name])]) {
    await build({ nodePaths: [join(repositoryRoot, "node_modules")], entryPoints: [entry], outfile: join(packageRoot, `runtime/${name}.mjs`), bundle: true,
      platform: 'node', format: 'esm', target: 'node24',
      define: { 'process.env.OPENCRAFT_RELAY_SOURCE_REVISION': JSON.stringify(web.sourceRevision ?? null), 'process.env.OPENCRAFT_RELAY_BUILD_ID': JSON.stringify(web.buildId) },
      banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" } });
  }
  await cp(join(repositoryRoot, 'apps/relay-server/src/default-server.webp'), join(packageRoot, 'runtime/default-server.webp'));
  // Product-owned files referenced through import.meta.url must ship before sealing.
  for (const { source, target } of additionalRuntimeAssets) {
    const destination = resolve(packageRoot, 'runtime', target);
    const within = relative(join(packageRoot, 'runtime'), destination);
    if (!within || within.startsWith('..') || within.startsWith('/')) throw new Error('Invalid runtime asset target');
    await mkdir(dirname(destination), { recursive: true });
    await cp(source, destination, { errorOnExist: true, force: false });
  }
  for (const [entry, name] of [['apps/observability-service/service.mjs','observe-service'],['apps/observability-cli/main.mjs','observe-cli']]) {
    await build({entryPoints:[join(repositoryRoot,entry)],outfile:join(packageRoot,`runtime/${name}.mjs`),bundle:true,platform:'node',format:'esm',target:'node24',define:{'process.env.OPENCRAFT_OBSERVE_SOURCE_REVISION':JSON.stringify(web.sourceRevision??null),'process.env.OPENCRAFT_OBSERVE_BUILD_ID':JSON.stringify(web.buildId)}});
  }
  await cp(join(repositoryRoot,'runtime/skills/opencraft-observe'),join(packageRoot,'runtime/skills/opencraft-observe'),{recursive:true});
  await cp(join(repositoryRoot,'deploy/observability'),join(packageRoot,'runtime/observability'),{recursive:true});
  manifest.bin['opencraft-observe']='runtime/observe-cli.mjs';
  await chmod(join(packageRoot,'runtime/observe-cli.mjs'),0o755);
  await writeFile(join(packageRoot,'package.json'),JSON.stringify(manifest,null,2));
  const profileEngines = fullRuntimeEngines === undefined ? null : normalizeFullRuntimeEngines(fullRuntimeEngines);
  if (execution) {
    await buildGitIdentityRuntime(join(packageRoot, 'runtime'), additionalGitRuntimeEntries);
    await mkdir(join(packageRoot, 'execution'));
    await cp(join(repositoryRoot,'apps/personal-assistant/src/adapters/sqlite/schema.sql'),join(packageRoot,'execution/schema.sql'));
    for (const [entry, target, format] of [
      [executionProfile === 'headless' ? headlessGatewayEntry : 'scripts/server-deployment/gateway.mjs', 'gateway.mjs', 'esm'],
      ['apps/opencraft-daemon/src/bin.ts', 'daemon.cjs', 'cjs'],
      ['apps/headless-server/src/remote-browser/state.worker.ts', 'browser-state-worker.mjs', 'esm'],
      ['apps/headless-server/src/assets-runtime.worker.ts','assets-runtime-worker.mjs','esm'],
      ['apps/local-agent-host/src/dsh-session-routing.worker.ts', 'dsh-session-routing-worker.mjs', 'esm'],
      ['scripts/server-deployment/dsh-consumer-receipts.worker.ts', 'dsh-consumer-receipts-worker.mjs', 'esm'],
      ['apps/opencraft-daemon/src/token-usage-query-worker.ts', 'token-usage-query-worker.mjs', 'esm'],
      ['apps/personal-assistant/src/runtime/assistant-server.mjs', 'assistant-server.mjs', 'esm'],
      ['packages/access-control/src/orchestration-runtime.worker.ts', 'orchestration-runtime-worker.mjs', 'esm'],
      ['packages/web-push-node/src/store.worker.ts', 'push-storage-worker.mjs', 'esm'],
      // The gateway's Codex bridge receipt inbox (BridgeGateway) runs in this worker.
      ['apps/agent-bridge-host/src/storage.worker.ts', 'storage.worker.mjs', 'esm'],
      ['plugins/assets/src/server/assets-configuration.worker.ts', 'assets-configuration-worker.mjs', 'esm'],
      ['packages/access-control/src/server-spaces.worker.ts', 'server-spaces-worker.mjs', 'esm'],
      ['packages/native-history-node/src/transcript-cache-storage.worker.ts', 'transcript-cache-storage-worker.mjs', 'esm'],
      ['apps/local-agent-host/src/dsh-capability-plugin.mjs', 'dsh-capability-plugin.mjs', 'esm'],
      ['apps/local-agent-host/src/dsh-acp-execution-environment.mjs', 'dsh-acp-execution-environment.mjs', 'esm'],
      ['scripts/server-deployment/dsh-host.mjs', 'dsh-host.mjs', 'esm'],
      ['scripts/server-deployment/engine-host.mjs', 'engine-host.mjs', 'esm'],
      ['scripts/server-deployment/acp-host.mjs', 'acp-host.mjs', 'esm'],
      ['scripts/server-deployment/sandbox-command.mjs', 'sandbox-command.mjs', 'esm'],
      ['scripts/server-deployment/dsh-terminal-agent.mjs', 'dsh-terminal-agent.mjs', 'esm'],
    ]) {
      await build({ nodePaths: [join(repositoryRoot, 'node_modules')], entryPoints: [resolve(repositoryRoot, entry)], outfile: join(packageRoot, 'execution', target),
        bundle: true, platform: 'node', format, target: 'node22', define:{...executionModuleOptions(format).define,'process.env.OPENCRAFT_OBSERVE_SOURCE_REVISION':JSON.stringify(web.sourceRevision??null),'process.env.OPENCRAFT_OBSERVE_BUILD_ID':JSON.stringify(web.buildId)}, external: ['bufferutil', 'utf-8-validate', 'cpu-features', '*.node', '@earendil-works/pi-*', '@earendil-works/chord'],
        plugins: [{ name: 'execution-pty', setup(builder) { builder.onResolve({ filter: /^node-pty$/ }, () => ({ path: './native/node-pty/lib/index.js', external: true })); builder.onResolve({ filter: /^ssh2$/ }, () => ({ path: './native/node_modules/ssh2/lib/index.js', external: true })); } }],
        banner: executionModuleOptions(format).banner });
    }
    // Both execution profiles run Codex through the provider bridge by default.
    await buildCodexBridgeRuntime(join(packageRoot, 'execution/codex-bridge'));
    await buildOwnerWorkers(join(packageRoot, 'execution'), { target: 'node22' });
    // Opt-in deployment tooling only; packaging never changes a host unit or policy.
    await cp(join(repositoryRoot, 'scripts/server-deployment/tool-memory-guard.py'), join(packageRoot, 'runtime/tool-memory-guard.py'));
    await cp(join(repositoryRoot, 'scripts/server-deployment/prepare-tool-memory-guard.mjs'), join(packageRoot, 'runtime/prepare-tool-memory-guard.mjs'));
    await cp(join(repositoryRoot, 'config/tool-memory-guard.json'), join(packageRoot, 'runtime/tool-memory-guard.sample.json'));
    await chmod(join(packageRoot, 'runtime/prepare-tool-memory-guard.mjs'), 0o755);
    manifest.bin['opencraft-tool-memory-prepare'] = 'runtime/prepare-tool-memory-guard.mjs';
    await buildPiShellRuntime(join(packageRoot, 'execution'));
    await buildTerminalOwnerRuntime(join(packageRoot, 'execution'));
    // The daemon and DSH Host read connected agents' native history in this Worker.
    await buildConnectedAgentHistoryRuntime(join(packageRoot, 'execution'));
    if (executionProfile === 'headless') {
      await packageBrowserRuntime(join(packageRoot, 'runtime/browser'));
      await copySshRuntime(join(packageRoot, 'execution/native/node_modules'));
      const appRuntime = await copyAllServerRuntime(join(packageRoot, 'node_modules'));
      manifest.dependencies = { ...manifest.dependencies, ...appRuntime };
      manifest.bundleDependencies = [...(manifest.bundleDependencies || []), ...Object.keys(appRuntime)];
    }
    // Both standalone and daemon Hosts mount these persistence/projection patches.
    const desktop = JSON.parse(await readFile(join(repositoryRoot, 'apps/desktop/package.json'), 'utf8'));
    for (const entry of desktop.build.extraResources.filter(entry => entry.to.startsWith('runtime/dsh/') && entry.from.startsWith('../local-agent-host/src/'))) {
      const destination = join(packageRoot, 'execution', relative('runtime/dsh', entry.to));
      await mkdir(dirname(destination), { recursive: true });
      await cp(resolve(repositoryRoot, 'apps/desktop', entry.from), destination);
    }
    const ptyRoot = join(repositoryRoot, 'node_modules/node-pty');
    const prebuild = `prebuilds/${process.platform}-${process.arch}`;
    await cp(ptyRoot, join(packageRoot, 'execution/native/node-pty'), {
      recursive: true, dereference: true,
      filter: path => {
        const name = relative(ptyRoot, path).replaceAll('\\', '/');
        if (!name || ['package.json', 'LICENSE', 'lib', 'build', 'build/Release', 'prebuilds', prebuild].includes(name)) return true;
        if (name.startsWith('lib/')) return name.endsWith('.js') || name.endsWith('.d.ts');
        return (name.startsWith('build/Release/') || name.startsWith(`${prebuild}/`))
          && /(?:\.node|\.dll|\.exe|\/spawn-helper)$/.test(name);
      },
    });
    await assertExecutionNativePayload(packageRoot);
    const nodeMajor = Number(process.versions.node.split('.')[0]);
    manifest.engines.node = `>=${nodeMajor} <${nodeMajor + 1}`;
    manifest.os = [process.platform];
    manifest.cpu = [process.arch];
    const executionManifest = { protocolVersion: 1, platform: process.platform, arch: process.arch, nodeAbi: process.versions.modules, profile: executionProfile,
      ...(executionProfile === 'headless' ? { independentDshHost: 1, independentEngineHost: 1, independentAcpHost: 1, storageWriterProtocol: 2 } : {}) };
    if (profileEngines) {
      const executionEngines = profileEngines.filter(engine => engine === 'dsh' || engine === 'pi');
      if (!executionEngines.length) throw new Error('Full runtime profile must enable an execution engine');
      executionManifest.engines = executionEngines;
      executionManifest.defaultEngine = executionEngines.includes('dsh') ? 'dsh' : 'pi';
    }
    manifest.opencraftExecution = executionManifest;
    await writeFile(join(packageRoot, 'package.json'), JSON.stringify(manifest, null, 2));
    await cp(join(repositoryRoot, 'deploy/web-server/opencraft-execution.service'), join(packageRoot, 'opencraft-execution.service'));
    await cp(join(repositoryRoot, 'deploy/web-server/opencraft-engine-host.service'), join(packageRoot, 'opencraft-engine-host.service'));
    await cp(join(repositoryRoot, 'deploy/web-server/opencraft-dsh-host.service'), join(packageRoot, 'opencraft-dsh-host.service'));
    await cp(join(repositoryRoot, 'deploy/web-server/opencraft-acp-host.service'), join(packageRoot, 'opencraft-acp-host.service'));
    // Every file an execution bundle starts from beside itself must have been built beside it.
    await verifySiblingFiles(join(packageRoot, 'execution'), { nested: ['codex-bridge'], optional: { ...SOURCE_FALLBACK_SIBLINGS,
      'personal-git-worker.mjs': 'built into runtime/; the headless gateway is given that path (headless-gateway-application.mjs)' } });
  }
  // Build the owners needed by the runtime bundles, including the Hub state
  // Worker and its lock Worker, then verify every runtime sibling reference.
  await buildStartedOwnerWorkers(join(packageRoot, 'runtime'));
  await verifySiblingFiles(join(packageRoot, 'runtime'), { optional: SOURCE_FALLBACK_SIBLINGS });
  await chmod(join(packageRoot, 'runtime/cli.mjs'), 0o755);
  const complete = completeRuntime || (fullRelease && !fullRelease.template.updater.bridge);
  if (complete) {
    if (!execution || executionProfile !== 'headless' || splitResources || (fullRelease && fullRelease.template.updater.bridge)) throw new Error('Full release requires an unsplit Headless package and non-bridge metadata');
    manifest.files.push('full/'); manifest.license = 'MIT-0';
    await writeFile(join(packageRoot, 'package.json'), JSON.stringify(manifest, null, 2));
    await packageFullRuntime({ repositoryRoot, packageRoot, sourceRevision: web.sourceRevision, buildId: web.buildId, engines: fullRuntimeEngines });
    await prepareFullMetadata(packageRoot);
  }
  if (dryRun) {
    if (fullRelease) throw new Error('Use final sealer dry-run for signed releases');
    const result = await npmPack(packageRoot, directory, true), files = [];
    for (const file of result.files) {
      const hash = createHash('sha256'); for await (const chunk of createReadStream(join(packageRoot, file.path))) hash.update(chunk);
      files.push([file.path, hash.digest('hex'), file.size, file.mode & 0o111 ? '0755' : '0644']);
    }
    files.sort((a, b) => Buffer.compare(Buffer.from(a[0]), Buffer.from(b[0])));
    const components = complete ? fullComponents(files, manifest, { release: { source: { revision: web.sourceRevision } } }) : [];
    return { version, buildId: web.buildId, sourceRevision: web.sourceRevision, packageRoot, dryRun: true, integrity: result.integrity,
      compressedBytes: result.size, unpackedBytes: result.unpackedSize, entries: result.entryCount, components };
  }
  if (fullRelease) {
    const result = await sealPackage({ packageRoot, directory, ...fullRelease, prepareOnly });
    if (result.preparedTree) return { version, buildId: web.buildId, packageRoot, images, preparedTree: result.preparedTree, fullRelease: result.fullRelease };
    return { version, buildId: web.buildId, packageRoot, archive: join(directory, result.filename), integrity: result.integrity, sha: result.shasum, images, fullRelease: result.fullRelease };
  }
  const { stdout } = await promisify(execFile)('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', directory], { cwd: packageRoot, maxBuffer: 16 * 1024 * 1024 });
  const result = parseNpmPackResult(JSON.parse(stdout));
  return { version, buildId: web.buildId, packageRoot, archive: join(directory, result.filename), integrity: result.integrity, sha: result.shasum, images, ...(resources ? { resources } : {}) };
}
export async function packageWebServerFromEnvironment(composition = {}) {
  return packageWebServer({ version: process.env.OPENCRAFT_RELEASE_VERSION,
    execution: process.env.OPENCRAFT_PACKAGE_EXECUTION === '1',
    executionProfile: process.env.OPENCRAFT_EXECUTION_PROFILE || 'daemon',
    prepareOnly: process.env.OPENCRAFT_PACKAGE_PREPARE_ONLY === '1',
    completeRuntime: process.env.OPENCRAFT_PACKAGE_FULL_RELEASE === '1',
    fullRuntimeEngines: process.env.OPENCRAFT_FULL_RUNTIME_ENGINES?.split(',').map(value => value.trim()).filter(Boolean),
    dryRun: process.env.OPENCRAFT_PACKAGE_DRY_RUN === '1',
    output: process.env.OPENCRAFT_WEB_PACKAGE_OUTPUT, ...composition });
}
if (process.argv[1] && existsSyncEntry(process.argv[1]) && realpathSyncEntry(process.argv[1]) === realpathSyncEntry(new URL(import.meta.url))) {
  verifyWorkspaceLinks();
  console.log(JSON.stringify(await packageWebServerFromEnvironment(), null, 2));
}

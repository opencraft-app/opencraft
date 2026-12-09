import { AssertionSigner, readPrivateJson, type IdentityProvider } from '@opencraft/identity-core/node';
import { createRelayServer, type RelayEntryIdentity, type RelayIngress, type RelayRequestHandler, type RelayRoute, type RelayUpgradeHandler } from './server.js';
import { createServer as createHttpsServer } from 'node:https';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Principal } from '@opencraft/identity-core';
import type { RelayServerDirectory } from './server.js';
import type { EntryOriginResolver } from './authentication.js';
import { readFile } from 'node:fs/promises';
import { createPrivateKey, createPublicKey, createHash } from 'node:crypto';
import type { HubNetwork } from '@opencraft/hub-network/node';
import { openHubNetwork } from '@opencraft/hub-network/open';
import { HUB_CONTROL_PATH, HUB_DATA_PATH, publicOrigin } from '@opencraft/hub-network';
import { MACHINE_GATEWAY_CONTROL_PATH, MACHINE_GATEWAY_DATA_PATH, machineEnrollmentRequest } from '@opencraft/relay-protocol';
import { parseSelectionDefaults, parseServerPaths, type ServerPaths } from './selection.js';
import { RelayRedis, readRelayRedisConfiguration } from './redis.js';
import { RedisRelayCluster } from './cluster.js';
import type { RelayHub } from './cluster-port.js';
import { parseCidr, createSourceAllowList } from './cidr.js';
import { createSourceEnrollmentIngress, HUB_ENROLLMENT_PATH } from './source-enrollment.js';
import { createChannelCallbackIngress, parseChannelCallbacks } from './channel-callback.js';
import { SelectionDirectory } from './selection-directory.js';
import { openServerPresentation } from './selection-presentation.js';

export interface RelayAuthenticationConfiguration {
  issuer: string;
  privateKey: string;
  origin: string;
  providers: string[];
}
export interface RelayConfiguration {
  schemaVersion: 1;
  host: '127.0.0.1' | '0.0.0.0';
  port: number;
  routes: { instanceId: string; origin: string; credential: string; name?: string }[];
  machineGateway?: { credentialFile: string; origin: string };
  authentication?: RelayAuthenticationConfiguration;
  tlsCertFile?: string;
  tlsKeyFile?: string;
  tlsTermination?: 'trusted-proxy';
  serverSelection?: boolean;
  serverSelectionDefaultsFile?: string;
  serverPresentationFile?: string;
  serverPaths?: ServerPaths;
  clusterFile?: string;
  hubNetwork?: { stateFile: string; operatorCredentialFile: string; caFile?: string; tlsCertFile?: string; tlsKeyFile?: string; port?: number;
    /** Machines whose direct TLS peer address is inside these networks may join this Hub by address. */
    sourceEnrollment?: { cidrs: string[] } };
  /** Provider webhooks forwarded over the Hub to the gateway that owns the channel. */
  channelCallbacks?: { path: string; provider: string; hubId: string; origin: string; timeoutMs?: number }[];
}
/** Trusted server composition, never a module named by browser or private JSON input. */
export interface RelayIdentityAdapter {
  provider: IdentityProvider;
  close(): void | Promise<void>;
}
export type OpenRelayHubStream = (target: { hubId: string; origin: string }, signal: AbortSignal) => Promise<Duplex>;

export interface RelayComposition {
  peerRequestPaths?: readonly string[];
  /**
   * Trusted pre-routing hooks, run in order after admission and before every
   * core route except `/__opencraft_relay/*` and `/__opencraft_hub/*`. A handler
   * returns true when it owns the response or socket. A throw fails that request
   * closed (503, or a destroyed socket) instead of falling through. Handled
   * requests and upgrades count toward drain; after close() resolves no handler
   * runs again and their sockets are destroyed. The composition owns any
   * resources the handlers hold and releases them after close().
   */
  requestHandlers?: readonly RelayRequestHandler[];
  upgradeHandlers?: readonly RelayUpgradeHandler[];
  createIngress?: (services: { beginEntryAuthentication: (request: IncomingMessage, response: ServerResponse) => Promise<void>; hub?: RelayHub; sharedRedis?: RelayRedis; openHubStream?: OpenRelayHubStream; listServers: (principal: Principal) => Promise<RelayServerDirectory>; authenticateEntryRequest: (request: IncomingMessage) => Promise<RelayEntryIdentity | null> }) => RelayIngress | Promise<RelayIngress>;
  entryOrigin?: EntryOriginResolver;
  createIdentity?: (configuration: Readonly<RelayAuthenticationConfiguration>) => Promise<RelayIdentityAdapter>;
  build?: { sourceRevision: string | null; buildId: string | null };
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function only(value: Record<string, unknown>, keys: readonly string[]) { return Object.keys(value).every(key => keys.includes(key)); }
// 0 is an explicit request for a kernel-assigned port (local/test instances);
// deployed configurations keep a stable nonzero port.
function port(value: unknown) { return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 65535; }
function file(value: unknown) { return typeof value === 'string' && value.startsWith('/') && !value.includes('\0'); }

export function parseRelayConfiguration(value: unknown): RelayConfiguration {
  if (!record(value) || value.schemaVersion !== 1 || !port(value.port) || !['127.0.0.1', '0.0.0.0'].includes(String(value.host)) || !Array.isArray(value.routes)
    || !only(value, ['schemaVersion', 'machineGateway', 'authentication', 'port', 'host', 'routes', 'tlsCertFile', 'tlsKeyFile', 'tlsTermination', 'hubNetwork', 'serverSelection', 'serverSelectionDefaultsFile', 'serverPresentationFile', 'serverPaths', 'clusterFile', 'channelCallbacks'])) throw new Error('Invalid relay configuration');
  if (value.machineGateway !== undefined) {
    const gateway = value.machineGateway;
    if (!record(gateway) || !only(gateway, ['credentialFile', 'origin']) || !file(gateway.credentialFile)) throw new Error('Invalid machine gateway configuration');
    publicOrigin(gateway.origin);
  }
  if (value.clusterFile !== undefined && (!file(value.clusterFile) || !value.hubNetwork)) throw new Error('Redis relay requires a private cluster file and initial Hub identity');
  // A Redis cluster advertises its public port before the main listener binds,
  // so an ephemeral port cannot be published safely.
  if (value.port === 0 && value.clusterFile !== undefined) throw new Error('Ephemeral Relay ports require a single-node Hub');
  if (value.serverSelection !== undefined && typeof value.serverSelection !== 'boolean') throw new Error('Invalid server selection policy');
  if (value.serverSelectionDefaultsFile !== undefined && (value.serverSelection !== true || !file(value.serverSelectionDefaultsFile))) throw new Error('Invalid selection defaults configuration');
  if (value.serverPresentationFile !== undefined && (value.serverSelection !== true || !file(value.serverPresentationFile))) throw new Error('Invalid server presentation configuration');
  if (value.serverPaths !== undefined) {
    if (value.serverSelection !== true) throw new Error('Server paths require server selection');
    parseServerPaths(value.serverPaths);
  }
  if (value.tlsTermination !== undefined && value.tlsTermination !== 'trusted-proxy') throw new Error('Invalid TLS termination policy');
  if ((value.tlsCertFile !== undefined || value.tlsKeyFile !== undefined) && (!file(value.tlsCertFile) || !file(value.tlsKeyFile))) throw new Error('Incomplete TLS configuration');
  if (!value.tlsCertFile && !(value.host === '127.0.0.1' || value.tlsTermination === 'trusted-proxy')) throw new Error('Public relay requires TLS or explicit trusted TLS termination');
  const auth = value.authentication;
  if (auth !== undefined) {
    if (!record(auth) || !only(auth, ['issuer', 'privateKey', 'origin', 'providers']) || typeof auth.issuer !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/u.test(auth.issuer)
      || typeof auth.privateKey !== 'string' || !Array.isArray(auth.providers) || !auth.providers.length || auth.providers.length > 64
      || auth.providers.some(provider => typeof provider !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/u.test(provider)) || new Set(auth.providers).size !== auth.providers.length) throw new Error('Invalid relay authentication configuration');
    publicOrigin(auth.origin);
    if (createPrivateKey(auth.privateKey).asymmetricKeyType !== 'ed25519') throw new Error('Relay assertions require Ed25519');
  }
  if (!auth && value.routes.length) throw new Error('Routes require an identity gateway');
  for (const route of value.routes) {
    if (!record(route) || !only(route, ['instanceId', 'name', 'origin', 'credential']) || typeof route.instanceId !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/u.test(route.instanceId)
      || typeof route.credential !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(route.credential)
      || (route.name !== undefined && (typeof route.name !== 'string' || !route.name.trim() || route.name.length > 128))) throw new Error('Invalid route');
    publicOrigin(route.origin);
  }
  const network = value.hubNetwork;
  if (network !== undefined) {
    if (!record(network) || !only(network, ['stateFile', 'operatorCredentialFile', 'caFile', 'tlsCertFile', 'tlsKeyFile', 'port', 'sourceEnrollment']) || !file(network.stateFile) || !file(network.operatorCredentialFile)
      || (network.caFile !== undefined && !file(network.caFile)) || (network.port !== undefined && (!port(network.port) || (network.port === value.port && network.port !== 0) || !file(network.tlsCertFile) || !file(network.tlsKeyFile)))
      || ((network.tlsCertFile !== undefined || network.tlsKeyFile !== undefined) && (!file(network.tlsCertFile) || !file(network.tlsKeyFile)))) throw new Error('Invalid Hub configuration');
    const enrollment = network.sourceEnrollment;
    if (enrollment !== undefined) {
      if (!record(enrollment) || !only(enrollment, ['cidrs']) || !Array.isArray(enrollment.cidrs) || !enrollment.cidrs.length || enrollment.cidrs.length > 64) throw new Error('Invalid source enrollment configuration');
      for (const cidr of enrollment.cidrs) parseCidr(cidr);
      // The source address is authority only on a TLS socket this process terminates itself.
      if (network.port === undefined && value.tlsCertFile === undefined) throw new Error('Source enrollment requires a relay-terminated TLS listener');
    }
  }
  if (value.channelCallbacks !== undefined) {
    if (!network) throw new Error('Channel callbacks require a Relay Hub network');
    parseChannelCallbacks(value.channelCallbacks);
  }
  return value as unknown as RelayConfiguration;
}

async function listen(server: Server, port: number, host: string): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    const failed = (error: Error) => { server.off('listening', ready); reject(error); };
    const ready = () => { server.off('error', failed); resolve(); };
    server.once('error', failed); server.once('listening', ready); server.listen(port, host);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Relay listener did not bind a TCP port');
  return address.port;
}
async function closeServer(server: Server | undefined) {
  if (!server) return;
  await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
}

/** Own all resources from acquisition through startup rollback and idempotent shutdown. */
export async function startRelayApplication(input: unknown, composition: RelayComposition = {}) {
  const config = parseRelayConfiguration(input), auth = config.authentication;
  if (auth && !composition.createIdentity) throw new Error('Configured identity gateway requires a server identity adapter');
  if (!auth && composition.createIdentity) throw new Error('Identity adapter requires explicit gateway configuration');
  const selectionDefaults = config.serverSelectionDefaultsFile ? parseSelectionDefaults(await readPrivateJson(config.serverSelectionDefaultsFile)) : undefined;
  const serverPresentation = config.serverPresentationFile ? await openServerPresentation(config.serverPresentationFile) : undefined;
  let identity: RelayIdentityAdapter | undefined, hub: HubNetwork | undefined, hubOwner: { close(): Promise<void> } | undefined;
  let redis: RelayRedis | undefined, cluster: RedisRelayCluster | undefined;
  let app: ReturnType<typeof createRelayServer> | undefined, listener: Server | undefined, peerListener: Server | undefined, mainPort = config.port,
    networkPort: number | undefined;
  let ingress: RelayIngress | undefined;
  let closing: Promise<void> | undefined;
  let draining: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    // Retire forwarding/upgrade streams before listeners and identity credentials.
    // allSettled ensures one failing disposer cannot leak another resource or lock.
    const failures: unknown[] = [];
    try { await app?.close(); } catch (error) { failures.push(error); }
    try { await ingress?.close?.(); } catch (error) { failures.push(error); }
    try { await hubOwner?.close(); } catch (error) { failures.push(error); }
    for (const result of await Promise.allSettled([cluster?.close(), closeServer(peerListener), listener !== app?.server ? closeServer(listener) : undefined])) {
      if (result.status === 'rejected') failures.push(result.reason);
    }
    try { await identity?.close(); } catch (error) { failures.push(error); }
    if (!cluster) redis?.close();
    if (failures.length) throw new AggregateError(failures, 'Relay shutdown failed');
  })();
  const drainAndClose = (options: { propagationMs?: number; timeoutMs?: number } = {}) => {
    const propagationMs = options.propagationMs ?? 5_000, timeoutMs = options.timeoutMs ?? 45_000;
    if (![propagationMs, timeoutMs].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 600_000)) throw new Error('Invalid relay drain budget');
    if (closing) return closing;
    return draining ??= (async () => {
      app?.beginDrain();
      // The application, peer links and Redis remain alive during endpoint propagation.
      if (propagationMs) await new Promise(resolve => setTimeout(resolve, propagationMs));
      app?.stopAdmission();
      const deadline = performance.now() + timeoutMs;
      try {
        while (!closing) {
          app?.handoffControls();
          if (!(app?.activeRequests() || app?.activeStreams() || cluster?.activeStreams() || hub?.activeStreams()) || performance.now() >= deadline) break;
          await new Promise(resolve => setTimeout(resolve, Math.min(50, Math.max(1, deadline - performance.now()))));
        }
      } finally { await close(); }
    })();
  };
  try {
    if (auth) {
      identity = await composition.createIdentity!(auth);
      if (!identity || typeof identity.close !== 'function' || typeof identity.provider?.authenticate !== 'function') throw new Error('Invalid server identity adapter');
      const adapter = identity, provider = adapter.provider;
      identity = { close: () => adapter.close(), provider: {
        authenticate: request => { const principal = provider.authenticate(request); return principal && auth.providers.includes(principal.provider) ? principal : null; },
        ...(provider.preparePrincipal ? { preparePrincipal: principal => provider.preparePrincipal!(principal) } : {}),
        ...(provider.trustedOrigin ? { trustedOrigin: request => provider.trustedOrigin!(request) } : {}),
        ...(provider.isCurrent ? { isCurrent: principal => auth.providers.includes(principal.provider) && provider.isCurrent!(principal) } : {}),
      } };
    }
    const provider = identity?.provider;
    const routes: RelayRoute[] = config.routes.map(route => ({ ...route, ...(route.name ? { name: route.name.trim() } : {}), identityProvider: provider!,
      signer: new AssertionSigner({ issuer: auth!.issuer, instanceId: route.instanceId, origin: route.origin }, auth!.privateKey) }));
    const authority = auth ? { issuer: auth.issuer, publicKey: createPublicKey(auth.privateKey).export({ format: 'pem', type: 'spki' }).toString(), providers: auth.providers } : undefined;
    const network = config.hubNetwork;
    const operator = network ? await readPrivateJson(network.operatorCredentialFile) : null;
    const operatorCredential = record(operator) ? operator.credential : null;
    if (network && (typeof operatorCredential !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(operatorCredential))) throw new Error('Invalid private operator credential');
    if (config.clusterFile) {
      redis = await RelayRedis.connect(await readRelayRedisConfiguration(config.clusterFile));
      cluster = new RedisRelayCluster(redis, { nodeId: process.env.OPENCRAFT_RELAY_NODE_ID ?? '', advertiseHost: process.env.OPENCRAFT_RELAY_ADVERTISE_HOST ?? '',
        publicPort: config.port, stateFile: network!.stateFile, configurationHash: createHash('sha256').update(JSON.stringify(config)).digest('hex'),
        ...(authority ? { authority } : {}), ...(network!.caFile ? { ca: await readFile(network!.caFile, 'utf8') } : {}) });
    } else if (network) {
      const opened = await openHubNetwork(network.stateFile, { ...(authority ? { authority } : {}), localService: false, ...(network.caFile ? { ca: await readFile(network.caFile, 'utf8') } : {}) });
      hubOwner = opened; hub = opened.node;
    }
    // A single-node Hub persists through its owner Worker, so operator changes are durable commands.
    const localHub = hub;
    const relayHub: RelayHub | undefined = cluster?.hub ?? (localHub && {
      snapshot: () => localHub.snapshot(), routes: () => localHub.routes(),
      open: (...args: Parameters<HubNetwork['open']>) => localHub.open(...args),
      handleUpgrade: (...args: Parameters<HubNetwork['handleUpgrade']>) => localHub.handleUpgrade(...args),
      command: (input: Record<string, unknown>, operator: string) => localHub.apply(input, operator),
    });
    const openHubStream: OpenRelayHubStream | undefined = relayHub && (async ({ hubId, origin }, signal) => {
      signal.throwIfAborted();
      if (!relayHub.routes().some(route => route.service.hubId === hubId && route.service.origin === origin)) {
        throw new Error('Relay Hub service unavailable');
      }
      return relayHub.open(hubId, undefined, signal);
    });
    const product = await composition.createIngress?.({ beginEntryAuthentication: (request, response) => app!.beginEntryAuthentication(request, response), hub: relayHub, sharedRedis: redis, openHubStream, listServers: principal => app!.listServers(principal), authenticateEntryRequest: request => app!.authenticateEntryRequest(request) });
    // Core ingress runs before product ingress; every part is retired by close().
    const ingresses: RelayIngress[] = [];
    if (network?.sourceEnrollment) ingresses.push(createSourceEnrollmentIngress({ hub: relayHub!, allowSource: createSourceAllowList(network.sourceEnrollment.cidrs), redis,
      reservedOrigins: [...(auth ? [auth.origin] : []), ...config.routes.map(route => route.origin)] }));
    if (config.channelCallbacks) ingresses.push(createChannelCallbackIngress(parseChannelCallbacks(config.channelCallbacks), openHubStream!));
    if (product) ingresses.push(product);
    ingress = ingresses.length <= 1 ? ingresses[0] : Object.assign((request: IncomingMessage, response: ServerResponse) => ingresses.some(handle => handle(request, response)), {
      close: async () => {
        const failures = (await Promise.allSettled(ingresses.map(part => part.close?.()))).flatMap(result => result.status === 'rejected' ? [result.reason] : []);
        if (failures.length) throw new AggregateError(failures, 'Relay ingress shutdown failed');
      } });
    const gatewayRaw = config.machineGateway ? await readPrivateJson(config.machineGateway.credentialFile) : null;
    const gatewayToken = record(gatewayRaw) ? gatewayRaw.credential : null;
    if (config.machineGateway && typeof gatewayToken !== 'string') throw new Error('Invalid machine gateway credential');
    app = createRelayServer(routes, {
      ...(config.machineGateway ? { machineGateway: { origin: config.machineGateway.origin, credential: gatewayToken as string } } : {}),
      ingress, requestHandlers: composition.requestHandlers, upgradeHandlers: composition.upgradeHandlers, serverSelection: config.serverSelection === true, selectionDefaults, serverPaths: config.serverPaths, ...(provider ? { authentication: { origin: auth!.origin, provider } } : {}),
      serverPresentation, ...(redis && config.serverSelection ? { selectionDirectory: new SelectionDirectory(redis) } : {}),
      ...(cluster ? { cluster } : {}),
      ...(relayHub ? { hub: relayHub, operator: { credential: operatorCredential as string }, networkRoute: service => {
        if (!authority || !provider || JSON.stringify(service.authority) !== JSON.stringify(authority)) return null;
        return { instanceId: service.hubId, hubId: service.hubId, origin: service.origin, credential: '', identityProvider: provider,
          signer: new AssertionSigner({ issuer: auth!.issuer, instanceId: service.hubId, origin: service.origin }, auth!.privateKey) };
      } } : {}), entryOrigin: composition.entryOrigin, build: composition.build });
    listener = config.tlsCertFile ? createHttpsServer({ cert: await readFile(config.tlsCertFile), key: await readFile(config.tlsKeyFile!) }) : app.server;
    if (listener !== app.server) {
      listener.maxConnections = 16_384; listener.headersTimeout = 15_000; listener.requestTimeout = 600_000; listener.maxRequestsPerSocket = 1000;
      listener.on('request', (req, res) => app!.server.emit('request', req, res));
      listener.on('upgrade', (req, socket, head) => app!.server.emit('upgrade', req, socket, head));
    }
    if (network?.port !== undefined) {
      peerListener = createHttpsServer({ cert: await readFile(network.tlsCertFile!), key: await readFile(network.tlsKeyFile!) }, (req, res) => {
        if ((config.machineGateway && machineEnrollmentRequest(req.url ?? '', req.method ?? ''))
          || composition.peerRequestPaths?.some(path => req.url?.startsWith(path))
          || (network.sourceEnrollment && req.url === HUB_ENROLLMENT_PATH)) { app!.server.emit('request', req, res); return; }
        res.writeHead(404); res.end();
      });
      peerListener.on('upgrade', (req, socket, head) => {
        const url = req.url ?? '';
        const allowedGatewayUpgrade = Boolean(config.machineGateway)
          && (url === MACHINE_GATEWAY_CONTROL_PATH || url === MACHINE_GATEWAY_DATA_PATH || machineEnrollmentRequest(url, req.method ?? '', true));
        if (!allowedGatewayUpgrade && ![HUB_CONTROL_PATH, HUB_DATA_PATH].includes(url)) { socket.destroy(); return; }
        app!.server.emit('upgrade', req, socket, head);
      });
      networkPort = await listen(peerListener, network.port, '0.0.0.0');
    }
    await cluster?.start();
    mainPort = await listen(listener, config.port, config.host);
    hub?.start(mainPort);
    return { server: listener, hub, close, drainAndClose, port: mainPort, networkPort };
  } catch (error) {
    try { await close(); } catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Relay startup and rollback failed'); }
    throw error;
  }
}

export async function runRelayCli(options: RelayComposition & { loadConfiguration?: (path: string) => Promise<unknown> } = {}) {
  const args = process.argv.slice(2);
  if (args[0] === 'init') {
    const directory = args[1];
    let origin = '';
    let port: number | undefined;
    let targetPort: number | undefined;
    for (let i = 2; i < args.length; i += 2) {
      const flag = args[i], val = args[i + 1];
      if (!val) throw new Error('Usage: opencraft-relay init /absolute/dir --origin https://relay.example.com [--port 8787] [--target-port 4200]');
      if (flag === '--origin') origin = val;
      else if (flag === '--port') port = Number(val);
      else if (flag === '--target-port') targetPort = Number(val);
      else throw new Error(`Unknown flag: ${flag}`);
    }
    if (!directory || !origin) {
      throw new Error('Usage: opencraft-relay init /absolute/dir --origin https://relay.example.com [--port 8787] [--target-port 4200]');
    }
    const { initializeSelfHostedRelayDirectory } = await import('./init.js');
    const initialized = await initializeSelfHostedRelayDirectory(directory, { origin, ...(port !== undefined ? { port } : {}), ...(targetPort !== undefined ? { targetPort } : {}) });
    console.log(JSON.stringify({ ok: true, relayConfigPath: initialized.relayConfigPath, connectionConfigPath: initialized.connectionConfigPath, origin: initialized.origin, instanceId: initialized.instanceId }));
    return initialized;
  }
  const [path, ...extra] = args;
  if (!path || extra.length) throw new Error('Usage: opencraft-relay /absolute/private-config.json | opencraft-relay init /absolute/dir --origin https://relay.example.com');
  const app = await startRelayApplication(await (options.loadConfiguration ?? readPrivateJson)(path), { ...options,
    build: options.build ?? { sourceRevision: process.env.OPENCRAFT_RELAY_SOURCE_REVISION ?? null, buildId: process.env.OPENCRAFT_RELAY_BUILD_ID ?? null } });
  console.log(`OpenCraft relay ready (http://127.0.0.1:${app.port})`);
  const shutdown = () => { process.off('SIGINT', shutdown); process.off('SIGTERM', shutdown); void app.drainAndClose().catch(() => { console.error('Relay shutdown failed'); process.exitCode = 1; }); };
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
  return app;
}

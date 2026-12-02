import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { createGunzip, createBrotliDecompress, createInflate } from 'node:zlib';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";
import WebSocket, { WebSocketServer } from "ws";
import { relayDuplex, relayIdleDeadline, bridgeRelayDuplex } from '@opencraft/relay-protocol/node';
import { AssertionSigner, ASSERTION_HEADER, type IdentityProvider } from "@opencraft/identity-core/node";
import {
  CONTROL_PATH,
  DATA_PATH,
  STREAM_HEADER,
  RELAY_PROTOCOL,
  MAX_RELAY_STREAMS,
  relayPathAllowed,
  DRAIN_HEADER,
  DRAIN_CAPABILITY,
  MACHINE_GATEWAY_CONTROL_PATH,
  MACHINE_GATEWAY_DATA_PATH,
  machineEnrollmentRequest,
  RELAY_MUX_PATH,
} from "@opencraft/relay-protocol";
import { NodeMuxRelayBridge, matchRouteSecret } from "./mux-bridge.js";
import { RelayAuthentication, type EntryOriginResolver } from './authentication.js';
import type { RelayClusterPort, RelayHub } from './cluster-port.js';
import { SERVERS_PATH, LEGACY_SERVERS_PATH, isServerPath, selectedPath, serverBase, selectorPage, scopedHtml, targetCookies, scopedCookies, selectionDefault, parseServerPaths, type SelectorRow, type ServerPaths } from './selection.js';
import { SelectionDirectory, type SelectionServer, type ServerObservation } from './selection-directory.js';
import type { ServerPresentation } from './selection-presentation.js';
import type { Principal } from '@opencraft/identity-core';
import type { HubService } from '@opencraft/hub-network';
import { HUB_CONTROL_PATH, HUB_DATA_PATH } from '@opencraft/hub-network';

export interface RelayEntryIdentity { principal: Principal; origin: string; }
export interface RelayServerDirectory { servers: SelectionServer[]; pending: boolean; }
export interface RelayIngress { (request: IncomingMessage, response: ServerResponse): boolean; close?: () => Promise<void>; }
/**
 * Trusted pre-routing extension. Returning `true` means the handler owns the
 * response (or upgraded socket); `false` must leave it untouched so the next
 * handler and then core routing run. See relay deployment docs for the
 * ordering, error and shutdown contract.
 */
export type RelayRequestHandler = (request: IncomingMessage, response: ServerResponse) => boolean | Promise<boolean>;
export type RelayUpgradeHandler = (request: IncomingMessage, socket: Duplex, head: Buffer) => boolean | Promise<boolean>;
/** Core relay and Hub endpoints are never offered to extension handlers. */
export function reservedRelayPath(url: string | undefined) { return /^\/__opencraft_(?:relay|hub|machine_gateway)(?:[/?]|$)/u.test(url ?? ''); }

export interface RelayRoute {
  readonly instanceId: string;
  readonly name?: string;
  readonly origin: string;
  readonly credential: string;
  readonly signer: AssertionSigner;
  readonly identityProvider: IdentityProvider;
  readonly hubId?: string;
}
interface Connection { instanceId: string; claim?: string; socket: WebSocket; streams: Set<Duplex>; alive: boolean; preservesStreams: boolean; detached: boolean; releaseRetained?: () => void; }
interface Pending { connection: Connection; token: string; accept: (socket: WebSocket) => void; reject: (error: Error) => void; }
function equal(a: string, b: string) { return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest()); }
function bearer(req: IncomingMessage) { const value = req.headers.authorization; return typeof value === 'string' && /^Bearer [A-Za-z0-9_-]{43}$/u.test(value) ? value.slice(7) : ''; }
function failure(response: ServerResponse, status: number) {
  if (response.headersSent) { response.destroy(); return; }
  response.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json' }); response.end(JSON.stringify({ error: status === 401 ? 'authentication_required' : status === 403 ? 'access_denied' : 'relay_unavailable' }));
}
function reject(socket: Duplex, code: number) { socket.end(`HTTP/1.1 ${code} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); }
/** Enterprise gateway identity headers; never forwarded from public input. */
export const identityHeaders: ReadonlySet<string> = new Set(['timestamp', 'signature', 'x-rio-seq', 'staffid', 'staffname', 'x-ext-data', 'x-tai-identity']);
export function createRelayServer(routes: readonly RelayRoute[], options: { authentication?: { origin: string; provider: IdentityProvider }; entryOrigin?: EntryOriginResolver; build?: { sourceRevision: string | null; buildId: string | null };
  ingress?: RelayIngress; requestHandlers?: readonly RelayRequestHandler[]; upgradeHandlers?: readonly RelayUpgradeHandler[];
  machineGateway?: { credential: string; origin: string };
  hub?: RelayHub; cluster?: RelayClusterPort; networkRoute?: (service: HubService) => RelayRoute | null; operator?: { credential: string }; serverSelection?: boolean; selectionDefaults?: ReadonlyMap<string, string>; serverPaths?: ServerPaths;
  selectionDirectory?: SelectionDirectory; serverPresentation?: () => Promise<ReadonlyMap<string, ServerPresentation>> } = {}) {
  if ((!routes.length && !options.hub && !options.machineGateway) || routes.length > 1000) throw new Error('Relay requires explicit routes');
  if (options.machineGateway && (!/^[A-Za-z0-9_-]{43}$/u.test(options.machineGateway.credential) || new URL(options.machineGateway.origin).origin !== options.machineGateway.origin)) throw new Error('Invalid machine gateway');
  const gatewayRoute = options.machineGateway ? { instanceId: 'personal-machine-owner', ...options.machineGateway } : undefined;
  const requestHandlers = [...options.requestHandlers ?? []], upgradeHandlers = [...options.upgradeHandlers ?? []];
  if ([...requestHandlers, ...upgradeHandlers].some(handler => typeof handler !== 'function') || requestHandlers.length > 64 || upgradeHandlers.length > 64) throw new Error('Invalid relay extension handlers');
  const byHost = new Map<string, RelayRoute>(), byId = new Map<string, RelayRoute>();
  for (const route of routes) {
    const url = new URL(route.origin);
    if (route.origin !== url.origin || !['http:', 'https:'].includes(url.protocol) || !/^[A-Za-z0-9_-]{43}$/u.test(route.credential)
      || route.signer.scope.instanceId !== route.instanceId || route.signer.scope.origin !== route.origin
      || (route.name !== undefined && (typeof route.name !== 'string' || !route.name.trim() || route.name.length>128))
      || (gatewayRoute && (route.instanceId === gatewayRoute.instanceId || equal(route.credential, gatewayRoute.credential)))
      || byHost.has(url.host) || byId.has(route.instanceId) || [...byId.values()].some(r => equal(r.credential, route.credential))) throw new Error('Invalid or duplicate relay route');
    byHost.set(url.host, route); byId.set(route.instanceId, route);
  }
  if (options.serverSelection && (!options.authentication || !routes.some(route => route.origin === options.authentication!.origin))) throw new Error('Server selection requires an authenticated entry route');
  if (options.entryOrigin && !options.serverSelection) throw new Error('Entry origins require shared server selection');
  const paths = options.serverPaths === undefined ? undefined : parseServerPaths(options.serverPaths);
  if (paths && (!options.serverSelection || (paths.defaultServer !== undefined
    && !routes.some(r => r.instanceId === paths.defaultServer && r.origin === options.authentication?.origin))
    || Object.entries(paths.aliases ?? {}).some(([id, label]) => routes.some(r => r.instanceId === label && r.instanceId !== id)))) throw new Error('Ambiguous or invalid server paths');
  const routeLabel = (id: string) => paths?.aliases && Object.hasOwn(paths.aliases, id) ? paths.aliases[id]! : id;
  const selectionDirectory = options.selectionDirectory ?? new SelectionDirectory();
  const canonicalBase = (id: string) => paths?.defaultServer === id ? '' : serverBase(routeLabel(id));
  const resolveRoute = (key: string) => {
    const matches = availableRoutes().filter(r => routeLabel(r.instanceId) === key);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const connections = new Map<string, Connection>(), pending = new Map<string, Pending>();
  const allConnections = new Set<Connection>();
  const responses = new Set<ServerResponse>(), upgraded = new Set<Duplex>();
  const businessUpgrades = new Set<Duplex>();
  const availableRoutes = () => [...routes, ...(options.hub?.routes() ?? []).flatMap(r => {
    const route = options.networkRoute?.(r.service); return route && !byHost.has(new URL(route.origin).host) && !byId.has(route.instanceId)
      && (!options.authentication || new URL(route.origin).host !== new URL(options.authentication.origin).host) ? [route] : [];
  })];
  const names = (snapshot = options.hub?.snapshot()) => new Map((snapshot?.peers ?? []).filter(p => p.hubId).map(p => [p.hubId!, p.name]));
  const serverName = (route: RelayRoute, labels: ReadonlyMap<string, string>) =>
    route.name ?? (labels.get(route.hubId ?? '')?.trim() || new URL(route.origin).hostname);
  const selected = new WeakMap<IncomingMessage, { route: RelayRoute; principal: Principal; base: string; name: string; canonicalPath?: string }>();
  const authentication = options.authentication ? new RelayAuthentication(options.authentication.origin, options.authentication.provider, availableRoutes, options.entryOrigin, options.cluster?.sessions) : null;
  const findRoute = (request: IncomingMessage) => {
    const host = request.headers.host ?? '';
    const route = availableRoutes().find(r => new URL(r.origin).host === host);
    if (route || !authentication || !options.entryOrigin) return route;
    const origin = authentication.originFor(request);
    if (origin === authentication.origin) return undefined;
    const entry = routes.find(r => r.origin === authentication.origin);
    return entry ? { ...entry, origin } : undefined;
  };
  const controls = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  controls.on('headers', (headers, req) => {
    if (req.headers[DRAIN_HEADER] === DRAIN_CAPABILITY) headers.push(`${DRAIN_HEADER}: ${DRAIN_CAPABILITY}`);
  });
  const data = new WebSocketServer({ noServer: true, maxPayload: 65_536, perMessageDeflate: false });
  const muxBridge = new NodeMuxRelayBridge();
  let closing = false, draining = false, accepting = true, upgrading = 0;
  const forget = (connection: Connection) => {
    if (connection.detached && connection.streams.size === 0) { allConnections.delete(connection); connection.releaseRetained?.(); }
  };
  const detach = (connection: Connection) => {
    connection.detached = true;
    if (connections.get(connection.instanceId) === connection) connections.delete(connection.instanceId);
    const claim = connection.claim; connection.claim = undefined;
    if (claim) void options.cluster?.releaseConnection(connection.instanceId, claim).catch(() => retire(connection));
    for (const [id, p] of pending) if (p.connection === connection) { pending.delete(id); p.reject(new Error('Relay disconnected')); }
    forget(connection);
  };
  let rejectedInstance = 0, rejectedGlobal = 0, openTimeouts = 0, peakSlots = 0, peakInstanceSlots = 0;
  const capacity = () => {
    const reservations = new Map<string, number>();
    for (const p of pending.values()) reservations.set(p.connection.instanceId, (reservations.get(p.connection.instanceId) ?? 0) + 1);
    let activeStreams = 0;
    for (const c of allConnections) {
      activeStreams += c.streams.size;
      reservations.set(c.instanceId, (reservations.get(c.instanceId) ?? 0) + c.streams.size);
    }
    const maxInstanceSlots = Math.max(0, ...reservations.values());
    const slots = activeStreams + pending.size;
    peakSlots = Math.max(peakSlots, slots); peakInstanceSlots = Math.max(peakInstanceSlots, maxInstanceSlots);
    return { relayCapturedAt: Date.now(), relayActiveStreams: activeStreams, relayPendingStreams: pending.size,
      relayControlConnections: connections.size, relayMaxInstanceSlots: maxInstanceSlots,
      relayPeakSlots: peakSlots, relayPeakInstanceSlots: peakInstanceSlots,
      relayInstanceLimit: MAX_RELAY_STREAMS, relayGlobalLimit: 4096,
      relayRejectedInstance: rejectedInstance, relayRejectedGlobal: rejectedGlobal, relayOpenTimeouts: openTimeouts };
  };
  const retire = (connection: Connection) => {
    detach(connection);
    connection.socket.terminate();
    for (const stream of connection.streams) stream.destroy();
  };
  async function channel(route: Pick<RelayRoute, 'instanceId' | 'hubId'>, signal: AbortSignal): Promise<Duplex> {
    if (route.hubId && options.hub) return options.hub.open(route.hubId, undefined, signal);
    return options.cluster ? options.cluster.open(route.instanceId, signal) : localChannel(route.instanceId, signal);
  }
  async function localChannel(instanceId: string, signal: AbortSignal, claim?: string): Promise<Duplex> {
    if (!claim && muxBridge.has(instanceId) && !closing) return muxBridge.openDuplex(instanceId, signal);
    const connection = connections.get(instanceId);
    if (claim && connection?.claim !== claim) throw new Error('Retired relay owner');
    if (!connection || connection.detached || connection.socket.readyState !== WebSocket.OPEN || closing) throw new Error('Instance unavailable or busy');
    const current = capacity();
    let instanceSlots = 0;
    for (const live of allConnections) if (live.instanceId === instanceId) instanceSlots += live.streams.size;
    for (const reservation of pending.values()) if (reservation.connection.instanceId === instanceId) instanceSlots++;
    if (instanceSlots >= MAX_RELAY_STREAMS) {
      rejectedInstance++; throw new Error('Instance unavailable or busy');
    }
    if (current.relayActiveStreams + current.relayPendingStreams >= current.relayGlobalLimit) {
      rejectedGlobal++; throw new Error('Instance unavailable or busy');
    }
    const id = randomUUID(), token = randomBytes(32).toString('base64url');
    return new Promise((resolve, rejectPromise) => {
      const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); pending.delete(id);
        void options.cluster?.releasePending(id).catch(() => {}); };
      const abort = () => { cleanup(); rejectPromise(new Error('Client disconnected')); };
      const timer = setTimeout(() => { openTimeouts++; cleanup(); rejectPromise(new Error('Relay connection timeout')); }, 10_000); timer.unref();
      if (signal.aborted) { abort(); return; }
      signal.addEventListener('abort', abort, { once: true });
      pending.set(id, { connection, token, reject: error => { cleanup(); rejectPromise(error); }, accept: ws => {
        cleanup(); const idle = relayIdleDeadline(ws, () => stream.destroy()); const stream = relayDuplex(ws);
        stream.on('error', () => {}); connection.streams.add(stream);
        stream.once('close', () => { idle(); connection.streams.delete(stream); forget(connection); ws.terminate(); }); resolve(stream);
      } });
      // Capture peaks at admission, including channels gone before the next sample.
      peakSlots = Math.max(peakSlots, current.relayActiveStreams + current.relayPendingStreams + 1);
      peakInstanceSlots = Math.max(peakInstanceSlots, instanceSlots + 1);
      void (async () => {
        await options.cluster?.registerPending(id);
        if (!pending.has(id) || signal.aborted || connection.socket.readyState !== WebSocket.OPEN) { cleanup(); rejectPromise(new Error('Relay disconnected')); return; }
        connection.socket.send(JSON.stringify({ type: 'open', id, token }));
      })().catch(() => { cleanup(); rejectPromise(new Error('Relay shared state is unavailable')); });
    });
  }
  async function authorize(req: IncomingMessage) {
    const context = selected.get(req);
    if (context) return { route: context.route, principal: context.principal };
    const route = findRoute(req);
    if (!route || !relayPathAllowed(req.url ?? '/') || (req.headers.origin !== undefined && req.headers.origin !== route.origin)) return { status: 403 as const };
    const principal = authentication ? await authentication.authenticate(req, route) : route.identityProvider.authenticate(req);
    if (!principal || principal.expiresAt <= Date.now()) return { status: 401 as const };
    return { route, principal };
  }
  function headers(req: IncomingMessage, assertion: string, upgrade = false) {
    const result: Record<string, string | string[]> = {};
    const connectionTokens = String(req.headers.connection ?? '').toLowerCase().split(',').map(s => s.trim());
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined || key.startsWith('x-opencraft-relay-') || key.startsWith('x-forwarded-') || key === 'forwarded'
        || identityHeaders.has(key) || ['connection', 'upgrade', 'keep-alive', 'proxy-authorization', 'proxy-authenticate', 'te', 'trailer', ...connectionTokens].includes(key)
        || (upgrade && ['content-length', 'transfer-encoding'].includes(key))) continue;
      result[key] = value;
    }
    if (typeof result.cookie === 'string') {
      const cookies = result.cookie.split(';').map(c=>c.trim()).filter(c => !/^(?:__Host-)?opencraft-relay-(?:session|login)=/u.test(c)
        && !/^(?:__Host-|__Secure-)?opencraft-server-[a-f0-9]{32}-/u.test(c));
      if (cookies.length) result.cookie = cookies.join('; '); else delete result.cookie;
    }
    result.host = req.headers.host!;
    result[ASSERTION_HEADER] = assertion;
    result.connection = upgrade ? 'Upgrade' : 'close';
    if (upgrade) result.upgrade = 'websocket';
    return result;
  }
  async function prepareSelection(req: IncomingMessage): Promise<number> {
    const path = req.url ?? '/';
    if (!options.serverSelection) return 0;
    const entry = findRoute(req);
    const unprefixed = !isServerPath(path) && entry && entry.origin === authentication?.originFor(req)
      && (paths?.defaultServer === entry.instanceId || entry.origin !== authentication?.origin);
    if (!isServerPath(path) && !unprefixed) return 0;
    const target = unprefixed ? { id: routeLabel(entry!.instanceId), path, base: '' } : selectedPath(path);
    if (!target || !entry || !relayPathAllowed(target.path) || isServerPath(target.path)) return 403;
    if (req.headers.origin !== undefined && req.headers.origin !== entry.origin) return 403;
    const route = resolveRoute(target.id); if (!route) return 404;
    const principal = authentication ? await authentication.authenticate(req, entry) : entry.identityProvider.authenticate(req);
    if (!principal || principal.expiresAt <= Date.now()) return 401;
    const document = req.method === 'GET' && req.headers.accept?.includes('text/html');
    const base = document && paths ? canonicalBase(route.instanceId) : target.base;
    selected.set(req, { route, principal, base, ...(document && base !== target.base ? { canonicalPath: base + target.path } : {}), name: route.name ?? (names().get(route.hubId ?? '')?.trim() || new URL(route.origin).hostname) });
    req.url = target.path; req.headers.host = new URL(route.origin).host;
    if (req.headers.origin !== undefined) req.headers.origin = route.origin;
    // SSH session grants are origin-bound. A browser's Referer still uses the
    // entry address; translate only a same-entry reference to this exact target.
    if (req.headers.referer) {
      try {
        const reference = new URL(req.headers.referer);
        const scope = selectedPath(reference.pathname + reference.search);
        if (reference.origin === entry.origin && ((scope && resolveRoute(scope.id)?.instanceId === route.instanceId)
          || (!scope && !isServerPath(reference.pathname) && paths?.defaultServer === route.instanceId))) {
          req.headers.referer = route.origin + (scope?.path ?? reference.pathname + reference.search);
        }
      } catch { /* Untrusted/malformed references never gain a target origin. */ }
    }
    // Preserve only this installation's namespaced cookies; never the entry login.
    const cookies=targetCookies(req.headers.cookie,route.instanceId);
    if(cookies)req.headers.cookie=cookies;else delete req.headers.cookie;
    return 0;
  }
  async function admitted(route: RelayRoute, principal: Principal): Promise<'admitted' | 'denied' | 'unavailable'> {
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 4000); let stream: Duplex | undefined;
    const path = '/__opencraft_access/session';
    try {
      stream = await channel(route, abort.signal);
      return await new Promise<'admitted' | 'denied' | 'unavailable'>(resolve => {
        const upstream = httpRequest({ method: 'GET', path, createConnection: () => stream!, headers: { host: new URL(route.origin).host,
          [ASSERTION_HEADER]: route.signer.issue(principal, 'GET', path), connection: 'close' } }, response => {
          let body = ''; response.on('data', chunk => { body += String(chunk); if (body.length > 16384) upstream.destroy(); });
          response.on('end', () => {
            if (response.statusCode === 401 || response.statusCode === 403) { resolve('denied'); return; }
            try { const value = JSON.parse(body); resolve(response.statusCode === 200 && ['member','admin'].includes(value.role) ? 'admitted' : 'unavailable'); } catch { resolve('unavailable'); }
          });
          response.on('error', () => resolve('unavailable'));
          response.on('aborted', () => resolve('unavailable'));
        });
        abort.signal.addEventListener('abort', () => upstream.destroy(), { once: true }); upstream.on('error', () => resolve('unavailable')); upstream.end();
      });
    } catch { return 'unavailable'; } finally { clearTimeout(timer); stream?.destroy(); }
  }
  async function handleSelector(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    if (!options.serverSelection) return false;
    const url = new URL(req.url ?? '/', 'http://selector.invalid'), entry = findRoute(req);
    if (!entry || !authentication || entry.origin !== authentication.originFor(req)) return false;
    // Canonicalize browser bookmarks only. Existing clients keep their original
    // HTTP/stream/WS prefix until navigation; never redirect a request body.
    if (req.method === 'GET' && (url.pathname === LEGACY_SERVERS_PATH || url.pathname === LEGACY_SERVERS_PATH + '/' || url.pathname === SERVERS_PATH + '/'
      || (url.pathname.startsWith(LEGACY_SERVERS_PATH + '/') && req.headers.accept?.includes('text/html') && selectedPath(req.url ?? '') !== null))) {
      if (req.headers.origin !== undefined && req.headers.origin !== entry.origin) { failure(res,403); return true; }
      const location = url.pathname.startsWith(LEGACY_SERVERS_PATH) ? SERVERS_PATH + url.pathname.slice(LEGACY_SERVERS_PATH.length).replace(/^\/$/u, '') + url.search : SERVERS_PATH + url.search;
      res.writeHead(308, {location, 'cache-control':'no-store'}); res.end(); return true;
    }
    if (req.method !== 'GET' || !((url.pathname === '/' && req.headers.accept?.includes('text/html') && (!paths?.defaultServer || !url.search)) || url.pathname === SERVERS_PATH)) return false;
    if (req.headers.origin !== undefined && req.headers.origin !== entry.origin) { failure(res,403); return true; }
    const principal = await authentication.authenticate(req, entry);
    if (!principal || principal.expiresAt <= Date.now()) { await authentication.begin(req,res,entry); return true; }
    const candidates = availableRoutes(), snapshot = options.hub?.snapshot(), labels = names(snapshot);
    const [observations, presentation, offlineHubs] = await Promise.all([
      probeServers(principal, candidates, labels),
      options.serverPresentation?.(),
      snapshot ? selectionDirectory.offlineHubs(snapshot, candidates.map(route => ({
        id: route.instanceId, name: serverName(route, labels), origin: route.origin,
      }))) : [],
    ]);
    const rows: SelectorRow[] = [];
    let pending = false;
    const add = (server: Pick<SelectionServer, 'id' | 'name'>, route?: string) => {
      const display = presentation?.get(server.id);
      const status = display?.maintenance ? 'maintenance' : route ? 'online' : 'offline';
      rows.push({ id: server.id, name: server.name, status, ...(status === 'online' ? { route } : {}), logoUrl: display?.logoUrl });
      pending ||= status === 'offline';
    };
    for (const { server, admission } of observations) {
      if (admission === 'admitted') add(server, server.route);
      if (admission === 'unavailable') add(server);
    }
    for (const server of offlineHubs) add(server);
    const html = await selectorPage(principal, rows, url.pathname === '/', selectionDefault(principal, options.selectionDefaults) ?? paths?.defaultServer, pending, req.headers['accept-language']);
    res.writeHead(200, {'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','referrer-policy':'no-referrer','x-frame-options':'DENY','vary':'accept-language'});
    res.end(html); return true;
  }
  /** Trusted composition port. Every query checks current target admission. */
  async function listServers(principal: Principal): Promise<RelayServerDirectory> {
    const observations = await probeServers(principal);
    return {
      servers: observations.filter(row => row.admission === 'admitted').map(row => row.server),
      pending: observations.some(row => row.admission === 'unavailable'),
    };
  }
  async function probeServers(principal: Principal, routes = availableRoutes(), labels = names()): Promise<ServerObservation[]> {
    if (principal.expiresAt <= Date.now()) throw Error('authentication_required');
    const candidates = routes.slice(0,128), observations: ServerObservation[] = [];
    for (let i=0; i<candidates.length; i+=8) {
      const group = candidates.slice(i,i+8);
      observations.push(...await Promise.all(group.map(async route => ({
        server: { id: route.instanceId, route: routeLabel(route.instanceId), name: serverName(route, labels) },
        admission: await admitted(route, principal),
      }))));
    }
    return observations;
  }
  const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    if (req.url === '/__opencraft_relay/live' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end('{"ok":true}'); return; }
    if ((draining && req.url === '/__opencraft_relay/health') || !accepting) { res.setHeader('connection', 'close'); failure(res, 503); return; }
    // Extensions run in order after admission and before every core route; a
    // throwing handler fails this request closed instead of falling through.
    if (requestHandlers.length && !reservedRelayPath(req.url)) for (const handle of requestHandlers) {
      let handled: boolean;
      try { handled = await handle(req, res) === true; } catch { failure(res, 503); return; }
      if (handled || res.headersSent || res.writableEnded) return;
      if (!accepting) { res.setHeader('connection', 'close'); failure(res, 503); return; }
    }
    await options.cluster?.prepare();
    if (gatewayRoute && machineEnrollmentRequest(req.url ?? '', req.method ?? '')) {
      if (req.headers.origin || req.headers.host !== new URL(gatewayRoute.origin).host) { failure(res, 403); return; }
      const abort = new AbortController(); res.once('close', () => abort.abort());
      let stream: Duplex | undefined;
      try {
        stream = await channel(gatewayRoute, abort.signal);
        const upstream = httpRequest({
          host: new URL(gatewayRoute.origin).hostname,
          method: req.method,
          path: req.url,
          headers: Object.fromEntries(Object.entries(req.headers).filter(([key]) => key !== 'cookie')),
          createConnection: () => stream!,
        }, response => {
          res.writeHead(response.statusCode ?? 502, response.headers);
          response.on('error', () => res.destroy());
          response.pipe(res);
        });
        upstream.on('error', () => { stream?.destroy(); failure(res, 503); });
        req.on('aborted', () => upstream.destroy());
        res.once('close', () => { upstream.destroy(); stream?.destroy(); });
        req.pipe(upstream);
      } catch { stream?.destroy(); failure(res, 503); }
      return;
    }
    if (req.url === '/__opencraft_hub/operator') {
      if (!options.hub || !options.operator || !['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') || !equal(bearer(req), options.operator.credential)) { failure(res, 403); return; }
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(options.hub.snapshot())); return; }
      if (req.method !== 'POST') { failure(res, 403); return; }
      try {
        const { readCommand } = await import("@opencraft/hub-network/node"); const input = await readCommand(req);
        const operator = typeof req.headers['x-opencraft-hub-operator'] === 'string' ? Buffer.from(req.headers['x-opencraft-hub-operator'], 'base64url').toString('utf8') : 'local-operator';
        const result = await options.hub.command(input, operator); res.writeHead('conflict' in result ? 409 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(result));
      } catch { res.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end('{"error":"invalid_hub_change"}'); } return;
    }
    if (req.url === '/__opencraft_relay/health' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify({ok:true,protocol:1,...options.build})); return; }
    if (options.ingress?.(req, res)) return;
    if (authentication && await authentication.handle(req, res)) return;
    if (await handleSelector(req,res)) return;
    const selectionStatus = await prepareSelection(req);
    if (selectionStatus) {
      const entry = findRoute(req);
      if (selectionStatus===401 && authentication && entry && req.method==='GET' && req.headers.accept?.includes('text/html')) await authentication.begin(req,res,entry);
      else if (selectionStatus === 404 && req.method === 'GET' && req.headers.accept?.includes('text/html')) { res.writeHead(303,{location:SERVERS_PATH,'cache-control':'no-store'});res.end(); }
      else failure(res,selectionStatus); return;
    }
    const auth = await authorize(req);
    if ('status' in auth) {
      const route = findRoute(req);
      if (auth.status === 401 && authentication && route && req.method === 'GET' && req.headers.accept?.includes('text/html')) await authentication.begin(req, res, route);
      else failure(res, auth.status!);
      return;
    }
    const abort = new AbortController(); res.once('close', () => abort.abort());
    let stream: Duplex | undefined;
    try {
      stream = await channel(auth.route, abort.signal);
      const upstream = httpRequest({ host: new URL(auth.route.origin).hostname, method: req.method, path: req.url,
        createConnection: () => stream!, headers: headers(req, auth.route.signer.issue(auth.principal, req.method!, req.url!)) }, result => {
        const context = selected.get(req);
        const targetPath = (req.url ?? '/').split('?')[0]!;
        const standalonePreview = targetPath === '/__opencraft_preview' || targetPath.startsWith('/__opencraft_preview/');
        // Preview documents already own their relative URLs, CSP and sandbox.
        // Workbench HTML injection would corrupt them and buffer large reports.
        // Old entry bookmarks can load the Workbench without deployment context,
        // hiding Settings → Servers. Canonicalize only admitted HTML navigation,
        // preserving this instance and deep link; never replay API request bodies.
        if (!standalonePreview && !context && options.serverSelection && auth.route.origin === options.authentication?.origin
          && req.method === 'GET' && req.headers.accept?.includes('text/html')
          && result.statusCode === 200 && String(result.headers['content-type']).includes('text/html')) {
          result.resume();
          res.writeHead(303, { location: serverBase(auth.route.instanceId) + req.url!, 'cache-control': 'private, no-store' });
          res.end(); return;
        }
        if (!standalonePreview && context && (result.statusCode ?? 502) >= 400 && req.method === 'GET' && req.headers.accept?.includes('text/html')) {
          result.resume(); res.writeHead(303, {location:SERVERS_PATH,'cache-control':'no-store'});res.end();return;
        }
        if (!standalonePreview && context && String(result.headers['content-type']).includes('text/html')) {
          const encoding=result.headers['content-encoding'];
          const decoder=encoding==='gzip'?createGunzip():encoding==='br'?createBrotliDecompress():encoding==='deflate'?createInflate():null;
          if(encoding && encoding!=='identity' && !decoder){result.resume();failure(res,502);return;}
          const document=decoder?result.pipe(decoder):result;
          let body = '', bytes=0; document.setEncoding('utf8'); document.on('data', chunk => {
            bytes+=Buffer.byteLength(chunk); if(bytes>2_097_152){upstream.destroy(new Error('Relay document limit'));document.destroy();return;} body+=chunk;
          });
          result.on('error', () => res.destroy());document.on('error', () => res.destroy());result.on('aborted',()=>res.destroy()); document.on('end', () => {
            const navigation = req.method === 'GET' && req.headers.accept?.includes('text/html') && result.statusCode === 200;
            const html = scopedHtml(body,{id:context.route.instanceId,name:context.name,base:context.base,targetOrigin:context.route.origin,canonicalPath:context.canonicalPath},navigation ? auth.principal : undefined);
            const output = {...result.headers}; delete output['content-length']; delete output['content-encoding']; delete output['transfer-encoding']; delete output.etag;
            if(output['set-cookie'])output['set-cookie']=scopedCookies(output['set-cookie'],context.route.instanceId,context.base);
            res.writeHead(result.statusCode ?? 502,{...output,'cache-control':'private, no-store','content-length':Buffer.byteLength(html)});res.end(html);
          });
        } else { const output = {...result.headers}; if(context && output['set-cookie']) output['set-cookie']=scopedCookies(output['set-cookie'],context.route.instanceId,context.base); res.writeHead(result.statusCode ?? 502, output); result.on('error', () => res.destroy()); result.on('aborted', () => res.destroy()); result.pipe(res); }
      });
      const responseTimer = setTimeout(() => upstream.destroy(new Error('Relay response timeout')), 60_000); responseTimer.unref();
      upstream.once('response', () => clearTimeout(responseTimer)); upstream.once('close', () => clearTimeout(responseTimer));
      upstream.on('error', () => failure(res, 502));
      res.once('close', () => { upstream.destroy(); stream?.destroy(); }); req.on('aborted', () => upstream.destroy()); req.pipe(upstream);
    } catch { stream?.destroy(); if (selected.has(req) && req.method === 'GET' && req.headers.accept?.includes('text/html')) { res.writeHead(303,{location:SERVERS_PATH,'cache-control':'no-store'});res.end(); } else failure(res, 503); }
  };
  const server = createServer((req, res) => {
    responses.add(res); const done = () => responses.delete(res); res.once('finish', done); res.once('close', done);
    void handleRequest(req, res).catch(() => failure(res, 503));
  });
  server.maxConnections = 16_384;
  server.headersTimeout = 15_000;
  server.requestTimeout = 600_000;
  server.maxRequestsPerSocket = 1000;
  const handleUpgrade = async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => {});
    upgraded.add(socket); socket.once('close', () => upgraded.delete(socket));
    // Pending data upgrades and Hub links remain available while consumers drain.
    if ((!accepting && ![DATA_PATH, MACHINE_GATEWAY_DATA_PATH, HUB_CONTROL_PATH, HUB_DATA_PATH].includes(req.url ?? '')) || closing) { reject(socket, 503); return; }
    if (upgradeHandlers.length && !reservedRelayPath(req.url)) for (const handle of upgradeHandlers) {
      let handled: boolean;
      // The handler may already have written a handshake, so a failure destroys the socket.
      try { handled = await handle(req, socket, head) === true; } catch { socket.destroy(); return; }
      if (handled) {
        // Accepted extension upgrades count as active streams while draining and are destroyed on close.
        if (!socket.destroyed) { businessUpgrades.add(socket); socket.once('close', () => businessUpgrades.delete(socket)); }
        return;
      }
      if (socket.destroyed) return;
      if (!accepting || closing) { reject(socket, 503); return; }
    }
    await options.cluster?.prepare();
    if (await options.cluster?.forwardUpgrade(req, socket, head)) return;
    if (options.hub?.handleUpgrade(req, socket, head)) return;
    if (gatewayRoute && machineEnrollmentRequest(req.url ?? '', req.method ?? '', true)) {
      if (req.headers.origin || req.headers.host !== new URL(gatewayRoute.origin).host) { reject(socket, 403); return; }
      const abort = new AbortController(); socket.once('close', () => abort.abort());
      businessUpgrades.add(socket); socket.once('close', () => businessUpgrades.delete(socket));
      void (async () => {
        let stream: Duplex | undefined;
        try {
          stream = await channel(gatewayRoute, abort.signal);
          if (socket.destroyed) { stream.destroy(); return; }
          const forwarded = Object.entries(req.headers)
            .filter(([key]) => key !== 'cookie')
            .flatMap(([key, value]) => (Array.isArray(value) ? value : [value]).map(v => `${key}: ${v}`))
            .join('\r\n');
          stream.write(`GET ${req.url} HTTP/1.1\r\n${forwarded}\r\n\r\n`);
          if (head.length) stream.write(head);
          bridgeRelayDuplex(stream, socket);
        } catch { stream?.destroy(); reject(socket, 503); }
      })();
      return;
    }
    if (req.url === RELAY_MUX_PATH) {
      const handled = muxBridge.handleUpgrade(req, socket, head, secret => {
        if (gatewayRoute && equal(gatewayRoute.credential, secret)) return gatewayRoute.instanceId;
        return matchRouteSecret(byId.values(), secret);
      });
      if (!handled) reject(socket, 401);
      return;
    }
    if (req.url === CONTROL_PATH || req.url === MACHINE_GATEWAY_CONTROL_PATH) {
      const token = bearer(req);
      const route = req.url === MACHINE_GATEWAY_CONTROL_PATH
        ? (gatewayRoute && token && equal(gatewayRoute.credential, token) ? gatewayRoute : undefined)
        : [...byId.values()].find(r => token && equal(r.credential, token));
      if (!route || req.headers['sec-websocket-protocol'] !== RELAY_PROTOCOL || req.headers.origin) { reject(socket, 401); return; }
      controls.handleUpgrade(req, socket, head, ws => {
        const connection: Connection = { instanceId: route.instanceId, socket: ws, streams: new Set(), alive: true, preservesStreams: req.headers[DRAIN_HEADER] === DRAIN_CAPABILITY, detached: false };
        allConnections.add(connection);
        connection.releaseRetained = options.cluster?.retainStreams(() => retire(connection));
        ws.on('pong', () => { connection.alive = true; }); ws.on('error', () => {});
        ws.on('message', () => ws.close(1008, 'Unexpected control message'));
        ws.once('close', code => {
          if (connection.preservesStreams && !closing && [1006, 1012].includes(code)) detach(connection);
          else retire(connection);
        });
        void (async () => {
          connection.claim = await options.cluster?.claimConnection(route.instanceId, () => retire(connection));
          if (ws.readyState !== WebSocket.OPEN) {
            if (connection.claim) await options.cluster?.releaseConnection(route.instanceId, connection.claim); retire(connection); return;
          }
          const previous = connections.get(route.instanceId); if (previous) retire(previous);
          connections.set(route.instanceId, connection);
        })().catch(() => retire(connection));
      }); return;
    }
    if (req.url === DATA_PATH || req.url === MACHINE_GATEWAY_DATA_PATH) {
      const id = req.headers[STREAM_HEADER], p = typeof id === 'string' ? pending.get(id) : undefined;
      if (!p || !equal(bearer(req), p.token) || req.headers.origin || req.headers['sec-websocket-protocol'] !== RELAY_PROTOCOL) { reject(socket, 401); return; }
      pending.delete(String(id)); data.handleUpgrade(req, socket, head, ws => p.accept(ws)); return;
    }
    const selectionStatus = await prepareSelection(req); if (selectionStatus) { reject(socket,selectionStatus); return; }
    const auth = await authorize(req); if ('status' in auth) { reject(socket, auth.status!); return; }
    if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket' || req.headers['transfer-encoding'] !== undefined || ![undefined, '0'].includes(req.headers['content-length'])) { reject(socket, 400); return; }
    const abort = new AbortController(); socket.once('close', () => abort.abort());
    businessUpgrades.add(socket); socket.once('close', () => businessUpgrades.delete(socket));
    void (async () => {
      let stream: Duplex | undefined;
      try {
        stream = await channel(auth.route, abort.signal);
        const upstream = httpRequest({ host: new URL(auth.route.origin).hostname, method: req.method, path: req.url,
          createConnection: () => stream!, headers: headers(req, auth.route.signer.issue(auth.principal, req.method!, req.url!), true) });
        upstream.on('upgrade', (response, tunnel, initial) => {
          socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(response.headers).flatMap(([k,v]) => (Array.isArray(v) ? v : [v]).map(x => `${k}: ${x}`)).join('\r\n')}\r\n\r\n`);
          if (initial.length) socket.write(initial); if (head.length) tunnel.write(head);
          socket.pipe(tunnel); tunnel.pipe(socket);
          const timer = setTimeout(() => socket.destroy(), Math.min(auth.principal.expiresAt - Date.now(), 2_147_483_647)); timer.unref();
          socket.once('close', () => { clearTimeout(timer); tunnel.destroy(); }); tunnel.once('close', () => socket.destroy()); tunnel.on('error', () => socket.destroy());
        });
        upstream.on('response', response => { reject(socket, response.statusCode ?? 502); response.resume(); stream?.destroy(); });
        upstream.on('error', () => { socket.destroy(); stream?.destroy(); }); socket.once('close', () => { upstream.destroy(); stream?.destroy(); });
        const upgradeTimer = setTimeout(() => upstream.destroy(), 30_000); upgradeTimer.unref();
        upstream.once('upgrade', () => clearTimeout(upgradeTimer)); upstream.once('close', () => clearTimeout(upgradeTimer)); upstream.end();
      } catch { stream?.destroy(); reject(socket, 503); }
    })();
  };
  server.on('upgrade', (req, socket, head) => {
    upgrading++;
    void handleUpgrade(req, socket, head).catch(() => reject(socket, 503)).finally(() => { upgrading--; });
  });
  options.cluster?.bind({ channel: localChannel, upgrade: (req, socket, head) => { server.emit('upgrade', req, socket, head); } });
  const heartbeat = setInterval(() => { muxBridge.heartbeat(); for (const connection of connections.values()) {
    if (!connection.alive) retire(connection); else { connection.alive = false; connection.socket.ping(); }
  } }, 15_000); heartbeat.unref();
  return { server, capacity, listServers, async beginEntryAuthentication(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const route = findRoute(req);
    if (!authentication || !route || route.origin !== authentication.originFor(req) || req.method !== 'GET') {
      failure(res, 403); return;
    }
    await authentication.begin(req, res, route);
  }, async authenticateEntryRequest(req: IncomingMessage): Promise<RelayEntryIdentity | null> {
    const route = findRoute(req);
    if (!authentication || !route || route.origin !== authentication.originFor(req)) return null;
    const principal = await authentication.authenticate(req, route);
    return principal && principal.expiresAt > Date.now() ? { principal, origin: route.origin } : null;
  }, connected: (id: string) => connections.has(id) || muxBridge.has(id),
    beginDrain() { draining = true; },
    stopAdmission() { draining = true; accepting = false; },
    activeRequests: () => responses.size,
    activeStreams: () => upgrading + pending.size + businessUpgrades.size + muxBridge.activeStreams() + [...allConnections].reduce((sum, c) => sum + c.streams.size, 0),
    handoffControls() {
      if (responses.size || pending.size) return;
      for (const connection of connections.values()) {
        if (!connection.preservesStreams) continue;
        detach(connection); connection.socket.close(1012, 'Relay restarting');
      }
    },
    async close() {
    closing = true; accepting = false; clearInterval(heartbeat); muxBridge.close(); for (const connection of allConnections) retire(connection);
    for (const socket of upgraded) socket.destroy();
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); controls.close(); data.close();
  } };
}

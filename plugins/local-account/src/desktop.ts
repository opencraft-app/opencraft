import { openServerCoreOwner } from '@opencraft/storage-node/server-owner';
import { borrowServerDatabase } from '@opencraft/storage-node/server-borrow';
import { ownerEntry } from '@opencraft/worker-owner';
import type { localAccountPasswordUpgrade } from '@opencraft/access-control/local-account-upgrade-owner';
import { ServerSpacesRuntime } from '@opencraft/access-control/server-spaces';
import type { serverSpacesOwnerMethods } from '@opencraft/access-control/server-spaces-domain';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ActorContext } from '@opencraft/identity-core/actors';
import type { IdentityRequest } from '@opencraft/identity-core/node';
import { serveNodeHttpExchange } from '@opencraft/identity-core/http-exchange-node';

export interface NativeHumanSubmission {
  readonly sender: null;
  readonly actorContext: ActorContext;
  readonly validUntil: number;
  readonly resourceOwner: { readonly id: string; assertCurrent(): void };
}
import { ActorStore } from '@opencraft/access-control/actors';
import { HumanAccounts } from '@opencraft/access-control/human-accounts';
import { HumanAuth } from '@opencraft/access-control/human-auth';
import { openHumanAssets } from './assets-server.js';
import { InstanceAccess, MembershipStore } from '@opencraft/access-control';
import { HumanAccountManagement } from '@opencraft/access-control/account-management';
import { LocalAccountServerPlugin } from './server.js';
import { createNodePasswordHasher } from './password-hash-node.js';
import type { PasswordHasher } from './password-hash.js';
import { LocalAccountApplication } from './application.js';

/** Methods `desktop-account-owner.worker.ts` serves on the owner connection. */
type DesktopAccountOwner = {
  upgradeLocalPassword: ReturnType<typeof localAccountPasswordUpgrade>;
} & ReturnType<typeof serverSpacesOwnerMethods>['methods'];

/** The desktop daemon owns these stores and serves the account routes (`storageRole: 'owner'`);
 * Electron Main forwards those routes and installs the browser proof as a cookie. No renderer supplies identity. */
export async function createDesktopAccountHost(directory: string, renderLogin: (nonce: string) => string, options: { openRemote?: (origin: string) => Promise<void>; storageRole?: 'owner' | 'borrower'; assetsStorage?: Parameters<typeof openHumanAssets>[0]['openStorage']; passwordHasher?: PasswordHasher } = {}) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // The owner Worker holds the writer lock and commits login-time password upgrades
  // (compare-and-set SQL off the owning thread); a borrower never upgrades.
  const owned = options.storageRole === 'borrower' ? null
    : await openServerCoreOwner<DesktopAccountOwner>(directory, { entry: ownerEntry(import.meta.url, 'desktop-account-owner') });
  const storage = owned ?? borrowServerDatabase(directory);
  const disposers: (() => void | Promise<void>)[] = [];
  const disposeAll = async () => {
    const failures: unknown[] = [];
    for (const dispose of disposers.splice(0).reverse()) { try { await dispose(); } catch (error) { failures.push(error); } }
    try { await storage.close(); } catch(error) { failures.push(error); }
    if (failures.length) throw new AggregateError(failures, 'Desktop account shutdown failed');
  };
  try {
    const actors = new ActorStore(storage,Date.now,{permissionProjection:false});
    disposers.push(() => actors.close());
    const accounts = new HumanAccounts(storage, actors);
    disposers.push(() => accounts.close());
    const localAccounts = new LocalAccountServerPlugin(accounts.localAccountRepository, options.passwordHasher ?? createNodePasswordHasher());
    if (owned) localAccounts.useOwnerWrites({ upgradeLocalPassword: (...args) => owned.call.upgradeLocalPassword(...args) });
    accounts.registerLocalAccounts(localAccounts);
    const members = new MembershipStore(storage,{permissionProjection:false});
    disposers.push(() => members.close());
    const management = new HumanAccountManagement(storage, accounts, actors, members);
    disposers.push(() => management.close());
    // Default desktop remains immediately usable; /setup is also available as a management entry.
    if (management.status().state !== 'complete') await management.initialize({ mode: 'desktop' });
    const serverSpaces = owned ? new ServerSpacesRuntime({ owner: owned, bootstrapInstance: true }) : null;
    if (serverSpaces) disposers.push(() => serverSpaces.close());
    const configuration = { origin: '', local: true, oidc: [] };
    const auth = new HumanAuth(accounts, actors, configuration, renderLogin);
    disposers.push(() => auth.close());
    const browserProof = randomBytes(32).toString('base64url');
    const nativeOwner = (request: IdentityRequest) => {
      const raw = request.headers.cookie;
      if (typeof raw !== 'string' || raw.length > 16_384) return false;
      const values = raw.split(';').map(value => value.trim()).filter(value => value.startsWith('oc_desktop_owner='));
      if (values.length !== 1) return false;
      const value = values[0]!.slice('oc_desktop_owner='.length);
      return Buffer.byteLength(value) === Buffer.byteLength(browserProof) && timingSafeEqual(Buffer.from(value), Buffer.from(browserProof));
    };
    const application = new LocalAccountApplication({ auth, management, nativeOwner, openRemote: options.openRemote });
    disposers.push(() => application.close());
    const assets = options.storageRole === 'borrower' ? null : await openHumanAssets({ directory, auth, actors, access: new InstanceAccess(members, [auth], actors), openStorage: options.assetsStorage });
    if (assets) disposers.push(() => assets.close());
    let nativeSession = accounts.issue(management.desktopIdentity());
    return {
      browserProof,
      storage, actors, serverSpaces,
      admittedActor: (id: string) => members.actorMembership(id)?.enabled !== false,
      get browserSessionToken() { return nativeSession.token; },
      createNativeSession() {
        if (!accounts.authenticate(nativeSession.token) || nativeSession.login.context.expiresAt <= Date.now() + 60_000) nativeSession = accounts.issue(management.desktopIdentity());
        return nativeSession.token;
      },
      authenticateSession(token: string): NativeHumanSubmission | null {
        const login = accounts.authenticate(token);
        if (!login || members.actorMembership(login.context.actorId)?.enabled !== true) return null;
        const assertCurrent = () => {
          if (!accounts.authenticate(token) || members.actorMembership(login.context.actorId)?.enabled !== true) throw new Error('Human access revoked');
        };
        return { sender: null, actorContext: login.context, validUntil: login.context.expiresAt,
          resourceOwner: { id: login.context.actorId, assertCurrent } };
      },
      setOrigin(origin: string) {
        const url = new URL(origin);
        if (url.origin !== origin || url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('Desktop account origin requires its private loopback listener');
        // The daemon outlives Main; a restarted Main serves the renderer on a new loopback port.
        configuration.origin = origin;
      },
      async handle(request: IncomingMessage, response: ServerResponse) {
        if (!configuration.origin || request.headers.host !== new URL(configuration.origin).host) return false;
        const path = new URL(request.url ?? '/', configuration.origin).pathname;
        if (assets && await assets.handle(request, response)) return true;
        if (!['/setup', '/__opencraft_account', '/__opencraft_auth'].some(base => path === base || path.startsWith(base + '/'))) return false;
        // The private loopback listener is node:http; the account routes run on the HTTP exchange port.
        return serveNodeHttpExchange(request, response, async exchange => await application.handle(exchange) ?? auth.handle(exchange));
      },
      close: disposeAll,
    };
  } catch (error) {
    try { await disposeAll(); } catch { /* preserve initialization failure */ }
    throw error;
  }
}

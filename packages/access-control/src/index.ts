import { ACTOR_MEMBERSHIP_TRANSITION, MEMBERSHIP_DISABLED, actorMembershipTransition, membershipDisableRevision } from './membership-revocation.js';
import { AuthorityChanges } from "./authority-changes.js";
import { PermissionReadCache, withPermissionWrite } from "./permission-read-cache.js";
import type { SqlDatabase } from '@opencraft/sql';
import type { DatabaseOutcome } from "@opencraft/sqlite-node";
import { openServerRepository, type ServerDatabaseSource } from "@opencraft/storage-node/server-repository";
import { parsePrincipal, principalKey, type Principal } from "@opencraft/identity-core";
import type { IdentityProvider, IdentityRequest } from "@opencraft/identity-core/node";
import { HttpBodyTooLarge, decodeUtf8, jsonResponse, type HttpExchangeRequest, type HttpExchangeResponse } from '@opencraft/identity-core/http-exchange';
import { BINDING_RETIRED_ACTION, legacyMembershipBindingKeys, type ActorStore } from './actors.js';
import type { IdentityWrites } from './identity-writes.js';
import { periodicOwnerWork, timeoutOwnerWake, type OwnerWake } from '@opencraft/owner-wake';


export type MemberRole = "admin" | "member";
/** The instance's view of a policy administration request; never a grant by itself. */
export interface AdmissionPolicyCaller {
  /** Authenticated principal of the request, if any. */
  readonly identity: Principal | null;
  /** Rechecks, at call time, that the request is from a current administrator. */
  administrator(): Principal | null;
  /** The request is a same-origin `application/json` write, as membership writes require. */
  readonly sameOriginJson: boolean;
}
/** Optional trusted provider policy. Cached decisions never authenticate a request. */
export interface InstanceAdmissionPolicy {
  prepare(identity: Principal): Promise<void>;
  allows(identity: Principal): boolean;
  allowsBinding(binding: Pick<Principal, 'provider' | 'subject'>): boolean;
  /** Optional administration of the policy under `/__opencraft_access/`; null for paths it does not own. */
  handle?(request: HttpExchangeRequest, caller: AdmissionPolicyCaller): Promise<HttpExchangeResponse | null>;
}
export class MembershipStore {
  readonly #changes: AuthorityChanges;
  /** Every committed account/permission mutation; not a login or grant. */
  onAuthorityChanged = (listener: () => void) => this.#changes.subscribe(listener);

  readonly permissionProjectionEnabled: boolean;
  readonly #db: SqlDatabase;
  readonly #readCache: PermissionReadCache;
  readonly outcome: DatabaseOutcome;
  readonly #closeDatabase: () => void;
  readonly #combinedIdentity: boolean;
  constructor(path: ServerDatabaseSource, options: {permissionProjection?: boolean} = {}) {
    this.permissionProjectionEnabled = typeof path !== "string" && options.permissionProjection !== false;
    const managed = openServerRepository(path, "memberships");
    this.#closeDatabase = managed.close;
    this.#db = managed.database; this.#changes = new AuthorityChanges(typeof path === "string" ? this.#db : path.database); this.outcome = managed.outcome;
    this.#combinedIdentity = typeof path !== 'string';
    this.#readCache = new PermissionReadCache(() => this.#permissionRows(), { enabled: this.permissionProjectionEnabled, owner: typeof path === "string" ? this.#db : path.database });
  }
  *#permissionRows(): Iterable<readonly [string, unknown]> {
    for (const { kind, key, role, enabled } of this.#db.prepare(`
      SELECT 'member' AS kind,binding AS key,role,enabled FROM members
      UNION ALL SELECT 'actor-member',actor_id,role,enabled FROM actor_members
    `).iterate()) yield [JSON.stringify([kind, key]), { role, enabled }];
    for (const row of this.#db.prepare(`
      SELECT binding,MAX(CASE WHEN ${ACTOR_MEMBERSHIP_TRANSITION} THEN id END) AS transition,
        MAX(CASE WHEN ${MEMBERSHIP_DISABLED} THEN id END) AS disabled
      FROM access_audit GROUP BY binding
    `).iterate()) {
      if (row.transition !== null) yield [JSON.stringify(['actor-membership-transition', row.binding]), Number(row.transition)];
      if (row.disabled !== null) yield [JSON.stringify(['membership-disabled', row.binding]), Number(row.disabled)];
    }
    if (this.#combinedIdentity) {
      for (const row of this.#db.prepare(`
        SELECT aliases.actor_id, MAX(audit.id) AS revision
        FROM (
          SELECT actor_id,binding FROM actor_bindings
          UNION SELECT actor_id,resource FROM actor_audit WHERE action=?
        ) aliases JOIN access_audit audit ON audit.binding=aliases.binding
        WHERE ${MEMBERSHIP_DISABLED} GROUP BY aliases.actor_id
      `).iterate(BINDING_RETIRED_ACTION))
        yield [JSON.stringify(['legacy-membership-revision', row.actor_id]), Number(row.revision)];
    }
  }
  membership(p: Pick<Principal, "provider" | "subject">): { role: MemberRole; enabled: boolean } | null {
    const binding = principalKey(p);
    const row = this.#readCache.get(JSON.stringify(["member",binding]), () => this.#db.prepare("SELECT role,enabled FROM members WHERE binding=?").get(binding));
    return row ? { role: row.role as MemberRole, enabled: row.enabled === 1 } : null;
  }
  role(p: Pick<Principal, "provider" | "subject">): MemberRole | null {
    const membership = this.membership(p);
    return membership?.enabled ? membership.role : null;
  }
  bindLegacyAlias(p: Principal) {
    const binding = principalKey(p);
    // An explicit stable-subject grant/revocation always wins over a legacy name.
    if (this.membership(p)) return;
    // Authentication runs this on every request: without an enabled legacy alias
    // there is nothing to move, so take no writer lock and publish nothing.
    if (!(p.aliases ?? []).some(subject => this.membership({ provider: p.provider, subject })?.enabled)) return;
    this.#transaction(() => {
      if (this.membership(p)) return;
      for (const subject of p.aliases ?? []) {
        const alias = principalKey({ provider: p.provider, subject });
        const row = this.#db.prepare('SELECT role FROM members WHERE binding=? AND enabled=1').get(alias);
        if (!row) continue;
        this.#db.prepare('INSERT OR IGNORE INTO members(binding,role,enabled) VALUES(?,?,1)').run(binding, row.role!);
        this.#db.prepare('UPDATE members SET enabled=0 WHERE binding=?').run(alias);
        this.#audit('verified-provider', binding, 'bind-legacy-alias:' + alias);
        break;
      }
    });
  }
  list() { return this.#db.prepare("SELECT binding,role,enabled FROM members ORDER BY binding").all(); }
  listActors() { return this.#db.prepare('SELECT actor_id,role,enabled FROM actor_members ORDER BY actor_id').all(); }
  actorMembership(actorId: string): { role: MemberRole; enabled: boolean } | null {
    const row = this.#readCache.get(JSON.stringify(['actor-member',actorId]), () => this.#db.prepare('SELECT role,enabled FROM actor_members WHERE actor_id=?').get(actorId));
    return row ? { role: row.role as MemberRole, enabled: row.enabled === 1 } : null;
  }
  #actorMembershipTransition(actorId: string): number {
    return this.#readCache.get(JSON.stringify(['actor-membership-transition', actorId]), () => actorMembershipTransition(this.#db, actorId)) ?? 0;
  }
  hasActorMembershipAuthority(actorId: string): boolean {
    return this.#actorMembershipTransition(actorId) > 0;
  }
  /** A disable/enable cycle retires already admitted authority even between polls. */
  revocationRevision(actorId: string, bindings?: readonly Pick<Principal, 'provider' | 'subject'>[]): number {
    const disabled = (key: string) => this.#readCache.get(JSON.stringify(['membership-disabled', key]), () => membershipDisableRevision(this.#db, key)) ?? 0;
    const transition = this.#actorMembershipTransition(actorId);
    if (transition) return Math.max(transition, disabled(actorId));
    const legacy = this.#combinedIdentity
      ? this.#readCache.get(JSON.stringify(['legacy-membership-revision', actorId]), () =>
        Math.max(0, ...legacyMembershipBindingKeys(this.#db, actorId).map(disabled))) ?? 0
      : Math.max(0, ...(bindings ?? []).map(binding => disabled(principalKey(binding))));
    return Math.max(disabled(actorId), legacy);
  }
  importActorMembership(actorId: string, role: MemberRole) {
    this.#transaction(() => {
      const result = this.#db.prepare('INSERT OR IGNORE INTO actor_members VALUES(?,?,1)').run(actorId, role);
      if (result.changes) this.#audit('verified-provider', actorId, 'import-legacy-actor-membership:' + role);
    });
  }
  setActor(actorId: string, role: MemberRole, enabled: boolean, operator: string) {
    if (!/^human:\/\/[^/]+\/[^/]+$/u.test(actorId) || !['admin', 'member'].includes(role)
      || typeof enabled !== 'boolean' || !operator || operator.length > 256) throw new Error('Invalid actor membership');
    this.#transaction(() => this.#writeActor(actorId, role, enabled, operator, !this.hasActorMembershipAuthority(actorId)));
  }
  #writeActor(actorId: string, role: MemberRole, enabled: boolean, operator: string, transition: boolean) {
    const previous = this.actorMembership(actorId);
    // A Human membership suspension retires credentials, delegated work and
    // cached Actor contexts together. Re-enable also fences proofs from the
    // suspended interval, including logins minted by a verified provider then.
    if (this.#combinedIdentity && (enabled ? previous?.enabled === false : previous?.enabled !== false))
      this.#db.prepare("UPDATE actors SET generation=generation+1 WHERE id=? AND kind='human' AND enabled=1").run(actorId);
    this.#db.prepare('INSERT INTO actor_members VALUES(?,?,?) ON CONFLICT(actor_id) DO UPDATE SET role=excluded.role,enabled=excluded.enabled')
      .run(actorId, role, enabled ? 1 : 0);
    this.#audit(operator, actorId, JSON.stringify(transition ? { role, enabled, actorAuthority: true } : { role, enabled }));
  }
  #audit(operator: string, binding: string, action: string) {
    this.#db.prepare('INSERT INTO access_audit(at,operator,binding,action) VALUES(?,?,?,?)').run(Date.now(), operator, binding, action);
  }
  audit() { return this.#db.prepare("SELECT id,at,operator,binding,action FROM access_audit ORDER BY id DESC LIMIT 1000").all(); }
  set(p: Pick<Principal, "provider" | "subject">, role: MemberRole, enabled: boolean, operator: string, actorId?: string | null) {
    parsePrincipal({ ...p, displayName: p.subject, expiresAt: 0 });
    if (!["admin", "member"].includes(role) || typeof enabled !== "boolean" || !operator || operator.length > 256) throw new Error("Invalid membership change");
    this.#transaction(() => {
      this.#db.prepare("INSERT INTO members(binding,role,enabled) VALUES(?,?,?) ON CONFLICT(binding) DO UPDATE SET role=excluded.role,enabled=excluded.enabled").run(principalKey(p), role, enabled ? 1 : 0);
      this.#audit(operator, principalKey(p), JSON.stringify({ role, enabled }));
      if (actorId) this.#writeActor(actorId, role, enabled, operator, false);
    });
  }
  /** Compatibility import only once; later administration never resurrects revoked entries. */
  importBindings(source: string, bindings: readonly Pick<Principal, "provider" | "subject">[]) {
    if (this.#db.prepare("SELECT source FROM access_imports WHERE source=?").get(source)) return;
    this.#transaction(() => {
      for (const p of bindings) {
        parsePrincipal({ ...p, displayName: p.subject, expiresAt: 0 });
        this.#db.prepare("INSERT OR IGNORE INTO members(binding,role,enabled) VALUES(?,'member',1)").run(principalKey(p));
      }
      this.#db.prepare("INSERT INTO access_imports(source) VALUES(?)").run(source);
      this.#audit('local-operator', source, 'legacy-membership-import');
    });
  }
  #transaction<T>(write: () => T): T { const result = withPermissionWrite(() => this.#db.transaction(write), this.#readCache); this.#changes.emit(); return result; }
  /** The storage owner committed membership writes on its own connection; republish and notify as a local write would. */
  ownerCommitted(): void { withPermissionWrite(() => undefined, this.#readCache); this.#changes.emit(); }
  close() { this.#readCache.close(); this.#changes.close(); this.#closeDatabase(); }
}
export class InstanceAccess {
  #writes: IdentityWrites | null = null;
  /** Membership administration writes go to the Server owner from now on. */
  useOwnerWrites(writes: IdentityWrites): void { this.#writes = writes; }
  #defaultSpace?: { id: string; processed: (actorId: string) => boolean; isHuman: (identity: Principal) => boolean };
  useDefaultSpace(id: string, processed: (actorId: string) => boolean, isHuman: (identity: Principal) => boolean): void {
    this.#defaultSpace = { id, processed, isHuman };
  }
  #wake: OwnerWake | null = null;
  /**
   * The owner wake-up that drives `watch` rechecks (gateway-split §4.2 "G5 定时器"). Defaults to the runtime's
   * own timeouts (`timeoutOwnerWake`, the `setInterval` timing); a single-alarm owner passes its merged alarm.
   */
  useOwnerWake(wake: OwnerWake): void { this.#wake = wake; }
  readonly #cache = new WeakMap<object, Principal | null>();
  readonly #sources = new WeakMap<Principal, IdentityProvider>();
  readonly #loginActors = new WeakMap<Principal, { actorId: string; generation: number; incarnation: string }>();
  private readonly authenticatedMemberProviders: ReadonlySet<string>;
  constructor(readonly store: MembershipStore, readonly providers: readonly IdentityProvider[], readonly actors?: ActorStore,
    authenticatedMemberProviders: readonly string[] = [], readonly admissionPolicy?: InstanceAdmissionPolicy) {
    if (authenticatedMemberProviders.some(provider => !/^[a-z][a-z0-9._-]{0,127}$/u.test(provider))) throw new Error('Invalid authenticated member provider');
    this.authenticatedMemberProviders = new Set(authenticatedMemberProviders);
  }
  authenticate(request: IdentityRequest): Principal | null {
    if (this.#cache.has(request)) return this.#cache.get(request)!;
    // Provider ambiguity is rejected rather than choosing whichever happens to run first.
    const identities = this.providers.map(provider => ({ provider, identity: provider.authenticate(request) }))
      .filter((p): p is { provider: IdentityProvider; identity: Principal } => p.identity !== null);
    const actorIds = identities.map(p => this.actors?.findHuman(p.identity)?.id ?? null);
    const sameHuman = identities.length > 1 && actorIds[0] !== null && actorIds.every(id => id === actorIds[0]);
    const accepted = identities.length === 1 || sameHuman ? identities[0] : null;
    const result = accepted?.identity ?? null;
    if (result && accepted) this.#sources.set(result, accepted.provider);
    if (result && result.expiresAt > Date.now()) {
      this.store.bindLegacyAlias(result);
      this.prepareActorMembership(result);
      this.pinLoginActor(result);
    }
    this.#cache.set(request, result); return result;
  }
  private prepareActorMembership(identity: Principal): void {
    if (!this.actors || !this.isCurrent(identity) || this.admissionPolicy?.allows(identity) === false) return;
    const entry = this.store.membership(identity);
    if (entry && !entry.enabled) return;
    const implicit = this.authenticatedMemberProviders.has(identity.provider);
    let actor = this.actors.findHuman(identity);
    if (!actor && (entry?.enabled || implicit)) {
      const context = this.actors.resolveHuman(identity);
      actor = context ? this.actors.get(context.actorId) : null;
    }
    if (!actor?.enabled || actor.kind !== 'human') return;
    const membership = this.store.actorMembership(actor.id);
    if (membership && (!membership.enabled || this.store.hasActorMembershipAuthority(actor.id))) return;
    const role = this.migrationRole(identity, actor.id);
    if (role) {
      // Network consumers run this write through the owner in prepare().
      if (!this.#writes) this.store.setActor(actor.id, role, true, 'verified-provider');
    } else if (!membership) {
      const inherited = this.legacyRole(actor.id);
      if (inherited) this.store.importActorMembership(actor.id, inherited);
    }
  }
  private legacyRole(actorId: string): MemberRole | null {
    const roles = this.actors!.bindings(actorId).map(binding => this.store.role(binding));
    return roles.includes('admin') ? 'admin' : roles.includes('member') ? 'member' : null;
  }
  private migrationRole(identity: Principal, actorId: string): MemberRole | null {
    // A verified login can carry a legacy grant or a configured provider
    // default into Actor membership. An external policy decision still needs
    // an explicit Actor membership decision from an operator.
    if (this.admissionPolicy || !this.isCurrent(identity) || this.store.hasActorMembershipAuthority(actorId)) return null;
    const actor = this.actors?.findHuman(identity);
    if (!actor?.enabled || actor.kind !== 'human' || actor.id !== actorId || this.legacyBindingDenied(actorId)) return null;
    const membership = this.store.actorMembership(actorId);
    if (membership?.enabled === false) return null;
    return membership?.role ?? this.legacyRole(actorId)
      ?? (this.authenticatedMemberProviders.has(identity.provider) ? 'member' : null);
  }
  private pinLoginActor(identity: Principal): void {
    if (!this.actors || this.#loginActors.has(identity)) return;
    const actor = this.actors.findHuman(identity);
    if (!actor) return;
    const incarnation = this.actors.bindingIncarnation(identity, actor.id);
    if (incarnation !== null) this.#loginActors.set(identity, { actorId: actor.id, generation: actor.generation, incarnation });
  }
  role(identity: Principal): MemberRole | null {
    if (!this.isCurrent(identity) || this.admissionPolicy?.allows(identity) === false) return null;
    const entry = this.store.membership(identity);
    const legacy = entry?.enabled ? entry.role : null;
    // An explicit stable-subject revocation wins over the provider default.
    if (entry && !entry.enabled) return null;
    const implicit = this.authenticatedMemberProviders.has(identity.provider) ? 'member' as const : null;
    if (!this.actors) return legacy ?? implicit;
    if (!this.store.permissionProjectionEnabled) this.prepareActorMembership(identity);
    const actor = this.actors.findHuman(identity);
    if (!actor?.enabled || actor.kind !== 'human') return null;
    const membership = this.store.actorMembership(actor.id);
    if (membership) return membership.enabled ? membership.role : null;
    // Compatibility grants are evaluated from memory; durable import stays in verified login.
    return this.legacyRole(actor.id) ?? implicit;
  }
  /** Stable membership recheck for work already admitted; never authenticates a login. */
  admitsActor(actorId: string): boolean {
    const actor = this.actors?.get(actorId);
    if (!actor?.enabled) return false;
    if (actor.kind === 'session') return true;
    const member = this.store.actorMembership(actorId);
    if (this.store.hasActorMembershipAuthority(actorId)) return member?.enabled === true;
    if (this.legacyBindingDenied(actorId)) return false;
    if (member) return member.enabled;
    return this.actors!.bindings(actorId).some(binding => this.store.membership(binding)?.enabled === true
      || this.authenticatedMemberProviders.has(binding.provider));
  }
  private legacyBindingDenied(actorId: string): boolean {
    return [...this.actors!.bindings(actorId), ...this.actors!.retiredMembershipBindings(actorId)]
      .some(binding => this.admissionPolicy?.allowsBinding(binding) === false || this.store.membership(binding)?.enabled === false);
  }
  isCurrent(identity: Principal): boolean {
    if (!(identity.expiresAt > Date.now()) || this.#sources.get(identity)?.isCurrent?.(identity) === false) return false;
    const login = this.#loginActors.get(identity);
    return !login || (this.actors!.get(login.actorId)?.generation === login.generation
      && this.actors!.bindingIncarnation(identity, login.actorId) === login.incarnation);
  }
  admissionStatus(request: IdentityRequest): 204 | 401 | 403 {
    const identity = this.authenticate(request);
    return !identity || identity.expiresAt <= Date.now() ? 401 : this.role(identity) ? 204 : 403;
  }
  /** Called before both ordinary and Actor HTTP/WS interfaces. */
  async prepare(request: IdentityRequest): Promise<void> {
    const identity = this.authenticate(request);
    if (!identity || !this.isCurrent(identity)) return;
    if (this.admissionPolicy) {
      await this.admissionPolicy.prepare(identity);
      // The first policy decision may enable the verified-login Actor step.
      this.prepareActorMembership(identity);
      this.pinLoginActor(identity);
    }
    const actorId = this.#loginActors.get(identity)?.actorId;
    if (!actorId || !this.#writes) return;
    const space = this.#defaultSpace;
    if (space && !space.processed(actorId)) {
      const authorize = () => this.authenticatedMemberProviders.has(identity.provider) && space.isHuman(identity)
        && this.role(identity) === 'member' && this.admitsActor(actorId)
        && !this.store.actorMembership(actorId) && !this.legacyRole(actorId);
      if (authorize()) {
        try {
          if (!await this.#writes.enrollDefaultSpace(authorize, actorId, space.id) && !space.processed(actorId)) return;
        } catch (error) {
          if (authorize()) throw error;
        }
      }
    }
    const role = this.migrationRole(identity, actorId);
    if (!role) return;
    const authorize = () => this.migrationRole(identity, actorId) === role;
    try {
      await this.#writes.setActorMembership(authorize, actorId, role, true, 'verified-provider');
    } catch (error) {
      // A competing enrollment or revocation can settle before this commit.
      if (authorize()) throw error;
    }
  }
  trustedOrigin(request: IdentityRequest): string | null {
    const identity = this.authenticate(request);
    if (!identity || identity.expiresAt <= Date.now()) return null;
    return this.providers.map(p => p.trustedOrigin?.(request) ?? null).find(origin => origin !== null) ?? null;
  }
  watch(identity: Principal, revoke: () => void): () => void {
    const work = periodicOwnerWork(this.#wake ??= timeoutOwnerWake(), 500, () => {
      let allowed = false;
      try { allowed = this.role(identity) !== null; } catch { /* Storage read failure revokes access. */ }
      if (!allowed) revoke();
    });
    return () => work.close();
  }
  /** Membership administration under `/__opencraft_access/`; null for any other path. */
  async handle(request: HttpExchangeRequest): Promise<HttpExchangeResponse | null> {
    const path = new URL(request.path, 'http://access.invalid').pathname;
    if (!path.startsWith('/__opencraft_access/')) return null;
    const send = (status: number, body: unknown) => jsonResponse(status, body, [['content-type', 'application/json'], ['cache-control', 'private, no-store']]);
    if (path === '/__opencraft_access/admission' && request.method === 'GET') return { status: 204, headers: [['cache-control', 'no-store']], body: null };
    const identity = this.authenticate(request.identity);
    if (path === '/__opencraft_access/session' && request.method === 'GET') return send(200, { principal: identity, role: identity ? this.role(identity) : null });
    const origin = request.headers.origin;
    const sameOriginJson = typeof origin === 'string' && ['http:', 'https:'].some(scheme => origin === scheme + '//' + request.headers.host)
      && request.headers['content-type']?.split(';')[0] === 'application/json';
    if (this.admissionPolicy?.handle) {
      const administrator = () => { const current = this.authenticate(request.identity); return current && this.role(current) === 'admin' ? current : null; };
      const handled = await this.admissionPolicy.handle(request, { identity, administrator, sameOriginJson });
      if (handled) return handled;
    }
    if (!identity || this.role(identity) !== 'admin') return send(403, { error: 'administrator_required' });
    if (path === '/__opencraft_access/members' && request.method === 'GET') return send(200, { members: this.store.list(), actors: this.store.listActors() });
    if (path === '/__opencraft_access/audit' && request.method === 'GET') return send(200, { events: this.store.audit() });
    if (path !== '/__opencraft_access/members' || request.method !== 'POST') return send(404, { error: 'missing' });
    if (!sameOriginJson) return send(403, { error: 'same_origin_json_required' });
    try {
      const change = JSON.parse(decodeUtf8(await request.readBody(16_384)));
      if (this.role(identity) !== 'admin') return send(403, { error: 'administrator_required' });
      // With an owner Worker, administration is rechecked under its writer lock before commit.
      const authorize = () => { const current = this.authenticate(request.identity); return !!current && this.role(current) === 'admin'; };
      if (change && typeof change.actorId === 'string' && this.actors) {
        if (Object.keys(change).some(k => !['actorId', 'role', 'enabled'].includes(k)) || this.actors.get(change.actorId)?.kind !== 'human') throw new Error('Invalid member');
        if (this.actors.findHuman(identity)?.id === change.actorId && (!change.enabled || change.role !== 'admin')) return send(409, { error: 'cannot_remove_own_administration' });
        if (this.#writes) await this.#writes.setActorMembership(authorize, change.actorId, change.role, change.enabled, principalKey(identity));
        else this.store.setActor(change.actorId, change.role, change.enabled, principalKey(identity));
        return send(200, { ok: true });
      }
      if (Object.keys(change).some(k => !['provider', 'subject', 'role', 'enabled'].includes(k))) throw new Error('Invalid member');
      // Local administration remains the recovery path; prevent self-removal in the remote API.
      if (principalKey(change) === principalKey(identity) && (!change.enabled || change.role !== 'admin')) return send(409, { error: 'cannot_remove_own_administration' });
      const targetActor = this.actors?.findHuman(change);
      if (targetActor && targetActor.id === this.actors?.findHuman(identity)?.id && (!change.enabled || change.role !== 'admin')) return send(409, { error: 'cannot_remove_own_administration' });
      if (this.#writes) await this.#writes.setMembership(authorize, { provider: change.provider, subject: change.subject }, change.role, change.enabled,
        principalKey(identity), targetActor?.id ?? null);
      else this.store.set(change, change.role, change.enabled, principalKey(identity), targetActor?.id);
      return send(200, { ok: true });
    } catch (error) {
      return error instanceof HttpBodyTooLarge ? send(413, { error: 'too_large' }) : send(400, { error: 'invalid_membership_change' });
    }
  }
}

import { createHmac, randomBytes } from "node:crypto";
import {
  canonicalEnvironmentLaunchAdmission,
  environmentLaunchContextV2,
  type EnvironmentCreationAdmission,
  type EnvironmentLaunchAdmission,
  type EnvironmentTurnAdmission,
} from "@opencraft/execution-environment/environment-delivery";
import {
  createEnvironmentLaunchAdmissionReceiver,
  environmentLaunchLocator,
  type EnvironmentLaunchLocator,
} from "@opencraft/execution-environment/environment-launch-receiver";

/** Private request field: the opaque launch a creation or Thread reload installs.
 * It names a staged delivery; it never carries values. */
export const ENVIRONMENT_LAUNCH_FIELD = "__opencraftEnvironmentLaunch";
const POLICY = "shell_environment_policy.set";
const STAGE_TTL_MS = 60_000;
const MAX_STAGED = 256;
const MAX_APPLIED = 256;

export interface CodexEnvironmentLaunchOptions {
  /** Issuer key pinned through this process's own configuration. */
  readonly issuer: string;
  /** The authenticated attachment of this owner, e.g. `server:<machine>:codex`. */
  readonly instance: string;
  /** This owner's own durable admission for `locator`, read off this event loop.
   * `null` only for a pending input without a Human owner; rejects otherwise. */
  admission(locator: EnvironmentLaunchLocator): Promise<EnvironmentLaunchAdmission | null>;
  /** The live incarnation of the native process this owner launches. */
  incarnation(): Promise<string>;
  readonly now?: () => number;
}
export interface CodexEnvironmentLaunch {
  /** What an execution adapter needs to request a capsule for this owner. */
  capability(): { version: 1; purpose: "codex"; instance: string; key: string; kinds: readonly string[]; turnAdmission: true };
  /** Opens a relayed reply `{locator, reply}` and holds the values here. The
   * result is an opaque digest that changes with the account and the values. */
  stage(params: unknown): Promise<{ key: string }>;
  /** Installs a staged delivery into a native creation or Thread reload as
   * `shell_environment_policy.set`. Requests without the field pass unchanged. */
  apply(method: unknown, params: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Check the current input after other request policy; commit the check at dispatch. */
  authorizeTurn(params: Record<string, unknown>): Promise<() => void>;
  /** Track an installation from native dispatch to its correlated reply. */
  installing(params: Record<string, unknown>): ((reply: Record<string, unknown>) => void) | undefined;
  /** Replaces every installed value in strings of `value`. */
  redact(value: unknown): unknown;
  close(): void;
}

const unavailable = (): never => {
  throw Error("environment_launch_unavailable");
};
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const canonical = (a: EnvironmentLaunchAdmission | null) =>
  a === null ? "null" : canonicalEnvironmentLaunchAdmission(a);

/** The ENV receiver of the Codex Core process that owns `codex app-server`. The
 * execution adapter only relays opaque capsules and non-secret locators; values
 * are opened here, against this owner's own durable admission (Decision 1), and
 * reach the native server only as its Thread configuration. Every failure is
 * closed: there is no fallback to an empty or a relayed environment. */
export function createCodexEnvironmentLaunch(options: CodexEnvironmentLaunchOptions): CodexEnvironmentLaunch {
  const now = options.now ?? Date.now;
  const secret = randomBytes(32);
  let closed = false;
  // The admission must name this live native process.
  const read = async (locator: EnvironmentLaunchLocator): Promise<EnvironmentLaunchAdmission | null> => {
    if (closed || locator.hostId !== "local-codex") return unavailable();
    const value = await options.admission(locator);
    if (closed) return unavailable();
    if (value !== null && value.incarnation !== (await options.incarnation())) return unavailable();
    if (closed) return unavailable();
    return value;
  };
  const receiver = createEnvironmentLaunchAdmissionReceiver({
    purpose: "codex",
    instance: options.instance,
    issuer: options.issuer,
    admission: {
      turn: async (locator) => (await read(locator)) as EnvironmentTurnAdmission | null,
      creation: async (locator) => (await read(locator)) as EnvironmentCreationAdmission | null,
    },
  });
  const staged = new Map<
    string,
    { key: string; values: Readonly<Record<string, string>>; admission: string; expires: number }
  >();
  // Keep uncertain installations guarded for the lifetime of this native owner.
  // An eviction or a disconnected lane is not evidence that a runtime unloaded.
  type Installation = { key: string; hasValues: boolean; confirmed: boolean };
  const installed = new Map<string, Installation>();
  const installing = new WeakMap<Record<string, unknown>, { threadId: string | null; entry: Installation }>();
  const applied: Readonly<Record<string, string>>[] = [];
  const remembered: string[] = [];
  const remember = (value: unknown) => {
    const visit = (item: unknown) => {
      if (typeof item === "string") {
        if (item.length >= 8 && !remembered.includes(item)) {
          if (remembered.length >= 4096) remembered.shift();
          remembered.push(item);
        }
        return;
      }
      if (Array.isArray(item)) { for (const entry of item) visit(entry); return; }
      if (record(item)) for (const entry of Object.values(item)) visit(entry);
    };
    visit(value);
  };
  const usedForReload = new WeakSet<object>();
  const locatorKey = (locator: EnvironmentLaunchLocator) => JSON.stringify(locator);
  return {
    capability() {
      if (closed) return unavailable();
      return {
        version: 1,
        purpose: "codex",
        instance: receiver.target.instance,
        key: receiver.target.key,
        kinds: receiver.kinds,
        turnAdmission: true,
      };
    },
    async stage(params) {
      try {
        if (closed || !record(params) || !exact(params, ["locator", "reply"])) return unavailable();
        const locator = environmentLaunchLocator(params.locator);
        const reply = params.reply;
        if (!record(reply)) return unavailable();
        const admitted = reply.context === null ? null : environmentLaunchContextV2(reply.context).admission;
        const snapshot = await receiver.open(locator, reply);
        // The record the values were opened against; the launch rereads it.
        const owned = await read(locator);
        if (canonical(owned) !== canonical(admitted)) return unavailable();
        const values = Object.freeze(snapshot.overlay());
        const entries = Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1));
        const key = createHmac("sha256", secret)
          .update(JSON.stringify([snapshot.account, owned?.actorGeneration, owned?.membershipRevision, entries]))
          .digest("base64url");
        for (const [name, entry] of staged) if (entry.expires <= now()) staged.delete(name);
        if (staged.size >= MAX_STAGED) staged.delete(staged.keys().next().value!);
        staged.set(locatorKey(locator), { key, values, admission: canonical(owned), expires: now() + STAGE_TTL_MS });
        return { key };
      } catch {
        return unavailable();
      }
    },
    async apply(method, params) {
      if (!Object.hasOwn(params, ENVIRONMENT_LAUNCH_FIELD)) return params;
      try {
        const { [ENVIRONMENT_LAUNCH_FIELD]: field, ...rest } = params;
        if (closed || !record(field) || !exact(field, ["locator", "key"]) || typeof field.key !== "string")
          return unavailable();
        const locator = environmentLaunchLocator(field.locator);
        const entry = staged.get(locatorKey(locator));
        if (!entry || entry.key !== field.key || entry.expires <= now()) return unavailable();
        // A Turn delivery also proves the later input. Its configuration may
        // only be installed once, even while that input is still pending.
        if (locator.kind === "creation") staged.delete(locatorKey(locator));
        else {
          if (usedForReload.has(entry)) return unavailable();
          usedForReload.add(entry);
        }
        const owned = await read(locator);
        if (canonical(owned) !== entry.admission) return unavailable();
        // The request must be the launch its record admits.
        const threadId = typeof rest.threadId === "string" ? rest.threadId : null;
        if (locator.kind === "turn") {
          if (method !== "thread/resume" || threadId !== locator.threadId) return unavailable();
        } else if (locator.kind === "creation") {
          const source = (owned as EnvironmentCreationAdmission | null)?.source;
          if (
            !owned ||
            !(method === "thread/start"
              ? source === null && !threadId
              : method === "thread/fork" && source === threadId)
          )
            return unavailable();
        } else return unavailable();
        const config = record(rest.config) ? { ...rest.config } : {};
        const current = config[POLICY];
        if (current !== undefined && !record(current)) return unavailable();
        // Git configuration may arrive from the adapter; a delivered name never
        // shadows it, and the adapter never sends a delivered value.
        for (const name of Object.keys(entry.values))
          if (record(current) && Object.hasOwn(current, name)) unavailable();
        const merged: Record<string, string> = {};
        if (record(current))
          for (const [name, value] of Object.entries(current))
            if (typeof value === "string") merged[name] = value;
        Object.assign(merged, entry.values);
        const installedPolicy = Object.freeze(merged);
        config[POLICY] = installedPolicy;
        const sessionMcp = config["mcp_servers.opencraft_session"];
        const sessionTools = record(sessionMcp) && sessionMcp.enabled !== false;
        remember(installedPolicy);
        if (sessionTools) remember(sessionMcp);
        if (Object.keys(installedPolicy).length) {
          if (applied.length >= MAX_APPLIED) applied.shift();
          applied.push(installedPolicy);
        }
        if (closed) return unavailable();
        installing.set(params, {
          threadId: locator.kind === "turn" ? threadId : null,
          entry: { key: entry.key, hasValues: Object.keys(installedPolicy).length > 0 || sessionTools, confirmed: false },
        });
        return { ...rest, config };
      } catch {
        return unavailable();
      }
    },
    async authorizeTurn(params) {
      const { threadId, clientUserMessageId: inputId } = params;
      if (typeof threadId !== "string") return () => {};
      const prior = installed.get(threadId);
      const locator = typeof inputId === "string"
        ? { kind: "turn", hostId: "local-codex", threadId, inputId } as const : undefined;
      const key = locator && locatorKey(locator);
      const entry = key ? staged.get(key) : undefined;
      // The input's durable admission is authority even when no capsule was
      // staged: a Human input without delivery must fail closed rather than
      // run with an empty or previously installed environment.
      const owned = locator ? await read(locator) : null;
      if (entry && canonical(owned) !== entry.admission) return unavailable();
      return () => {
        if (closed || installed.get(threadId) !== prior || (prior && !prior.confirmed)) return unavailable();
        if (entry && key) {
          if (staged.get(key) !== entry || entry.expires <= now() || prior?.key !== entry.key) return unavailable();
          staged.delete(key);
        } else if (owned !== null || prior?.hasValues) {
          // Old adapters and the Host queue may send no delivery. They must
          // never run with a previously installed Human's values, nor silently
          // drop the current input's own values.
          return unavailable();
        }
      };
    },
    installing(params) {
      const launch = installing.get(params);
      if (!launch) return undefined;
      installing.delete(params);
      const { threadId, entry } = launch;
      if (threadId) installed.set(threadId, entry);
      return (reply) => {
        if (reply.error !== undefined || !record(reply.result) || !record(reply.result.thread)) return;
        const id = reply.result.thread.id;
        if (typeof id !== "string" || (threadId && (threadId !== id || installed.get(id) !== entry))) return;
        entry.confirmed = true;
        installed.set(id, entry);
      };
    },
    redact(value) {
      const secrets = [...remembered].sort((a, b) => b.length - a.length);
      if (!secrets.length) return value;
      const visit = (item: unknown): unknown => {
        if (typeof item === "string") {
          let text = item;
          for (const secret of secrets) text = text.replaceAll(secret, "[REDACTED]");
          return text;
        }
        if (Array.isArray(item)) return item.map(visit);
        if (record(item)) return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, visit(entry)]));
        return item;
      };
      return visit(value);
    },
    close() {
      closed = true;
      staged.clear();
      installed.clear();
      applied.length = 0;
      remembered.length = 0;
      secret.fill(0);
      receiver.close();
    },
  };
}

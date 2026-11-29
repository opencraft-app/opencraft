import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { request as httpsRequest } from "node:https";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Duplex } from "node:stream";
import type { RuntimeMachineIdentity } from "@opencraft/appserver-protocol";
import { acquireLocalAgentStorageOwner, startLocalAgentHost } from "@opencraft/local-agent-host";
import { connectRelay } from "@opencraft/plugin-relay-connect/server";
import { WebSocket, WebSocketServer } from "ws";

const STORE_FILE_NAME = "cloud-hub-machines.json";
const BLOCKED_REMOTE_METHODS = new Set(["opencraft/personal-machines", "opencraft/machine-runtime/update"]);
const READ_ONLY_BLOCKED_METHODS = new Set([
  "process/spawn",
  "process/write",
  "files/write",
  "file/write",
  "project/create",
]);
const PATH_FIELD_NAMES = new Set(["cwd", "path", "directory", "rootPath", "sourcePath", "targetPath"]);
const PATH_ARRAY_FIELD_NAMES = new Set(["workspaceRoots", "runtimeWorkspaceRoots", "roots"]);

export type HubMachinePermissionCeiling = "read-only" | "accept-edits" | "full-access";

export interface PersistedCloudHubMachineEntry {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly hubId: string;
  readonly origin: string;
  readonly credential: string;
  readonly ca?: string;
  readonly enabled: boolean;
  readonly allowedRoots: readonly string[];
  readonly permissionCeiling: HubMachinePermissionCeiling;
  readonly enrolledAt: number;
}

interface PersistedCloudHubMachineStore {
  readonly schemaVersion: 1;
  readonly entries: readonly PersistedCloudHubMachineEntry[];
}

export interface CloudHubMachinePublicEntry {
  readonly id: string;
  readonly hubId: string;
  readonly origin: string;
  readonly enabled: boolean;
  readonly connected: boolean;
  readonly activeStreams: number;
  readonly allowedRoots: readonly string[];
  readonly permissionCeiling: HubMachinePermissionCeiling;
  readonly isolatedWorkspaceRoot: string;
  readonly enrolledAt: number;
}

export interface HostedMachineAgentHandle {
  readonly websocketUrl: string;
  close(): Promise<void>;
}

export interface DaemonCloudHubMachineServiceOptions {
  readonly dataDirectory: string;
  readonly runtimeDirectory: string;
  readonly dshExecutable: string;
  readonly dshCapabilityPlugin?: string;
  readonly modelStorageDirectory?: string;
  readonly skillsDirectory?: string;
  readonly machineIdentity: RuntimeMachineIdentity;
  readonly workspaceBaseDirectory?: string;
  readonly allowLoopbackInsecure?: boolean;
  readonly fetchImpl?: typeof fetch;
  readonly startHost?: (input: {
    readonly hubId: string;
    readonly dataDirectory: string;
    readonly projectlessWorkspaceDirectory: string;
    readonly machineIdentity: RuntimeMachineIdentity;
  }) => Promise<HostedMachineAgentHandle>;
}

interface ParsedBootstrap {
  readonly origin: string;
  readonly hubId: string;
  readonly id: string;
  readonly secret: string;
  readonly ca?: string;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeHubFolderName(hubId: string): string {
  const cleaned = hubId.trim().replace(/[^a-zA-Z0-9_-]/gu, "_");
  return cleaned ? `${cleaned.slice(0, 40)}-${sha256Hex(hubId).slice(0, 12)}` : sha256Hex(hubId).slice(0, 24);
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

function normalizeHubOrigin(raw: string, allowLoopbackInsecure: boolean): string {
  const trimmed = stripTrailingSlashes(raw.trim());
  const url = new URL(trimmed);
  if (url.origin !== trimmed || url.username || url.password) {
    throw new Error("Invalid Cloud Hub origin");
  }
  const isLoopbackHttp =
    allowLoopbackInsecure && url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (url.protocol !== "https:" && !isLoopbackHttp) {
    throw new Error("Cloud Hub connection requires an HTTPS origin");
  }
  return url.origin;
}

function validatePermissionCeiling(value: unknown): HubMachinePermissionCeiling {
  if (value === undefined) return "accept-edits";
  if (value === "read-only" || value === "accept-edits" || value === "full-access") return value;
  throw new Error("Invalid permission ceiling");
}

async function resolveCanonicalTargetPath(candidate: string): Promise<string> {
  const normalized = resolve(candidate);
  let cursor = normalized;
  const suffix: string[] = [];
  for (;;) {
    try {
      const resolvedExisting = await realpath(cursor);
      return suffix.length > 0 ? resolve(resolvedExisting, ...suffix.reverse()) : resolvedExisting;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      const parent = dirname(cursor);
      if (parent === cursor) return normalized;
      suffix.push(cursor.slice(parent.length).replace(/^[/\\]+/u, ""));
      cursor = parent;
    }
  }
}

function isWithinRoot(targetPath: string, rootPath: string): boolean {
  if (targetPath === rootPath) return true;
  const rel = relative(rootPath, targetPath);
  return Boolean(rel) && !rel.startsWith("..") && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

async function normalizeAllowedRoots(roots: readonly unknown[] | undefined): Promise<readonly string[]> {
  if (!roots) return [];
  const deduped = new Set<string>();
  for (const item of roots) {
    if (typeof item !== "string" || !item.trim()) continue;
    const trimmed = item.trim();
    if (!isAbsolute(trimmed)) {
      throw new Error(`Authorized folder must be an absolute path: ${trimmed}`);
    }
    deduped.add(await resolveCanonicalTargetPath(trimmed));
  }
  return [...deduped];
}

function collectCandidatePaths(value: unknown, out: string[], depth = 0): void {
  if (depth > 8 || !value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collectCandidatePaths(item, out, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  for (const [key, field] of Object.entries(record)) {
    if (PATH_FIELD_NAMES.has(key) && typeof field === "string" && field.trim()) {
      out.push(field.trim());
    } else if (PATH_ARRAY_FIELD_NAMES.has(key) && Array.isArray(field)) {
      for (const elem of field) {
        if (typeof elem === "string" && elem.trim()) out.push(elem.trim());
      }
    } else if (field && typeof field === "object") {
      collectCandidatePaths(field, out, depth + 1);
    }
  }
}

export function clampParamsToPermissionCeiling(
  method: string,
  params: unknown,
  ceiling: HubMachinePermissionCeiling,
): unknown {
  if (ceiling === "full-access" || !params || typeof params !== "object" || Array.isArray(params)) {
    return params;
  }
  if (
    method !== "thread/start" &&
    method !== "thread/resume" &&
    method !== "thread/fork" &&
    method !== "thread/settings/update" &&
    method !== "turn/start"
  ) {
    return params;
  }
  const clone: Record<string, unknown> = { ...(params as Record<string, unknown>) };
  if (ceiling === "read-only") {
    if ("approvalPolicy" in clone) clone.approvalPolicy = "on-request";
    if ("sandbox" in clone) clone.sandbox = "read-only";
    if ("sandboxPolicy" in clone && clone.sandboxPolicy && typeof clone.sandboxPolicy === "object") {
      clone.sandboxPolicy = { type: "readOnly" };
    }
    if ("permissionMode" in clone) clone.permissionMode = "read-only";
    return clone;
  }
  // `accept-edits`: forbid silent `never` / `danger-full-access` escalation from a remote Cloud Hub.
  if (clone.approvalPolicy === "never") {
    clone.approvalPolicy = "on-request";
  }
  if (clone.sandbox === "danger-full-access" || clone.sandbox === "full-access") {
    clone.sandbox = "workspace-write";
  }
  if (clone.permissionMode === "full-access" || clone.permissionMode === "bypassPermissions") {
    clone.permissionMode = "accept-edits";
  }
  if (
    clone.sandboxPolicy &&
    typeof clone.sandboxPolicy === "object" &&
    (clone.sandboxPolicy as { type?: unknown }).type === "dangerFullAccess"
  ) {
    clone.sandboxPolicy = { type: "workspaceWrite" };
  }
  return clone;
}

function extractInstallScriptOrigin(text: string): string | null {
  const suffix = "/__opencraft_machines/install.sh";
  const suffixIdx = text.indexOf(suffix);
  if (suffixIdx <= 0) return null;
  let start = suffixIdx;
  while (start > 0) {
    const ch = text.charCodeAt(start - 1);
    if (ch <= 32 || ch === 34 || ch === 39) break;
    start -= 1;
  }
  const candidate = text.slice(start, suffixIdx);
  return candidate.startsWith("https://") || candidate.startsWith("http://") ? candidate : null;
}

export function parseCloudHubPairingInput(
  rawInput: string,
  explicitOrigin: string | undefined,
  allowLoopbackInsecure: boolean,
):
  | { readonly kind: "bootstrap"; readonly bootstrap: ParsedBootstrap }
  | { readonly kind: "pairing-key"; readonly origin: string; readonly pairingKey: string } {
  const text = rawInput.trim();
  if (!text) throw new Error("Pairing command or token is required");

  // 1. Direct JSON bootstrap or shell OPENCRAFT_MACHINE_BOOTSTRAP='...'
  const bootstrapEnvMatch = /OPENCRAFT_MACHINE_BOOTSTRAP='([^']+)'/u.exec(text);
  const jsonCandidate = bootstrapEnvMatch ? bootstrapEnvMatch[1]! : text.startsWith("{") ? text : null;
  if (jsonCandidate) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(jsonCandidate) as Record<string, unknown>;
    } catch {
      throw new Error("Invalid machine bootstrap payload");
    }
    if (
      typeof parsed.origin !== "string" ||
      typeof parsed.hubId !== "string" ||
      !parsed.hubId.trim() ||
      typeof parsed.id !== "string" ||
      !/^[-a-f0-9]{36}$/iu.test(parsed.id) ||
      typeof parsed.secret !== "string" ||
      !/^[A-Za-z0-9_-]{32,64}$/u.test(parsed.secret)
    ) {
      throw new Error("Incomplete machine bootstrap payload");
    }
    return {
      kind: "bootstrap",
      bootstrap: {
        origin: normalizeHubOrigin(parsed.origin, allowLoopbackInsecure),
        hubId: parsed.hubId.trim(),
        id: parsed.id,
        secret: parsed.secret,
        ...(typeof parsed.ca === "string" && parsed.ca.includes("BEGIN CERTIFICATE") ? { ca: parsed.ca } : {}),
      },
    };
  }

  // 2. Shell install command: `... https://hub.example/__opencraft_machines/install.sh | bash -s -- <key>`
  const extractedOrigin = extractInstallScriptOrigin(text);
  const keyMatch = /(?:--\s+|^)([A-Za-z0-9_-]{43})(?:['"\s]|$)/u.exec(text);
  const resolvedOrigin = extractedOrigin ?? explicitOrigin?.trim() ?? "";
  if (!resolvedOrigin) {
    throw new Error("Cloud Hub address is required when providing a bare pairing token");
  }
  const pairingKey = keyMatch ? keyMatch[1]! : /^[A-Za-z0-9_-]{43}$/u.test(text) ? text : "";
  if (!pairingKey) {
    throw new Error("Could not find a valid 43-character machine pairing token");
  }
  return {
    kind: "pairing-key",
    origin: normalizeHubOrigin(resolvedOrigin, allowLoopbackInsecure),
    pairingKey,
  };
}

async function requestJsonWithOptionalCa(
  url: string,
  init: {
    readonly method: "GET" | "POST";
    readonly token: string;
    readonly body?: string;
    readonly ca?: string;
  },
  fetchImpl: typeof fetch,
): Promise<Record<string, unknown>> {
  if (init.ca) {
    return await new Promise<Record<string, unknown>>((resolvePromise, reject) => {
      const req = httpsRequest(
        url,
        {
          method: init.method,
          ca: init.ca,
          headers: {
            authorization: `Bearer ${init.token}`,
            ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
          },
          timeout: 20_000,
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            text += chunk;
            if (Buffer.byteLength(text) > 32_768) req.destroy(new Error("Cloud Hub response too large"));
          });
          res.on("error", reject);
          res.on("end", () => {
            if (res.statusCode !== 200) {
              reject(new Error(`Cloud Hub pairing failed (${res.statusCode ?? 0})`));
              return;
            }
            try {
              resolvePromise(JSON.parse(text) as Record<string, unknown>);
            } catch (err) {
              reject(err);
            }
          });
        },
      );
      req.on("error", reject);
      req.on("timeout", () => req.destroy(new Error("Cloud Hub request timed out")));
      if (init.body !== undefined) req.write(init.body);
      req.end();
    });
  }
  const res = await fetchImpl(url, {
    method: init.method,
    headers: {
      authorization: `Bearer ${init.token}`,
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(init.body !== undefined ? { body: init.body } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`Cloud Hub pairing failed (${res.status})`);
  }
  return (await res.json()) as Record<string, unknown>;
}

interface ActiveHubUplink {
  readonly id: string;
  readonly relay: { connected(): boolean; close(): void };
  readonly activeClientSockets: Set<WebSocket>;
  close(): Promise<void>;
}

export class DaemonCloudHubMachineService {
  readonly #storePath: string;
  readonly #workspaceBase: string;
  readonly #fetch: typeof fetch;
  #entries = new Map<string, PersistedCloudHubMachineEntry>();
  readonly #uplinks = new Map<string, ActiveHubUplink>();
  readonly #hosts = new Map<string, Promise<HostedMachineAgentHandle>>();
  #writeChain: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(private readonly options: DaemonCloudHubMachineServiceOptions) {
    this.#storePath = join(options.dataDirectory, STORE_FILE_NAME);
    this.#workspaceBase = options.workspaceBaseDirectory ?? join(homedir(), "OpenCraft", "hubs");
    this.#fetch = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  isolatedWorkspaceFor(hubId: string): string {
    return join(this.#workspaceBase, safeHubFolderName(hubId));
  }

  statusSummary(): {
    readonly hubMachinesEnrolledCount: number;
    readonly hubMachinesActiveCount: number;
    readonly hubMachinesConnectedCount: number;
  } {
    let activeCount = 0;
    let connectedCount = 0;
    for (const entry of this.#entries.values()) {
      if (!entry.enabled) continue;
      activeCount += 1;
      if (this.#uplinks.get(entry.id)?.relay.connected()) connectedCount += 1;
    }
    return {
      hubMachinesEnrolledCount: this.#entries.size,
      hubMachinesActiveCount: activeCount,
      hubMachinesConnectedCount: connectedCount,
    };
  }

  list(): readonly CloudHubMachinePublicEntry[] {
    return [...this.#entries.values()]
      .sort((a, b) => a.enrolledAt - b.enrolledAt)
      .map((entry) => this.#toPublicEntry(entry));
  }

  async loadAndResume(): Promise<void> {
    if (this.#closed) return;
    try {
      const raw = JSON.parse(await readFile(this.#storePath, "utf8")) as PersistedCloudHubMachineStore;
      if (raw?.schemaVersion === 1 && Array.isArray(raw.entries)) {
        for (const item of raw.entries) {
          if (
            item &&
            item.schemaVersion === 1 &&
            typeof item.id === "string" &&
            typeof item.hubId === "string" &&
            typeof item.origin === "string" &&
            typeof item.credential === "string"
          ) {
            this.#entries.set(item.id, {
              schemaVersion: 1,
              id: item.id,
              hubId: item.hubId,
              origin: item.origin,
              credential: item.credential,
              ...(typeof item.ca === "string" ? { ca: item.ca } : {}),
              enabled: item.enabled !== false,
              allowedRoots: Array.isArray(item.allowedRoots)
                ? (item.allowedRoots as readonly unknown[]).filter((r: unknown): r is string => typeof r === "string")
                : [],
              permissionCeiling: validatePermissionCeiling(item.permissionCeiling),
              enrolledAt: typeof item.enrolledAt === "number" ? item.enrolledAt : Date.now(),
            });
          }
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
        console.warn("[opencraft-daemon] Could not read cloud-hub-machines.json:", error);
      }
    }
    for (const entry of this.#entries.values()) {
      if (entry.enabled && !this.#closed) {
        this.#startUplink(entry);
      }
    }
  }

  async enroll(input: {
    readonly pairingInput: string;
    readonly origin?: string;
    readonly allowedRoots?: readonly unknown[];
    readonly permissionCeiling?: unknown;
  }): Promise<CloudHubMachinePublicEntry> {
    if (this.#closed) throw new Error("Cloud Hub machine service is closed");
    const allowInsecure = this.options.allowLoopbackInsecure === true;
    const parsed = parseCloudHubPairingInput(input.pairingInput, input.origin, allowInsecure);
    const allowedRoots = await normalizeAllowedRoots(input.allowedRoots);
    const permissionCeiling = validatePermissionCeiling(input.permissionCeiling);

    const bootstrap: ParsedBootstrap =
      parsed.kind === "bootstrap"
        ? parsed.bootstrap
        : await (async () => {
            const boot = await requestJsonWithOptionalCa(
              `${parsed.origin}/__opencraft_machines/bootstrap`,
              { method: "GET", token: parsed.pairingKey },
              this.#fetch,
            );
            if (
              typeof boot.hubId !== "string" ||
              !boot.hubId.trim() ||
              typeof boot.id !== "string" ||
              !/^[-a-f0-9]{36}$/iu.test(boot.id) ||
              typeof boot.secret !== "string"
            ) {
              throw new Error("Invalid bootstrap response from Cloud Hub");
            }
            const isLoopbackOverride = allowInsecure && new URL(parsed.origin).protocol === "http:";
            const bootOrigin =
              !isLoopbackOverride && typeof boot.origin === "string" && boot.origin.trim()
                ? normalizeHubOrigin(boot.origin, allowInsecure)
                : parsed.origin;
            return {
              origin: bootOrigin,
              hubId: boot.hubId.trim(),
              id: boot.id,
              secret: boot.secret,
            };
          })();

    const credential = randomBytes(32).toString("base64url");
    const enrolled = await requestJsonWithOptionalCa(
      `${bootstrap.origin}/__opencraft_machines/enroll?id=${encodeURIComponent(bootstrap.id)}`,
      {
        method: "POST",
        token: bootstrap.secret,
        ca: bootstrap.ca,
        body: JSON.stringify({
          credentialHash: sha256Hex(credential),
          machine: this.options.machineIdentity,
        }),
      },
      this.#fetch,
    );
    if (enrolled.hubId !== bootstrap.hubId || enrolled.id !== bootstrap.id) {
      throw new Error("Cloud Hub enrollment identity mismatch");
    }

    // Replace any prior enrollment for the same (origin, hubId) so this Desktop never double-enrolls.
    for (const existing of [...this.#entries.values()]) {
      if (
        existing.id === bootstrap.id ||
        (existing.origin === bootstrap.origin && existing.hubId === bootstrap.hubId)
      ) {
        await this.#stopUplink(existing.id);
        this.#entries.delete(existing.id);
      }
    }

    const entry: PersistedCloudHubMachineEntry = {
      schemaVersion: 1,
      id: bootstrap.id,
      hubId: bootstrap.hubId,
      origin: bootstrap.origin,
      credential,
      ...(bootstrap.ca ? { ca: bootstrap.ca } : {}),
      enabled: true,
      allowedRoots,
      permissionCeiling,
      enrolledAt: Date.now(),
    };
    this.#entries.set(entry.id, entry);
    await this.#persist();
    if (!this.#closed) {
      this.#startUplink(entry);
    }
    return this.#toPublicEntry(entry);
  }

  async updatePolicy(input: {
    readonly id: string;
    readonly enabled?: boolean;
    readonly allowedRoots?: readonly unknown[];
    readonly permissionCeiling?: unknown;
  }): Promise<CloudHubMachinePublicEntry> {
    if (this.#closed) throw new Error("Cloud Hub machine service is closed");
    const current = this.#entries.get(input.id);
    if (!current) throw new Error("Cloud Hub connection not found");

    const nextEnabled = typeof input.enabled === "boolean" ? input.enabled : current.enabled;
    const nextRoots =
      input.allowedRoots !== undefined ? await normalizeAllowedRoots(input.allowedRoots) : current.allowedRoots;
    const nextCeiling =
      input.permissionCeiling !== undefined
        ? validatePermissionCeiling(input.permissionCeiling)
        : current.permissionCeiling;

    const updated: PersistedCloudHubMachineEntry = {
      ...current,
      enabled: nextEnabled,
      allowedRoots: nextRoots,
      permissionCeiling: nextCeiling,
    };
    this.#entries.set(updated.id, updated);
    await this.#persist();

    if (!nextEnabled) {
      await this.#stopUplink(updated.id);
      await this.#closeHubHost(updated.hubId);
    } else {
      const live = this.#uplinks.get(updated.id);
      if (!live) {
        this.#startUplink(updated);
      } else if (input.allowedRoots !== undefined || input.permissionCeiling !== undefined) {
        // Drop active RPC streams so updated guardrails take effect immediately on reconnect.
        for (const ws of [...live.activeClientSockets]) ws.close(1012, "Local security policy updated");
      }
    }
    return this.#toPublicEntry(updated);
  }

  async remove(id: string): Promise<void> {
    const existing = this.#entries.get(id);
    if (!existing) return;
    this.#entries.delete(id);
    await this.#persist();
    await this.#stopUplink(id);
    const otherSameHub = [...this.#entries.values()].some((e) => e.hubId === existing.hubId && e.enabled);
    if (!otherSameHub) {
      await this.#closeHubHost(existing.hubId);
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await Promise.allSettled([...this.#uplinks.keys()].map((id) => this.#stopUplink(id)));
    const hostPromises = [...this.#hosts.values()];
    this.#hosts.clear();
    const hosts = await Promise.allSettled(hostPromises);
    await Promise.allSettled(hosts.flatMap((res) => (res.status === "fulfilled" ? [res.value.close()] : [])));
    await this.#writeChain.catch(() => undefined);
  }

  #toPublicEntry(entry: PersistedCloudHubMachineEntry): CloudHubMachinePublicEntry {
    const live = this.#uplinks.get(entry.id);
    return {
      id: entry.id,
      hubId: entry.hubId,
      origin: entry.origin,
      enabled: entry.enabled,
      connected: Boolean(entry.enabled && live?.relay.connected()),
      activeStreams: live?.activeClientSockets.size ?? 0,
      allowedRoots: entry.allowedRoots,
      permissionCeiling: entry.permissionCeiling,
      isolatedWorkspaceRoot: this.isolatedWorkspaceFor(entry.hubId),
      enrolledAt: entry.enrolledAt,
    };
  }

  async #persist(): Promise<void> {
    const snapshot: PersistedCloudHubMachineStore = {
      schemaVersion: 1,
      entries: [...this.#entries.values()],
    };
    const nextWrite = this.#writeChain.then(async () => {
      await mkdir(dirname(this.#storePath), { recursive: true, mode: 0o700 });
      const tempPath = `${this.#storePath}.${process.pid}.tmp`;
      await writeFile(tempPath, JSON.stringify(snapshot, null, 2), { mode: 0o600 });
      await chmod(tempPath, 0o600);
      await rename(tempPath, this.#storePath);
    });
    this.#writeChain = nextWrite.catch(() => undefined);
    await nextWrite;
  }

  #ensureHubHost(hubId: string): Promise<HostedMachineAgentHandle> {
    const existing = this.#hosts.get(hubId);
    if (existing) return existing;
    const created = (async () => {
      const folder = safeHubFolderName(hubId);
      const hubDataDir = join(this.options.dataDirectory, "cloud-hubs", folder, "data");
      const isolatedWorkspace = this.isolatedWorkspaceFor(hubId);
      await mkdir(hubDataDir, { recursive: true, mode: 0o700 });
      await mkdir(isolatedWorkspace, { recursive: true, mode: 0o700 });
      if (this.options.startHost) {
        return await this.options.startHost({
          hubId,
          dataDirectory: hubDataDir,
          projectlessWorkspaceDirectory: isolatedWorkspace,
          machineIdentity: this.options.machineIdentity,
        });
      }
      const releaseOwner = await acquireLocalAgentStorageOwner(hubDataDir);
      try {
        const started = await startLocalAgentHost({
          dataDirectory: hubDataDir,
          artifactDirectory: join(hubDataDir, "artifacts"),
          projectStorageDirectory: join(hubDataDir, "projects"),
          projectlessWorkspaceDirectory: isolatedWorkspace,
          runtimeDirectory: this.options.runtimeDirectory,
          dshExecutable: this.options.dshExecutable,
          dshCapabilityPlugin: this.options.dshCapabilityPlugin,
          modelStorageDirectory: this.options.modelStorageDirectory,
          skillsDirectory: this.options.skillsDirectory,
          machineIdentity: this.options.machineIdentity,
        });
        return {
          websocketUrl: started.websocketUrl,
          async close() {
            try {
              await started.close();
            } finally {
              await releaseOwner();
            }
          },
        };
      } catch (error) {
        await releaseOwner();
        throw error;
      }
    })().catch((error) => {
      if (this.#hosts.get(hubId) === created) this.#hosts.delete(hubId);
      throw error;
    });
    this.#hosts.set(hubId, created);
    return created;
  }

  async #closeHubHost(hubId: string): Promise<void> {
    const pending = this.#hosts.get(hubId);
    if (!pending) return;
    this.#hosts.delete(hubId);
    try {
      const handle = await pending;
      await handle.close();
    } catch {}
  }

  #startUplink(initialEntry: PersistedCloudHubMachineEntry): void {
    if (this.#uplinks.has(initialEntry.id)) return;
    const activeClientSockets = new Set<WebSocket>();
    const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024, perMessageDeflate: false });
    const gatewayServer = createServer((_req, res) => {
      res.writeHead(403, { "cache-control": "no-store" });
      res.end();
    });

    gatewayServer.on("upgrade", (req, socket, head) => {
      const current = this.#entries.get(initialEntry.id);
      if (!current || !current.enabled || this.#closed) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      let pathname = "";
      try {
        pathname = new URL(req.url ?? "/", "http://personal-machine").pathname;
      } catch {
        socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        return;
      }
      if (pathname !== "/rpc" || req.headers.host !== "personal-machine") {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      wss.handleUpgrade(req, socket, head, (clientWs) => {
        void this.#bridgeScopedRpcSocket(initialEntry.id, clientWs, activeClientSockets);
      });
    });

    const isHttpLoopback =
      this.options.allowLoopbackInsecure === true && new URL(initialEntry.origin).protocol === "http:";
    const relay = connectRelay({
      relay: initialEntry.origin,
      credential: initialEntry.credential,
      ca: initialEntry.ca,
      headers: { "x-opencraft-machine-version": "legacy" },
      allowLoopbackInsecure: isHttpLoopback,
      acceptStream: (stream: Duplex) => {
        gatewayServer.emit("connection", stream);
      },
    });

    const uplink: ActiveHubUplink = {
      id: initialEntry.id,
      relay,
      activeClientSockets,
      async close() {
        relay.close();
        for (const ws of [...activeClientSockets]) ws.terminate();
        activeClientSockets.clear();
        wss.close();
        gatewayServer.close();
        gatewayServer.closeAllConnections();
      },
    };
    this.#uplinks.set(initialEntry.id, uplink);
  }

  async #stopUplink(id: string): Promise<void> {
    const uplink = this.#uplinks.get(id);
    if (!uplink) return;
    this.#uplinks.delete(id);
    await uplink.close();
  }

  async #bridgeScopedRpcSocket(
    entryId: string,
    clientWs: WebSocket,
    activeClientSockets: Set<WebSocket>,
  ): Promise<void> {
    activeClientSockets.add(clientWs);
    const pendingClientFrames: string[] = [];
    let upstreamReady = false;
    let upstreamWs: WebSocket | null = null;
    let closed = false;

    const closeBoth = () => {
      if (closed) return;
      closed = true;
      activeClientSockets.delete(clientWs);
      try {
        if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
          clientWs.close();
        }
      } catch {}
      try {
        upstreamWs?.close();
      } catch {}
    };

    const forwardValidatedFrame = async (rawFrame: string) => {
      const current = this.#entries.get(entryId);
      if (!current || !current.enabled || closed) {
        closeBoth();
        return;
      }
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawFrame) as Record<string, unknown>;
      } catch {
        return;
      }
      const id = parsed.id;
      const method = typeof parsed.method === "string" ? parsed.method : null;
      if (method) {
        if (BLOCKED_REMOTE_METHODS.has(method)) {
          if (id !== undefined) {
            clientWs.send(
              JSON.stringify({
                jsonrpc: "2.0",
                id,
                error: { code: -32601, message: `Method ${method} is not permitted on a Scoped Desktop Machine` },
              }),
            );
          }
          return;
        }
        if (current.permissionCeiling === "read-only" && READ_ONLY_BLOCKED_METHODS.has(method)) {
          if (id !== undefined) {
            clientWs.send(
              JSON.stringify({
                jsonrpc: "2.0",
                id,
                error: {
                  code: -32003,
                  message: "Operation blocked by this computer's read-only Cloud Hub permission ceiling",
                },
              }),
            );
          }
          return;
        }
        const candidates: string[] = [];
        collectCandidatePaths(parsed.params, candidates);
        if (candidates.length > 0) {
          const isolatedRoot = await resolveCanonicalTargetPath(this.isolatedWorkspaceFor(current.hubId));
          const allowedRoots = [isolatedRoot, ...current.allowedRoots];
          for (const candidatePath of candidates) {
            let resolvedCandidate: string;
            try {
              resolvedCandidate = isAbsolute(candidatePath) ? await resolveCanonicalTargetPath(candidatePath) : "";
            } catch {
              resolvedCandidate = "";
            }
            if (!resolvedCandidate || !allowedRoots.some((root) => isWithinRoot(resolvedCandidate, root))) {
              if (id !== undefined) {
                clientWs.send(
                  JSON.stringify({
                    jsonrpc: "2.0",
                    id,
                    error: {
                      code: -32003,
                      message: `Path "${candidatePath}" is outside the local folders authorized for this Cloud Hub`,
                    },
                  }),
                );
              }
              return;
            }
          }
        }
        parsed = {
          ...parsed,
          params: clampParamsToPermissionCeiling(method, parsed.params, current.permissionCeiling),
        };
      }
      if (upstreamWs?.readyState === WebSocket.OPEN) {
        upstreamWs.send(JSON.stringify(parsed));
      }
    };

    clientWs.on("message", (data, isBinary) => {
      if (closed || isBinary) return;
      const text = String(data);
      if (!upstreamReady) {
        if (pendingClientFrames.length < 64) pendingClientFrames.push(text);
        return;
      }
      void forwardValidatedFrame(text);
    });
    clientWs.on("close", closeBoth);
    clientWs.on("error", closeBoth);

    const entry = this.#entries.get(entryId);
    if (!entry || !entry.enabled) {
      closeBoth();
      return;
    }

    let hostHandle: HostedMachineAgentHandle;
    try {
      hostHandle = await this.#ensureHubHost(entry.hubId);
    } catch {
      closeBoth();
      return;
    }
    if (closed) return;

    upstreamWs = new WebSocket(hostHandle.websocketUrl, { maxPayload: 64 * 1024 * 1024, perMessageDeflate: false });
    upstreamWs.on("open", () => {
      if (closed) {
        upstreamWs?.close();
        return;
      }
      upstreamReady = true;
      for (const frame of pendingClientFrames.splice(0)) {
        void forwardValidatedFrame(frame);
      }
    });
    upstreamWs.on("message", (data, isBinary) => {
      if (closed || clientWs.readyState !== WebSocket.OPEN) return;
      clientWs.send(isBinary ? data : String(data));
    });
    upstreamWs.on("close", closeBoth);
    upstreamWs.on("error", closeBoth);
  }
}

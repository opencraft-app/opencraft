import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute, normalize } from "node:path";

const MAX_CONFIGURATION_BYTES = 16 * 1024;
const MAX_ACTIVE_ADMISSIONS = 64;
const MAX_ADMISSION_MS = 180_000;
const FIXTURE_MODEL = "smoke-v1";
const invalidConfiguration = () => new Error("Invalid release smoke model configuration");
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isIdentifier = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 512 && /^[\x21-\x7e]+$/u.test(value);

export interface ReleaseSmokeModelScope {
  readonly endpoint: string;
  actors(spaceId: string): ReadonlySet<string> | undefined;
  allows(actorId: string, spaceId: string): boolean;
  creationSpace(actorId: string, cwd: unknown): string | undefined;
}

/** Deliberately accept one canonical loopback form, without DNS, redirects or embedded credentials. */
export function parseReleaseSmokeModelScope(value: unknown): ReleaseSmokeModelScope {
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => key !== "endpoint" && key !== "spaces") ||
    typeof value.endpoint !== "string" ||
    !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/v1$/u.test(value.endpoint) ||
    !Array.isArray(value.spaces) ||
    value.spaces.length < 1 ||
    value.spaces.length > 16
  )
    throw invalidConfiguration();
  const port = Number(value.endpoint.split(":")[2]!.split("/")[0]);
  if (port < 1024 || port > 65535) throw invalidConfiguration();
  const spaces = new Map<string, ReadonlySet<string>>();
  const creationDirectories = new Map<string, string>();
  for (const row of value.spaces) {
    if (
      !isRecord(row) ||
      Object.keys(row).some((key) => !["spaceId", "actorIds", "creationCwd"].includes(key)) ||
      !isIdentifier(row.spaceId) ||
      row.spaceId === "myself" ||
      spaces.has(row.spaceId) ||
      !Array.isArray(row.actorIds) ||
      row.actorIds.length < 1 ||
      row.actorIds.length > 16 ||
      !row.actorIds.every((id) => isIdentifier(id) && id.startsWith("human://")) ||
      new Set(row.actorIds).size !== row.actorIds.length
    )
      throw invalidConfiguration();
    if (row.creationCwd !== undefined) {
      if (
        !isIdentifier(row.creationCwd) ||
        !isAbsolute(row.creationCwd) ||
        row.creationCwd === "/" ||
        normalize(row.creationCwd) !== row.creationCwd
      )
        throw invalidConfiguration();
      creationDirectories.set(row.spaceId, row.creationCwd);
    }
    spaces.set(row.spaceId, new Set(row.actorIds));
  }
  return {
    endpoint: value.endpoint,
    actors: (spaceId) => spaces.get(spaceId),
    allows: (actorId, spaceId) => spaces.get(spaceId)?.has(actorId) === true,
    creationSpace(actorId, cwd) {
      if (typeof cwd !== "string") return undefined;
      const matches = [...spaces].filter(
        ([space, actors]) => actors.has(actorId) && creationDirectories.get(space) === cwd,
      );
      return matches.length === 1 ? matches[0]![0] : undefined;
    },
  };
}

async function readPrivateFile(path: string, maxBytes: number): Promise<string> {
  if (!isAbsolute(path)) throw invalidConfiguration();
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || (info.mode & 0o022) !== 0 || info.size > maxBytes) throw invalidConfiguration();
    const bytes = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead > maxBytes) throw invalidConfiguration();
    return bytes.subarray(0, bytesRead).toString("utf8");
  } finally {
    await file.close();
  }
}

export async function loadReleaseSmokeModelScope(
  path = process.env.OPENCRAFT_RELEASE_SMOKE_MODEL_SCOPE_FILE,
): Promise<ReleaseSmokeModelScope | undefined> {
  if (path === undefined) return undefined;
  try {
    return parseReleaseSmokeModelScope(JSON.parse(await readPrivateFile(path, MAX_CONFIGURATION_BYTES)));
  } catch {
    throw invalidConfiguration();
  }
}

export interface ReleaseSmokeModelAdmission {
  readonly nativeThreadId: string;
  readonly inputId: string;
  readonly actorId: string;
  readonly spaceId: string;
  readonly expiresAt: number;
}

/** Owned by the private account control listener. The Responses listener reads this projection only. */
export class ReleaseSmokeModelRoutes {
  readonly #active = new Map<string, ReleaseSmokeModelAdmission>();
  constructor(
    readonly scope: ReleaseSmokeModelScope,
    private readonly apiKey: string,
    private readonly now = Date.now,
  ) {}

  admit(value: unknown): "created" | "already-active" | false {
    if (
      !isRecord(value) ||
      Object.keys(value).some(
        (field) => !["nativeThreadId", "inputId", "actorId", "spaceId", "expiresAt"].includes(field),
      ) ||
      !isIdentifier(value.nativeThreadId) ||
      !isIdentifier(value.inputId) ||
      !isIdentifier(value.actorId) ||
      !isIdentifier(value.spaceId) ||
      typeof value.expiresAt !== "number" ||
      !Number.isSafeInteger(value.expiresAt) ||
      !this.scope.allows(value.actorId, value.spaceId)
    )
      return false;
    const now = this.now();
    const expiresAt = Math.min(value.expiresAt, now + MAX_ADMISSION_MS);
    if (expiresAt <= now) return false;
    if ((this.#active.get(value.nativeThreadId)?.expiresAt ?? Infinity) <= now)
      this.#active.delete(value.nativeThreadId);
    const previous = this.#active.get(value.nativeThreadId);
    if (previous)
      return previous.inputId === value.inputId &&
        previous.actorId === value.actorId &&
        previous.spaceId === value.spaceId
        ? "already-active"
        : false;
    if (this.#active.size >= MAX_ACTIVE_ADMISSIONS) {
      // An explicit managed key remains fail-closed even after its row is gone.
      // Keep expired Codex rows: their session metadata has no explicit fixture marker.
      for (const [key, active] of this.#active)
        if (key.startsWith("managed:") && active.expiresAt <= now) this.#active.delete(key);
      if (this.#active.size >= MAX_ACTIVE_ADMISSIONS) return false;
    }
    this.#active.set(value.nativeThreadId, {
      nativeThreadId: value.nativeThreadId,
      inputId: value.inputId,
      actorId: value.actorId,
      spaceId: value.spaceId,
      expiresAt,
    });
    return "created";
  }

  retire(nativeThreadId: unknown, inputId: unknown): void {
    if (typeof nativeThreadId === "string" && this.#active.get(nativeThreadId)?.inputId === inputId)
      this.#active.delete(nativeThreadId);
  }

  resolve(nativeThreadId: string) {
    const admission = this.#active.get(nativeThreadId);
    if (!admission) return null;
    if (admission.expiresAt <= this.now()) return "expired" as const;
    return { baseUrl: this.scope.endpoint, model: FIXTURE_MODEL, apiKey: this.apiKey };
  }
}

export async function loadReleaseSmokeModelRoutes(scope: ReleaseSmokeModelScope): Promise<ReleaseSmokeModelRoutes> {
  try {
    const path = process.env.OPENCRAFT_RELEASE_SMOKE_MODEL_TOKEN_FILE;
    if (!path) throw invalidConfiguration();
    const token = (await readPrivateFile(path, 129)).trim();
    if (!/^[A-Za-z0-9_-]{32,128}$/u.test(token)) throw invalidConfiguration();
    return new ReleaseSmokeModelRoutes(scope, token);
  } catch {
    throw invalidConfiguration();
  }
}

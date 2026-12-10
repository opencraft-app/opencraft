import { realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { CODEX_WORKSPACE_PERMISSIONS, codexPermissionMode } from "@opencraft/appserver-protocol";
import { ExecutionPreparationError } from "./execution-preparation.js";

type RequestPolicy = (method: unknown, params: Record<string, unknown>) => Promise<Record<string, unknown>>;
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const validPath = (path: unknown): path is string =>
  typeof path === "string" && isAbsolute(path) && resolve(path) === path && path !== "/" && !path.includes("\0");

/** A declared confinement mode must never boot against a missing Native policy. */
export function verifyWorkspaceCommandProfiles(list: unknown) {
  const profiles = record(list).data;
  const allowed = Array.isArray(profiles)
    ? profiles
        .map(record)
        .filter((row) => row.allowed === true)
        .map((row) => row.id)
    : [];
  const expected = Object.values(CODEX_WORKSPACE_PERMISSIONS);
  if (allowed.length !== expected.length || !expected.every((id) => allowed.includes(id)))
    throw Error("Native workspace command permission catalog is not confined");
}

/** The retained conversation owns the cwd. Native applies system-managed
 * filesystem permissions to the single runtime root before a Hands command. */
export function confineWorkspaceCommands(
  base: RequestPolicy,
  readThread: (threadId: string) => Promise<unknown>,
  roots: readonly string[],
  canonicalPath: (path: string) => Promise<string> = realpath,
  privateProjectlessRoot?: string,
): RequestPolicy {
  if (!roots.length || roots.some((path) => !validPath(path))) throw Error("Invalid workspace command roots");
  const checkWorkspace = async (candidate: unknown) => {
    const inside = (path: string) => roots.some((root) => path === root || path.startsWith(root + "/"));
    if (
      !validPath(candidate) ||
      !inside(candidate) ||
      (privateProjectlessRoot &&
        (candidate === privateProjectlessRoot || privateProjectlessRoot.startsWith(candidate + "/")))
    )
      throw new ExecutionPreparationError("invalid-workspace");
    let canonical: string;
    try {
      canonical = await canonicalPath(candidate);
    } catch {
      throw new ExecutionPreparationError("invalid-workspace");
    }
    if (canonical !== candidate || !inside(canonical)) throw new ExecutionPreparationError("invalid-workspace");
  };
  return async (method, params) => {
    if (typeof method !== "string") return base(method, params);
    // These Native APIs do not carry a conversation's workspace admission.
    // Product terminal and filesystem calls have their own Hands owners.
    if (
      ["command/", "process/", "fs/"].some((prefix) => method.startsWith(prefix)) ||
      method === "environment/add" ||
      method === "fuzzyFileSearch" ||
      method.startsWith("fuzzyFileSearch/")
    )
      throw new ExecutionPreparationError("workspace-binding-unavailable");
    const settings = method === "thread/settings/update";
    if (!settings && !["thread/start", "thread/resume", "thread/fork", "turn/start"].includes(method))
      return base(method, params);
    const restores = method === "thread/resume" || method === "thread/fork";
    if (
      restores &&
      (params.history != null ||
        (params.path != null && params.path !== "" && (typeof params.threadId !== "string" || !params.threadId)))
    )
      throw new ExecutionPreparationError("workspace-binding-conflict");

    let cwd = params.cwd;
    let rejoin = false;
    if (method === "turn/start" || restores || (settings && cwd != null)) {
      if (typeof params.threadId !== "string" || !params.threadId)
        throw new ExecutionPreparationError("missing-thread-id");
      let snapshot: Record<string, unknown>;
      try {
        snapshot = record(record(await readThread(params.threadId)).thread);
      } catch {
        throw new ExecutionPreparationError("thread-read-failed");
      }
      if (!validPath(snapshot.cwd) || (cwd != null && cwd !== snapshot.cwd))
        throw new ExecutionPreparationError("workspace-binding-conflict");
      cwd = snapshot.cwd;
      // An existing running loop must be rejoined without a settings change.
      // A cold restore or a new fork must not reload historic workspace grants.
      const status = record(snapshot.status).type;
      rejoin = method === "thread/resume" && (status === "idle" || status === "active" || status === "systemError");
    }
    if (cwd != null) await checkWorkspace(cwd);
    const mode =
      typeof params.permissions === "string"
        ? (codexPermissionMode(params.permissions, true) ?? codexPermissionMode(params.permissions))
        : null;
    if (params.permissions != null && mode === null) throw new ExecutionPreparationError("workspace-binding-conflict");
    const sandbox = record(params.sandboxPolicy);
    const legacyMode =
      params.sandbox === "read-only" || sandbox.type === "readOnly"
        ? "read-only"
        : params.sandbox === "workspace-write" || sandbox.type === "workspaceWrite"
          ? "accept-edits"
          : params.sandbox === "danger-full-access" || sandbox.type === "dangerFullAccess"
            ? "full"
            : null;
    const selectedMode = mode === "auto" ? legacyMode : (mode ?? legacyMode);
    const {
      sandbox: _sandbox,
      sandboxPolicy: _policy,
      runtimeWorkspaceRoots: _roots,
      environments: _environments,
      permissions: _permissions,
      config,
      ...rest
    } = params;
    // Only explicitly supported presentation/model settings may travel in
    // Native's open-ended per-thread configuration map. User-supplied config
    // does not own execution, managed plugins, or system permission profiles.
    const supplied = record(config);
    const accepted: Record<string, unknown> = {};
    if (typeof supplied.model_reasoning_effort === "string")
      accepted.model_reasoning_effort = supplied.model_reasoning_effort;
    const env = supplied["shell_environment_policy.set"];
    // This is the adapter's user-scoped execution environment, not the
    // launcher environment or a local Brain process. System policy pins Hands.
    if (
      env &&
      typeof env === "object" &&
      !Array.isArray(env) &&
      Object.values(env).every((value) => typeof value === "string")
    )
      accepted["shell_environment_policy.set"] = env;
    const mcp = record(supplied["mcp_servers.opencraft_session"]);
    if (typeof mcp.url === "string" && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/mcp$/u.test(mcp.url)) {
      // Preserve the product HTTP capability, never a stdio command or an
      // executable header provider. Native requirements enforce this too.
      const { url, enabled, http_headers, tools } = mcp;
      accepted["mcp_servers.opencraft_session"] = {
        url,
        ...(typeof enabled === "boolean" ? { enabled } : {}),
        ...(http_headers ? { http_headers } : {}),
        ...(tools ? { tools } : {}),
      };
    }
    if (Object.keys(accepted).length) rest.config = accepted;
    if (settings) {
      delete rest.cwd;
      return base(method, {
        ...rest,
        ...(selectedMode ? { permissions: CODEX_WORKSPACE_PERMISSIONS[selectedMode] } : {}),
      });
    }
    // Some clients echo the rollout path after discovery. The retained thread
    // ID is the only accepted restore source, regardless of the echoed path.
    if (restores) delete rest.path;
    if (rejoin) delete rest.cwd;
    const prepared = await base(method, {
      ...rest,
      ...(cwd == null || rejoin ? {} : { cwd, runtimeWorkspaceRoots: [cwd] }),
      ...(selectedMode ? { permissions: CODEX_WORKSPACE_PERMISSIONS[selectedMode] } : {}),
    });
    if (method === "thread/start" || method === "turn/start") {
      if (prepared.cwd !== cwd) await checkWorkspace(prepared.cwd);
      return {
        ...prepared,
        runtimeWorkspaceRoots: [prepared.cwd],
        environments: [{ environmentId: "opencraft", cwd: prepared.cwd }],
      };
    }
    return prepared;
  };
}

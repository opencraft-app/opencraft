import { startGoalMaintenance } from "./goal-maintenance.js";
import { confineWorkspaceCommands, verifyWorkspaceCommandProfiles } from "./workspace-command-confinement.js";
import { createHistorySearchAdmission } from "./history-search-admission.js";
import { privateWorkspaceExecutionPolicy } from "./workspace-execution-policy.js";
import { configureCodexExecutionSandbox, codexSandboxRequestPolicy, type CodexExecutionSandbox, type CodexWorkspaceResolver } from "./execution-sandbox.js";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { constants } from "node:fs";
import { access, chmod, mkdir, readFile, realpath, stat, unlink, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { createServer as createNetServer } from "node:net";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { acquireCodexWriter, CODEX_CORE_PROTOCOL_VERSION, CodexCoreControlClient, CodexCoreUnavailableError, codexNativeListenArgs, codexNativeListener, codexNativeSocket, isNamedPipe, rememberCodexNativeToken, type CodexAppServerHealth } from "@opencraft/account-pool-host";
import type { CodexCoreOptions } from "./main.js";
import { startControlServer } from "./control-server.js";
import { makeNativeFamilyKillable, nativeReady, nativeOwnerRequest, removeStaleSocket } from "./native-process.js";
import { startOrchestrationCallbackRelay } from "./orchestration-callback-lane.js";
import { ExecutionLifecycleObserver } from "./execution-lifecycle-observer.js";
import { sandboxLifecycleLogger } from "@opencraft/sandbox-node/lifecycle";
import { openExecutionAdmission, type ExecutionAdmissionReader } from "@opencraft/execution-environment/execution-admission";
import { observeNativeExecutionProcess, observeOwnedChildExecution } from "@opencraft/execution-environment/native-execution-origin";
import { createCodexEnvironmentLaunch, type CodexEnvironmentLaunch } from "./environment-launch.js";

export interface CodexAppServerOptions {
  readonly endpoint: string;
  readonly coreEndpoint: string;
  readonly authToken: string;
  /** Bearer for this owner's own control endpoint when it differs from the account
   * Core token (a workspace-private credential handed out only through the agent). */
  readonly controlToken?: string;
  readonly dataDirectory: string;
  /** Generation-local owner root. Account identity still uses dataDirectory. */
  readonly runtimeDataDirectory?: string;
  readonly runtimeDirectory: string;
  /** Owner-private directory for the native listener (never reached by other owners).
   * Defaults to the control endpoint's directory. */
  readonly privateDirectory?: string;
  readonly executable: string;
  readonly executionSandbox?: CodexExecutionSandbox;
  readonly projectlessWorkspaceDirectory?: string;
  readonly workspaceScopedPermissions?: boolean;
  readonly workspaceScopedRoots?: readonly string[];
  readonly gitMetadataBin?: string;
  readonly historySearchDisabled?: boolean;
  /** Trusted owner composition only; never deserialized from launch configuration. */
  readonly resolveWorkspace?: CodexWorkspaceResolver;
  /** Private Gateway authority. Matching Gateway admission is mandatory when enabled. */
  readonly workspaceAuthoritySocket?: string;
  readonly spawnAppServer?: CodexCoreOptions["spawnAppServer"];
  /** Opaque execution ENV delivery. This process is the receiver: it opens
   * capsules against its own durable admission (read in a Worker from the
   * server data `directory`) and installs the values into native Threads. The
   * issuer key comes only from this trusted configuration. */
  readonly environmentLaunch?: {
    readonly issuer: string;
    readonly instance: string;
    readonly admissionWorkerFile: string;
    readonly directory: string;
  };
  readonly onFailure?: (error: Error) => void;
  readonly waitForCore?: boolean;
  readonly signal?: AbortSignal;
}

/** Fixed-payload execution owner; no account database, credentials or maintenance clients. */
export async function startCodexAppServer(options: CodexAppServerOptions) {
  if (options.workspaceAuthoritySocket !== undefined && (options.resolveWorkspace || !options.executionSandbox
    || !isAbsolute(options.workspaceAuthoritySocket) || options.workspaceAuthoritySocket.includes("\0")
    || Buffer.byteLength(options.workspaceAuthoritySocket) > 103))
    throw new Error("Invalid private workspace authority configuration");
  if (options.resolveWorkspace && !options.executionSandbox) throw new Error("Workspace routing requires execution sandbox policy");
  if (options.workspaceScopedPermissions && (!options.executionSandbox || options.workspaceAuthoritySocket || options.resolveWorkspace))
    throw Error("Workspace command confinement requires a fixed Hands owner");
  const launch = options.environmentLaunch;
  if (launch !== undefined && (!launch || typeof launch.issuer !== "string" || !launch.issuer || typeof launch.instance !== "string"
    || !/^[\x21-\x7e]{1,256}$/u.test(launch.instance) || ![launch.admissionWorkerFile, launch.directory].every(path => typeof path === "string" && isAbsolute(path))))
    throw new Error("Invalid execution environment delivery configuration");
  if (![options.endpoint, options.coreEndpoint, options.dataDirectory, options.runtimeDirectory].every(isAbsolute)
    || options.endpoint === options.coreEndpoint || options.authToken.length < 32
    || options.controlToken !== undefined && options.controlToken.length < 32) throw new Error("Invalid Codex AppServer configuration");
  const runtimeDataDirectory = options.runtimeDataDirectory ?? options.dataDirectory;
  if (!isAbsolute(runtimeDataDirectory)) throw new Error("Codex runtime directory must be absolute");
  const release = await acquireCodexWriter(runtimeDataDirectory, "runtime");
  // POSIX: Unix sockets beside the control endpoint. Windows (named pipe endpoint): native
  // Codex listens on a loopback WebSocket with a capability token; clients use the relay pipe.
  const nativeSocket = codexNativeSocket(options.endpoint);
  // An owner-private directory holds the POSIX native listener (never reached by other owners).
  if (options.privateDirectory !== undefined && (!isAbsolute(options.privateDirectory) || options.privateDirectory.includes("\0")
    || isNamedPipe(options.endpoint)))
    throw new Error("Invalid Codex AppServer private directory");
  const nativeListener = options.privateDirectory !== undefined
    ? join(options.privateDirectory, "native-internal.sock")
    : codexNativeListener(options.endpoint, isNamedPipe(options.endpoint) ? await loopbackPort() : undefined);
  let relay: Awaited<ReturnType<typeof startOrchestrationCallbackRelay>> | undefined;
  let child: ChildProcessWithoutNullStreams | undefined;
  let control: Awaited<ReturnType<typeof startControlServer>> | undefined;
  let authSocket: Awaited<ReturnType<typeof nativeReady>> | undefined;
  let goals: ReturnType<typeof startGoalMaintenance> | undefined;
  let admission: ExecutionAdmissionReader | undefined;
  let environment: CodexEnvironmentLaunch | undefined;
  let ownsNative = false, failed = false, ready = false;
  let closing: Promise<void> | undefined;
  const lifecycle = options.executionSandbox ? sandboxLifecycleLogger(join(runtimeDataDirectory, "runtime", "exec-server-lifecycle.jsonl")) : undefined;
  const executionLifecycle = options.executionSandbox ? new ExecutionLifecycleObserver(join(runtimeDataDirectory, "runtime", "exec-server-lifecycle.jsonl"), process.pid) : undefined;
  let executionStatus = "unknown";
  let healthFlight: Promise<boolean> | undefined;
  let healthTimer: ReturnType<typeof setInterval> | undefined;
  const executable = (): Promise<boolean> => {
    if (closing || failed || !authSocket) return Promise.resolve(false);
    if (!options.executionSandbox) return Promise.resolve(true);
    return healthFlight ??= (async () => {
      const prior = executionStatus;
      try {
        if (await executionLifecycle?.disconnected()) executionStatus = "disconnected";
        else {
          const result = await nativeOwnerRequest(authSocket!, "environment/status", {environmentId: "opencraft"}, 2_000) as {status?: unknown};
          executionStatus = ["ready", "pending", "disconnected"].includes(String(result?.status)) ? String(result.status) : "unknown";
        }
      } catch { executionStatus = "unknown"; }
      if (prior !== executionStatus) lifecycle?.({event: "environment-status", status: executionStatus});
      return !closing && !failed && executionStatus === "ready";
    })().finally(() => { healthFlight = undefined; });
  };
  const close = () => closing ??= (async () => {
    ready = false; clearInterval(healthTimer);
    lifecycle?.({event: "owner-stop", reason: "owner-close"});
    try {
      const closingGoals = goals?.close();
      await control?.close(); await relay?.close(); environment?.close(); await admission?.close();
      await closingGoals;
      authSocket?.terminate();
      if (child && child.exitCode === null && child.signalCode === null) await new Promise<void>(resolve => {
        const timer = setTimeout(() => child?.kill("SIGKILL"), 2_000);
        child!.once("close", () => { clearTimeout(timer); resolve(); }); child!.kill("SIGTERM");
      });
    } finally { await lifecycle?.flush(); if (ownsNative && !nativeListener.startsWith("ws://")) await unlink(nativeListener).catch(() => undefined); release(); }
  })();
  try {
    const dataDirectory = await realpath(options.dataDirectory);
    const runtimeOwnerRoot = await realpath(runtimeDataDirectory);
    const runtimeRoot = join(runtimeOwnerRoot, "runtime");
    const core = new CodexCoreControlClient(options.coreEndpoint, options.authToken);
    let attempt = 0;
    const configuration = await (async () => {
      for (;;) {
        options.signal?.throwIfAborted();
        try { return await core.appServerLaunch(options.signal); }
        catch (error) {
          if (!options.waitForCore || !(error instanceof CodexCoreUnavailableError)) throw error;
          await delay(Math.min(5_000, 250 * 2 ** Math.min(attempt++, 5)), undefined, { signal: options.signal });
        }
      }
    })();
    options.signal?.throwIfAborted();
    if (configuration.dataDirectory !== dataDirectory) throw new Error("Codex AppServer data directory mismatch");
    const { launch } = configuration;
    const baseSetting = launch.args.find(arg => arg.startsWith("chatgpt_base_url="));
    if (!baseSetting) throw new Error("Codex proxy URL is missing");
    const proxyBaseUrl: string = JSON.parse(baseSetting.slice(baseSetting.indexOf("=") + 1));
    // startControlServer validates the private parent before spawning the native listener.
    control = await startControlServer(options.endpoint, options.controlToken ?? options.authToken, async request => {
      const nativeOnly = request.url === "/native-health";
      let healthy = request.method === "GET" && (request.url === "/health" || nativeOnly) && !failed && ready && (nativeOnly || await executable());
      // The native child's incarnation is attested here, in this owner's PID namespace, and
      // reported over the endpoint; consumers never read this owner's /proc themselves.
      let executionIncarnation: string | undefined;
      if (healthy && process.platform === "linux") {
        try { executionIncarnation = (await observeOwnedChildExecution({ ownerPid: process.pid, childPid: child!.pid! })).incarnation; }
        catch { healthy = false; }
      }
      return { status: healthy ? 200 : 503,
      value: healthy
        ? { environmentVariablesVersion: 1, ...(environment ? { environmentLaunchVersion: 1 as const } : {}), ...(options.workspaceAuthoritySocket ? { workspaceExecutionVersion: 1 as const } : {}), protocolVersion: CODEX_CORE_PROTOCOL_VERSION, pid: process.pid, codexPid: child!.pid!, nativeSocket,
          ...(executionIncarnation ? { executionIncarnation } : {}), dataDirectory, runtimeDataDirectory: runtimeOwnerRoot, codexHome: runtimeRoot, proxyBaseUrl,
          boundedHistoryVersion: 1, callbackProtocolVersion: 1, threadTitleToolVersion: 1, callbackIncarnation: relay?.incarnation, pendingCallbacks: relay?.pendingCallbacks ?? 0, pendingOrchestrationMutations: relay?.pendingMutations ?? 0 } satisfies CodexAppServerHealth
        : { error: ready && !failed && options.executionSandbox ? "Execution environment unavailable" : "Codex AppServer unavailable",
          ...(ready && !failed && options.executionSandbox ? {code: "EXECUTION_ENVIRONMENT_UNAVAILABLE", executionStatus} : {}) },
      };
    });
    if (nativeSocket === options.endpoint) throw new Error("AppServer control endpoint must differ from native.sock");
    if (options.privateDirectory) {
      await mkdir(options.privateDirectory, { recursive: true, mode: 0o700 });
      const info = await stat(options.privateDirectory);
      if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new Error("Codex AppServer private directory must be private");
    }
    await removeStaleSocket(nativeListener);
    await mkdir(runtimeRoot, { recursive: true, mode: 0o700 });
    if (options.runtimeDataDirectory && await realpath(runtimeRoot) !== runtimeRoot) throw new Error("Generation HOME must not alias another directory");
    await executionLifecycle?.initialize();
    if (options.executionSandbox) await configureCodexExecutionSandbox(runtimeRoot, options.executable, options.executionSandbox, options.workspaceScopedPermissions);
    if (options.gitMetadataBin) await access(join(options.gitMetadataBin, "git"), constants.X_OK);
    let tokenFile: string | undefined;
    if (nativeListener.startsWith("ws://")) {
      const token = randomBytes(32).toString("base64url");
      tokenFile = join(runtimeRoot, "native-listener.token");
      await writeFile(tokenFile, token, { mode: 0o600 });
      rememberCodexNativeToken(nativeListener, token);
    }
    const args = ["app-server", ...codexNativeListenArgs(nativeListener, tokenFile), ...launch.args];
    const env = { ...process.env, ...launch.env, CODEX_HOME: runtimeRoot,
      ...(options.gitMetadataBin ? { PATH: `${options.gitMetadataBin}:${process.env.PATH ?? "/usr/bin:/bin"}` } : {}),
      OPENAI_API_KEY: undefined, CODEX_API_KEY: undefined, CODEX_ACCESS_TOKEN: undefined };
    child = options.spawnAppServer?.({ args, cwd: options.runtimeDirectory, env })
      ?? spawn(options.executable, args, { cwd: options.runtimeDirectory, env, stdio: ["pipe", "pipe", "pipe"] });
    ownsNative = true;
    child.stdout.resume(); // Native stderr may contain tool output or private environment values.
    child.stderr.resume();
    const failure = (error: Error) => { if (failed) return; failed = true; if (!closing) options.onFailure?.(error); };
    child.once("error", failure);
    child.once("exit", (code, signal) => failure(new Error(`Codex AppServer exited (${code ?? signal ?? "unknown"})`)));
    child.once("close", (code, signal) => failure(new Error(`Codex AppServer exited (${code ?? signal ?? "unknown"})`)));
    // A protected APP must not pass OOM immunity to its native process. Do
    // this before publishing readiness, even when the external guard is down.
    const protectedApp = process.platform === "linux" && (await readFile("/proc/self/oom_score_adj", "utf8")).trim() === "-1000";
    if (protectedApp) {
      if (!child.pid || child.pid === process.pid) throw new Error("Native process identity is unavailable");
      await makeNativeFamilyKillable(child.pid);
    }
    authSocket = await nativeReady(nativeListener, child, launch.auth);
    // The npm launcher may have forked native during its own initialization.
    if (protectedApp) await makeNativeFamilyKillable(child.pid!);
    if (options.executionSandbox) await nativeOwnerRequest(authSocket, "environment/info", { environmentId: "opencraft" }, 50_000);
    if (options.environmentLaunch) {
      const launch = options.environmentLaunch;
      admission = openExecutionAdmission({ workerFile: launch.admissionWorkerFile, directory: launch.directory });
      const native = child;
      environment = createCodexEnvironmentLaunch({
        issuer: launch.issuer, instance: launch.instance,
        admission: locator => admission!.admission(locator),
        // The admission must name the live native process this owner spawned.
        incarnation: async () => {
          if (!native.pid || native.exitCode !== null || native.signalCode !== null || failed || closing) throw Error("environment_launch_unavailable");
          return (await observeNativeExecutionProcess(native.pid)).incarnation;
        },
      });
    }
    const readThread = (threadId: string) => nativeOwnerRequest(authSocket!, "thread/read", { threadId, includeTurns: false });
    if (options.workspaceScopedPermissions)
      verifyWorkspaceCommandProfiles(await nativeOwnerRequest(authSocket, "permissionProfile/list", { limit: 100 }));
    const baseRequestPolicy = options.executionSandbox ? options.workspaceAuthoritySocket ? privateWorkspaceExecutionPolicy({
        socketPath: options.workspaceAuthoritySocket, token: options.authToken,
        readThread: threadId => nativeOwnerRequest(authSocket!, "thread/read", { threadId, includeTurns: false }),
        projectlessRoot: options.projectlessWorkspaceDirectory ?? join(dataDirectory, "projectless-workspaces"),
        nativeRequest: (method, params) => nativeOwnerRequest(authSocket!, method, params, 50_000),
      }) : codexSandboxRequestPolicy(
        threadId => nativeOwnerRequest(authSocket!, "thread/read", {threadId, includeTurns: false}),
        options.projectlessWorkspaceDirectory ?? join(dataDirectory, "projectless-workspaces"),
        options.resolveWorkspace,
        (method, params) => nativeOwnerRequest(authSocket!, method, params, 50_000),
        async () => { if (!await executable()) throw new Error("Execution environment unavailable"); },
      ) : undefined;
    const projectlessRoot = options.projectlessWorkspaceDirectory ?? join(dataDirectory, "projectless-workspaces");
    const requestPolicy = options.workspaceScopedPermissions
      ? confineWorkspaceCommands(baseRequestPolicy!, readThread, [
          options.runtimeDirectory,
          projectlessRoot,
          ...(options.workspaceScopedRoots ?? []),
        ], realpath, projectlessRoot) : baseRequestPolicy;
    relay = await startOrchestrationCallbackRelay(nativeSocket, nativeListener, {
      history: { home: runtimeRoot, directory: dataDirectory },
      ...(options.workspaceScopedPermissions || options.historySearchDisabled ? {
        historySearch: createHistorySearchAdmission(
          params => nativeOwnerRequest(authSocket!, "thread/search", params, null),
          { disabled: options.historySearchDisabled },
        ),
      } : {}),
      ...(environment ? { environment } : {}),
      ...(requestPolicy ? { requestPolicy } : {}),
    });
    options.signal?.throwIfAborted();
    if (failed) throw new Error("Codex AppServer exited during startup");
    if (!isNamedPipe(nativeSocket)) await chmod(nativeSocket, 0o600);
    goals = startGoalMaintenance(dataDirectory, async (method, params) => {
      const prepared = method === "thread/resume" && requestPolicy ? await requestPolicy(method, params) : params;
      return nativeOwnerRequest(authSocket!, method, prepared);
    }, { journalDirectory: runtimeOwnerRoot, restoreRuntime: !options.workspaceAuthoritySocket });
    ready = true;
    if (options.executionSandbox) {
      await executable();
      healthTimer = setInterval(() => { void executable(); }, 2_000);
      healthTimer.unref();
    }
    return { endpoint: options.endpoint, close };
  } catch (error) { await close(); throw error; }
}

/** A free loopback port for native Codex's WebSocket listener (Windows). */
async function loopbackPort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as import("node:net").AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

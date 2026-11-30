import { spawn, type SpawnOptions } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, open, readFile, rename, stat, writeFile, type FileHandle } from "node:fs/promises";
import { connect } from "node:net";
import { dirname, join } from "node:path";

import {
  DaemonJsonLineChannel,
  OPENCRAFT_DAEMON_BUILD_ID,
  OPENCRAFT_DAEMON_PROTOCOL_VERSION,
  type DaemonServerMessage,
  type DaemonStorageSummary,
} from "@opencraft/daemon-ipc";

export interface OpenCraftDaemonAppHostConnection {
  readonly storage?: readonly DaemonStorageSummary[];
  send(payload: unknown): void;
  subscribeMessage(listener: (payload: unknown) => void): () => void;
  subscribeClose(listener: (error: Error | null) => void): () => void;
  close(): void;
}

export interface OpenCraftDaemonClientOptions {
  readonly endpoint: string;
  readonly tokenPath: string;
  /** Server deployments supply an existing shared token; never change its permissions or identity. */
  readonly tokenMode?: "existing";
  readonly runtimeDirectory: string;
  readonly daemonEntry: string;
  readonly dshExecutable: string;
  readonly dshCapabilityPlugin?: string;
  readonly dataDirectory: string;
  readonly humanAccountDirectory?: string;
  readonly createHumanSession?: () => string | undefined | Promise<string | undefined>;
  readonly modelStorageDirectory?: string;
  readonly skillsDirectory?: string;
  readonly codexExecutable: string;
  /** Where that Codex came from; recorded by the daemon's Codex adapter. */
  readonly codexExecutableSource?: "explicit" | "builtin" | "user-installed" | "unresolved";
  readonly codexDataDirectory: string;
  readonly nativeCodexHomeDirectory: string;
  readonly codexCoreEndpoint?: string;
  /** Run the local Codex Host's own overlays (queue, tasks, schedules, attachments, titles) over Core. */
  readonly codexCoreHostOverlays?: boolean;
  /** Program directory of the Codex bridge stack the daemon launches as its children (excludes a Core endpoint). */
  readonly codexBridgeStack?: string;
  /** Engine Host programs started against `codexCoreEndpoint` (a server execution unit). */
  readonly codexEngineHost?: string;
  readonly executable: string;
  /** Deployment display name for the daemon machine; desktop keeps the OS name. */
  readonly machineName?: string;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const DAEMON_LOG_LIMIT = 5 * 1024 * 1024;

/** Private daemon output beside its runtime state; a failed start names it. */
export function daemonLogPath(runtimeDirectory: string): string {
  return join(runtimeDirectory, "opencraft-daemon.log");
}

/** Open the daemon log for one launch, keeping one previous generation once it grows large. */
export async function openDaemonLog(runtimeDirectory: string): Promise<FileHandle> {
  const path = daemonLogPath(runtimeDirectory);
  await mkdir(runtimeDirectory, { recursive: true, mode: 0o700 });
  try {
    if ((await stat(path)).size > DAEMON_LOG_LIMIT) await rename(path, `${path}.1`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const handle = await open(path, "a", 0o600);
  try {
    await chmod(path, 0o600);
  } catch (error) {
    await handle.close();
    throw error;
  }
  return handle;
}

export interface DesktopAccountAttachment {
  readonly browserProof: string;
  readonly sessionToken: string;
  readonly endpoint: string;
  subscribeClose(listener: () => void): () => void;
  close(): void;
}

/** A live daemon from another build. It is ours (same token), but this client cannot drive it. */
export class DaemonBuildMismatchError extends Error {
  constructor() {
    super("OpenCraft Daemon protocol/build mismatch");
    this.name = "DaemonBuildMismatchError";
  }
}

export function isDaemonEndpointUnavailable(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ECONNREFUSED" || code === "EPIPE";
}

async function loadOrCreateToken(path: string): Promise<string> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try {
    const existing = (await readFile(path, "utf8")).trim();
    if (existing.length >= 32) {
      if (process.platform !== "win32") await chmod(path, 0o600);
      return existing;
    }
  } catch {
    // First launch owns token creation.
  }
  const token = randomBytes(48).toString("base64url");
  await writeFile(path, `${token}\n`, { encoding: "utf8", mode: 0o600 });
  return token;
}

export function daemonLaunchSpec(
  options: OpenCraftDaemonClientOptions,
  authToken: string,
): { executable: string; args: string[]; options: SpawnOptions } {
  return {
    executable: options.executable,
    args: [
      options.daemonEntry,
      "--endpoint",
      options.endpoint,
      "--runtime-directory",
      options.runtimeDirectory,
      "--dsh-executable",
      options.dshExecutable,
      ...(options.dshCapabilityPlugin ? ["--dsh-capability-plugin", options.dshCapabilityPlugin] : []),
      "--data-directory",
      options.dataDirectory,
      ...(options.humanAccountDirectory ? ["--human-account-directory", options.humanAccountDirectory] : []),
      ...(options.modelStorageDirectory ? ["--model-storage-directory", options.modelStorageDirectory] : []),
      ...(options.skillsDirectory ? ["--skills-directory", options.skillsDirectory] : []),
      "--codex-executable",
      options.codexExecutable,
      ...(options.codexExecutableSource ? ["--codex-executable-source", options.codexExecutableSource] : []),
      "--codex-data-directory",
      options.codexDataDirectory,
      "--native-codex-home-directory",
      options.nativeCodexHomeDirectory,
      ...(options.codexCoreEndpoint ? ["--codex-core-endpoint", options.codexCoreEndpoint] : []),
      ...(options.codexCoreEndpoint && options.codexCoreHostOverlays ? ["--codex-core-host-overlays"] : []),
      ...(options.codexBridgeStack && !options.codexCoreEndpoint
        ? ["--codex-bridge-stack", options.codexBridgeStack]
        : []),
      ...(options.codexEngineHost && options.codexCoreEndpoint ? ["--codex-engine-host", options.codexEngineHost] : []),
      ...(options.machineName ? ["--machine-name", options.machineName] : []),
    ],
    options: {
      cwd: options.runtimeDirectory,
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        OPENCRAFT_DAEMON_AUTH_TOKEN: authToken,
      },
    },
  };
}

function parseStorage(value: unknown): readonly DaemonStorageSummary[] | undefined {
  if (value === undefined) return undefined;
  const statuses = new Set(["fresh", "up-to-date", "migrated", "adopted", "moved-aside"]);
  if (!Array.isArray(value)) throw new Error("Invalid daemon storage summary");
  return value.map((raw) => {
    if (
      !raw ||
      typeof raw !== "object" ||
      typeof raw.name !== "string" ||
      !/^[a-z][a-z0-9-]{0,79}$/.test(raw.name) ||
      !statuses.has(raw.status) ||
      !Number.isSafeInteger(raw.appliedVersion) ||
      raw.appliedVersion < 1 ||
      typeof raw.movedAside !== "boolean" ||
      (raw.hostId !== undefined && (typeof raw.hostId !== "string" || !raw.hostId)) ||
      (raw.backupPath !== undefined && typeof raw.backupPath !== "string")
    )
      throw new Error("Invalid daemon storage summary");
    return {
      name: raw.name,
      status: raw.status,
      appliedVersion: raw.appliedVersion,
      ...(raw.hostId === undefined ? {} : { hostId: raw.hostId }),
      movedAside: raw.movedAside,
      ...(raw.backupPath === undefined ? {} : { backupPath: raw.backupPath }),
    };
  });
}

class ConnectedDaemonChannel {
  constructor(
    readonly channel: DaemonJsonLineChannel,
    readonly storage?: readonly DaemonStorageSummary[],
  ) {}

  close(): void {
    this.channel.close();
  }
}

export class OpenCraftDaemonClientManager {
  readonly endpoint: string;
  private readonly authToken: string;
  private readonly expectedDaemonFingerprint: string | null;
  private ensureOperation: Promise<void> | null = null;
  private shuttingDown = false;

  private constructor(
    private readonly options: OpenCraftDaemonClientOptions,
    authToken: string,
    expectedDaemonFingerprint: string | null,
  ) {
    this.endpoint = options.endpoint;
    this.authToken = authToken;
    this.expectedDaemonFingerprint = expectedDaemonFingerprint;
  }

  /** Reads (or, unless the token must already exist, creates) the daemon token without blocking. */
  static async open(options: OpenCraftDaemonClientOptions): Promise<OpenCraftDaemonClientManager> {
    const fingerprint = options.daemonEntry
      ? await readFile(options.daemonEntry)
          .then((bytes) => createHash("sha256").update(bytes).digest("hex"))
          .catch(() => null)
      : null;
    if (options.tokenMode !== "existing") {
      return new OpenCraftDaemonClientManager(options, await loadOrCreateToken(options.tokenPath), fingerprint);
    }
    const token = (await readFile(options.tokenPath, "utf8")).trim();
    if (token.length < 32) throw new Error("Invalid existing daemon token");
    return new OpenCraftDaemonClientManager(options, token, fingerprint);
  }

  /** Start or adopt the daemon and wait until it has opened its owned storage. */
  async ensureStarted(): Promise<void> {
    if (this.shuttingDown) throw new Error("OpenCraft Daemon is shutting down");
    await this.ensureRunning();
  }

  /**
   * Attach this Main as the window host of the daemon-owned account service.
   * The returned channel stays open: the daemon sends remote-window requests on it,
   * and its close means the daemon went away and cookie material must be refreshed.
   */
  async attachAccount(
    origin: string,
    openRemote: (origin: string) => Promise<void>,
  ): Promise<DesktopAccountAttachment> {
    if (this.shuttingDown) throw new Error("OpenCraft Daemon is shutting down");
    await this.ensureRunning();
    const connected = await this.open("control", `account:${process.pid}`);
    const closeListeners = new Set<() => void>();
    return await new Promise<DesktopAccountAttachment>((resolve, reject) => {
      let attached: DesktopAccountAttachment | null = null;
      const timeout = setTimeout(() => {
        connected.close();
        reject(new Error("OpenCraft Daemon did not attach the account service"));
      }, 5_000);
      connected.channel.subscribeMessage((value) => {
        const message = value as DaemonServerMessage;
        if (message?.type === "account/attached" && !attached) {
          clearTimeout(timeout);
          attached = {
            browserProof: message.browserProof,
            sessionToken: message.sessionToken,
            endpoint: message.endpoint,
            subscribeClose(listener) {
              closeListeners.add(listener);
              return () => closeListeners.delete(listener);
            },
            close() {
              closeListeners.clear();
              connected.close();
            },
          };
          resolve(attached);
        } else if (message?.type === "account/open-remote" && attached) {
          void openRemote(message.origin)
            .then(
              () => true,
              () => false,
            )
            .then((ok) => {
              try {
                connected.channel.send({ type: "account/open-remote-result", id: message.id, ok });
              } catch {
                /* channel closed */
              }
            });
        } else if (message?.type === "daemon/fatal" && !attached) {
          clearTimeout(timeout);
          reject(new Error(`${message.code}: ${message.message}`));
        }
      });
      connected.channel.subscribeClose(() => {
        clearTimeout(timeout);
        if (!attached) {
          reject(new Error("OpenCraft Daemon closed before attaching the account service"));
          return;
        }
        for (const listener of [...closeListeners]) listener();
        closeListeners.clear();
      });
      connected.channel.send({ type: "account/attach", origin });
    });
  }

  async requestRelay<T = unknown>(action: string, payload?: unknown): Promise<T> {
    if (this.shuttingDown) throw new Error("OpenCraft Daemon is shutting down");
    await this.ensureRunning();
    const requestId = randomBytes(8).toString("hex");
    const connected = await this.open("control", `relay:${process.pid}:${requestId}`);
    return await new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        connected.close();
        reject(new Error("Timed out waiting for OpenCraft Daemon relay control"));
      }, 20_000);
      connected.channel.subscribeMessage((value) => {
        const message = value as DaemonServerMessage;
        if (message?.type === "relay/response" && message.id === requestId) {
          clearTimeout(timeout);
          connected.close();
          if (message.ok) resolve(message.result as T);
          else reject(new Error(message.error ?? "Cloud Relay action failed"));
        } else if (message?.type === "daemon/fatal") {
          clearTimeout(timeout);
          connected.close();
          reject(new Error(`${message.code}: ${message.message}`));
        }
      });
      connected.channel.subscribeClose(() => {
        clearTimeout(timeout);
        reject(new Error("OpenCraft Daemon closed during relay control request"));
      });
      connected.channel.send({
        type: "relay/request",
        id: requestId,
        action,
        ...(payload !== undefined ? { payload } : {}),
      });
    });
  }

  async connectAppHost(connectionId: string): Promise<OpenCraftDaemonAppHostConnection> {
    if (this.shuttingDown) throw new Error("OpenCraft Daemon is shutting down");
    await this.ensureRunning();
    if (this.shuttingDown) throw new Error("OpenCraft Daemon is shutting down");
    const connected = await this.open("app-host", connectionId);
    const messageListeners = new Set<(payload: unknown) => void>();
    const closeListeners = new Set<(error: Error | null) => void>();
    const unsubscribeMessage = connected.channel.subscribeMessage((value) => {
      const message = value as DaemonServerMessage;
      if (message?.type === "app-host/message") {
        for (const listener of messageListeners) listener(message.payload);
      }
    });
    const unsubscribeClose = connected.channel.subscribeClose((error) => {
      for (const listener of closeListeners) listener(error);
      messageListeners.clear();
      closeListeners.clear();
    });
    let closed = false;
    return {
      storage: connected.storage,
      send: (payload) => connected.channel.send({ type: "app-host/message", payload }),
      subscribeMessage(listener) {
        messageListeners.add(listener);
        return () => messageListeners.delete(listener);
      },
      subscribeClose(listener) {
        closeListeners.add(listener);
        return () => closeListeners.delete(listener);
      },
      close() {
        if (closed) return;
        closed = true;
        unsubscribeMessage();
        unsubscribeClose();
        messageListeners.clear();
        closeListeners.clear();
        connected.close();
      },
    };
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    await this.ensureOperation?.catch(() => undefined);
    try {
      const connected = await this.open("control", `shutdown:${process.pid}`);
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 2_000);
        const finish = () => {
          clearTimeout(timeout);
          resolve();
        };
        connected.channel.subscribeMessage((value) => {
          if ((value as DaemonServerMessage)?.type === "daemon/shutting-down") finish();
        });
        connected.channel.subscribeClose(finish);
        connected.channel.send({ type: "daemon/shutdown" });
      });
      connected.close();
      // Wait briefly until the detached daemon process releases its IPC endpoint
      // so Windows NSIS updates do not race NTFS file locks on OpenCraft.exe / node_pty.node.
      const exitDeadline = Date.now() + 4_000;
      while (Date.now() < exitDeadline) {
        try {
          await new Promise<void>((resolveProbe, rejectProbe) => {
            const probe = connect(this.endpoint);
            probe.once("connect", () => {
              probe.destroy();
              resolveProbe();
            });
            probe.once("error", rejectProbe);
          });
          await delay(80);
        } catch (err) {
          if (isDaemonEndpointUnavailable(err)) break;
          break;
        }
      }
    } catch {
      // No live daemon is already the desired shutdown state.
    }
  }

  private ensureRunning(): Promise<void> {
    if (this.ensureOperation !== null) return this.ensureOperation;
    const operation = this.probeOrStart().finally(() => {
      if (this.ensureOperation === operation) this.ensureOperation = null;
    });
    this.ensureOperation = operation;
    return operation;
  }

  private async probeOrStart(): Promise<void> {
    try {
      const existing = await this.open("control", `probe:${process.pid}`);
      existing.close();
      return;
    } catch (error) {
      // A daemon left running by another build (for example after an app update
      // while the previous Main crashed) owns this profile's storage. Stop it
      // cleanly so this build's daemon opens and migrates that storage itself.
      if (error instanceof DaemonBuildMismatchError) {
        if ((await this.retireMismatchedDaemon(error)) === "adopted") return;
      } else if (!isDaemonEndpointUnavailable(error)) {
        throw new Error(
          `A process owns the OpenCraft Daemon endpoint but cannot be adopted: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
    }
    if (this.shuttingDown) throw new Error("OpenCraft Daemon is shutting down");
    await this.spawnDaemon();
    const deadline = Date.now() + 12_000;
    let lastError: unknown = null;
    while (Date.now() < deadline) {
      if (this.shuttingDown) throw new Error("OpenCraft Daemon is shutting down");
      try {
        const connected = await this.open("control", `probe:${process.pid}`);
        connected.close();
        return;
      } catch (error) {
        if (!isDaemonEndpointUnavailable(error)) {
          throw new Error(
            `The OpenCraft Daemon endpoint became reachable but failed its handshake: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
        lastError = error;
        await delay(100);
      }
    }
    throw new Error(
      `OpenCraft Daemon did not become ready: ${lastError instanceof Error ? lastError.message : String(lastError)}. ` +
        `See ${daemonLogPath(this.options.runtimeDirectory)}`,
    );
  }

  /** Ask the other build's daemon to stop; report whether a compatible one already replaced it. */
  private async retireMismatchedDaemon(original: Error): Promise<"absent" | "adopted"> {
    await new Promise<void>((resolve) => {
      const socket = connect(this.endpoint);
      const channel = new DaemonJsonLineChannel(socket);
      const timeout = setTimeout(finish, 5_000);
      function finish() {
        clearTimeout(timeout);
        channel.destroy();
        resolve();
      }
      channel.subscribeMessage((value) => {
        const message = value as DaemonServerMessage;
        if (message?.type === "daemon/ready") channel.send({ type: "daemon/shutdown" });
        else if (message?.type === "daemon/shutting-down" || message?.type === "daemon/fatal") finish();
      });
      channel.subscribeClose(() => finish());
      socket.once("error", () => finish());
      socket.once("connect", () =>
        channel.send({
          type: "daemon/hello",
          protocolVersion: OPENCRAFT_DAEMON_PROTOCOL_VERSION,
          buildId: OPENCRAFT_DAEMON_BUILD_ID,
          authToken: this.authToken,
          connectionId: `retire:${process.pid}`,
          role: "control",
        }),
      );
    });
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      try {
        (await this.open("control", `probe:${process.pid}`)).close();
        return "adopted";
      } catch (error) {
        if (isDaemonEndpointUnavailable(error)) return "absent";
        if (!(error instanceof DaemonBuildMismatchError)) throw error;
      }
      await delay(100);
    }
    throw new Error(`An OpenCraft Daemon from another build did not stop: ${original.message}`, { cause: original });
  }

  private async spawnDaemon(): Promise<void> {
    const launch = daemonLaunchSpec(this.options, this.authToken);
    // The daemon outlives Main, so its output goes to a private file instead of a pipe.
    const log = await openDaemonLog(this.options.runtimeDirectory);
    try {
      const child = spawn(launch.executable, launch.args, { ...launch.options, stdio: ["ignore", log.fd, log.fd] });
      child.unref();
    } finally {
      await log.close();
    }
  }

  private open(role: "app-host" | "control", connectionId: string): Promise<ConnectedDaemonChannel> {
    return new Promise((resolve, reject) => {
      const socket = connect(this.endpoint);
      const channel = new DaemonJsonLineChannel(socket);
      let settled = false;
      const timeout = setTimeout(() => fail(new Error("Timed out connecting to OpenCraft Daemon")), 2_500);
      const cleanup = () => {
        clearTimeout(timeout);
        unsubscribeMessage();
        unsubscribeClose();
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        channel.destroy();
        reject(error);
      };
      const unsubscribeMessage = channel.subscribeMessage((value) => {
        const message = value as DaemonServerMessage;
        if (message?.type === "daemon/fatal") {
          fail(new Error(`${message.code}: ${message.message}`));
          return;
        }
        if (message?.type !== "daemon/ready") return;
        if (
          message.protocolVersion !== OPENCRAFT_DAEMON_PROTOCOL_VERSION ||
          message.buildId !== OPENCRAFT_DAEMON_BUILD_ID ||
          (this.expectedDaemonFingerprint !== null && message.daemonFingerprint !== this.expectedDaemonFingerprint)
        ) {
          fail(new DaemonBuildMismatchError());
          return;
        }
        let storage: readonly DaemonStorageSummary[] | undefined;
        try {
          storage = parseStorage(message.storageOutcomes ?? message.storage);
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        if (settled) return;
        settled = true;
        cleanup();
        resolve(new ConnectedDaemonChannel(channel, storage));
      });
      const unsubscribeClose = channel.subscribeClose((error) => {
        fail(error ?? new Error("OpenCraft Daemon closed during handshake"));
      });
      socket.once("connect", () => {
        void (async () => {
          const humanSession = role === "app-host" ? await this.options.createHumanSession?.() : undefined;
          if (role === "app-host" && this.options.createHumanSession && !humanSession) {
            fail(new Error("Native Human identity is not ready"));
            return;
          }
          channel.send({
            type: "daemon/hello",
            protocolVersion: OPENCRAFT_DAEMON_PROTOCOL_VERSION,
            buildId: OPENCRAFT_DAEMON_BUILD_ID,
            authToken: this.authToken,
            connectionId,
            role,
            ...(humanSession ? { humanSession } : {}),
          });
        })().catch((error) => fail(error instanceof Error ? error : new Error("Human session unavailable")));
      });
    });
  }
}

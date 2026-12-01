import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { access, chmod, lchown, lstat, open, readFile, rename, rm } from "node:fs/promises";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { isAbsolute, join } from "node:path";
import {
  SandboxCreationFault,
  SandboxFault,
  SANDBOX_ENDPOINT_NAMES,
  endpointRelaySource,
  type SandboxBackend,
  type SandboxEnvironment,
  type SandboxProcess,
  type SandboxReceipt,
  type SandboxResources,
} from "@opencraft/sandbox";
import { brokerSource, startBrokerProcess } from "@opencraft/sandbox/broker";
import type { SandboxProviderDefinition, SandboxProviderInstallation } from "@opencraft/sandbox/providers";
import type { WorkspaceAgentIncarnation } from "@opencraft/sandbox/workspace";

/** `static-docker`: a workspace container declared by Compose. The Host never holds
 * a Docker socket. Instead the container's `workspace-agent` serves the shared
 * process broker on a *link*: a Unix socket in a directory mounted only into the
 * Gateway and that one container (never the shared data directory).
 *
 * Link protocol (one JSON line from the Host per connection, protocol 1):
 * - `attach {ticket, incarnation?}`: the ticket is a one-time secret the agent writes
 *   to `<link>/ticket` (0600) at start and rotates after every successful attach. The
 *   agent answers with its incarnation, effective cgroup limits and a fresh session
 *   key; a newer attach revokes the previous session and kills its processes (fences a
 *   stale Host). With `incarnation`, the agent refuses unless it is that incarnation:
 *   re-attach after a Host restart never binds a restarted container silently.
 * - `open {session}`: after `opened`, the connection carries exactly one broker
 *   process in the shared broker protocol (the same frames as E2B and other
 *   providers). The agent checks the `start` frame against its command policy.
 * - `release {session}`: ends the session and its processes (environment close). */

export const SANDBOX_LINK_PROTOCOL = 1;
export const SANDBOX_LINK_SOCKET = "link.sock";
export const SANDBOX_LINK_TICKET = "ticket";
/** `relay-only` (production): only the fixed endpoint relay to an allow-listed
 * endpoint name. `any`: arbitrary commands (bare/dev images and conformance tests). */
export type SandboxLinkPolicy = "relay-only" | "any";

const fault = (code: ConstructorParameters<typeof SandboxFault>[0], message: string) => new SandboxFault(code, message);
const digest = (value: string) => createHash("sha256").update(value).digest();
const sameSecret = (left: string, right: string) => timingSafeEqual(digest(left), digest(right));

/** Reads one newline-terminated JSON frame; the rest of the stream stays buffered. */
function firstLine(
  socket: Socket,
  limit = 512 * 1024,
  timeoutMs = 15_000,
  linkFrame = true,
): Promise<{ value: Record<string, unknown>; rest: Buffer }> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => finish(Error("Link frame timed out")), timeoutMs);
    const finish = (error?: Error, value?: Record<string, unknown>, rest?: Buffer) => {
      clearTimeout(timer);
      socket.off("data", data);
      socket.off("end", ended);
      socket.off("error", finish);
      if (error) reject(error);
      else resolve({ value: value!, rest: rest! });
    };
    const ended = () => finish(Error("Link closed before a frame"));
    const data = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf(10);
      if (end < 0) {
        if (buffer.length > limit) finish(Error("Link frame exceeds its budget"));
        return;
      }
      socket.pause();
      try {
        const value = JSON.parse(buffer.subarray(0, end).toString("utf8"));
        if (
          !value ||
          typeof value !== "object" ||
          Array.isArray(value) ||
          (linkFrame && value.protocol !== SANDBOX_LINK_PROTOCOL)
        )
          throw Error();
        finish(undefined, value, buffer.subarray(end + 1));
      } catch {
        finish(Error("Invalid link frame"));
      }
    };
    socket.on("data", data);
    socket.once("end", ended);
    socket.once("error", finish);
    socket.resume();
  });
}
const frame = (value: Record<string, unknown>) => JSON.stringify({ ...value, protocol: SANDBOX_LINK_PROTOCOL }) + "\n";

async function privateDirectory(path: string, uid: number | undefined) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== uid || (info.mode & 0o077) !== 0)
    throw Error("The sandbox link directory must be a private directory owned by the link's Host identity");
}

/** A numeric identity other than root. */
const isClientIdentity = (owner: { uid: number; gid: number }) =>
  [owner.uid, owner.gid].every((id) => Number.isSafeInteger(id) && id > 0 && id <= 2 ** 31 - 1);

export interface SandboxLinkServerOptions {
  /** The link directory: mounted into the Host and this container only. */
  readonly directory: string;
  readonly incarnation: WorkspaceAgentIncarnation;
  /** Interpreter running the shared broker (and the endpoint relay). */
  readonly python: string;
  readonly policy: SandboxLinkPolicy;
  /** Where the agent publishes named endpoints (relay-only targets). */
  readonly endpointDirectory: string;
  /** Effective limits of this environment; `null` dimensions are unlimited. */
  limits(): Promise<{ cpuMillis: number | null; memoryBytes: number | null; tasks: number | null }>;
  readonly log?: (event: Record<string, unknown>) => void;
  /** The Host's nonroot identity when the agent runs as root (root Hands): the link
   * directory must belong to it, and the agent gives it the socket and the ticket.
   * Without it, the Host runs as the agent's own identity. */
  readonly owner?: { readonly uid: number; readonly gid: number };
}

/** Agent side of the link: serves the broker to the one attached Host session. */
export async function serveSandboxLink(options: SandboxLinkServerOptions) {
  if (
    !isAbsolute(options.directory) ||
    !isAbsolute(options.python) ||
    !isAbsolute(options.endpointDirectory) ||
    !["relay-only", "any"].includes(options.policy)
  )
    throw Error("Invalid sandbox link configuration");
  const owner = options.owner;
  if (owner && (process.getuid?.() !== 0 || !isClientIdentity(owner)))
    throw Error("A sandbox link owner is a nonroot Host identity served by a root agent");
  await privateDirectory(options.directory, owner?.uid ?? process.getuid?.());
  // Every open runs the broker under this interpreter: an image without it must fail the
  // agent's start (unhealthy, logged), not accept attaches and then refuse every process.
  try {
    await access(options.python, constants.X_OK);
  } catch (error) {
    throw Error(`Sandbox link interpreter ${options.python} is not executable`, { cause: error });
  }
  const socketPath = join(options.directory, SANDBOX_LINK_SOCKET),
    ticketPath = join(options.directory, SANDBOX_LINK_TICKET);
  if (Buffer.byteLength(socketPath) > 107) throw Error("Sandbox link path is too long");
  await rm(socketPath, { force: true });
  await rm(ticketPath, { force: true });
  let ticket = "",
    session: { key: string; epoch: number; brokers: Set<ChildProcess>; uncertain: boolean } | undefined,
    epoch = 0;
  const retired = new Map<string, Promise<boolean>>();
  const log = options.log ?? (() => {});
  const rotate = async () => {
    ticket = randomBytes(32).toString("hex");
    const temporary = `${ticketPath}.${randomBytes(6).toString("hex")}`;
    // Exclusive creation never follows a planted link; the owner is set on the open file.
    const file = await open(temporary, "wx", 0o600);
    try {
      if (owner) await file.chown(owner.uid, owner.gid);
      await file.writeFile(ticket + "\n");
    } finally {
      await file.close();
    }
    await rename(temporary, ticketPath);
  };
  const revoke = (reason: string) => {
    const current = session;
    if (!current) return;
    // EOF on its control input makes the broker kill its process's own session (the
    // process runs in a new session, so killing only the broker would orphan it);
    // SIGKILL is the fallback for a broker that does not exit.
    const stopped = [...current.brokers].map(broker => {
      let forced = false;
      const closed = new Promise<boolean>(resolve => broker.once("close", code => resolve(!forced && code === 0)));
      broker.stdin?.end();
      const timer = setTimeout(() => {
        forced = true;
        try {
          broker.kill("SIGKILL");
        } catch {}
      }, 5_000).unref();
      return closed.finally(() => clearTimeout(timer));
    });
    const settled = Promise.all(stopped).then(results => !current.uncertain && results.every(Boolean));
    // Several Gateway processes can supersede sessions during a rolling restart.
    if (retired.size >= 64) retired.delete(retired.keys().next().value!);
    retired.set(current.key, settled);
    log({ type: "sandbox-link-session-ended", epoch: current.epoch, reason });
    session = undefined;
    return settled;
  };
  const allowed = (start: Record<string, unknown>) => {
    if (start.type !== "start" || !start.command || typeof start.command !== "object") return false;
    if (options.policy === "any") return true;
    const command = start.command as { command?: unknown; terminal?: unknown; env?: unknown };
    const argv = command.command;
    return (
      Array.isArray(argv) &&
      argv.length === 6 &&
      !command.terminal &&
      argv[0] === options.python &&
      argv[1] === "-I" &&
      argv[2] === "-u" &&
      argv[3] === "-c" &&
      argv[4] === endpointRelaySource &&
      SANDBOX_ENDPOINT_NAMES.some((name) => argv[5] === `${options.endpointDirectory}/${name}`) &&
      !!command.env &&
      typeof command.env === "object" &&
      Object.keys(command.env).length === 0
    );
  };
  const sockets = new Set<Socket>();
  const handle = async (socket: Socket) => {
    const { value, rest } = await firstLine(socket, 4096, 5_000);
    if (value.type === "attach" && typeof value.ticket === "string") {
      if (!ticket || !sameSecret(value.ticket, ticket)) {
        socket.end(frame({ type: "rejected", reason: "ticket" }));
        return;
      }
      await rotate(); // One-time: a copied ticket is useless after this attach.
      if (value.incarnation !== undefined && value.incarnation !== options.incarnation.id) {
        socket.end(frame({ type: "rejected", reason: "incarnation", incarnation: options.incarnation }));
        return;
      }
      revoke("superseded");
      session = { key: randomBytes(32).toString("hex"), epoch: ++epoch, brokers: new Set(), uncertain: false };
      const limits = await options.limits();
      log({ type: "sandbox-link-attached", epoch: session.epoch });
      socket.end(
        frame({
          type: "attached",
          incarnation: options.incarnation,
          session: session.key,
          epoch: session.epoch,
          limits,
          terminal: options.policy === "any",
        }),
      );
      return;
    }
    const current = session;
    if (value.type === "release" && typeof value.session === "string") {
      const closed = current && sameSecret(value.session, current.key)
        ? revoke("released")
        : retired.get(value.session);
      if (closed) {
        if (await closed) socket.end(frame({ type: "released", settled: true }));
        else socket.end(frame({ type: "rejected", reason: "cleanup", incarnation: options.incarnation }));
        return;
      }
    }
    if (typeof value.session !== "string" || !current || !sameSecret(value.session, current.key)) {
      socket.end(frame({ type: "rejected", reason: "session", incarnation: options.incarnation }));
      return;
    }
    if (value.type !== "open") {
      socket.destroy();
      return;
    }
    socket.write(frame({ type: "opened" }));
    socket.unshift(rest);
    // The next frame is the broker's own `start` frame (broker protocol, not a link frame).
    const { value: start, rest: input } = await firstLine(socket, 400_000, 15_000, false);
    // Refusals answer with a broker-protocol error frame so the Host reports why.
    const refuse = (reason: string) => socket.end(JSON.stringify({ type: "error", reason }) + "\n");
    if (session !== current) {
      refuse("session");
      return;
    }
    if (!allowed(start)) {
      log({ type: "sandbox-link-open-refused", epoch: current.epoch, reason: "policy" });
      refuse("policy");
      return;
    }
    const broker = spawn(options.python, ["-u", "-c", brokerSource], {
      stdio: ["pipe", "pipe", "ignore"],
      cwd: "/",
      env: process.env,
    });
    current.brokers.add(broker);
    broker.once("close", (code) => {
      if (broker.pid !== undefined && code !== 0) current.uncertain = true;
      current.brokers.delete(broker);
      socket.end();
    });
    broker.once("error", (error) => {
      current.brokers.delete(broker);
      log({
        type: "sandbox-link-broker-failed",
        epoch: current.epoch,
        code: (error as NodeJS.ErrnoException).code ?? "unknown",
      });
      refuse("broker-unavailable");
    });
    broker.stdin.on("error", () => {});
    broker.stdin.write(JSON.stringify(start) + "\n");
    if (input.length) broker.stdin.write(input);
    broker.stdout.pipe(socket);
    socket.on("data", (chunk) => {
      if (!broker.stdin.write(chunk)) {
        socket.pause();
        broker.stdin.once("drain", () => socket.resume());
      }
    });
    // Losing the Host stream EOFs the broker's control input: the broker kills its process group.
    socket.once("close", () => {
      broker.stdin.end();
      setTimeout(() => {
        try {
          broker.kill("SIGKILL");
        } catch {}
      }, 5_000).unref();
    });
    socket.resume();
  };
  const server: Server = createServer({ allowHalfOpen: true }, (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    handle(socket).catch(() => socket.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });
  if (owner) {
    // The directory is the Host's private 0700 directory, so the socket keeps its creation
    // mode and only changes owner; lchown never follows a link swapped in after listen.
    const socket = await lstat(socketPath);
    if (!socket.isSocket() || socket.uid !== process.getuid?.())
      throw Error("The sandbox link socket changed before it was handed to the Host");
    await lchown(socketPath, owner.uid, owner.gid);
  } else await chmod(socketPath, 0o600);
  // The ticket appears last: its presence means the link is accepting.
  await rotate();
  let closing: Promise<void> | undefined;
  return {
    path: socketPath,
    close: () =>
      (closing ??= (async () => {
        revoke("agent-stopping");
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          for (const socket of sockets) socket.destroy();
        });
        await rm(ticketPath, { force: true });
        await rm(socketPath, { force: true });
      })()),
  };
}

export async function readSandboxLinkTicket(directory: string): Promise<string> {
  const path = join(directory, SANDBOX_LINK_TICKET);
  const info = await lstat(path);
  if (
    !info.isFile() ||
    info.isSymbolicLink() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0 ||
    info.size > 256
  )
    throw fault("SANDBOX_UNAVAILABLE", "Sandbox link ticket is unavailable");
  return (await readFile(path, "utf8")).trim();
}

/** One request/answer on a fresh link connection. */
function linkRequest(
  socketPath: string,
  value: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const socket = createConnection({ path: socketPath, allowHalfOpen: true });
    const timer = setTimeout(() => socket.destroy(Error("Link request timed out")), timeoutMs);
    const abort = () => socket.destroy(Error("Link request was cancelled"));
    const clear = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    signal?.addEventListener("abort", abort, { once: true });
    socket.once("error", (error) => {
      clear();
      reject(error);
    });
    socket.once("connect", () => {
      socket.write(frame(value));
      firstLine(socket, 64 * 1024, timeoutMs).then(
        ({ value: answer }) => {
          clear();
          socket.destroy();
          resolve(answer);
        },
        (error) => {
          clear();
          socket.destroy();
          reject(error);
        },
      );
    });
  });
}
const gone = (error: unknown) => ["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException)?.code ?? "");

export interface SandboxLinkBindOptions {
  /** `<link directory>/link.sock` as mounted in the Host. */
  readonly socketPath: string;
  readTicket(): Promise<string>;
  readonly timeoutMs: number;
  /** Provider label for messages and the broker. */
  readonly label: string;
  /** The receipt naming the bound instance (the agent incarnation, plus provider identity). */
  receipt(incarnation: WorkspaceAgentIncarnation): SandboxReceipt;
  /** Bind only this agent incarnation (re-attach after a Host restart). */
  readonly expected?: string;
  readonly attachSignal?: AbortSignal;
}

/** Host side of one link session, shared by every provider whose agent serves a link
 * (`static-docker`, `docker-provisioner`): attaches with the one-time ticket, requires the
 * enforced budget to equal the request and returns an environment whose processes each
 * run over one link connection. `close` ends this Host's session and its processes; the
 * container itself is untouched. */
export async function bindSandboxLink(
  options: SandboxLinkBindOptions,
  resources: SandboxResources,
): Promise<SandboxEnvironment & { readonly incarnation: WorkspaceAgentIncarnation }> {
  const { socketPath, timeoutMs, label, expected } = options;
  const answer = await linkRequest(
    socketPath,
    { type: "attach", ticket: await options.readTicket(), ...(expected ? { incarnation: expected } : {}) },
    timeoutMs,
    options.attachSignal,
  );
  if (answer.type === "rejected")
    throw fault(
      "SANDBOX_UNAVAILABLE",
      answer.reason === "incarnation"
        ? `The ${label} container runs a different incarnation`
        : `The ${label} container refused the link`,
    );
  const incarnation = answer.incarnation as WorkspaceAgentIncarnation | undefined,
    limits = answer.limits as Record<string, unknown> | undefined;
  if (
    answer.type !== "attached" ||
    typeof answer.session !== "string" ||
    answer.session.length !== 64 ||
    typeof incarnation?.id !== "string" ||
    !/^[a-f0-9]{32}$/u.test(incarnation.id) ||
    (expected && incarnation.id !== expected) ||
    !limits
  )
    throw fault("SANDBOX_UNAVAILABLE", `The ${label} container returned an invalid link identity`);
  const session = answer.session,
    receipt: SandboxReceipt = Object.freeze({ ...options.receipt(incarnation) });
  // The container's limits apply before the agent starts; the requested budget must be what is enforced.
  if (limits.cpuMillis !== resources.cpuMillis || limits.memoryBytes !== resources.memoryBytes) {
    await linkRequest(socketPath, { type: "release", session }, timeoutMs).catch(() => {});
    throw fault("SANDBOX_POLICY", `The ${label} container does not enforce the requested budget`);
  }
  const channels = new Map<Socket, Promise<void>>();
  const opening = new Set<Socket>();
  let ended = false,
    closing: Promise<void> | undefined;
  const environment: SandboxEnvironment & { readonly incarnation: WorkspaceAgentIncarnation } = {
    incarnation: Object.freeze({ ...incarnation }),
    receipt,
    resources: Object.freeze({ cpuMillis: resources.cpuMillis, memoryBytes: resources.memoryBytes }),
    retryClose: true,
    capabilities: { terminal: answer.terminal === true },
    cancelPendingSpawns() {
      // The broker has not received its start frame on these connections.
      for (const socket of opening) socket.destroy(Error("Workspace link is closing"));
    },
    ...(Number.isSafeInteger(limits.tasks)
      ? { processLimits: { tasks: limits.tasks as number, fileDescriptorsPerProcess: 65536 } }
      : {}),
    async spawn(command, onOutput): Promise<SandboxProcess> {
      if (ended) throw fault("SANDBOX_CLOSED", `${label} environment is closed`);
      return startBrokerProcess({
        id: randomBytes(12).toString("hex"),
        command,
        onOutput,
        requestTimeoutMs: timeoutMs,
        label,
        closeEnvironment: () => environment.close(),
        launch: (onStdout) =>
          new Promise((resolve, reject) => {
            const socket = createConnection({ path: socketPath, allowHalfOpen: true });
            opening.add(socket);
            const end = new Promise<void>((settle) => socket.once("close", () => settle()));
            channels.set(socket, end);
            void end.then(() => {
              opening.delete(socket);
              channels.delete(socket);
            });
            socket.once("error", reject);
            socket.once("connect", () => {
              socket.write(frame({ type: "open", session }));
              firstLine(socket, 4096, timeoutMs).then(
                ({ value, rest }) => {
                  if (value.type !== "opened") {
                    socket.destroy();
                    reject(fault("SANDBOX_START", `${label} link refused the process`));
                    return;
                  }
                  opening.delete(socket);
                  socket.setEncoding("utf8");
                  socket.on("data", onStdout);
                  if (rest.length) onStdout(rest.toString("utf8"));
                  socket.on("error", () => {});
                  // The broker ended (the agent half-closed): finish our side so `ended` settles.
                  socket.once("end", () => socket.end());
                  socket.resume();
                  resolve({
                    ended: end,
                    write: (data) =>
                      new Promise<void>((accept, fail) => {
                        if (socket.destroyed || !socket.writable) {
                          fail(Error("Link stream closed"));
                          return;
                        }
                        socket.write(data, (error) => (error ? fail(error) : accept()));
                      }),
                  });
                },
                (error) => {
                  socket.destroy();
                  reject(error);
                },
              );
            });
          }),
      });
    },
    close: () =>
      (closing ??= (async () => {
        ended = true;
        const deadline = performance.now() + timeoutMs;
        const remaining = () => Math.max(1, deadline - performance.now());
        const unconfirmed = () => fault("SANDBOX_CLEANUP", `${label} session release is unconfirmed`);
        let result: Record<string, unknown>;
        try {
          result = await linkRequest(socketPath, { type: "release", session }, remaining());
        } catch (error) {
          // The agent is the container's main process: no listener means no processes.
          if (!gone(error)) throw unconfirmed();
          result = { type: "released", settled: true };
        }
        let acknowledged = result.type === "released" && result.settled === true;
        if (result.type === "rejected" && result.reason === "session") {
          let replacement = result.incarnation as WorkspaceAgentIncarnation | undefined;
          const legacyReply = !replacement;
          if (legacyReply) {
            // Older peers include their incarnation only in an attach refusal.
            // An impossible incarnation cannot establish or supersede a session.
            try {
              const probe = await linkRequest(socketPath,
                { type: "attach", ticket: await options.readTicket(), incarnation: "unknown" }, remaining());
              if (probe.type === "rejected" && probe.reason === "incarnation")
                replacement = probe.incarnation as WorkspaceAgentIncarnation | undefined;
            } catch { throw unconfirmed(); }
          }
          if (typeof replacement?.id !== "string" || !/^[a-f0-9]{32}$/u.test(replacement.id)) throw unconfirmed();
          acknowledged = replacement.id !== incarnation.id;
          if (!acknowledged && !legacyReply) throw unconfirmed();
        } else if (result.type !== "released") {
          throw unconfirmed();
        }
        if (acknowledged) for (const socket of channels.keys()) socket.destroy();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const settled = await Promise.race([
          Promise.allSettled([...channels.values()]).then(() => true),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), remaining());
          }),
        ]);
        clearTimeout(timer);
        if (!settled) throw fault("SANDBOX_CLEANUP", `${label} processes did not end`);
      })().catch(error => {
        // An old agent only confirms through its release response and the
        // broker channels ending at the peer. Keep that evidence for the retry.
        closing = undefined;
        throw error;
      })),
  };
  return environment;
}

export interface StaticDockerBackendOptions {
  /** The container's link directory as mounted in the Host. */
  readonly directory: string;
  /** Defaults to reading `<directory>/ticket`. */
  readTicket?(): Promise<string>;
  readonly requestTimeoutMs?: number;
}

/** Host side. `create` binds whichever agent incarnation currently runs (nothing is
 * created: the container is declared); `attach(receipt)` binds only the incarnation
 * the receipt names. `close` ends this Host's session and processes; the declared
 * container is not removed (only its Compose project can do that). */
export function staticDockerSandboxBackend(options: StaticDockerBackendOptions): SandboxBackend {
  if (!isAbsolute(options?.directory)) throw fault("SANDBOX_POLICY", "Invalid static-docker link directory");
  const socketPath = join(options.directory, SANDBOX_LINK_SOCKET);
  const timeoutMs = options.requestTimeoutMs ?? 15_000;
  const readTicket = options.readTicket ?? (() => readSandboxLinkTicket(options.directory));
  let closed = false;
  const bind = async (
    resources: SandboxResources,
    signal: AbortSignal,
    expected?: string,
  ): Promise<SandboxEnvironment> => {
    if (closed || signal.aborted) throw fault("SANDBOX_CLOSED", "static-docker backend is closed");
    const { incarnation: _incarnation, ...environment } = await bindSandboxLink(
      {
        socketPath,
        readTicket,
        timeoutMs,
        label: "static-docker",
        attachSignal: signal,
        receipt: (incarnation) => ({ backend: "static-docker", instanceId: incarnation.id }),
        ...(expected ? { expected } : {}),
      },
      resources,
    );
    return environment;
  };
  return {
    id: "static-docker",
    async initialize(_policy, signal) {
      if (closed || signal.aborted) throw fault("SANDBOX_UNAVAILABLE", "static-docker backend is closed");
    },
    async create(_identity, resources, signal) {
      // Binding a declared container creates nothing, so every failure is "not created".
      try {
        return await bind(resources, signal);
      } catch {
        throw new SandboxCreationFault("not-created");
      }
    },
    async attach(_identity, receipt, resources, signal) {
      if (receipt?.backend !== "static-docker")
        throw fault("SANDBOX_UNAVAILABLE", "Receipt belongs to another provider");
      try {
        return await bind(resources, signal, receipt.instanceId);
      } catch (error) {
        throw error instanceof SandboxFault
          ? error
          : fault("SANDBOX_UNAVAILABLE", "The declared container is unreachable");
      }
    },
    async close() {
      closed = true;
    },
  };
}

export interface StaticDockerInstallation extends SandboxProviderInstallation {
  readonly backend: "static-docker";
  /** Host directory holding one link directory per declared service. */
  readonly linkRoot: string;
}
const SERVICE = /^[a-z0-9][a-z0-9_.-]{0,62}$/u;
/** `static-docker://<service>`: the service's link directory is `<linkRoot>/<service>`. */
export function staticDockerSandboxProvider(): SandboxProviderDefinition<StaticDockerInstallation> {
  return {
    id: "static-docker",
    acceptsTarget: (target) => SERVICE.test(target),
    createBackend: (request) => {
      if (!SERVICE.test(request.templateId) || !isAbsolute(request.installation.linkRoot))
        throw fault("SANDBOX_POLICY", "Invalid static-docker service");
      return staticDockerSandboxBackend({
        directory: join(request.installation.linkRoot, request.templateId),
        requestTimeoutMs: request.requestTimeoutMs,
      });
    },
  };
}

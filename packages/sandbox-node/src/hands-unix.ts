import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createConnection, createServer, type Socket } from "node:net";
import { chmod, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { SandboxCreationFault, SandboxFault, type SandboxBackend, type SandboxEnvironment, type SandboxExit, type SandboxIdentity, type SandboxOutput, type SandboxPoolPolicy, type SandboxProcess, type SandboxResources } from "@opencraft/sandbox";
import { posixHostProcessPlatform } from "./host-process.js";

type Frame = Record<string, unknown> & { type: string; lease?: string };
const fault = (code: ConstructorParameters<typeof SandboxFault>[0], message: string) => new SandboxFault(code, message);
const encode = (frame: Frame) => JSON.stringify(frame) + "\n";
function frames(socket: Socket, accept: (frame: Frame) => void, reject: (error: Error) => void) {
  let buffered = "";
  socket.setEncoding("utf8");
  socket.on("data", chunk => {
    buffered += chunk;
    if (buffered.length > 2 * 1024 * 1024) { reject(Error("Hands frame exceeds its budget")); socket.destroy(); return; }
    for (;;) {
      const at = buffered.indexOf("\n"); if (at < 0) break;
      const line = buffered.slice(0, at); buffered = buffered.slice(at + 1);
      try { const value = JSON.parse(line); if (!value || typeof value.type !== "string") throw Error(); accept(value); }
      catch { reject(Error("Invalid Hands frame")); socket.destroy(); return; }
    }
  });
}
async function privateToken(path: string) {
  const info = await stat(path);
  if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 || info.size > 4096) throw fault("SANDBOX_POLICY", "Hands token is unavailable");
  const token = (await readFile(path, "utf8")).trim();
  if (token.length < 32) throw fault("SANDBOX_POLICY", "Hands token is unavailable");
  return token;
}

export interface HandsUnixBackendOptions { endpoint: string; tokenFile: string }
export async function handsUnixSandboxBackend(options: HandsUnixBackendOptions): Promise<SandboxBackend> {
  if (!isAbsolute(options?.endpoint) || !isAbsolute(options?.tokenFile) || options.endpoint === options.tokenFile) throw fault("SANDBOX_POLICY", "Invalid Hands endpoint");
  const token = await privateToken(options.tokenFile);
  let policy: SandboxPoolPolicy | undefined, closed = false;
  return {
    id: "hands-unix",
    async initialize(value, signal) { if (policy || closed || signal.aborted) throw fault("SANDBOX_UNAVAILABLE", "Hands owner is unavailable"); policy = value; },
    async create(identity, resources, signal) {
      if (!policy || closed || signal.aborted) throw new SandboxCreationFault("not-created");
      const socket = createConnection(options.endpoint);
      let ready = false, ended = false, graceful = false, lease = "", spawned = false, processId = "";
      let output: ((event: SandboxOutput) => void) | undefined;
      let startResolve: ((value: SandboxProcess) => void) | undefined, startReject: ((error: unknown) => void) | undefined;
      let exitResolve!: (value: SandboxExit) => void;
      const exited = new Promise<SandboxExit>(resolve => { exitResolve = resolve; });
      const pending: Frame[] = [];
      let wake: (() => void) | undefined, protocolError: Error | undefined;
      const fail = (error: Error) => {
        protocolError ??= error;
        // Transport loss is not confirmed cleanup. End the process wait so the
        // stdio bridge exits; close() still retains unknown cleanup/capacity.
        exitResolve({ code: null });
        startReject?.(fault("SANDBOX_START", "Hands execution transport failed"));
        wake?.();
      };
      frames(socket, frame => {
        if (ready && frame.lease !== lease) { fail(Error("Stale Hands lease")); socket.destroy(); return; }
        if (frame.type === "output" && typeof frame.data === "string" && (frame.stream === "stdout" || frame.stream === "stderr")) output?.({ stream: frame.stream, data: Buffer.from(frame.data, "base64") });
        else if (frame.type === "started" && typeof frame.processId === "string") { processId = frame.processId; startResolve?.(remoteProcess()); }
        else if (frame.type === "exit") exitResolve({ code: typeof frame.code === "number" ? frame.code : null, ...(typeof frame.signal === "string" ? { signal: frame.signal } : {}) });
        else { pending.push(frame); wake?.(); }
      }, fail);
      socket.on("error", fail);
      socket.once("close", () => { ended = true; if (!graceful) fail(Error("Hands owner disconnected")); });
      const next = async (...types: string[]) => {
        for (;;) {
          const at = pending.findIndex(frame => types.includes(frame.type));
          if (at >= 0) return pending.splice(at, 1)[0]!;
          if (protocolError) throw protocolError;
          await new Promise<void>(resolve => { wake = resolve; }); wake = undefined;
        }
      };
      const send = (frame: Frame) => {
        if (ended || protocolError || socket.destroyed || socket.writableEnded)
          throw fault("SANDBOX_START", "Hands execution transport failed");
        socket.write(encode(frame), error => { if (error) fail(error); });
        // A write is never a creation/cleanup acknowledgement.
      };
      const onAbort = () => socket.destroy(Error("Hands creation cancelled"));
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
        send({ type: "open", token, identity, resources });
        const frame = await next("ready", "rejected");
        if (frame.type === "rejected") { socket.end(); throw new SandboxCreationFault("not-created"); }
        if (typeof frame.lease !== "string" || frame.lease.length < 16 || JSON.stringify(frame.resources) !== JSON.stringify(resources)) throw Error("Hands identity mismatch");
        lease = frame.lease; ready = true;
      } catch (error) {
        socket.destroy();
        if (error instanceof SandboxCreationFault) throw error;
        throw new SandboxCreationFault("unknown", identity);
      } finally { signal.removeEventListener("abort", onAbort); }
      const remoteProcess = (): SandboxProcess => ({ kind: "process", id: processId, exited,
        async writeStdin(data) { send({ type: "stdin", lease, processId, data: Buffer.from(data).toString("base64") }); },
        async closeStdin() { send({ type: "stdin-close", lease, processId }); },
        async terminate() { send({ type: "terminate", lease, processId }); await exited; },
      });
      let closing: Promise<void> | undefined;
      const environment: SandboxEnvironment = {
        resources: Object.freeze({ ...resources }), capabilities: { terminal: false }, processLimits: { tasks: 4096, fileDescriptorsPerProcess: 65536 },
        spawn(command, onOutput) {
          if (spawned || ended || command.terminal) return Promise.reject(fault("SANDBOX_START", "Hands accepts one non-terminal executor per lease"));
          spawned = true; output = onOutput;
          return new Promise<SandboxProcess>((resolve, reject) => { startResolve = resolve; startReject = reject; send({ type: "start", lease, command }); });
        },
        close() {
          return closing ??= (async () => {
            try {
              send({ type: "close", lease });
              await next("closed");
              graceful = true;
              ended = true;
              socket.end();
            } catch {
              socket.destroy();
              throw fault("SANDBOX_CLEANUP", "Hands cleanup is unconfirmed");
            }
          })();
        },
      };
      return environment;
    },
    async close() { closed = true; },
  };
}

export interface HandsExecutionOwnerOptions { endpoint: string; tokenFile: string; executable: string; workspace: string; projectlessWorkspace?: string; managedCodexWorkspace?: { root: string; confirms(cwd: string): Promise<boolean> }; resources: SandboxResources; verifyCgroup?: boolean }
/**
 * cgroup v1 mounts the CPU controller either co-mounted with cpuacct (named
 * "cpu,cpuacct" or "cpuacct,cpu") or on its own ("cpu"). Fails closed when no
 * mounted CPU controller exposes CFS quota files.
 */
async function cgroupV1CpuController(root: string) {
  for (const name of ["cpu,cpuacct", "cpuacct,cpu", "cpu"]) {
    try {
      await readFile(join(root, name, "cpu.cfs_quota_us"), "utf8");
      return name;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  throw Error("Hands cgroup does not enforce the declared execution budget");
}
export async function verifyHandsCgroup(resources: SandboxResources, root = "/sys/fs/cgroup") {
  let cpu: string, memory: string, tasks: string;
  try {
    [cpu, memory, tasks] = await Promise.all(["cpu.max", "memory.max", "pids.max"].map(name => readFile(join(root, name), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const cpuController = await cgroupV1CpuController(root);
    const [quota, period, memoryLimit, taskLimit] = await Promise.all([
      readFile(join(root, cpuController, "cpu.cfs_quota_us"), "utf8"),
      readFile(join(root, cpuController, "cpu.cfs_period_us"), "utf8"),
      readFile(join(root, "memory/memory.limit_in_bytes"), "utf8"),
      readFile(join(root, "pids/pids.max"), "utf8"),
    ]);
    cpu = `${quota.trim()} ${period.trim()}`; memory = memoryLimit; tasks = taskLimit;
  }
  const [quota, period] = cpu.trim().split(/\s+/u).map(Number);
  if (!quota || quota < 0 || !period || Math.abs(quota / period * 1000 - resources.cpuMillis) > 1
    || Number(memory.trim()) !== resources.memoryBytes || Number(tasks.trim()) !== 4096)
    throw Error("Hands cgroup does not enforce the declared execution budget");
}
export async function startHandsExecutionOwner(options: HandsExecutionOwnerOptions) {
  if (![options.endpoint, options.tokenFile, options.executable, options.workspace].every(isAbsolute)) throw Error("Invalid Hands owner configuration");
  const [workspace, executable] = await Promise.all([realpath(options.workspace), realpath(options.executable)]);
  const roots = [workspace];
  const projectless = options.projectlessWorkspace;
  if (projectless !== undefined) {
    if (!isAbsolute(projectless)) throw Error("Invalid Hands projectless workspace");
    // A deployment can alias its data mount. Resolve the trusted parent but
    // reject a projectless root that redirects elsewhere.
    const canonical = await realpath(projectless);
    if (canonical !== join(await realpath(dirname(projectless)), basename(projectless)))
      throw Error("Invalid Hands projectless workspace");
    roots.push(canonical);
  }
  const managed = options.managedCodexWorkspace;
  if (managed && (!isAbsolute(managed.root) || await realpath(managed.root) !== managed.root))
    throw Error("Invalid Hands managed Codex root");
  if (options.verifyCgroup) await verifyHandsCgroup(options.resources);
  let token: string;
  try { token = await privateToken(options.tokenFile); }
  catch {
    token = randomBytes(32).toString("hex");
    await writeFile(options.tokenFile, token + "\n", { mode: 0o600, flag: "wx" });
  }
  await rm(options.endpoint, { force: true });
  const incarnation = randomUUID();
  const active = new Map<Socket, () => Promise<void>>();
  const server = createServer(socket => {
    let lease = "", opened = false, closing = false, child: ChildProcessWithoutNullStreams | undefined;
    let stopping: Promise<void> | undefined;
    const stop = () => {
      closing = true;
      return stopping ??= (async () => {
        const pid = child?.pid;
        if (pid === undefined) return;
        const group = posixHostProcessPlatform;
        if (!(await group.alive(pid))) return;
        for (const force of [false, true]) {
          await group.terminate(pid, force);
          const deadline = Date.now() + 2000;
          while (await group.alive(pid)) {
            if (Date.now() >= deadline) break;
            await delay(25);
          }
          if (!(await group.alive(pid))) return;
        }
        throw fault("SANDBOX_CLEANUP", "Hands process group did not stop");
      })();
    };
    const disconnect = () => {
      socket.destroy();
      void stop().catch(() => {});
    };
    const send = (frame: Frame) => {
      if (socket.destroyed || socket.writableEnded || !socket.writable) return;
      socket.write(encode({ ...frame, ...(lease ? { lease } : {}) }), error => { if (error) disconnect(); });
    };
    active.set(socket, stop);
    socket.on("error", disconnect);
    socket.once("close", () => {
      void stop().catch(() => {}).finally(() => active.delete(socket));
    });
    const accept = async (frame: Frame) => {
      if (socket.destroyed || socket.writableEnded) return;
      if (!opened) {
        if (frame.type === "probe" && frame.protocol === 1) { send({ type: "healthy", protocol: 1, incarnation, resources: options.resources }); socket.end(); return; }
        if (frame.type !== "open" || typeof frame.token !== "string") throw Error();
        const left = createHash("sha256").update(frame.token).digest(), right = createHash("sha256").update(token).digest();
        if (!timingSafeEqual(left, right) || !frame.identity || JSON.stringify(frame.resources) !== JSON.stringify(options.resources)) { send({ type: "rejected" }); socket.end(); return; }
        opened = true; lease = randomBytes(18).toString("hex"); send({ type: "ready", resources: options.resources }); return;
      }
      if (frame.lease !== lease) throw Error();
      if (frame.type === "start" && !closing) {
        if (child || !frame.command || typeof frame.command !== "object") throw Error();
        const command = frame.command as { command?: unknown; cwd?: unknown; env?: unknown; terminal?: unknown };
        const allowedEnvironment = new Set(["PATH", "LANG", "LC_ALL", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"]);
        if (!Array.isArray(command.command) || command.command.length !== 4 || await realpath(String(command.command[0])) !== executable
          || command.command[1] !== "exec-server" || command.command[2] !== "--listen" || command.command[3] !== "stdio" || command.terminal
          || typeof command.cwd !== "string" || typeof command.env !== "object" || !command.env
          || Object.entries(command.env).some(([key, value]) => !allowedEnvironment.has(key) || typeof value !== "string" || value.includes("\0"))) throw Error();
        const cwd = await realpath(command.cwd);
        const within = (root: string) => {
          const rel = relative(root, cwd);
          return rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel);
        };
        if (managed && within(managed.root)) {
          if (command.cwd !== cwd || cwd === managed.root || !await managed.confirms(cwd)) throw Error();
        } else if (!roots.some(within)) throw Error();
        // No asynchronous operation between checking the lease and owning its child.
        if (closing || socket.destroyed) return;
        child = spawn(executable, command.command.slice(1), { cwd,
          env: { HOME: dirname(options.tokenFile), ...command.env as Record<string, string> },
          stdio: ["pipe", "pipe", "pipe"], detached: true, shell: false });
        const processId = createHash("sha256").update(lease).digest("hex").slice(0, 24);
        child.stdout.on("data", data => send({ type: "output", stream: "stdout", data: data.toString("base64") }));
        child.stderr.on("data", data => send({ type: "output", stream: "stderr", data: data.toString("base64") }));
        child.once("error", () => send({ type: "exit", code: null }));
        child.once("exit", () => { void stop().catch(disconnect); });
        child.once("close", (code, signal) => send({ type: "exit", code, ...(signal ? { signal } : {}) }));
        child.stdin.on("error", () => {}); send({ type: "started", processId }); return;
      }
      if (frame.type === "stdin" && !closing && child && typeof frame.data === "string") { child.stdin.write(Buffer.from(frame.data, "base64")); return; }
      if (frame.type === "stdin-close" && !closing && child) { child.stdin.end(); return; }
      if (frame.type === "terminate") { await stop(); return; }
      if (frame.type === "close") { await stop(); send({ type: "closed" }); socket.end(); return; }
      throw Error();
    };
    let pending = Promise.resolve();
    frames(socket, frame => {
      socket.pause();
      const next = pending.then(() => accept(frame)).catch(disconnect);
      pending = next;
      void next.then(() => { if (pending === next && !socket.destroyed) socket.resume(); });
    }, disconnect);
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(options.endpoint, resolve); });
  await chmod(options.endpoint, 0o600);
  let closingOwner: Promise<void> | undefined;
  return { close: () => closingOwner ??= (async () => {
    const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    const cleanup = [...active].map(([socket, stop]) => { socket.destroy(); return stop(); });
    const results = await Promise.allSettled([closed, ...cleanup]);
    await rm(options.endpoint, { force: true });
    const failure = results.find(result => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  })() };
}

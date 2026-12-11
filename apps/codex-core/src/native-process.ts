import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { unlink, readFile, readdir, writeFile } from "node:fs/promises";
import { connect, createServer, type Socket } from "node:net";
import { chmod } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";
import { openCodexNativeSocket } from "@opencraft/account-pool-host";
import type { CodexAccountService } from "@opencraft/account-pool-host";

/** A real socket outside PrivateTmp; native may publish an alias into its own /tmp. */
export async function nativeSocketRelay(endpoint: string, target: string) {
  await removeStaleSocket(endpoint);
  const connections = new Set<Socket>();
  const server = createServer(client => {
    const upstream = connect(target);
    connections.add(client); connections.add(upstream);
    for (const socket of [client, upstream]) {
      socket.on("close", () => { connections.delete(socket); client.destroy(); upstream.destroy(); });
      socket.on("error", () => { client.destroy(); upstream.destroy(); });
    }
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(endpoint, () => { server.off("error", reject); resolve(); }); });
  try { await chmod(endpoint, 0o600); }
  catch (reason) { server.close(); await unlink(endpoint).catch(() => {}); throw reason; }
  return { async close() {
    for (const socket of connections) socket.destroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await unlink(endpoint).catch(() => {});
  } };
}

export async function removeStaleSocket(path: string): Promise<void> {
  // A loopback WebSocket listener has no file; a stale port is refused by the native listener itself.
  if (path.startsWith("ws://")) return;
  await new Promise<void>((resolve, reject) => {
    const socket = connect(path);
    socket.setTimeout(1_000);
    socket.once("connect", () => { socket.destroy(); reject(new Error(`Socket already has a listener: ${path}`)); });
    socket.once("timeout", () => { socket.destroy(); reject(new Error(`Socket probe timed out: ${path}`)); });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED") resolve();
      else reject(error);
    });
  });
  await unlink(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
}

export async function nativeReady(path: string, child: ChildProcessWithoutNullStreams,
  auth: ReturnType<CodexAccountService["launch"]>["auth"]): Promise<WebSocket> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("Codex AppServer exited during startup");
    try {
      return await new Promise<WebSocket>((resolve, reject) => {
        const socket = openCodexNativeSocket(path, { handshakeTimeout: 500 });
        const timer = setTimeout(() => { socket.terminate(); reject(new Error("Native initialize timed out")); }, 1_000);
        socket.on("error", error => { clearTimeout(timer); reject(error); });
        socket.on("close", () => { clearTimeout(timer); reject(new Error("Native connection closed during initialize")); });
        socket.on("open", () => socket.send(JSON.stringify({ id: 1, method: "initialize",
          params: { clientInfo: { name: "opencraft-core-health", version: "1" }, capabilities: { experimentalApi: true } } })));
        socket.on("message", data => {
          try {
            const value = JSON.parse(String(data));
            if (value.method === "account/chatgptAuthTokens/refresh" && value.id !== undefined) {
              const { type: _type, ...result } = auth;
              socket.send(JSON.stringify({ id: value.id, result }));
              return;
            }
            if (value.id !== 1 && value.id !== 2) return;
            if (value.error) { clearTimeout(timer); socket.terminate(); reject(new Error("Native authentication initialization rejected")); }
            else if (value.id === 1) {
              socket.send(JSON.stringify({ method: "initialized" }));
              socket.send(JSON.stringify({ id: 2, method: "account/login/start", params: auth }));
              return;
            } else { clearTimeout(timer); resolve(socket); }
          } catch (error) { clearTimeout(timer); socket.terminate(); reject(error); }
        });
      });
    } catch { await delay(50); }
  }
  throw new Error("Codex AppServer Unix listener did not become ready");
}


/** Raise inherited immunity parent-first, including a CLI launcher's native child.
 * Never lower a tool that the external guard has already assigned score 0.
 */
export async function makeNativeFamilyKillable(rootPid: number): Promise<void> {
  const pending = [rootPid], seen = new Set<number>();
  while (pending.length) {
    const pid = pending.pop()!;
    if (seen.has(pid) || pid === process.pid) continue;
    seen.add(pid);
    try {
      if ((await readFile(`/proc/${pid}/oom_score_adj`, "utf8")).trim() === "-1000") await writeFile(`/proc/${pid}/oom_score_adj`, "-999");
      // Future children inherit the new score; include earlier children forked
      // on every worker thread, including the npm launcher's native process.
      for (const task of await readdir(`/proc/${pid}/task`)) {
        try {
          for (const child of (await readFile(`/proc/${pid}/task/${task}/children`, "utf8")).trim().split(/\s+/u).filter(Boolean)) pending.push(Number(child));
        } catch (error) { if (!["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; }
      }
    } catch (error) { if (!["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; }
  }
}

/** A bounded read/initialization request on the existing authenticated owner lane. */
export function nativeOwnerRequest(socket: WebSocket, method: string, params: unknown, timeoutMs: number | null = 10_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = "sandbox-owner:" + randomUUID();
    const cleanup = () => { clearTimeout(timer); socket.off("message", message); socket.off("close", unavailable); socket.off("error", unavailable); };
    const unavailable = () => { cleanup(); reject(new Error("Native execution environment unavailable")); };
    const message = (frame: WebSocket.RawData) => {
      let value: { id?: unknown; error?: unknown; result?: unknown };
      try { value = JSON.parse(String(frame)); } catch { unavailable(); return; }
      if (value.id !== id) return;
      cleanup(); value.error ? reject(new Error("Native execution environment rejected")) : resolve(value.result);
    };
    const timer = timeoutMs === null ? undefined : setTimeout(unavailable, timeoutMs);
    socket.on("message", message); socket.once("close", unavailable); socket.once("error", unavailable);
    if (socket.readyState !== WebSocket.OPEN) { unavailable(); return; }
    socket.send(JSON.stringify({ id, method, params }), error => { if (error) unavailable(); });
  });
}

/** Keep expensive searches off the Native health, execution, and history-page
 * lanes. Never reconnect a reader after a possibly submitted search loses its
 * connection. The owner cannot prove that Native stopped its scan. */
export function createNativeHistorySearchConnection(endpoint: string) {
  let socket: WebSocket | undefined;
  let initialized: Promise<WebSocket> | undefined;
  let uncertain = false;
  let closed = false;
  return {
    async request(params: Record<string, unknown>) {
      if (closed) throw Error("Native history reader is closed");
      if (uncertain) throw Error("Native history reader unavailable after an unconfirmed result");
      if (socket?.readyState === WebSocket.CLOSING || socket?.readyState === WebSocket.CLOSED) initialized = undefined;
      const opening = initialized ??= (async () => {
        const reader = openCodexNativeSocket(endpoint, { handshakeTimeout: 1_000 });
        socket = reader;
        reader.on("error", () => {});
        try {
          await once(reader, "open");
          await nativeOwnerRequest(reader, "initialize", {
            clientInfo: { name: "opencraft-history-search", version: "1" },
            capabilities: { experimentalApi: true },
          }, 2_000);
          reader.send(JSON.stringify({ method: "initialized" }));
          return reader;
        } catch (error) {
          reader.terminate();
          throw error;
        }
      })();
      let reader: WebSocket;
      try { reader = await opening; }
      catch (error) {
        // No search was sent during initialization, so a retry is safe.
        if (initialized === opening) initialized = undefined;
        throw error;
      }
      try { return await nativeOwnerRequest(reader, "thread/search", params, null); }
      catch (error) {
        if (reader.readyState !== WebSocket.OPEN) uncertain = true;
        throw error;
      }
    },
    close() { closed = true; socket?.terminate(); },
  };
}

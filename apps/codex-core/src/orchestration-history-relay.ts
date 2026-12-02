import WebSocket from "ws";
import { CodexTranscriptHistory } from "@opencraft/native-history-node/codex-transcript-history";
import { pathToFileURL } from "node:url";
import { join, dirname } from "node:path";
import {
  CODEX_HISTORY_MAX_BYTES,
  CodexCoreReadIsolation,
  isIsolatedCoreRead,
} from "@opencraft/account-pool-host/codex-core-read-isolation";
import type { ThreadPublication } from "./thread-publication.js";
import type { NativeEnvironmentLaunch, NativeRequestPolicy } from "./orchestration-callback-lane.js";

const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
// Gateway history/page readers and the Bridge Host each admit four native
// reads and 64 waiters. Bound both cached and native work at their shared sink.
const HISTORY_CONCURRENCY = 3 * 4;
const HISTORY_QUEUE = 3 * 64;
const failure = (id: unknown, large = false) => ({
  id,
  error: {
    code: large ? -32072 : -32073,
    message: large ? "History page exceeds byte budget" : "History reader is busy or unavailable",
    data: {
      code: large ? "HISTORY_RESPONSE_TOO_LARGE" : "HISTORY_READ_UNAVAILABLE",
      retryable: true,
      maxBytes: CODEX_HISTORY_MAX_BYTES,
    },
  },
});

/** History has independent native sockets and admission. Oversized native frames
 * settle their RPC explicitly; they never tear down an execution/callback lane. */
export function createOrchestrationHistoryRelay(
  target: string,
  publication: ThreadPublication,
  options: {
    requestPolicy?: NativeRequestPolicy;
    environment?: NativeEnvironmentLaunch;
    history?: { home: string; directory: string };
  },
) {
  const reads = new CodexCoreReadIsolation(async () => ({ nativeSocket: target }), {
    maxPayload: CODEX_HISTORY_MAX_BYTES,
    concurrency: HISTORY_CONCURRENCY,
    queue: HISTORY_QUEUE,
    timeoutMs: 30_000,
    direct: true,
  });
  const transcript = options.history
    ? new CodexTranscriptHistory(
        options.history.directory,
        () => options.history!.home,
        async (method, params, signal) => {
          const reply = object(JSON.parse(await reads.read({ id: "cache-read", method, params }, signal)));
          if (reply.error) throw Object.assign(new Error(String(object(reply.error).message)), object(reply.error));
          return reply.result;
        },
        typeof __filename === "string"
          ? pathToFileURL(join(dirname(__filename), "transcript-cache-storage-worker.mjs"))
          : undefined,
        target,
        true,
      )
    : undefined;
  const sockets = new Set<WebSocket>();
  const shutdown = new AbortController();
  const socketLifetimes = new WeakMap<WebSocket, AbortController>();
  const waiting = new Set<() => void>();
  const inFlight = new Set<Promise<void>>();
  const sendingBytes = new WeakMap<WebSocket, number>();
  let active = 0;
  function release() {
    active--;
    waiting.values().next().value?.();
  }
  function admit(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    if (active < HISTORY_CONCURRENCY) { active++; return Promise.resolve(true); }
    if (waiting.size >= HISTORY_QUEUE) return Promise.resolve(false);
    return new Promise(resolve => {
      const cleanup = () => { waiting.delete(start); signal.removeEventListener("abort", abort); };
      const start = () => { cleanup(); if (signal.aborted) resolve(false); else { active++; resolve(true); } };
      const abort = () => { cleanup(); resolve(false); };
      waiting.add(start);
      signal.addEventListener("abort", abort, { once: true });
    });
  }
  function serve(m: Record<string, unknown>, life: AbortSignal, publish: (value: unknown, signal: AbortSignal) => Promise<void>) {
    const task = serveRequest(m, life, publish);
    inFlight.add(task);
    return task.finally(() => inFlight.delete(task));
  }
  async function serveRequest(m: Record<string, unknown>, life: AbortSignal, publish: (value: unknown, signal: AbortSignal) => Promise<void>) {
    const signal = AbortSignal.any([life, shutdown.signal, AbortSignal.timeout(30_000)]);
    const deliver = (value: unknown) => publish(value, signal);
    const admitted = await admit(signal);
    try {
      if (!admitted) {
        if (!signal.aborted) await deliver(failure(m.id));
        return;
      }
      const params = object(m.params),
        refs = publication.references(params);
      const unavailable = { id: m.id, error: { code: -32004, message: "Conversation not found or unavailable" } };
      if (refs.some((id) => !publication.allowed(id))) {
        await deliver(unavailable);
        return;
      }
      for (const id of refs) publication.observed(id);
      let prepared = params;
      try {
        if (!options.environment && Object.hasOwn(params, "__opencraftEnvironmentLaunch")) throw Error();
        prepared = (await options.environment?.apply(m.method, prepared)) ?? prepared;
        prepared = (await options.requestPolicy?.(m.method, prepared)) ?? prepared;
      } catch {
        await deliver({
          id: m.id,
          error: { code: -32084, message: "Execution environment unavailable", data: { notSubmitted: true } },
        });
        return;
      }
      signal.throwIfAborted();
      let reply: Record<string, unknown>;
      try {
        reply =
          transcript && !(m.method === "thread/turns/list" && prepared.itemsView === "notLoaded")
            ? { id: m.id, result: await transcript.request(m.method as string, prepared, signal) }
            : object(JSON.parse(await reads.read({ id: m.id, method: m.method as string, params: prepared }, signal)));
      } catch (error) {
        const e = object(error);
        reply = {
          id: m.id,
          error: {
            code: e.code ?? -32073,
            message: error instanceof Error ? error.message : "History unavailable",
            data: e.data,
          },
        };
      }
      if (
        refs.some((id) => !publication.allowed(id)) ||
        publication.references(reply.result).some((id) => !publication.allowed(id))
      ) {
        await deliver(unavailable);
        return;
      }
      if (object(reply.error).code === -32072) {
        await deliver(failure(m.id, true));
        return;
      }
      if (reply.error && options.environment) reply.error = options.environment.redact(reply.error);
      if (reply.result !== undefined) reply.result = publication.project(m.method as string, reply.result);
      await deliver(reply);
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      if (admitted) release();
    }
  }
  return {
    async forward(socket: WebSocket, m: Record<string, unknown>) {
      let controller = socketLifetimes.get(socket);
      if (!controller) {
        controller = new AbortController();
        socketLifetimes.set(socket, controller);
        socket.once("close", () => controller!.abort());
      }
      await serve(m, controller.signal, async (value, signal) => {
        let wire = JSON.stringify(value);
        if (Buffer.byteLength(wire) > CODEX_HISTORY_MAX_BYTES) wire = JSON.stringify(failure(m.id, true));
        if (socket.readyState !== WebSocket.OPEN) return;
        signal.throwIfAborted();
        const bytes = Buffer.byteLength(wire);
        // History owns at most 8 MiB of a shared lane, and never fills more
        // than half its 32 MiB queue. Execution receipts keep their own room.
        while ((sendingBytes.get(socket) ?? 0) + bytes > CODEX_HISTORY_MAX_BYTES
          || socket.bufferedAmount + bytes > 16 * 1024 * 1024) {
          await new Promise<void>((resolve, reject) => {
            const abort = () => { clearTimeout(timer); reject(signal.reason); };
            const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 10);
            signal.addEventListener("abort", abort, { once: true });
            if (signal.aborted) abort();
          });
          signal.throwIfAborted();
          if (socket.readyState !== WebSocket.OPEN) return;
        }
        sendingBytes.set(socket, (sendingBytes.get(socket) ?? 0) + bytes);
        await new Promise<void>((resolve, reject) => {
          const finish = (error?: unknown) => {
            signal.removeEventListener("abort", abort);
            if (error) reject(error); else resolve();
          };
          const abort = () => finish(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
          const sent = (error?: unknown) => {
            sendingBytes.set(socket, Math.max(0, (sendingBytes.get(socket) ?? 0) - bytes));
            finish(error);
          };
          try { socket.send(wire, sent); } catch (error) { sent(error); }
        });
      });
    },
    attach(socket: WebSocket) {
      if (sockets.size >= 32) {
        socket.close(1013);
        return;
      }
      sockets.add(socket);
      const life = new AbortController();
      socket.once("close", () => {
        sockets.delete(socket);
        life.abort();
      });
      socket.on("error", () => socket.terminate());
      let initialized = false,
        busy = false;
      socket.on("message", (raw) => {
        void receive(String(raw));
      });
      async function receive(raw: string) {
        try {
          const m = object(JSON.parse(raw));
          if (m.method === "initialized" && m.id === undefined) return;
          if (typeof m.id !== "string" || m.id.length > 128) {
            socket.close(1008);
            return;
          }
          if (!initialized && m.method === "initialize") {
            initialized = true;
            socket.send(JSON.stringify({ id: m.id, result: {} }));
            return;
          }
          if (!initialized || !isIsolatedCoreRead(m) || busy) {
            socket.close(1008);
            return;
          }
          busy = true;
          try {
            await serve(m, life.signal, deliver);
          } finally {
            busy = false;
          }
        } catch {
          if (!life.signal.aborted) socket.close(1008);
        }
      }
      async function deliver(value: unknown, signal: AbortSignal) {
        if (life.signal.aborted || socket.readyState !== WebSocket.OPEN) return;
        const bytes = Buffer.from(JSON.stringify(value));
        if (bytes.length > CODEX_HISTORY_MAX_BYTES) {
          await deliver(failure(object(value).id, true), signal);
          return;
        }
        // Keep the existing 8MiB Gateway queue below its high-water mark. A
        // matching pong credits each non-final fragment, including slow readers.
        let started = false;
        try {
          for (let offset = 0; offset < bytes.length; offset += 1024 * 1024) {
            life.signal.throwIfAborted();
            const end = Math.min(offset + 1024 * 1024, bytes.length),
              fin = end === bytes.length;
            signal.throwIfAborted();
            const marker = Buffer.from(String(offset));
            await new Promise<void>((resolve, reject) => {
              const cleanup = () => {
                socket.off("pong", pong);
                signal.removeEventListener("abort", abort);
              };
              const pong = (v: Buffer) => {
                if (v.equals(marker)) {
                  cleanup();
                  resolve();
                }
              };
              const abort = () => {
                cleanup();
                reject(signal.reason);
              };
              if (!fin) socket.on("pong", pong);
              signal.addEventListener("abort", abort, { once: true });
              started = true;
              socket.send(bytes.subarray(offset, end), { binary: false, fin }, (error) => {
                if (error) {
                  cleanup();
                  reject(error);
                } else if (fin) {
                  cleanup();
                  resolve();
                } else if (!signal.aborted) socket.ping(marker);
              });
            });
          }
        } catch (error) {
          // An incomplete fragmented message cannot accept another RPC frame.
          if (started) socket.terminate();
          throw error;
        }
      }
    },
    async close() {
      shutdown.abort();
      reads.close();
      for (const socket of sockets) socket.terminate();
      await transcript?.close();
      await Promise.allSettled([...inFlight]);
    },
  };
}

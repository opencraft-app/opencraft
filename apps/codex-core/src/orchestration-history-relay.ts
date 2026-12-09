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

const ACTIVE_HISTORY_READS = 4;
const WAITING_HISTORY_READS = 32;
const HISTORY_QUEUE_WAIT_MS = 5_000;
const HISTORY_READ_TIMEOUT_MS = 30_000;

const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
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
    concurrency: ACTIVE_HISTORY_READS,
    queue: 0,
    timeoutMs: HISTORY_READ_TIMEOUT_MS,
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
  const forwardedLifetimes = new WeakMap<WebSocket, AbortSignal>();
  const shutdown = new AbortController();
  const waiting = new Set<() => void>();
  let active = 0;
  let waitingBytes = 0;

  function admit(message: Record<string, unknown>, signal: AbortSignal): boolean | Promise<boolean> {
    if (signal.aborted) return false;
    if (active < ACTIVE_HISTORY_READS) {
      active++;
      return true;
    }
    if (waiting.size >= WAITING_HISTORY_READS) return false;
    // Queue messages only, within a separate byte cap; no reply may buffer here.
    const bytes = Buffer.byteLength(JSON.stringify(message));
    if (waitingBytes + bytes > CODEX_HISTORY_MAX_BYTES) return false;
    waitingBytes += bytes;
    return new Promise<boolean>(resolve => {
      const deadline = performance.now() + HISTORY_QUEUE_WAIT_MS;
      const timer = setTimeout(() => finish(false), HISTORY_QUEUE_WAIT_MS);
      const cancel = () => finish(false);
      const start = () => finish(!signal.aborted && performance.now() < deadline);
      function finish(admitted: boolean) {
        waiting.delete(start);
        waitingBytes -= bytes;
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        if (admitted) active++;
        resolve(admitted);
      }
      waiting.add(start);
      signal.addEventListener("abort", cancel, { once: true });
    });
  }

  async function serve(m: Record<string, unknown>, life: AbortSignal, deliver: (value: unknown) => Promise<void>) {
    // Admission and the native/cache read share a deadline. Delivery has its own
    // existing socket credit timeout once a reply is ready.
    const deadline = performance.now() + HISTORY_READ_TIMEOUT_MS;
    const signal = AbortSignal.any([life, shutdown.signal, AbortSignal.timeout(HISTORY_READ_TIMEOUT_MS)]);
    const interrupted = () => signal.aborted || performance.now() >= deadline;
    const refuse = async () => {
      if (!life.aborted) await deliver(failure(m.id));
    };
    const admission = admit(m, signal);
    if (!(typeof admission === "boolean" ? admission : await admission)) {
      await refuse();
      return;
    }
    try {
      if (interrupted()) {
        await refuse();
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
        if (interrupted()) {
          await refuse();
          return;
        }
        await deliver({
          id: m.id,
          error: { code: -32084, message: "Execution environment unavailable", data: { notSubmitted: true } },
        });
        return;
      }
      if (interrupted()) {
        await refuse();
        return;
      }
      let reply: Record<string, unknown>;
      try {
        // A header-only request can continue a page from the cache or native.
        // Keep the cursor with the reader that issued it.
        const cursor = prepared.cursor;
        const cacheCursor = typeof cursor === "string" &&
          (cursor.startsWith("transcript:") || cursor.startsWith("transcript-asc:"));
        const nativeHeaders = m.method === "thread/turns/list" && prepared.itemsView === "notLoaded" && !cacheCursor;
        reply =
          transcript && !nativeHeaders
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
      if (interrupted()) {
        await refuse();
        return;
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
    } finally {
      active--;
      // A waiter takes the freed slot synchronously so new arrivals cannot overtake it.
      while (active < ACTIVE_HISTORY_READS && waiting.size > 0) {
        waiting.values().next().value?.();
      }
    }
  }
  return {
    async forward(socket: WebSocket, m: Record<string, unknown>) {
      let life = forwardedLifetimes.get(socket);
      if (!life) {
        const controller = new AbortController();
        life = controller.signal;
        if (socket.readyState !== WebSocket.OPEN) return;
        socket.once("close", () => controller.abort());
        forwardedLifetimes.set(socket, life);
      }
      await serve(m, life, async (value) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        let wire = JSON.stringify(value);
        if (Buffer.byteLength(wire) > CODEX_HISTORY_MAX_BYTES) wire = JSON.stringify(failure(m.id, true));
        await new Promise<void>((resolve, reject) =>
          socket.send(wire, (error) => (error ? reject(error) : resolve())),
        );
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
      async function deliver(value: unknown) {
        if (shutdown.signal.aborted || life.signal.aborted || socket.readyState !== WebSocket.OPEN) return;
        const bytes = Buffer.from(JSON.stringify(value));
        if (bytes.length > CODEX_HISTORY_MAX_BYTES) {
          await deliver(failure(object(value).id, true));
          return;
        }
        const signal = AbortSignal.any([life.signal, AbortSignal.timeout(30_000)]);
        // Keep the existing 8MiB Gateway queue below its high-water mark. A
        // matching pong credits each non-final fragment, including slow readers.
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
      }
    },
    async close() {
      shutdown.abort();
      reads.close();
      for (const socket of sockets) socket.terminate();
      await transcript?.close();
    },
  };
}

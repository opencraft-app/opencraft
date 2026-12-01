import WebSocket from "ws";
import { CODEX_HISTORY_MAX_BYTES, CodexCoreReadIsolation, isIsolatedCoreRead } from "@opencraft/account-pool-host/codex-core-read-isolation";
import type { ThreadPublication } from "./thread-publication.js";
import type { NativeEnvironmentLaunch, NativeRequestPolicy } from "./orchestration-callback-lane.js";

const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const failure = (id: unknown, large = false) => ({ id, error: { code: large ? -32072 : -32073,
  message: large ? "History page exceeds byte budget" : "History reader is busy or unavailable",
  data: { code: large ? "HISTORY_RESPONSE_TOO_LARGE" : "HISTORY_READ_UNAVAILABLE", retryable: true, maxBytes: CODEX_HISTORY_MAX_BYTES } } });

/** History has independent native sockets and admission. Oversized native frames
 * settle their RPC explicitly; they never tear down an execution/callback lane. */
export function createOrchestrationHistoryRelay(target: string, publication: ThreadPublication,
  options: { requestPolicy?: NativeRequestPolicy; environment?: NativeEnvironmentLaunch }) {
  const reads = new CodexCoreReadIsolation(async () => ({ nativeSocket: target }), {
    maxPayload: CODEX_HISTORY_MAX_BYTES, concurrency: 4, queue: 0, timeoutMs: 30_000, direct: true,
  });
  const sockets = new Set<WebSocket>();
  let active = 0;
  return {
    attach(socket: WebSocket) {
      if (sockets.size >= 32) { socket.close(1013); return; }
      sockets.add(socket);
      const life = new AbortController();
      socket.once("close", () => { sockets.delete(socket); life.abort(); });
      socket.on("error", () => socket.terminate());
      let initialized = false, busy = false;
      socket.on("message", raw => { void receive(String(raw)); });
      async function receive(raw: string) {
        try {
          const m = object(JSON.parse(raw));
          if (m.method === "initialized" && m.id === undefined) return;
          if (typeof m.id !== "string" || m.id.length > 128) { socket.close(1008); return; }
          if (!initialized && m.method === "initialize") { initialized = true; socket.send(JSON.stringify({ id: m.id, result: {} })); return; }
          if (!initialized || !isIsolatedCoreRead(m) || busy) { socket.close(1008); return; }
          busy = true;
          let held = false;
          try {
            if (active >= 4) { await deliver(failure(m.id)); return; }
            active++; held = true;
            const params = object(m.params), refs = publication.references(params);
            const unavailable = { id: m.id, error: { code: -32004, message: "Conversation not found or unavailable" } };
            if (refs.some(id => !publication.allowed(id))) { await deliver(unavailable); return; }
            for (const id of refs) publication.observed(id);
            let prepared = params;
            try {
              if (!options.environment && Object.hasOwn(params, "__opencraftEnvironmentLaunch")) throw Error();
              prepared = await options.environment?.apply(m.method, prepared) ?? prepared;
              prepared = await options.requestPolicy?.(m.method, prepared) ?? prepared;
            } catch { await deliver({ id: m.id, error: { code: -32084, message: "Execution environment unavailable", data: { notSubmitted: true } } }); return; }
            life.signal.throwIfAborted();
            const reply = object(JSON.parse(await reads.read({ id: m.id, method: m.method as string, params: prepared }, life.signal)));
            if (refs.some(id => !publication.allowed(id)) || publication.references(reply.result).some(id => !publication.allowed(id))) {
              await deliver(unavailable); return;
            }
            if (object(reply.error).code === -32072) { await deliver(failure(m.id, true)); return; }
            if (reply.error && options.environment) reply.error = options.environment.redact(reply.error);
            if (reply.result !== undefined) reply.result = publication.project(m.method as string, reply.result);
            await deliver(reply);
          } finally { if (held) active--; busy = false; }
        } catch { if (!life.signal.aborted) socket.close(1008); }
      }
      async function deliver(value: unknown) {
        if (life.signal.aborted || socket.readyState !== WebSocket.OPEN) return;
        const bytes = Buffer.from(JSON.stringify(value));
        if (bytes.length > CODEX_HISTORY_MAX_BYTES) { await deliver(failure(object(value).id, true)); return; }
        const signal = AbortSignal.any([life.signal, AbortSignal.timeout(30_000)]);
        // Keep the existing 8MiB Gateway queue below its high-water mark. A
        // matching pong credits each non-final fragment, including slow readers.
        for (let offset = 0; offset < bytes.length; offset += 1024 * 1024) {
          life.signal.throwIfAborted();
          const end = Math.min(offset + 1024 * 1024, bytes.length), fin = end === bytes.length;
          signal.throwIfAborted();
          const marker = Buffer.from(String(offset));
          await new Promise<void>((resolve, reject) => {
            const cleanup = () => { socket.off("pong", pong); signal.removeEventListener("abort", abort); };
            const pong = (v: Buffer) => { if (v.equals(marker)) { cleanup(); resolve(); } };
            const abort = () => { cleanup(); reject(signal.reason); };
            if (!fin) socket.on("pong", pong);
            signal.addEventListener("abort", abort, { once: true });
            socket.send(bytes.subarray(offset, end), { binary: false, fin }, error => {
              if (error) { cleanup(); reject(error); }
              else if (fin) { cleanup(); resolve(); }
              else if (!signal.aborted) socket.ping(marker);
            });
          });
        }
      }
    },
    close() { reads.close(); for (const socket of sockets) socket.terminate(); },
  };
}

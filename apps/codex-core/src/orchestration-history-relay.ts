import { randomBytes } from "node:crypto";
import { once } from "node:events";
import WebSocket, { type RawData } from "ws";
import {
  CODEX_HISTORY_CONCURRENCY,
  CODEX_HISTORY_MAX_BYTES,
  CODEX_HISTORY_TIMEOUT_MS,
  CodexCoreReadIsolation,
  codexHistoryReadError,
  isIsolatedCoreRead,
} from "@opencraft/account-pool-host/codex-core-read-isolation";
import type { NativeEnvironmentLaunch, NativeRequestPolicy } from "./orchestration-callback-lane.js";
import type { ThreadPublication } from "./thread-publication.js";

// Gateway's byte relay has an 8 MiB per-connection output queue. A pong proves
// the reader has consumed the preceding fragment, even if the gateway is slow.
const FRAGMENT_BYTES = 1024 * 1024;

async function sendHistoryReply(socket: WebSocket, payload: Buffer, signal: AbortSignal) {
  for (let offset = 0; offset < payload.length; offset += FRAGMENT_BYTES) {
    signal.throwIfAborted();
    const end = Math.min(offset + FRAGMENT_BYTES, payload.length);
    const fin = end === payload.length;
    await new Promise<void>((resolve, reject) =>
      socket.send(payload.subarray(offset, end), { fin, binary: false }, (error) =>
        error ? reject(error) : resolve(),
      ),
    );
    if (fin) return;
    const marker = randomBytes(8);
    const pongs = once(socket, "pong", { signal });
    socket.ping(marker);
    const [pong] = await pongs;
    if (!marker.equals(pong)) throw new Error("Unexpected history relay pong");
  }
}

/** The private history upgrade shares publication with callback lanes and has
 * its own native pool. Hold capacity through downstream delivery so a stalled
 * reader cannot leave arbitrarily many large responses queued at the Brain. */
export function createOrchestrationHistoryRelay(
  target: string,
  publication: ThreadPublication,
  options: { environment?: NativeEnvironmentLaunch; requestPolicy?: NativeRequestPolicy },
) {
  const reads = new CodexCoreReadIsolation(async () => ({ nativeSocket: target }), {
    maxPayload: CODEX_HISTORY_MAX_BYTES,
    concurrency: CODEX_HISTORY_CONCURRENCY,
    queue: 0,
    timeoutMs: CODEX_HISTORY_TIMEOUT_MS,
    direct: true,
  });
  const sockets = new Set<WebSocket>();
  let active = 0;

  return {
    attach(socket: WebSocket) {
      // Idle downstream clients carry no native connection or large reply.
      if (sockets.size >= 32) {
        socket.close(1013, "History relay capacity exhausted");
        return;
      }
      sockets.add(socket);
      const lifetime = new AbortController();
      socket.once("close", () => {
        sockets.delete(socket);
        lifetime.abort();
      });
      socket.on("error", () => socket.terminate());
      let initialized = false;
      let busy = false;
      socket.on("message", (raw) => {
        void receive(raw);
      });

      async function receive(raw: RawData) {
        try {
          const message = JSON.parse(String(raw));
          const { id, method, params } = message;
          if (method === "initialized" && id === undefined) return;
          if (typeof id !== "string" || id.length > 128) {
            socket.close(1008, "Expected a private history request ID");
            return;
          }
          if (method === "initialize" && !initialized) {
            initialized = true;
            socket.send(JSON.stringify({ id, result: {} }));
            return;
          }
          if (!initialized || !isIsolatedCoreRead(message) || busy) {
            socket.close(1008, "Expected one history read");
            return;
          }
          busy = true;
          try {
            if (active >= CODEX_HISTORY_CONCURRENCY) {
              await deliver({ id, error: codexHistoryReadError() });
              return;
            }
            active++;
            try {
              await deliver(await read(id, method, params));
            } finally {
              active--;
            }
          } finally {
            busy = false;
          }
        } catch {
          socket.terminate();
        }
      }

      async function read(id: string, method: string, input: unknown): Promise<Record<string, unknown>> {
        const params =
          input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
        const references = publication.references(params);
        const unavailable = { id, error: { code: -32004, message: "Conversation not found or unavailable" } };
        if (references.some((threadId) => !publication.allowed(threadId))) return unavailable;
        for (const threadId of references) publication.observed(threadId);
        let prepared: Record<string, unknown>;
        try {
          if (!options.environment && Object.hasOwn(params, "__opencraftEnvironmentLaunch"))
            throw Error("Execution environment unavailable");
          prepared = (await options.environment?.apply(method, params)) ?? params;
          prepared = (await options.requestPolicy?.(method, prepared)) ?? prepared;
        } catch {
          return {
            id,
            error: { code: -32084, message: "Execution environment unavailable", data: { notSubmitted: true } },
          };
        }
        if (lifetime.signal.aborted) return { id, error: codexHistoryReadError() };
        const { result, error } = await reads.readReply({ id, method, params: prepared });
        if ([...references, ...publication.references(result)].some((threadId) => !publication.allowed(threadId)))
          return unavailable;
        return error === undefined
          ? { id, result }
          : { id, error: options.environment ? options.environment.redact(error) : error };
      }

      async function deliver(reply: Record<string, unknown>) {
        if (lifetime.signal.aborted) return;
        const frame = JSON.stringify(reply);
        const payload = Buffer.from(
          Buffer.byteLength(frame) <= CODEX_HISTORY_MAX_BYTES
            ? frame
            : JSON.stringify({ id: reply.id, error: codexHistoryReadError(true) }),
        );
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(CODEX_HISTORY_TIMEOUT_MS)]);
        const stop = () => socket.terminate();
        signal.addEventListener("abort", stop, { once: true });
        try {
          await sendHistoryReply(socket, payload, signal);
        } finally {
          signal.removeEventListener("abort", stop);
        }
      }
    },
    close() {
      reads.close();
      for (const socket of sockets) socket.terminate();
    },
  };
}

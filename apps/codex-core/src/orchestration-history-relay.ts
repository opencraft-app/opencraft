import { randomBytes } from "node:crypto";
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

function waitForPong(socket: WebSocket, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const marker = randomBytes(8);
    const cleanup = () => {
      socket.off("pong", acknowledge);
      signal.removeEventListener("abort", abort);
    };
    const acknowledge = (received: Buffer) => {
      if (!marker.equals(received)) return;
      cleanup();
      resolve();
    };
    const abort = () => {
      cleanup();
      reject(signal.reason);
    };
    socket.on("pong", acknowledge);
    signal.addEventListener("abort", abort, { once: true });
    socket.ping(marker);
  });
}

async function sendHistoryReply(socket: WebSocket, parts: readonly Buffer[], signal: AbortSignal) {
  for (const [index, payload] of parts.entries()) {
    for (let offset = 0; offset < payload.length; offset += FRAGMENT_BYTES) {
      signal.throwIfAborted();
      const end = Math.min(offset + FRAGMENT_BYTES, payload.length);
      const fin = index === parts.length - 1 && end === payload.length;
      await new Promise<void>((resolve, reject) =>
        socket.send(payload.subarray(offset, end), { fin, binary: false }, (error) =>
          error ? reject(error) : resolve(),
        ),
      );
      if (!fin) await waitForPong(socket, signal);
    }
  }
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value));

/** The private history upgrade shares publication with callback lanes and has
 * its own native pool. Hold capacity through downstream delivery so a stalled
 * reader cannot leave arbitrarily many large responses queued at the Brain. */
export function createOrchestrationHistoryRelay(
  target: string,
  publication: ThreadPublication,
  options: {
    environment?: NativeEnvironmentLaunch;
    requestPolicy?: NativeRequestPolicy;
    historyDeliveryTimeoutMs?: number;
  },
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
              await deliver([json({ id, error: codexHistoryReadError() })]);
              return;
            }
            active++;
            const release = () => {
              lifetime.signal.removeEventListener("abort", release);
              if (!held) return;
              held = false;
              active--;
            };
            let held = true;
            lifetime.signal.addEventListener("abort", release, { once: true });
            try {
              await deliver(await read(id, method, params));
            } finally {
              release();
            }
          } finally {
            busy = false;
          }
        } catch {
          socket.terminate();
        }
      }

      async function read(id: string, method: string, input: unknown): Promise<readonly Buffer[]> {
        const params =
          input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
        const references = publication.references(params);
        const unavailable = [json({ id, error: { code: -32004, message: "Conversation not found or unavailable" } })];
        if (references.some((threadId) => !publication.allowed(threadId))) return unavailable;
        for (const threadId of references) publication.observed(threadId);
        let prepared: Record<string, unknown>;
        try {
          if (!options.environment && Object.hasOwn(params, "__opencraftEnvironmentLaunch"))
            throw Error("Execution environment unavailable");
          prepared = (await options.environment?.apply(method, params)) ?? params;
          prepared = (await options.requestPolicy?.(method, prepared)) ?? prepared;
        } catch {
          return [
            json({
              id,
              error: { code: -32084, message: "Execution environment unavailable", data: { notSubmitted: true } },
            }),
          ];
        }
        lifetime.signal.throwIfAborted();
        const reply = await reads.readReply({ id, method, params: prepared }, lifetime.signal);
        if (references.some((threadId) => !publication.allowed(threadId))) return unavailable;
        if (!("bytes" in reply)) return [json({ id, error: reply })];
        if (reply.references.some((threadId) => !publication.allowed(threadId))) return unavailable;
        if (reply.error && options.environment) {
          // Native error diagnostics may carry launch secrets. Redact bounded
          // errors and replace an exceptional large diagnostic before decoding.
          const [start, end] = reply.error;
          const error =
            end - start <= 64 * 1024
              ? options.environment.redact(JSON.parse(reply.bytes.toString("utf8", start, end)))
              : codexHistoryReadError();
          return [json({ id, error })];
        }
        const [start, end] = reply.idSpan;
        const callerId = json(id);
        if (reply.bytes.length - (end - start) + callerId.length > CODEX_HISTORY_MAX_BYTES)
          return [json({ id, error: codexHistoryReadError(true) })];
        // Only the correlation ID changes. UTF-8, number lexemes and whitespace
        // in the native reply travel as views over the receive buffer.
        if (callerId.length === end - start) {
          callerId.copy(reply.bytes, start);
          return [reply.bytes];
        }
        return [reply.bytes.subarray(0, start), callerId, reply.bytes.subarray(end)];
      }

      async function deliver(payload: readonly Buffer[]) {
        if (lifetime.signal.aborted) return;
        const signal = AbortSignal.any([
          lifetime.signal,
          AbortSignal.timeout(options.historyDeliveryTimeoutMs ?? CODEX_HISTORY_TIMEOUT_MS),
        ]);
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

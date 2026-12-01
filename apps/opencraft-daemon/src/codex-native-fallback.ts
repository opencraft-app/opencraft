import { setImmediate as yieldToIo } from "node:timers/promises";
import {
  CODEX_HISTORY_CONCURRENCY,
  codexHistoryReadError,
  isIsolatedCoreRead,
} from "@opencraft/account-pool-host/codex-core-read-isolation";
import { LOGICAL_CLIENT_FIELD } from "@opencraft/app-host-protocol";
import type {
  DuplexTransport,
  TransportStatus,
  TransportSubmissionContext,
} from "@opencraft/appserver-client/transport";
import { OPENCRAFT_DESKTOP_EXTENSION } from "@opencraft/appserver-protocol/desktop";
import {
  OPENCRAFT_FIRST_TURN_DURABILITY_CAPABILITY,
  OPENCRAFT_THREAD_START_DURABILITY_EXTENSION,
} from "@opencraft/appserver-protocol";
import type { CodexNativeRequests } from "./codex-host-services.js";

const LARGE_HISTORY_DELIVERY_CHARS = 16 * 1024 * 1024;

type Value = Record<string, unknown>;
const object = (value: unknown): Value =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Value) : {};

/** What the fallback needs from its native connection. */
export interface CodexNativeFallbackPort extends CodexNativeRequests {
  initializeResult(): Promise<unknown>;
  subscribeNotification(listener: (method: string, params: Value) => void): () => void;
}

/**
 * Requests for a Thread the bridge could not adopt (archived, or never started
 * natively): reads, and metadata changes native Codex makes alone since no
 * Host runs that Thread. Nothing here executes.
 */
export const CODEX_FALLBACK_THREAD_READS = Object.freeze([
  "thread/read",
  "thread/turns/list",
  "thread/items/list",
  "thread/name/set",
  "thread/archive",
  "thread/unarchive",
  "thread/delete",
]);
export const CODEX_FALLBACK_THREAD_NOTIFICATIONS = Object.freeze([
  "thread/name/updated",
  "thread/archived",
  "thread/unarchived",
  "thread/deleted",
]);
/** Thread-independent native methods answered for every client; everything else is refused. */
export const CODEX_FALLBACK_NATIVE_METHODS = Object.freeze([
  "thread/list",
  "thread/loaded/list",
  "thread/search",
  "thread/searchOccurrences",
  "config/read",
  "configRequirements/read",
  "skills/list",
  "experimentalFeature/list",
  "collaborationMode/list",
  "fs/readDirectory",
  "fs/getMetadata",
  "fs/readFile",
]);

/**
 * The bottom of the local Codex Host when every Thread runs through the
 * provider bridge: native Codex's own initialize, the Thread catalog, reads of
 * Threads not yet moved to the bridge, and a fixed set of Thread-independent
 * native reads. It never executes anything and owns no state; a request it
 * cannot answer is refused rather than sent anywhere else.
 */
export class CodexNativeFallback implements DuplexTransport {
  private readonly listeners = new Set<(frame: string) => void>();
  private readonly statusListeners = new Set<(status: TransportStatus) => void>();
  private readonly clients = new Map<string, AbortController>();
  private current: TransportStatus = { state: "idle" };
  private unsubscribe?: () => void;
  private largeHistoryDelivery = Promise.resolve();
  private pendingLargeDeliveries = 0;

  constructor(
    private readonly native: CodexNativeFallbackPort,
    private readonly history: { request(method: string, params: Value, signal?: AbortSignal): Promise<unknown> } = native,
  ) {}

  get status(): TransportStatus {
    return this.current;
  }
  private publish(status: TransportStatus): void {
    this.current = status;
    for (const listener of this.statusListeners) listener(status);
  }
  subscribeStatus(listener: (status: TransportStatus) => void) {
    this.statusListeners.add(listener);
    listener(this.current);
    return () => void this.statusListeners.delete(listener);
  }
  subscribeMessage(listener: (frame: string) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  async connect(): Promise<void> {
    if (this.current.state === "open") return;
    this.publish({ state: "connecting" });
    try {
      await this.native.initializeResult();
    } catch (error) {
      this.publish({ state: "failed", reason: error instanceof Error ? error.message : "Codex unavailable" });
      throw error;
    }
    // Thread-independent native notifications (rate limits, account, config) reach every client.
    this.unsubscribe ??= this.native.subscribeNotification((method, params) => {
      // Of Thread notifications only the catalog changes this connection made itself (see CODEX_FALLBACK_THREAD_READS).
      if (params.threadId !== undefined && !CODEX_FALLBACK_THREAD_NOTIFICATIONS.includes(method)) return;
      // Threads this connection starts are Host-private (title inference), never conversations.
      if (params.thread !== undefined) return;
      for (const client of this.clients.keys()) this.emit({ method, params }, client);
    });
    this.publish({ state: "open" });
  }
  private emit(frame: Value, client?: string): void {
    const value = JSON.stringify({ jsonrpc: "2.0", ...frame, ...(client ? { [LOGICAL_CLIENT_FIELD]: client } : {}) });
    this.publishFrame(value);
  }
  private publishFrame(frame: string): void {
    for (const listener of this.listeners) listener(frame);
  }
  private async emitHistory(id: unknown, result: unknown, client: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    const frame = JSON.stringify({ jsonrpc: "2.0", id, result, [LOGICAL_CLIENT_FIELD]: client });
    if (frame.length < LARGE_HISTORY_DELIVERY_CHARS) {
      this.publishFrame(frame);
      return;
    }
    // Downstream Host projections are synchronous. Deliver one large history
    // response per I/O turn so concurrent completions do not starve control traffic.
    if (this.pendingLargeDeliveries >= CODEX_HISTORY_CONCURRENCY) {
      this.emit({ id, error: codexHistoryReadError() }, client);
      return;
    }
    this.pendingLargeDeliveries++;
    const delivery = this.largeHistoryDelivery.then(async () => {
      await yieldToIo();
      if (!signal.aborted) this.publishFrame(frame);
    }).finally(() => { this.pendingLargeDeliveries--; });
    this.largeHistoryDelivery = delivery.catch(() => {});
    await delivery;
  }
  send(frame: string, signal?: AbortSignal): Promise<void> {
    return this.sendWithContext(frame, { sender: null }, signal);
  }
  async sendWithContext(raw: string, context: TransportSubmissionContext, signal?: AbortSignal): Promise<void> {
    const frame = object(JSON.parse(raw)),
      method = typeof frame.method === "string" ? frame.method : "";
    const client =
      typeof frame[LOGICAL_CLIENT_FIELD] === "string" ? (frame[LOGICAL_CLIENT_FIELD] as string) : undefined;
    if (method === "runtime/client/disconnect") {
      if (client) {
        this.clients.get(client)?.abort();
        this.clients.delete(client);
      }
      return;
    }
    if (frame.id === undefined) return;
    const reply = (body: Value) => this.emit({ id: frame.id, ...body }, client);
    try {
      if (method === "initialize") {
        if (client && !this.clients.has(client)) this.clients.set(client, new AbortController());
        return reply({ result: projectNativeInitialize(await this.native.initializeResult()) });
      }
      const clientLifetime = client ? this.clients.get(client) : undefined;
      if (!client || !clientLifetime)
        return reply({ error: { code: -32600, message: "Client is not initialized" } });
      const params = object(frame.params);
      const readSignal = signal ? AbortSignal.any([clientLifetime.signal, signal]) : clientLifetime.signal;
      // Nothing of a Thread is watched or held here.
      if (method === "thread/unsubscribe") return reply({ result: {} });
      if (method === "thread/history/cancel") return reply({ result: { cancelled: false } });
      if (CODEX_FALLBACK_THREAD_READS.includes(method) || CODEX_FALLBACK_NATIVE_METHODS.includes(method)) {
        if (method === "thread/archive" || method === "thread/unarchive") {
          const assertWrite = await context.resourceOwner?.authorizeWrite?.();
          if (assertWrite) assertWrite();
          else context.resourceOwner?.assertCurrent();
        }
        if (method === "thread/read" && params.initialTurnsPage && typeof params.initialTurnsPage === "object" && !Array.isArray(params.initialTurnsPage)) {
          const {
            initialTurnsPage: rawPage,
            watch: _watch,
            historyCheckpoint: _checkpoint,
            openArchivedHistory: _archived,
            ...readParams
          } = params;
          const page = object(rawPage);
          const result = object(await this.history.request("thread/read", { ...readParams, includeTurns: false }, readSignal));
          const itemsView = page.itemsView === "presentation" ? "full" : page.itemsView;
          const initialTurnsPage = await this.history.request("thread/turns/list", {
            threadId: readParams.threadId,
            ...(page.limit !== undefined ? { limit: page.limit } : {}),
            ...(page.sortDirection !== undefined ? { sortDirection: page.sortDirection } : {}),
            ...(itemsView !== undefined ? { itemsView } : {}),
          }, readSignal);
          return await this.emitHistory(frame.id, { ...result, initialTurnsPage }, client, readSignal);
        }
        if (method === "thread/turns/list" && params.detailItemId !== undefined) {
          throw Object.assign(new Error("Item details are unavailable for legacy history"), { code: -32601 });
        }
        if (isIsolatedCoreRead({ id: frame.id, method })) {
          const forwarded =
            method === "thread/turns/list" && params.itemsView === "presentation"
              ? { ...params, itemsView: "full" }
              : params;
          const result = await this.history.request(method, forwarded, readSignal);
          return await this.emitHistory(frame.id, result ?? null, client, readSignal);
        }
        return reply({ result: (await this.native.request(method, params)) ?? null });
      }
      return reply({
        error: {
          code: -32601,
          message:
            typeof params.threadId === "string"
              ? "This conversation is not available for that operation"
              : `Method unavailable: ${method}`,
        },
      });
    } catch (cause) {
      const error = cause as Error & { code?: unknown; data?: unknown };
      reply({
        error: {
          code: typeof error.code === "number" ? error.code : -32000,
          message: error.message || "Codex request failed",
          ...(error.data !== undefined ? { data: error.data } : {}),
        },
      });
    }
  }
  async close(): Promise<void> {
    this.unsubscribe?.();
    for (const lifetime of this.clients.values()) lifetime.abort();
    this.clients.clear();
    this.publish({ state: "closed" });
  }
}

/**
 * Native Codex's initialize as this Host's base: native capabilities stay,
 * extensions native may claim for stores this machine owns are removed. Each
 * layer above (bridge, Host services) adds the extensions it serves.
 */
export function projectNativeInitialize(value: unknown): Value {
  const result = object(value),
    capabilities = object(result.capabilities);
  const extensions = { ...object(capabilities.extensions) };
  delete extensions[OPENCRAFT_DESKTOP_EXTENSION];
  extensions["opencraft/read-history"] = { version: 1, initialTurnsPage: false };
  // Native Codex persists a new Thread at its first turn; the bridge adds itself as an engine provider.
  extensions[OPENCRAFT_THREAD_START_DURABILITY_EXTENSION] = OPENCRAFT_FIRST_TURN_DURABILITY_CAPABILITY;
  extensions["opencraft/thread-orchestration-view"] = { version: 1 };
  extensions["opencraft/execution-engines"] = { version: 1, defaultEngine: "codex", providers: [] };
  return { ...result, capabilities: { ...capabilities, extensions } };
}

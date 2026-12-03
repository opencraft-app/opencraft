import type { DatabaseSync } from "node:sqlite";
import type { MessageSender } from "@opencraft/appserver-protocol";
import type { ThreadMetadataContext, ThreadMetadataExtension, TransportSubmissionContext } from "@opencraft/appserver-client";
import { snapshotExecutionSubmission } from "./execution-lease-store.js";
import { OpenCraftMessageSenders } from "./opencraft-message-senders.js";
import { projectThreadMessageResult, projectThreadMessageNotification } from "./thread-message-projection.js";

export type IdentityRecord = Record<string, unknown>;
export const identityRecord = (value: unknown): IdentityRecord => value && typeof value === "object" && !Array.isArray(value) ? value as IdentityRecord : {};
const string = (value: unknown): string => typeof value === "string" ? value : "";
export type ThreadMetadataFactory = (database: DatabaseSync, context: ThreadMetadataContext) => ThreadMetadataExtension;

export function assertSubmissionIdentity(context: TransportSubmissionContext): void {
  const submission = snapshotExecutionSubmission(context);
  try { context.resourceOwner?.assertCurrent(); }
  catch { throw new Error("App resource authority revoked"); }
  // Legacy connections may have only the installation's signed employee
  // context. A Human admission is independent of this display projection.
  if (!submission.human && context.sender) {
    if (!Number.isFinite(context.validUntil) || context.validUntil! <= Date.now())
      throw Error("Employee identity expired; reconnect before sending");
    if (!currentSender(context)) throw Error("Invalid verified sender");
  }
}

function currentSender(context: TransportSubmissionContext): MessageSender | null {
  const sender = context.sender;
  return sender?.kind === "employee" && /^[A-Za-z0-9._-]{1,128}$/u.test(sender.loginName)
    && Number.isFinite(context.validUntil) && context.validUntil! > Date.now() ? sender : null;
}

/** Host-owned verified sender metadata never enters model input. */
export class ThreadIdentity {
  readonly senders: OpenCraftMessageSenders;
  readonly metadata: ThreadMetadataExtension | null;
  constructor(database: DatabaseSync, port: {
    createMetadata?: ThreadMetadataFactory;
    readMessageIds: ThreadMetadataContext["readMessageIds"];
    notify: ThreadMetadataContext["notify"];
    /** The database file, for providers that keep their storage in a Worker. */
    databasePath?: string;
  }) {
    this.senders = new OpenCraftMessageSenders(database);
    this.metadata = port.createMetadata?.(database, {
      getSender: (threadId, messageId) => this.senders.get(threadId, messageId),
      hasSenders: threadId => this.senders.hasEmployees(threadId),
      isInheritedMessage: (threadId, messageId) => this.senders.isInherited(threadId, messageId),
      readMessageIds: port.readMessageIds, notify: port.notify,
      ...(port.databasePath ? { databasePath: port.databasePath } : {}),
    }) ?? null;
  }
  recordSubmission(params: IdentityRecord, context: TransportSubmissionContext): void {
    assertSubmissionIdentity(context);
    const threadId = string(params.threadId), messageId = string(params.clientUserMessageId);
    const sender = currentSender(context);
    if (!messageId && !sender) return;
    this.senders.record(threadId, messageId, sender);
  }
  observeResult(method: string, params: IdentityRecord, result: unknown, sender?: MessageSender | null, creator?: TransportSubmissionContext["threadCreator"]): void {
    if (method === "thread/fork" && params.excludeTurns !== true) {
      this.senders.cloneThread(string(params.threadId), string(identityRecord(identityRecord(result).thread).id));
    }
    this.metadata?.observeResult(method, params, result, sender, creator);
    if (method === "thread/list") {
      const data = identityRecord(result).data;
      if (Array.isArray(data)) this.metadata?.observeCatalog?.(data.map(row => string(identityRecord(row).id)).filter(Boolean));
    }
  }
  observeNotification(message: IdentityRecord): void { this.metadata?.observeNotification(message); }
  private project = (threadId: string, messageId: string, value: IdentityRecord): IdentityRecord => {
    const { sender: _untrusted, ...rest } = value;
    return { ...rest, sender: this.senders.get(threadId, messageId) };
  };
  projectResult(method: string, params: IdentityRecord, result: unknown): unknown {
    return projectThreadMessageResult(this.project, method, params, result, { trustedSubmissionSender: true });
  }
  projectNotification(message: IdentityRecord): IdentityRecord { return projectThreadMessageNotification(this.project, message); }
  /** Resolves once the metadata provider drained; close the database afterwards. */
  async close(): Promise<void> { await this.metadata?.close(); }
}

/** Read visible message summaries, never tool bodies, to establish participation. */
export async function readThreadMessageIds(request: (method: string, params: IdentityRecord, signal?: AbortSignal) => Promise<unknown>,
  threadId: string, turnId?: string, signal?: AbortSignal): Promise<readonly string[]> {
  const ids: string[] = [], cursors = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 1000; page++) {
    if (signal?.aborted) throw new Error("Participant history read cancelled");
    const value = identityRecord(await request("thread/turns/list", {
      threadId, ...(cursor ? { cursor } : {}), limit: 100, itemsView: "summary", sortDirection: turnId ? "desc" : "asc",
    }, signal));
    if (!Array.isArray(value.data)) throw new Error("Invalid metadata history page");
    for (const entry of value.data) {
      const turn = identityRecord(entry);
      if (typeof turn.id !== "string" || !Array.isArray(turn.items) || turn.itemsView === "notLoaded") throw new Error("Invalid metadata Turn summary");
      if (turnId && turn.id !== turnId) continue;
      for (const value of turn.items) {
        const item = identityRecord(value);
        if (["userMessage", "UserMessage", "steeringUserMessage"].includes(string(item.type))) {
          const id = string(item.clientId) || string(item.client_id) || string(item.clientUserMessageId);
          if (id) ids.push(id);
        }
      }
      if (turnId) return ids;
    }
    if (value.nextCursor == null) return ids;
    if (typeof value.nextCursor !== "string" || !value.nextCursor || cursors.has(value.nextCursor)) throw new Error("Invalid metadata history cursor");
    cursor = value.nextCursor; cursors.add(cursor);
  }
  throw new Error("Metadata history exceeds reconciliation limit");
}

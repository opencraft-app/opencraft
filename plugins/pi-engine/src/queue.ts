import { defineDoc } from "@earendil-works/pi-durable";

type Value = Record<string, any>;
/** Pending message custody, in the native conversation DB; submissions own execution receipts. */
export type PiQueuedInput = {
  id: string;
  clientId: string;
  executionAdmission?: string;
  /** Private native queue custody; never included in queue/history projections. */
  executionCliCredential?: string;
  /** Non-secret native input disposition, not a reusable Proxy admission. */
  releaseSmoke?: true;
  input: Value[];
  content: Value[];
  additionalContext: Value | null;
  createdAtMs: number;
  state: "queued" | "dispatching";
}
export type PiQueueState = { items: PiQueuedInput[]; paused: boolean; pauseReason?: "user-stopped" | "delivery-failed" | "model-restricted" };
export const PiQueueDoc = defineDoc<PiQueueState>({
  kind: "opencraft.queue", version: 1, scope: "conversation", history: "latest", fork: "initial",
  initial: () => ({ items: [], paused: false }),
});
export const queueProjection = (item: PiQueuedInput, paused = false, reason = "user-stopped") => ({
  id: item.id, input: item.input, clientUserMessageId: item.clientId, createdAt: item.createdAtMs,
  pausedReason: paused ? reason : null,
  ...(item.executionAdmission ? {__opencraftExecutionAdmission:item.executionAdmission} : {}),
});

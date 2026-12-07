import { randomUUID } from "node:crypto";
import type { QueueDiscardOrigin } from "@opencraft/appserver-protocol";

/** The authenticated Gateway-to-Host lane is the only wire source of this metadata. */
export function parseQueueDiscardOrigin(raw: unknown, fallbackId?: string): QueueDiscardOrigin {
  if (raw === undefined)
    return {
      subjectKind: "unknown",
      subjectId: null,
      source: "api",
      requestId: fallbackId ?? randomUUID(),
    };
  const origin = raw as QueueDiscardOrigin | null;
  if (
    !origin ||
    !["human", "actor", "system", "unknown"].includes(origin.subjectKind) ||
    (origin.subjectKind === "human" || origin.subjectKind === "actor"
      ? typeof origin.subjectId !== "string" || !origin.subjectId.length || origin.subjectId.length > 4096
      : origin.subjectId !== null) ||
    !["web-ui", "cli", "automation", "maintenance", "api"].includes(origin.source) ||
    !(
      (typeof origin.requestId === "string" && origin.requestId.length <= 4096) ||
      Number.isSafeInteger(origin.requestId)
    )
  )
    throw Error("Invalid queue discard origin");
  return {
    subjectKind: origin.subjectKind,
    subjectId: origin.subjectId,
    source: origin.source,
    requestId: origin.requestId,
  };
}

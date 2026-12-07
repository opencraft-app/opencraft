import { randomUUID } from "node:crypto";
import type { TransportSubmissionContext } from "@opencraft/appserver-client/transport";
import type { QueueDiscardOrigin } from "@opencraft/appserver-protocol";

export function queueDiscardOrigin(context: TransportSubmissionContext, id: unknown): QueueDiscardOrigin {
  if (context.queueDiscardOrigin) return context.queueDiscardOrigin;
  const requestId = typeof id === "string" || typeof id === "number" ? id : randomUUID();
  if (context.collaborationRequestId && !context.actorContext)
    return { subjectKind: "system", subjectId: null, source: "maintenance", requestId: context.collaborationRequestId };
  const actor = context.actorContext;
  const principal = context.executionPrincipal;
  const source = context.queueDiscardSource ?? (context.automatedExecution ? "automation" : "api");
  if (actor) return {
    subjectKind: actor.actorId.startsWith("human://") ? "human" : "actor",
    subjectId: actor.actorId, source, requestId,
  };
  if (principal) return {
    subjectKind: "human", subjectId: JSON.stringify([principal.provider, principal.subject]), source, requestId,
  };
  if (context.sender?.kind === "employee") return {
    subjectKind: "human", subjectId: context.sender.loginName, source, requestId,
  };
  return { subjectKind: context.automatedExecution ? "system" : "unknown", subjectId: null, source, requestId };
}

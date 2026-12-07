import { randomUUID } from "node:crypto";
import type { TransportSubmissionContext } from "@opencraft/appserver-client/transport";
import type { QueueDiscardOrigin } from "@opencraft/appserver-protocol";

export function queueDiscardOrigin(context: TransportSubmissionContext, id: unknown): QueueDiscardOrigin {
  if (context.queueDiscardOrigin) return context.queueDiscardOrigin;
  const requestId = typeof id === "string" || typeof id === "number" ? id : randomUUID();
  if (context.collaborationRequestId && !context.actorContext)
    return { subjectKind: "system", subjectId: null, source: "maintenance", requestId: context.collaborationRequestId };
  // A scheduler may carry its sponsor's authority, but the sponsor did not initiate this request.
  if (context.automatedExecution) return { subjectKind: "system", subjectId: null, source: "automation", requestId };
  const actor = context.actorContext;
  const principal = context.executionPrincipal;
  const source = context.queueDiscardSource ?? "api";
  if (actor)
    return {
      subjectKind: actor.actorId.startsWith("human://") ? "human" : "actor",
      subjectId: actor.actorId,
      source,
      requestId,
    };
  if (principal)
    return {
      subjectKind: "human",
      subjectId: JSON.stringify([principal.provider, principal.subject]),
      source,
      requestId,
    };
  if (context.sender?.kind === "employee")
    return {
      subjectKind: "human",
      subjectId: context.sender.loginName,
      source,
      requestId,
    };
  return { subjectKind: "unknown", subjectId: null, source, requestId };
}

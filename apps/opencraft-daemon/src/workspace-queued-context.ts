import type { Collaboration } from "@opencraft/access-control/collaboration";
import type { TransportExecutionBinding, TransportSubmissionContext } from "@opencraft/appserver-client/transport";
import type { ActorContext } from "@opencraft/identity-core/actors";
import type { ExecutionSubmission } from "./execution-lease-store";

/** Existing Host custody, with a message-scoped model authority only. */
export function restoreManagedOrchestrationQueueContext(
  submission: ExecutionSubmission | undefined,
  current: () => ActorContext | null,
): TransportSubmissionContext | null {
  const resolved = current();
  if (!resolved) return null;
  const actorContext = Object.freeze({ ...resolved });
  if (submission && (submission.ownership !== "human" || submission.personalCredentials !== false
    || submission.principal !== null || submission.human?.actorId !== actorContext.actorId
    || submission.human?.generation !== actorContext.generation))
    throw Error("Workspace queued execution authority changed");
  const assertCurrent = () => {
    const next = current();
    if (!next || next.actorId !== actorContext.actorId || next.generation !== actorContext.generation
      || next.credentialId !== null || next.expiresAt !== actorContext.expiresAt)
      throw Error("Workspace queued execution authority changed");
  };
  assertCurrent();
  return Object.freeze({ sender: null, actorContext, automatedExecution: true, validUntil: actorContext.expiresAt,
    resourceOwner: Object.freeze({ id: actorContext.actorId, assertCurrent }) });
}

/** Compose the Host queue's managed delivery and direct-Human restoration. */
export function createWorkspaceQueueRestorer(collaboration: Pick<Collaboration,
  "actors" | "admittedExecution" | "authorizeInput" | "executionContext" | "managedOrchestrationQueueContext" | "modelExecutionAuthority"
>, managed: boolean) {
  return async (threadId: string, inputId: string, submission: ExecutionSubmission | undefined) => {
    if (managed) {
      const delivery = restoreManagedOrchestrationQueueContext(submission,
        () => collaboration.managedOrchestrationQueueContext(threadId, inputId));
      if (delivery) return delivery;
    }
    const admitted = submission === undefined && inputId.startsWith("actor-input:")
      && collaboration.authorizeInput(threadId, inputId, "queue");
    if (admitted) await collaboration.admittedExecution(threadId, inputId);
    return restoreWorkspaceQueuedContext(threadId, inputId, submission, {
      actors: collaboration.actors,
      executionContext: (id, execution) => collaboration.executionContext(id, execution),
      authority: (id, input) => collaboration.modelExecutionAuthority(id, input),
    }, admitted);
  };
}

/** Restore the exact admitted Human delegation and its original expiry. */
export async function restoreWorkspaceQueuedContext(
  threadId: string,
  inputId: string,
  submission: ExecutionSubmission | undefined,
  dependencies: {
    actors: {
      isCurrent(context: ActorContext): boolean;
      bindingIncarnation?(binding: { provider: string; subject: string }, actorId: string): string | null;
    };
    executionContext(threadId: string, execution: { inputId: string }): Promise<{
      context: ActorContext;
      authorityId: string;
      directHuman?: boolean;
      executionBinding?: Omit<TransportExecutionBinding, "isCurrent">;
    }>;
    authority(threadId: string, inputId: string): { authorizer: string; expiresAt: number; authorityId?: string };
  },
  recoverAdmittedHuman = false,
): Promise<TransportSubmissionContext> {
  const captured = submission?.human;
  if (submission ? submission.ownership !== "human" || !captured
    : !recoverAdmittedHuman || !inputId.startsWith("actor-input:"))
    throw Error("Workspace queued execution authority unavailable");

  const stored = await dependencies.executionContext(threadId, { inputId });
  const actorContext = Object.freeze({ ...stored.context });
  if (!actorContext.actorId.startsWith("human://") || actorContext.credentialId !== null
    || (captured && (captured.actorId !== actorContext.actorId || captured.generation !== actorContext.generation)))
    throw Error("Workspace queued execution authority changed");

  const assertCurrent = () => {
    const current = dependencies.authority(threadId, inputId);
    if (!dependencies.actors.isCurrent(actorContext) || current.authorityId !== stored.authorityId
      || current.authorizer !== actorContext.actorId || current.expiresAt !== actorContext.expiresAt)
      throw Error("Workspace queued execution authority changed");
  };
  assertCurrent();
  const personal = submission ? submission.personalCredentials === true : stored.directHuman === true;
  const binding = stored.executionBinding;
  // A delivery always uses its admitted Human. Project an external binding only
  // when the original input recorded it and the exact binding still exists.
  const recorded = binding && (submission === undefined || (
    submission.principal?.provider === binding.provider && submission.principal.subject === binding.subject
  ));
  const executionBinding = personal && recorded ? Object.freeze({
    ...binding,
    isCurrent: () => dependencies.actors.isCurrent(actorContext)
      && dependencies.actors.bindingIncarnation?.(binding, actorContext.actorId) === binding.incarnation,
  }) : undefined;
  return Object.freeze({
    sender: null,
    ...(executionBinding ? { executionBinding } : {}),
    actorContext,
    validUntil: actorContext.expiresAt,
    ...(!personal ? { automatedExecution: true as const } : {}),
    ...(submission?.permissionSelection !== undefined ? { permissionSelection: submission.permissionSelection } : {}),
    resourceOwner: Object.freeze({ id: actorContext.actorId, assertCurrent }),
  });
}

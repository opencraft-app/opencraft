import type { Collaboration } from "@opencraft/access-control/collaboration";
import type { ThreadOrchestrationBroker } from "@opencraft/access-control/thread-orchestration-broker";
import type { ActorContext } from "@opencraft/identity-core/actors";
import type { CapabilitySession } from "@opencraft/session-capabilities";

interface ConversationExecutionPorts {
  source: Collaboration["executionContext"];
  currentTurn(
    hostId: string,
    threadId: string,
    actorContext: ActorContext,
  ): Promise<{ id: string; status: string } | null>;
  command: ThreadOrchestrationBroker["cli"];
}

/** Bind an invocation to the live turn using the original execution delegation. */
export function createConversationCommandExecutor(ports: ConversationExecutionPorts) {
  return async (
    session: CapabilitySession,
    request: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> => {
    const { threadId, execution, context: capabilityContext } = session;
    const actor = capabilityContext?.actor;
    if (!execution || !actor) return { error: "execution_delegation_required" };

    const original = await ports.source(threadId, execution);
    if (original.context.actorId !== actor.id || original.context.generation !== actor.generation)
      return { error: "execution_delegation_required" };
    const current = await ports.currentTurn(capabilityContext.host.id, threadId, original.context);
    if (current?.status !== "inProgress" || (execution.turnId !== undefined && execution.turnId !== current.id))
      return { error: "execution_delegation_required" };

    // An input-only Bridge credential can name an execution continued from a
    // prior turn. Verify the observed turn against that same input authority.
    const bound = { ...execution, turnId: current.id };
    const source = await ports.source(threadId, bound);
    if (
      source.authorityId !== original.authorityId ||
      source.context.actorId !== actor.id ||
      source.context.generation !== actor.generation
    )
      return { error: "execution_delegation_required" };
    signal.throwIfAborted();
    return ports.command({ ...session, execution: bound }, request);
  };
}

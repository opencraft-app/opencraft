/** The active Turn's original, bounded Human authority owns its output. */
export async function workspaceTurnOutputContext({ collaboration, actors, threadId, turnId, expectedAuthorityId }) {
  const stored = await collaboration.executionContext(threadId, { turnId });
  if (expectedAuthorityId !== undefined && (!stored.originalTurn || stored.authorityId !== expectedAuthorityId))
    throw Object.assign(Error("Original Turn authority changed"), { status: 403 });
  const context = Object.freeze({ ...stored.context });
  const assertCurrent = () => {
    const current = collaboration.delegation(threadId, turnId, stored.authorityId);
    const serverId = collaboration.execution.serverForThread?.(threadId) ?? collaboration.execution.serverId;
    if (current.context.actorId !== context.actorId || current.context.generation !== context.generation
      || current.context.expiresAt !== context.expiresAt || !actors.isCurrent(context) || !serverId
      || !collaboration.conversationAllowed(context, { serverId, threadId }, "execution.delegate"))
      throw Error("Workspace output authority revoked");
  };
  assertCurrent();
  return Object.freeze({ sender: null, actorContext: context, validUntil: context.expiresAt,
    resourceOwner: Object.freeze({ id: context.actorId, assertCurrent }) });
}

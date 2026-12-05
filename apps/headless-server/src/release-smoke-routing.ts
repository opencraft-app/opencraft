import type { Collaboration, ConversationExecutionPort } from "@opencraft/access-control/collaboration";
import type { ServerSpacesRuntime } from "@opencraft/access-control/server-spaces";
import type { CodexCoreControlClient } from "@opencraft/account-pool-host";
import type { ReleaseSmokeModelScope } from "@opencraft/account-pool-host/release-smoke-model";
import type { ConversationRef } from "@opencraft/appserver-protocol/collaboration";
import type { ActorContext } from "@opencraft/identity-core/actors";

/** Deployment-only adapters over the existing space and execution owners. */
export function createReleaseSmokeRouting(
  scope: ReleaseSmokeModelScope,
  spaces: ServerSpacesRuntime,
  execution: Pick<ConversationExecutionPort, "hostForServer" | "serverForThread">,
  control: Pick<CodexCoreControlClient, "admitReleaseSmokeModel" | "retireReleaseSmokeModel">,
) {
  return {
    async placeAssistantRoot(owner: ActorContext, ref: ConversationRef, cwd: unknown): Promise<void> {
      if (execution.hostForServer?.(ref.serverId) !== "local-codex") return;
      const spaceId = scope.creationSpace(owner.actorId, cwd);
      if (!spaceId) return;
      const allowedActors = scope.actors(spaceId);
      if (!allowedActors || !spaces.hasOnlyAllowedMembers(spaceId, allowedActors))
        throw new Error("Release smoke space is no longer isolated");
      await spaces.assign(owner, ref.serverId, ref.threadId, spaceId);
    },

    async prepareTurn(
      collaboration: Pick<Collaboration, "admittedExecution">,
      threadId: string,
      nativeThreadId: string,
      inputId: string,
    ) {
      const serverId = execution.serverForThread?.(threadId);
      if (!serverId || !spaces.hasAssignment(serverId, threadId)) return;
      const spaceId = spaces.spaceFor(serverId, threadId);
      const allowedActors = scope.actors(spaceId);
      if (!allowedActors) return;
      const { actorId, expiresAt } = await collaboration.admittedExecution(threadId, inputId);
      if (!allowedActors.has(actorId)) return;
      const assertIsolated = () => {
        if (
          Date.now() >= expiresAt ||
          !spaces.hasAssignment(serverId, threadId) ||
          spaces.spaceFor(serverId, threadId) !== spaceId ||
          !spaces.hasMember(actorId, spaceId) ||
          !spaces.hasOnlyAllowedMembers(spaceId, allowedActors)
        )
          throw new Error("Release smoke space is no longer isolated");
      };
      assertIsolated();
      const created = await control.admitReleaseSmokeModel({ nativeThreadId, inputId, actorId, spaceId, expiresAt });
      const retire = () => control.retireReleaseSmokeModel(nativeThreadId, inputId);
      try {
        assertIsolated();
      } catch (error) {
        if (created) await retire();
        throw error;
      }
      return { created, retire };
    },
  };
}

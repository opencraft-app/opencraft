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
  execution: Pick<ConversationExecutionPort, "hostForServer" | "serverForThread" | "serverForHost">,
  control: Pick<CodexCoreControlClient, "admitReleaseSmokeModel" | "retireReleaseSmokeModel">,
) {
  const routing = {
    isManagedThread(threadId: string): boolean {
      const serverId = execution.serverForHost?.("opencraft-server", threadId);
      return !!serverId && /:(dsh|pi)$/u.test(serverId) && spaces.hasAssignment(serverId, threadId)
        && scope.actors(spaces.spaceFor(serverId, threadId)) !== undefined;
    },
    async placeAssistantRoot(owner: ActorContext, ref: ConversationRef, cwd: unknown): Promise<void> {
      const host = execution.hostForServer?.(ref.serverId);
      if (host !== "local-codex" && !(host === "opencraft-server" && /:(dsh|pi)$/u.test(ref.serverId))) return;
      const spaceId = scope.creationSpace(owner.actorId, cwd);
      if (!spaceId) return;
      const allowedActors = scope.actors(spaceId);
      if (!allowedActors || !spaces.hasOnlyAllowedMembers(spaceId, allowedActors))
        throw new Error("Release smoke space is no longer isolated");
      await spaces.assign(owner, ref.serverId, ref.threadId, spaceId);
    },

    async manageHostRoute(
      collaboration: Pick<Collaboration, "admittedExecution">,
      session: import("@opencraft/session-capabilities").CapabilitySession,
      action: "admit" | "retire",
      key: string,
    ): Promise<boolean> {
      const engine = session.serverId.endsWith(":dsh") ? "dsh" : session.serverId.endsWith(":pi") ? "pi" : null;
      const inputId = session.execution?.inputId;
      if (!engine || !inputId || execution.serverForHost?.("opencraft-server", session.threadId) !== session.serverId)
        throw new Error("Release smoke execution owner mismatch");
      const route = `managed:${engine}:${key}`;
      if (action === "retire") {
        await control.retireReleaseSmokeModel(route, inputId);
        return false;
      }
      return !!await routing.prepareTurn(collaboration, session.threadId, route, inputId,
        { engine, serverId: session.serverId });
    },

    async prepareTurn(
      collaboration: Pick<Collaboration, "admittedExecution">,
      threadId: string,
      nativeThreadId: string,
      inputId: string,
      managed?: { serverId: string; engine: "dsh" | "pi" },
    ) {
      const serverId = managed
        ? execution.serverForHost?.("opencraft-server", threadId)
        : execution.serverForThread?.(threadId);
      if (managed && (serverId !== managed.serverId || !serverId.endsWith(":" + managed.engine)))
        throw new Error("Release smoke execution owner mismatch");
      if (!serverId || !spaces.hasAssignment(serverId, threadId)) return;
      const spaceId = spaces.spaceFor(serverId, threadId);
      const allowedActors = scope.actors(spaceId);
      if (!allowedActors) return;
      const { actorId, expiresAt } = await collaboration.admittedExecution(threadId, inputId, managed ? "opencraft-server" : undefined);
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
  return routing;
}

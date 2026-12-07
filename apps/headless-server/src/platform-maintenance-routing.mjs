import { callConversationHost } from "./conversation-execution.mjs";
import { maintenanceContinuation, MaintenanceConflict } from "./maintenance-continuation.ts";
import { workspaceTurnOutputContext } from "./workspace-turn-output-context.mjs";

export function openPlatformMaintenance({
  dataDirectory,
  instanceId,
  actorCollaboration,
  actorStore,
  auditPlatformAdmin,
  maintenanceHost,
}) {
  return maintenanceContinuation(dataDirectory, instanceId, {
    async observe(ref, afterRestart) {
      return (await maintenanceHost(ref)).maintenanceObserve(ref.threadId, afterRestart);
    },
    async authority(ref) {
      try {
        const original = await actorCollaboration.executionContext(ref.threadId, { turnId: ref.turnId });
        return original.originalTurn ? original.authorityId : null;
      } catch (error) {
        if (error.status === 403) return null;
        throw error;
      }
    },
    async prepare(ref, authorityId, inputId, admin) {
      const host = await maintenanceHost(ref);
      let original;
      if (authorityId) {
        try {
          original = await workspaceTurnOutputContext({
            collaboration: actorCollaboration,
            actors: actorStore,
            threadId: ref.threadId,
            turnId: ref.turnId,
            expectedAuthorityId: authorityId,
          });
        } catch (error) {
          if (error.status !== 403) throw error;
        }
      }
      const context = original?.actorContext ?? admin.context;
      const assertCurrent = () => {
        admin.assertCurrent();
        original?.resourceOwner?.assertCurrent();
      };
      const executor = { actorId: context.actorId, source: original ? "original" : "platform-admin" };
      await auditPlatformAdmin(admin.context, ref, "maintenance.dispatch", executor);
      assertCurrent();
      await actorCollaboration.prepareMaintenanceExecution(context, ref, inputId, original ? authorityId : null);
      const canAdmit = () => {
        try {
          assertCurrent();
          return true;
        } catch {
          return false;
        }
      };
      return {
        executor,
        release: () => actorCollaboration.releaseMaintenanceExecution(ref.threadId, inputId),
        async submit() {
          if (!canAdmit()) return { status: "deferred" };
          const newTurnId = await host.maintenanceStart(ref.threadId, ref.turnId, inputId, {
            sender: null,
            actorContext: context,
            validUntil: context.expiresAt,
            automatedExecution: true,
            resourceOwner: { id: context.actorId, assertCurrent },
            commitExecution: canAdmit,
          });
          if (newTurnId === undefined) return { status: "deferred" };
          if (!newTurnId || newTurnId === ref.turnId) return { status: "failed", reason: "delivery_failed" };
          actorCollaboration.executionStarted(ref.threadId, inputId, newTurnId);
          return { status: "resumed", newTurnId };
        },
      };
    },
    async reconcile(ref, inputId) {
      const result = await (await maintenanceHost(ref)).maintenanceReceipt(ref.threadId, ref.turnId, inputId);
      if (result.state === "pending") return undefined;
      if (result.state === "accepted" && result.turnId !== ref.turnId) {
        actorCollaboration.executionStarted(ref.threadId, inputId, result.turnId);
        return { status: "resumed", newTurnId: result.turnId };
      }
      return { status: "failed", reason: "delivery_failed" };
    },
  });
}

/** System-owned status reads use the same local Host that will admit the exact target. */
export function platformMaintenanceHost({ conversationExecution, appHost, codexHost, engineInputs }) {
  return async (ref) => {
    if (conversationExecution.serverForThread(ref.threadId) !== ref.serverId)
      throw new MaintenanceConflict(404, "maintenance_target_not_registered");
    const hostId = conversationExecution.hostForServer(ref.serverId);
    if (hostId === "local-codex") {
      await callConversationHost(
        appHost(),
        { hostId, threadId: "" },
        "maintenance-host",
        "initialize",
        {},
        undefined,
        10_000,
      );
      const codexMaintenanceHost = codexHost();
      if (!codexMaintenanceHost) throw new MaintenanceConflict(503, "maintenance_host_unavailable");
      return codexMaintenanceHost;
    }
    const engine = conversationExecution.directory().servers.find((server) => server.serverId === ref.serverId)?.engine;
    const inputs = await engineInputs(engine);
    if (!inputs) throw new MaintenanceConflict(503, "maintenance_host_unavailable");
    const read = (method, params) =>
      callConversationHost(
        appHost(),
        { hostId, threadId: ref.threadId },
        "maintenance-inspect",
        method,
        params,
        undefined,
        10_000,
      );
    return {
      async maintenanceObserve(threadId, afterRestart) {
        const { thread } = await read("thread/read", { includeTurns: false });
        if (thread?.id !== threadId || thread.archived || thread.ephemeral) return null;
        const { data } = await read("thread/turns/list", { limit: 1, sortDirection: "desc", itemsView: "notLoaded" });
        const last = data?.[0];
        if (!last?.id) return null;
        const isActive = thread.status?.type === "active" && last.status === "inProgress";
        // Pi retains the interrupted native task as active until the Host
        // checks its own suspended state at admission.
        const isInterrupted =
          (["interrupted", "inProgress"].includes(last.status) && (!isActive || (engine === "pi" && afterRestart))) ||
          (engine === "dsh" && last.status === "failed" && !isActive);
        return { id: last.id, state: isInterrupted ? "interrupted" : isActive ? "active" : "finished" };
      },
      async maintenanceStart(threadId, turnId, inputId, context) {
        const receipt = await inputs.submit(
          threadId,
          inputId,
          "Continue the work interrupted by maintenance. Check existing results before repeating an interrupted command.",
          context.commitExecution,
          undefined,
          undefined,
          turnId,
        );
        if (receipt?.state === "unknown") throw Error("Maintenance receipt unavailable");
        if (receipt === null) return undefined; // Host explicitly declined to take custody.
        return receipt?.state === "delivered" ? receipt.turnId : null;
      },
      async maintenanceReceipt(threadId, _turnId, inputId) {
        // Only the Host can close an unclaimed input. A plain read may race a
        // submit whose HTTP request did not return to this Gateway.
        const receipt = await (inputs.settleMaintenance
          ? inputs.settleMaintenance(threadId, inputId)
          : inputs.receipt(threadId, inputId));
        if (receipt?.state === "delivered" && receipt.turnId) return { state: "accepted", turnId: receipt.turnId };
        return { state: receipt?.state === "discarded" ? "failed" : "pending" };
      },
    };
  };
}

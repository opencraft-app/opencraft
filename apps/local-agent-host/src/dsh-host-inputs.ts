import type { HostInputPort } from "@opencraft/appserver-protocol/host-inputs";
import type { DshAppServerAdapter } from "./dsh-appserver-adapter.js";
import type { DshExecutionAuthority, DshExecutionOwner } from "./dsh-execution-authority.js";
import type { ThreadLifecycle } from "./thread-lifecycle.js";

/** Uses the Host's existing serialization, execution journal and native input.
 * Null is safe waiting; once the journal has a claim it is never absent again. */
export function dshHostInputs(adapter: DshAppServerAdapter, authority: DshExecutionAuthority, lifecycle: ThreadLifecycle,
  prepare: (threadId: string, inputId?: string) => Promise<void>, owner: DshExecutionOwner): HostInputPort {
  const port: HostInputPort = {
    policy: (threadId, legacyPermission) => adapter.scheduledInputPolicy(threadId, legacyPermission),
    async receipt(threadId, inputId, includeCompletion) {
      const prior = authority.scheduleInput(threadId, inputId);
      if (!prior) return null;
      const completion = prior.state === "completed" || prior.state === "failed" || prior.state === "interrupted" ? prior.state
        : prior.state === "orphaned" ? "unknown" : undefined;
      return { state: prior.turnId ? "delivered" : "unknown", turnId: prior.turnId ?? null,
        ...(includeCompletion && prior.turnId && completion ? { completion } : {}) };
    },
    submit: (threadId, inputId, text, canAdmit, permissionSnapshot, releaseSmoke, maintenanceTurnId) => lifecycle.enqueue(threadId, async () => {
      const prior = await port.receipt(threadId, inputId); if (prior) return prior;
      lifecycle.assertOpen(threadId);
      const { thread } = await adapter.dispatch("thread/read", { threadId, includeTurns: false }) as any;
      if (!thread || thread.ephemeral || lifecycle.catalog.get(threadId)?.ephemeral || lifecycle.catalog.isArchived(threadId)) return { state: "discarded", turnId: null };
      const activeTurn = authority.table.get(threadId);
      const rejectSteer = (turnId: string | null) => permissionSnapshot === undefined ? null
        : { state: "discarded" as const, reason: "steer_unavailable" as const, turnId };
      if (thread.status?.type === "active" || activeTurn) return rejectSteer(activeTurn?.turnId ?? null);
      if (authority.leases.get(threadId) || authority.queueStore.pending(threadId).length) return null;
      if (maintenanceTurnId) {
        const { data } = await adapter.dispatch("thread/turns/list", { threadId, limit: 1, itemsView: "notLoaded" }) as any;
        const last = data?.[0];
        if (last?.id !== maintenanceTurnId || !["interrupted", "inProgress", "failed"].includes(last?.status)
          || last.status === "failed" && !String(last.error?.message).includes("no terminal record"))
          return { state: "discarded", turnId: null };
      }
      const { goal } = await adapter.dispatch("thread/goal/get", { threadId }) as any;
      if (goal?.status === "active" && goal?.execution?.activation === "armed") return null;
      if (!await canAdmit()) return null;
      await prepare(threadId, inputId);
      if (!await canAdmit()) return null;
      const started = authority.table.get(threadId);
      if (started) return rejectSteer(started.turnId ?? null);
      if (authority.leases.get(threadId)) return null;
      const policyMatches = async () => permissionSnapshot === undefined ||
        await adapter.scheduledInputPolicy(threadId).then(policy => policy.snapshot === permissionSnapshot, () => false);
      if (!await policyMatches()) return { state: "discarded", turnId: null };
      let policyChanged = false;
      try {
        const { turn } = await adapter.dispatchOwned("turn/start", { threadId, clientUserMessageId: inputId,
          ...(releaseSmoke ? { __opencraftReleaseSmokeInput: true } : {}), input: [{ type: "text", text }] }, owner, inputId, permissionSnapshot === undefined ? canAdmit : async () => {
            policyChanged = !await policyMatches();
            return !policyChanged && await canAdmit();
          }) as any;
        lifecycle.acceptedTurn(threadId, {});
        return { state: "delivered", turnId: turn.id };
      } catch {
        if (policyChanged) return { state: "discarded", turnId: null };
        return await port.receipt(threadId, inputId) ?? { state: "unknown", turnId: null };
      }
    }),
  };
  return port;
}

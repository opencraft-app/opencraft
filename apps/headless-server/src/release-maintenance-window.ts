import type { StateDocumentStore } from "@opencraft/document-storage/state";

export type ReleaseWindowPlan = {
  id: string;
  version: string;
  startedAtMs: number;
  expectedDurationMs: number;
  ordinaryProbe?: { actorId: string; spaceId: string };
};

type Phase = "quiescing" | "quiesced" | "recovering" | "finished";
export type ReleaseWindow = ReleaseWindowPlan & { phase: Phase };

const key = "release-maintenance-window.json";
const phases: readonly Phase[] = ["quiescing", "quiesced", "recovering", "finished"];
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export class ReleaseWindowConflict extends Error {}

function parsePlan(value: unknown): ReleaseWindowPlan {
  const { id, version, startedAtMs, expectedDurationMs, ordinaryProbe } = record(value);
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{32}$/u.test(id) ||
    typeof version !== "string" ||
    !/^[a-z0-9][a-z0-9._+-]{0,127}$/iu.test(version) ||
    typeof startedAtMs !== "number" ||
    !Number.isSafeInteger(startedAtMs) ||
    startedAtMs <= 0 ||
    typeof expectedDurationMs !== "number" ||
    !Number.isSafeInteger(expectedDurationMs) ||
    expectedDurationMs <= 0 ||
    startedAtMs + expectedDurationMs > 8.64e15
  )
    throw new ReleaseWindowConflict("invalid_release_window_plan");
  let probe: ReleaseWindowPlan["ordinaryProbe"];
  if (ordinaryProbe !== undefined) {
    const { actorId, spaceId } = record(ordinaryProbe);
    if (
      typeof actorId !== "string" ||
      !/^human:\/\/[^\s]{1,256}$/u.test(actorId) ||
      typeof spaceId !== "string" ||
      !/^[a-z0-9._-]{1,128}$/iu.test(spaceId)
    )
      throw new ReleaseWindowConflict("invalid_release_window_probe");
    probe = { actorId, spaceId };
  }
  return { id, version, startedAtMs, expectedDurationMs, ...(probe ? { ordinaryProbe: probe } : {}) };
}

/** This store must live outside the database/config snapshots that a release restores.
 * The expected duration is for display. Only the transaction owner can release the fence. */
export function releaseMaintenanceWindow(store: StateDocumentStore, instanceId: string) {
  function decode(value: unknown): ReleaseWindow | null {
    if (value === null) return null;
    const data = record(value);
    const phase = phases.find((phase) => phase === data.phase);
    if (data.schemaVersion !== 1 || data.instanceId !== instanceId || !phase)
      throw new ReleaseWindowConflict("invalid_release_window_journal");
    return { ...parsePlan(data), phase };
  }

  function change(update: (current: ReleaseWindow | null) => ReleaseWindow) {
    return store.update(key, (value) => {
      const current = decode(value);
      const next = update(current);
      return next === current ? { result: next } : { result: next, next: { schemaVersion: 1, instanceId, ...next } };
    });
  }

  return {
    async read(): Promise<ReleaseWindow | null> {
      return decode(await store.read(key));
    },
    begin(value: unknown): Promise<ReleaseWindow> {
      const plan = parsePlan(value);
      return change((current) => {
        if (current?.id === plan.id) {
          const { version, startedAtMs, expectedDurationMs } = current;
          if (
            version !== plan.version ||
            startedAtMs !== plan.startedAtMs ||
            expectedDurationMs !== plan.expectedDurationMs ||
            current.ordinaryProbe?.actorId !== plan.ordinaryProbe?.actorId ||
            current.ordinaryProbe?.spaceId !== plan.ordinaryProbe?.spaceId
          )
            throw new ReleaseWindowConflict("release_window_plan_changed");
          return current;
        }
        if (current && (current.phase !== "finished" || plan.startedAtMs <= current.startedAtMs))
          throw new ReleaseWindowConflict("release_window_owned");
        return { ...plan, phase: "quiescing" };
      });
    },
    advance(id: string, phase: Exclude<Phase, "quiescing">): Promise<ReleaseWindow> {
      return change((current) => {
        if (!current || current.id !== id) throw new ReleaseWindowConflict("release_window_owned");
        if (current.phase === phase) return current;
        if (!(
          (phase === "quiesced" && current.phase === "quiescing") ||
          (phase === "recovering" && (current.phase === "quiescing" || current.phase === "quiesced")) ||
          (phase === "finished" && current.phase === "recovering")
        ))
          throw new ReleaseWindowConflict("release_window_transition_invalid");
        return { ...current, phase };
      });
    },
  };
}

/** Serialize runtime effects with durable transitions. A repeated operation
 * after a lost reply or process restart reapplies the gate for that phase. */
export function releaseMaintenanceControl(
  window: ReturnType<typeof releaseMaintenanceWindow>,
  pauseAutomations: (paused: boolean, window: ReleaseWindow) => Promise<void> | undefined,
  pauseGoals: (id: string, paused: boolean) => Promise<void>,
) {
  let tail: Promise<unknown> = Promise.resolve();
  const serial = (change: () => Promise<ReleaseWindow>, assertCurrent: () => void) => {
    const next = tail.then(async () => {
      assertCurrent();
      return change();
    });
    tail = next.catch(() => {});
    return next;
  };
  return {
    begin: (plan: unknown, assertCurrent: () => void) =>
      serial(async () => {
        const state = await window.begin(plan);
        if (state.phase === "quiescing") {
          await Promise.all([pauseAutomations(true, state), pauseGoals(state.id, true)]);
          return window.advance(state.id, "quiesced");
        }
        return state;
      }, assertCurrent),
    end: (id: string, assertCurrent: () => void) =>
      serial(async () => {
        const previous = await window.read();
        if (previous?.id === id && previous.phase === "finished") {
          await pauseAutomations(false, previous);
          return previous;
        }
        const recovering = await window.advance(id, "recovering");
        await pauseGoals(id, false);
        await pauseAutomations(false, recovering);
        return window.advance(id, "finished");
      }, assertCurrent),
  };
}

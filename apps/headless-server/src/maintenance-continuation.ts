import { createHash, randomUUID } from "node:crypto";
import { isMaintenanceTurnReserved } from "@opencraft/host-recovery";
import { fileStateDocumentStore } from "@opencraft/document-storage/state-file";

export type InterruptedTarget = { serverId: string; threadId: string; turnId: string };

type Result =
  | { status: "resumed"; newTurnId: string }
  | { status: "failed"; reason: "target_changed" | "delivery_failed" | "not_interrupted" | "window_superseded" };

type Entry = InterruptedTarget & {
  authorityId: string | null;
  executor?: { actorId: string; source: "original" | "platform-admin" };
  state: "registered" | "dispatching" | Result;
};

type Window = {
  version: 1;
  instanceId: string;
  owner: string;
  entries: Entry[];
};

export class MaintenanceConflict extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 503,
    readonly code: string,
  ) {
    super(code);
  }
}

const validId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 512 && !/[\x00-\x20\x7f]/u.test(value);
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const invalid = () => new MaintenanceConflict(400, "invalid_maintenance_request");
const missing = () => new MaintenanceConflict(404, "maintenance_target_not_registered");

function target(value: unknown): InterruptedTarget {
  const { serverId, threadId, turnId, ...other } = object(value);
  if (!validId(serverId) || !validId(threadId) || !validId(turnId) || Object.keys(other).length) throw invalid();
  return { serverId, threadId, turnId };
}

function windowKey(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{32}$/u.test(value)) throw invalid();
  return "maintenance-continuation-" + value + ".json";
}

function publicEntry({ serverId, threadId, turnId, state, executor }: Entry) {
  return {
    serverId,
    threadId,
    turnId,
    ...(typeof state === "string" ? { status: "registered" } : state),
    ...(executor ? { executor } : {}),
  };
}

type Observation = { id: string; state: "active" | "interrupted" | "finished" } | null;

export interface MaintenanceExecutionPort {
  observe(target: InterruptedTarget, afterRestart: boolean): Promise<Observation>;
  authority(target: InterruptedTarget): Promise<string | null>;
  prepare(
    target: InterruptedTarget,
    authorityId: string | null,
    inputId: string,
    admin: MaintenanceAdmin,
  ): Promise<{
    executor: NonNullable<Entry["executor"]>;
    submit(): Promise<Result | { status: "deferred" }>;
    release(): Promise<void>;
  }>;
  /** Read the original Host command only. Undefined means the Host is still settling it. */
  reconcile(target: InterruptedTarget, inputId: string): Promise<Result | undefined>;
}

export type MaintenanceAdmin = {
  context: import("@opencraft/identity-core/actors").ActorContext;
  assertCurrent(): void;
  audit(ref: InterruptedTarget, action: string): Promise<void>;
};

/** Installation owner. Only verified active Turns can enter the journal. After
 * registration, no caller can add or substitute a target or choose the input. */
export function maintenanceContinuation(directory: string, instanceId: string, execution: MaintenanceExecutionPort) {
  const store = fileStateDocumentStore(directory, { private: { maxBytes: 8 * 1024 * 1024 } });
  const owner = randomUUID();
  const activeKey = "maintenance-active-turns.json";
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(run: () => Promise<T>) => {
    const next = tail.then(run);
    tail = next.catch(() => {});
    return next;
  };
  const read = async (key: string) => {
    const value = (await store.read(key)) as Window | null;
    if (value !== null && (value.version !== 1 || value.instanceId !== instanceId || !Array.isArray(value.entries)))
      throw new MaintenanceConflict(503, "maintenance_journal_unavailable");
    return value;
  };
  const replace = async (key: string, window: Window, entry: Entry, state: Entry["state"]) => {
    const replacement = { ...entry, state };
    await store.update(key, () => ({
      result: undefined,
      next: {
        ...window,
        entries: window.entries.map((value) => (value === entry ? replacement : value)),
      },
    }));
    return publicEntry(replacement);
  };
  const reserve = (key: string, records: Entry[]) =>
    store.update(activeKey, () => ({
      result: undefined,
      next: {
        key,
        entries: records
          .filter(
            (row) =>
              typeof row.state === "string" ||
              !(row.state.status === "failed" && row.state.reason === "not_interrupted"),
          )
          .map(({ serverId, threadId, turnId }) => ({ serverId, threadId, turnId })),
      },
    }));
  const inputFor = (id: unknown, { serverId, threadId, turnId }: InterruptedTarget) =>
    "maintenance:" +
    createHash("sha256")
      .update(JSON.stringify([instanceId, id, serverId, threadId, turnId]))
      .digest("hex");
  const reconcile = async (key: string, window: Window, row: Entry, inputId: string) => {
    let result: Result | undefined;
    try {
      result = await execution.reconcile(row, inputId);
    } catch (error) {
      if (error instanceof MaintenanceConflict && error.status !== 503) throw error;
      throw new MaintenanceConflict(503, "maintenance_receipt_pending");
    }
    if (result === undefined) throw new MaintenanceConflict(503, "maintenance_receipt_pending");
    return replace(key, window, row, result);
  };
  return {
    reserves: (threadId: string, turnId: string) => isMaintenanceTurnReserved(directory, threadId, turnId),
    register(id: unknown, targets: unknown, admin: MaintenanceAdmin) {
      return serial(async () => {
        admin.assertCurrent();
        const key = windowKey(id);
        if (!Array.isArray(targets) || targets.length > 2048) throw invalid();
        const requested = targets.map(target);
        if (new Set(requested.map((value) => value.threadId)).size !== requested.length) throw invalid();
        const registered = await read(key);
        const active = (await store.read(activeKey)) as { key: string } | null;
        if (registered) {
          const refs = registered.entries.map(({ serverId, threadId, turnId }) => ({ serverId, threadId, turnId }));
          if (JSON.stringify(refs) !== JSON.stringify(requested))
            throw new MaintenanceConflict(409, "maintenance_registration_changed");
          if (!active || active.key === key) await reserve(key, registered.entries);
          return { entries: registered.entries.map(publicEntry) };
        }
        const previous = active && active.key !== key ? await read(active.key) : null;
        if (
          previous?.entries.some(
            (entry) => entry.state === "dispatching" || (entry.state === "registered" && previous.owner !== owner),
          )
        )
          throw new MaintenanceConflict(409, "maintenance_window_unsettled");
        const entries: Entry[] = [];
        for (const ref of requested) {
          await admin.audit(ref, "maintenance.register");
          const current = await execution.observe(ref, false);
          const active = current?.id === ref.turnId && current.state === "active";
          entries.push({
            ...ref,
            authorityId: active ? await execution.authority(ref) : null,
            state: active ? "registered" : { status: "failed", reason: "not_interrupted" },
          });
        }
        // An aborted release can leave a registration on this same boot.
        // It has never been eligible to resume. Settle it before moving the reservation
        // so that a stale release cannot later replay a superseded snapshot.
        if (active && previous?.owner === owner) {
          await store.update(active.key, () => ({
            result: undefined,
            next: {
              ...previous,
              entries: previous.entries.map((row): Entry =>
                row.state === "registered" ? { ...row, state: { status: "failed", reason: "window_superseded" } } : row,
              ),
            },
          }));
        }
        await store.update(key, () => ({
          result: undefined,
          next: { version: 1, instanceId, owner, entries } satisfies Window,
        }));
        await reserve(key, entries);
        return { entries: entries.map(publicEntry) };
      });
    },
    read(id: unknown, admin: MaintenanceAdmin) {
      return serial(async () => {
        admin.assertCurrent();
        const key = windowKey(id);
        let window = await read(key);
        if (!window) throw missing();
        const entries = [];
        for (let index = 0; index < window.entries.length; index++) {
          const entry = window.entries[index]!;
          await admin.audit(entry, "maintenance.read");
          if (entry.state === "dispatching") {
            entries.push(await reconcile(key, window, entry, inputFor(id, entry)));
            window = (await read(key))!;
          } else entries.push(publicEntry(entry));
        }
        return { entries };
      });
    },
    resume(id: unknown, selection: unknown, admin: MaintenanceAdmin) {
      return serial(async () => {
        admin.assertCurrent();
        const key = windowKey(id);
        const ref = target(selection);
        const window = await read(key);
        const row = window?.entries.find(
          (entry) => entry.threadId === ref.threadId && entry.turnId === ref.turnId && entry.serverId === ref.serverId,
        );
        if (!window || !row) throw missing();
        await admin.audit(ref, "maintenance.resume");
        if (typeof row.state !== "string") return publicEntry(row);
        if (window.owner === owner) throw new MaintenanceConflict(409, "maintenance_restart_required");
        const inputId = inputFor(id, ref);
        if (row.state === "dispatching") return reconcile(key, window, row, inputId);
        const observation = await execution.observe(ref, true);
        if (observation?.id !== ref.turnId || observation.state !== "interrupted")
          return replace(key, window, row, { status: "failed", reason: "target_changed" });
        const original =
          row.authorityId && (await execution.authority(ref)) === row.authorityId ? row.authorityId : null;
        const dispatch = await execution.prepare(ref, original, inputId, admin);
        admin.assertCurrent();
        const entry: Entry = { ...row, executor: dispatch.executor, state: "dispatching" };
        const journal = { ...window, entries: window.entries.map((value) => (value === row ? entry : value)) };
        // Reserve before a native send. Both request retry and Gateway restart
        // must reconcile this identity, never submit it a second time.
        await store.update(key, () => ({ result: undefined, next: journal }));
        let result: Result | { status: "deferred" };
        try {
          result = await dispatch.submit();
        } catch {
          return reconcile(key, journal, entry, inputId);
        }
        if (result.status === "deferred") {
          // The Host explicitly reports that it did not claim this input.
          // An absent receipt after losing the response does not prove that.
          try {
            await dispatch.release();
          } finally {
            await store.update(key, () => ({ result: undefined, next: window }));
          }
          throw new MaintenanceConflict(503, "maintenance_receipt_pending");
        }
        return replace(key, journal, entry, result);
      });
    },
  };
}

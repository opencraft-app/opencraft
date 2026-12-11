import type { StateDocumentStore } from "@opencraft/document-storage/state";

export type HeldReleaseInput = {
  actorId: string;
  actorGeneration: number;
  threadId: string;
  clientInputId: string;
  /** Prepared, credential-free input. The execution owner validates it before admission. */
  payload: string;
};

export type ReleaseInputReceipt =
  | { status: "delivered"; queueId: string }
  | { status: "rejected"; code: string };

type Entry = HeldReleaseInput & {
  sequence: number;
  state: "held" | "transferring" | ReleaseInputReceipt;
};

type Journal = {
  schemaVersion: 1;
  windowId: string;
  instanceId: string;
  sealed: boolean;
  entries: Entry[];
};

export interface ReleaseInputDestination {
  /** A negative result must rule out delayed admission of an earlier attempt.
   * An absent observation that could still settle is unconfirmed. */
  receipt(input: HeldReleaseInput): Promise<ReleaseInputReceipt | "absent" | "unconfirmed">;
  transfer(input: HeldReleaseInput): Promise<ReleaseInputReceipt>;
}

export class ReleaseInboxConflict extends Error {}

function identify(input: Pick<HeldReleaseInput, "actorId" | "threadId" | "clientInputId">) {
  return JSON.stringify([input.actorId, input.threadId, input.clientInputId]);
}

function validate(input: HeldReleaseInput) {
  if ([input.actorId, input.threadId, input.clientInputId].some(x => typeof x !== "string" || !x || /[\x00-\x1f]/u.test(x))
    || !Number.isSafeInteger(input.actorGeneration) || input.actorGeneration < 0
    || typeof input.payload !== "string" || !input.payload)
    throw new ReleaseInboxConflict("invalid_held_input");
}

function stateOf(input: Entry) {
  return typeof input.state === "string" ? { status: input.state } : input.state;
}

/** Lives in a data directory excluded from cold restoration. Admission and
 * sealing use the same atomic document: a racing input is either acknowledged
 * and drained or gets a definite refusal for the client to retry. One Gateway
 * owns dispatch for the installation. */
export function releaseMaintenanceInbox(store: StateDocumentStore, instanceId: string, windowId: string) {
  if (!/^[a-f0-9]{32}$/u.test(windowId)) throw new ReleaseInboxConflict("invalid_release_window_id");
  const key = "release-inputs-" + windowId + ".json";
  function decode(value: unknown): Journal {
    if (value === null) return { schemaVersion: 1, instanceId, windowId, sealed: false, entries: [] };
    const state = value as Partial<Journal> | undefined;
    if (state?.schemaVersion !== 1 || state.instanceId !== instanceId || state.windowId !== windowId
      || typeof state.sealed !== "boolean" || !Array.isArray(state.entries))
      throw new ReleaseInboxConflict("invalid_release_input_journal");
    return state as Journal;
  }
  let drainFlight: Promise<"drained" | "blocked"> | undefined;
  return {
    hold(input: HeldReleaseInput) {
      validate(input);
      return store.update(key, value => {
        const journal = decode(value);
        const existing = journal.entries.find(row => identify(row) === identify(input));
        if (existing) {
          if (existing.payload !== input.payload || existing.actorGeneration !== input.actorGeneration)
            throw new ReleaseInboxConflict("held_input_identity_conflict");
          return { result: { sequence: existing.sequence, ...stateOf(existing) } };
        }
        if (journal.sealed) throw new ReleaseInboxConflict("release_inbox_sealed");
        const { actorId, actorGeneration, threadId, clientInputId, payload } = input;
        const entry: Entry = { actorId, actorGeneration, threadId, clientInputId, payload,
          sequence: journal.entries.length + 1, state: "held" };
        return { result: { sequence: entry.sequence, ...stateOf(entry) }, next: { ...journal, entries: [...journal.entries, entry] } };
      });
    },
    async receipt(input: Pick<HeldReleaseInput, "actorId" | "threadId" | "clientInputId">) {
      const row = decode(await store.read(key)).entries.find(row => identify(row) === identify(input));
      return row ? { sequence: row.sequence, ...stateOf(row) } : null;
    },
    seal() {
      return store.update(key, value => {
        const journal = decode(value);
        return journal.sealed ? { result: undefined } : { result: undefined, next: { ...journal, sealed: true } };
      });
    },
    drain(destination: ReleaseInputDestination) {
      drainFlight ??= (async () => {
        for (;;) {
          const job = await store.update(key, value => {
            const journal = decode(value);
            if (!journal.sealed) throw new ReleaseInboxConflict("release_inbox_open");
            const row = journal.entries.find(entry => typeof entry.state === "string");
            if (!row) return { result: null };
            const result = { row, reconcile: row.state === "transferring" };
            return result.reconcile ? { result } : { result, next: {
              ...journal, entries: journal.entries.map(entry => entry === row ? { ...row, state: "transferring" } : entry),
            } };
          });
          if (!job) return "drained" as const;
          const { state: _state, sequence: _sequence, ...input } = job.row;
          const observed = job.reconcile ? await destination.receipt(input) : "absent";
          if (observed === "unconfirmed") return "blocked" as const;
          const receipt = observed === "absent" ? await destination.transfer(input) : observed;
          await store.update(key, value => {
            const journal = decode(value);
            return { result: undefined, next: { ...journal,
              entries: journal.entries.map(row => row.sequence === job.row.sequence ? { ...row, state: receipt } : row),
            } };
          });
        }
      })().finally(() => { drainFlight = undefined; });
      return drainFlight;
    },
  };
}

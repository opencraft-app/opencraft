import { createHash, randomUUID } from "node:crypto";
import { access, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

type NativeRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>;
type Goal = { status: string; identity: string; revision: number };
type Receipt = { threadId: string; identity: string; pausedAt: number; loaded: boolean; revision: number | null };
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
const missing = (error: unknown) => object(error).code === "ENOENT";

function goalFrom(value: unknown, threadId: string): Goal | null {
  const raw = object(value).goal;
  if (raw === null) return null;
  const { threadId: id, status, createdAt, updatedAt, objective, tokenBudget } = object(raw);
  if (
    id !== threadId ||
    typeof status !== "string" ||
    typeof createdAt !== "number" ||
    typeof updatedAt !== "number" ||
    typeof objective !== "string" ||
    !(tokenBudget === null || typeof tokenBudget === "number")
  )
    throw new Error("Invalid native Goal");
  // The official API does not expose the native UUID. Bind the receipt to the
  // public creation identity and definition without storing the objective.
  const identity = createHash("sha256")
    .update(JSON.stringify([id, createdAt, objective, tokenBudget]))
    .digest("hex");
  return { status, identity, revision: updatedAt };
}

const sourceKinds = [
  "cli",
  "vscode",
  "exec",
  "appServer",
  "subAgent",
  "subAgentReview",
  "subAgentCompact",
  "subAgentThreadSpawn",
  "subAgentOther",
  "unknown",
];

/** Single owner beside the Native process, independent of Gateway/Host sessions. */
export function startGoalMaintenance(
  directory: string,
  request: NativeRequest,
  options: {
    journalDirectory?: string;
    restoreRuntime?: boolean;
    releasePaused?: () => boolean;
  } = {},
) {
  const flag = join(directory, "codex-admission.paused");
  const journalDirectory = options.journalDirectory ?? directory;
  const journal = join(journalDirectory, "codex-maintenance-goals.json");
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let work: Promise<void> = Promise.resolve();
  let receipts: Map<string, Receipt> | undefined;
  let catalogAt = 0;
  let reported = false;

  async function fenced(): Promise<boolean> {
    if (options.releasePaused?.()) return true;
    return access(flag).then(
      () => true,
      (error) => {
        if (!missing(error)) throw error;
        return false;
      },
    );
  }

  async function load() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(journal, "utf8"));
    } catch (error) {
      if (missing(error)) return new Map<string, Receipt>();
      throw error;
    }
    if (!Array.isArray(parsed)) throw new Error("Invalid Goal maintenance journal");
    const entries = new Map<string, Receipt>();
    for (const entry of parsed) {
      const { threadId, identity, pausedAt, loaded, revision } = object(entry);
      if (
        typeof threadId !== "string" ||
        typeof identity !== "string" ||
        !/^[a-f0-9]{64}$/u.test(identity) ||
        typeof pausedAt !== "number" ||
        typeof loaded !== "boolean" ||
        !(revision === null || typeof revision === "number") ||
        entries.has(threadId)
      )
        throw new Error("Invalid Goal maintenance receipt");
      entries.set(threadId, { threadId, identity, pausedAt, loaded, revision });
    }
    return entries;
  }

  async function save(threadId: string, receipt?: Receipt) {
    const next = new Map(receipts);
    if (receipt) next.set(threadId, receipt);
    else next.delete(threadId);
    const temp = journal + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, JSON.stringify([...next.values()]) + "\n", { mode: 0o600, flag: "wx", flush: true });
      await rename(temp, journal);
      receipts = next;
      if (process.platform !== "win32") {
        const parent = await open(journalDirectory, "r");
        try {
          await parent.sync();
        } finally {
          await parent.close();
        }
      }
    } finally {
      await rm(temp, { force: true });
    }
  }

  async function* pages(method: string, params: Record<string, unknown>) {
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      if (stopped) return;
      const page = object(await request(method, { ...params, limit: 100, ...(cursor ? { cursor } : {}) }));
      if (!Array.isArray(page.data)) throw new Error("Invalid native Thread list");
      yield page.data as unknown[];
      if (page.nextCursor == null) return;
      if (typeof page.nextCursor !== "string" || seen.has(page.nextCursor))
        throw new Error("Native Thread list did not advance");
      cursor = page.nextCursor;
      seen.add(cursor);
    } while (!stopped);
  }

  const read = async (threadId: string) => goalFrom(await request("thread/goal/get", { threadId }), threadId);
  const set = async (threadId: string, status: "paused" | "active") =>
    goalFrom(await request("thread/goal/set", { threadId, status, origin: "automatic" }), threadId);
  const isCold = async (threadId: string) => {
    const thread = object(object(await request("thread/read", { threadId, includeTurns: false })).thread);
    if (thread.id !== threadId) throw new Error("Native Thread status unavailable");
    return object(thread.status).type === "notLoaded";
  };
  const owns = (receipt: Receipt, goal: Goal | null) =>
    goal?.status === "paused" && receipt.identity === goal.identity && receipt.revision === goal.revision;

  async function pause(threadId: string, loaded: boolean) {
    const goal = await read(threadId);
    if (goal?.status !== "active" || stopped || !(await fenced())) return;
    const receipt: Receipt = { threadId, identity: goal.identity, pausedAt: Date.now(), loaded, revision: null };
    await save(threadId, receipt);
    // Reads and journal I/O can race with an operator's action or marker removal.
    const current = await read(threadId);
    if (
      current?.status !== "active" ||
      current.identity !== goal.identity ||
      current.revision !== goal.revision ||
      stopped ||
      !(await fenced())
    ) {
      await save(threadId);
      return;
    }
    const paused = await set(threadId, "paused");
    if (paused?.status !== "paused" || paused.identity !== receipt.identity)
      throw new Error("Goal pause was not confirmed");
    await save(threadId, { ...receipt, revision: paused.revision });
  }

  async function reconcile() {
    receipts ??= await load();
    let hadError = false;
    const visit = async (threadId: string, loaded: boolean) => {
      try {
        await pause(threadId, loaded);
      } catch {
        hadError = true;
      }
    };
    if (await fenced()) {
      const loaded = new Set<string>();
      for await (const page of pages("thread/loaded/list", {})) {
        for (const threadId of page) {
          if (stopped || !(await fenced())) return;
          if (typeof threadId !== "string") continue;
          loaded.add(threadId);
          await visit(threadId, true);
        }
      }
      // Recheck the live set every tick. Cold catalog discovery can be much larger.
      if (Date.now() >= catalogAt) {
        catalogAt = Date.now() + 10_000;
        for await (const page of pages("thread/list", { sourceKinds, useStateDbOnly: true })) {
          for (const row of page) {
            if (stopped || !(await fenced())) return;
            const threadId = object(row).id;
            if (typeof threadId === "string" && !loaded.has(threadId)) await visit(threadId, false);
          }
        }
      }
    } else {
      catalogAt = 0;
      for (const [threadId, receipt] of receipts) {
        if (stopped || (await fenced())) return;
        try {
          const goal = await read(threadId);
          // An unacknowledged pause could be the user's. Never claim it.
          if (receipt.revision === null && goal?.status === "paused" && receipt.identity === goal.identity) {
            hadError = true;
            continue;
          }
          const needsWorkspaceLoad = receipt.loaded && options.restoreRuntime === false;
          if (
            needsWorkspaceLoad &&
            goal?.status === "active" &&
            goal.identity === receipt.identity &&
            (await isCold(threadId))
          )
            continue;
          if (owns(receipt, goal)) {
            // Only conversations that had a live runtime before maintenance
            // need one recreated after a Native process restart.
            if (receipt.loaded && options.restoreRuntime !== false) {
              if ((await isCold(threadId)) && !stopped && !(await fenced()))
                await request("thread/resume", { threadId, excludeTurns: true });
            }
            const current = await read(threadId);
            if (stopped || (await fenced())) return;
            if (owns(receipt, current)) {
              const resumed = await set(threadId, "active");
              if (resumed?.status !== "active" || resumed.identity !== receipt.identity)
                throw new Error("Goal resume was not confirmed");
              // The active notification wakes the authorized Host. Keep the
              // receipt until Native confirms that Host loaded the conversation.
              if (needsWorkspaceLoad && (await isCold(threadId))) continue;
            }
          }
          await save(threadId);
        } catch {
          hadError = true;
        }
      }
    }
    if (hadError) throw new Error("Goal maintenance reconciliation did not settle");
  }

  const sweep = (full = false) => {
    const next = work.then(() => {
      if (stopped) return;
      if (full) catalogAt = 0;
      return reconcile();
    });
    work = next.catch(() => {});
    return next;
  };

  const tick = () => {
    if (stopped) return;
    void sweep()
      .then(
        () => {
          reported = false;
        },
        () => {
          if (!reported && !stopped) console.warn("[codex-core] Goal maintenance reconciliation is incomplete");
          reported = true;
        },
      )
      .finally(() => {
        if (!stopped) {
          timer = setTimeout(tick, 250);
          timer.unref();
        }
      });
  };
  tick();
  return {
    reconcileNow: () => sweep(true),
    async close() {
      stopped = true;
      clearTimeout(timer);
      await work;
    },
  };
}

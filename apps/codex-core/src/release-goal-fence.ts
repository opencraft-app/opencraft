import { randomUUID } from "node:crypto";
import { open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

type Fence = { id: string; paused: boolean };
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{32}$/u.test(id);

/** The native owner serializes the flag with Goal reconciliation. Its state
 * travels with the runtime directory when a release switches binaries. */
export async function openReleaseGoalFence(directory: string) {
  const path = join(directory, "release-goal-fence.json");
  const stored: unknown = await readFile(path, "utf8").then(JSON.parse, (error) => {
    if (error?.code === "ENOENT") return null;
    throw error;
  });
  let state: Fence | null = null;
  if (stored !== null) {
    if (
      !stored ||
      typeof stored !== "object" ||
      !("id" in stored) ||
      !validId(stored.id) ||
      !("paused" in stored) ||
      typeof stored.paused !== "boolean"
    )
      throw new Error("Invalid release Goal fence");
    state = { id: stored.id, paused: stored.paused };
  }
  let tail: Promise<unknown> = Promise.resolve();
  return {
    paused: () => state?.paused === true,
    set(id: unknown, paused: unknown, reconcile: () => Promise<void>) {
      const next = tail.then(async () => {
        if (!validId(id) || typeof paused !== "boolean") throw new Error("Invalid release Goal fence request");
        if (state?.id !== id && state?.paused) throw new Error("Release Goal fence belongs to another window");
        if (state?.id !== id && !paused) return { id, paused };
        if (state?.id === id && !state.paused && paused) throw new Error("Release Goal fence already closed");
        if (state?.id !== id || state.paused !== paused) {
          const temp = path + "." + randomUUID() + ".tmp";
          try {
            await writeFile(temp, JSON.stringify({ id, paused }), { mode: 0o600, flag: "wx", flush: true });
            await rename(temp, path);
            state = { id, paused };
            if (process.platform !== "win32") {
              const parent = await open(directory, "r");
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
        await reconcile();
        return { id, paused };
      });
      tail = next.catch(() => {});
      return next;
    },
  };
}

import type { ConfirmedArchiveState } from "./types.js";

// Codex's Thread has no archive flag. Its persisted rollout location distinguishes
// active and archived sessions, including when both have status "notLoaded".
export function rolloutArchiveState(thread: Record<string, unknown>): ConfirmedArchiveState | undefined {
  if (typeof thread.path !== "string") return;
  const path = thread.path.replaceAll("\\", "/");
  if (/\/archived_sessions\/rollout-[^/]+\.jsonl(?:\.zst)?$/u.test(path)) return "archived";
  if (/\/sessions\/\d{4}\/\d{2}\/\d{2}\/rollout-[^/]+\.jsonl(?:\.zst)?$/u.test(path)) return "active";
}

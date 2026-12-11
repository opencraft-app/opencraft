import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileStateDocumentStore } from "@opencraft/document-storage/state-file";
import { releaseMaintenanceWindow } from "../../apps/headless-server/src/release-maintenance-window.js";

const plan = { id: "a".repeat(32), version: "2026.12.11", startedAtMs: 1, expectedDurationMs: 60_000 };

test("after restart, the same release can exit maintenance even if killed before quiescence", async () => {
  const directory = await mkdtemp(join(tmpdir(), "release-maintenance-"));
  try {
    let mode = releaseMaintenanceWindow(fileStateDocumentStore(directory), "site");
    await mode.begin(plan);
    mode = releaseMaintenanceWindow(fileStateDocumentStore(directory), "site");
    assert.deepEqual(await mode.read(), { ...plan, phase: "quiescing" });
    await assert.rejects(mode.advance("b".repeat(32), "recovering"), /release_window_owned/);
    await mode.advance(plan.id, "recovering");
    await mode.advance(plan.id, "finished");
    assert.equal((await mode.begin(plan)).phase, "finished", "retry of begin cannot reopen the same window");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a late exit from the previous transaction cannot reopen admission in the current one", async () => {
  const directory = await mkdtemp(join(tmpdir(), "release-maintenance-"));
  try {
    const mode = releaseMaintenanceWindow(fileStateDocumentStore(directory), "site");
    await mode.begin(plan);
    const next = { ...plan, id: "b".repeat(32), startedAtMs: 2 };
    await assert.rejects(mode.begin(next), /release_window_owned/);
    await mode.advance(plan.id, "quiesced");
    await mode.advance(plan.id, "recovering");
    await mode.advance(plan.id, "finished");
    await mode.begin(next);
    await assert.rejects(mode.advance(plan.id, "finished"), /release_window_owned/);
    await assert.rejects(mode.begin(plan), /release_window_owned/);
    assert.deepEqual(await mode.read(), { ...next, phase: "quiescing" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

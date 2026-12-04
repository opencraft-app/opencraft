import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { CONVERSATION_SCHEDULE_MIGRATIONS } from "@opencraft/host-schedules";
import { OPENCRAFT_HOST_STATE_CURRENT_MIGRATIONS } from "@opencraft/opencraft-daemon/opencraft-host-state-database";
import { ThreadQueueStore } from "@opencraft/thread-queue";
import { acquireProcessWriter, nodeSqlDatabase, openManagedDatabase } from "@opencraft/sqlite-node";

const exec = promisify(execFile);
const entry = new URL("../../scripts/admin/automation-migrate.ts", import.meta.url);
const run = async (directory: string, action: string) =>
  JSON.parse((await exec(process.execPath, ["--import", "tsx", entry.pathname, directory, action])).stdout);

function open(directory: string) {
  return openManagedDatabase({
    path: join(directory, "conversation-schedules.sqlite"),
    schemaId: "host-schedules",
    migrations: CONVERSATION_SCHEDULE_MIGRATIONS,
  }).database;
}

// The affected release stops at input-delivery-lifecycle (v17).
function openLegacyCodexQueue(directory: string) {
  return openManagedDatabase({
    path: join(directory, "codex/opencraft-host-state.sqlite"),
    migrations: OPENCRAFT_HOST_STATE_CURRENT_MIGRATIONS.slice(0, 17),
  }).database;
}

test("the offline CLI accounts for every legacy row, repeats the receipt, and fences backup restoration", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "oc-automation-migrate-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  const at = 1_800_000_000_000;
  const active = {
    id: "same-id",
    threadId: "bridge:codex:fixture",
    nextRunAt: at,
    status: "active",
    intervalMinutes: 15,
    timeZone: "Asia/Shanghai",
    window: { startAt: null, endAt: at + 30 * 60_000, weekdays: [0, 1, 2, 3, 4, 5, 6] },
    prompt: "Follow up",
    createdBy: "A display name",
    permissions: "read-only",
    skills: ["daily"],
    revision: 4,
    updatedAt: at - 1000,
  };
  const paused = { ...active, threadId: "pi_fixture", status: "paused", createdBy: null };
  const occurrence = {
    id: "schedule:same-id:" + at,
    scheduleId: active.id,
    threadId: active.threadId,
    scheduledAt: at,
    state: "submitting",
    turnId: null,
    updatedAt: at,
  };
  const orphan = {
    ...occurrence,
    id: "orphan-run",
    scheduleId: "deleted-plan",
    threadId: "missing",
    state: "completed",
  };
  for (const [engine, plan] of [
    ["codex", active],
    ["pi", paused],
  ] as const) {
    const db = open(join(source, engine));
    db.prepare("INSERT INTO schedules VALUES (?, ?)").run(plan.threadId, JSON.stringify(plan));
    if (engine === "codex") {
      for (const value of [occurrence, orphan])
        db.prepare("INSERT INTO schedule_runs VALUES (?, ?, ?)").run(value.id, value.threadId, JSON.stringify(value));
    }
    db.close();
  }
  const host = openLegacyCodexQueue(source);
  const queue = new ThreadQueueStore(nodeSqlDatabase(host));
  const queuedInput = [{ type: "text", text: "Scheduled input already staged by the old owner" }];
  queue.add(occurrence.threadId, occurrence.id, queuedInput);
  queue.add(occurrence.threadId, "ordinary-queued-message", [{ type: "text", text: "Regular queued input" }]);
  host.close();
  const restored = join(root, "restored");
  await cp(source, restored, { recursive: true });

  const release = acquireProcessWriter(join(source, "server.lock"));
  try {
    await assert.rejects(run(source, "import"), /Writer lock/u);
  } finally {
    release();
  }
  const result = await run(source, "import");
  assert.deepEqual(await run(source, "import"), result);
  assert.deepEqual(result.plans, { imported: 0, archived: 2 });
  assert.deepEqual(result.runs, { imported: 0, archived: 2 });
  const archive = JSON.parse(await readFile(join(source, result.archive), "utf8"));
  assert.deepEqual(
    archive.plans.map((row: any) => row.value),
    [active, paused],
  );
  assert.equal(new Set(archive.plans.map((row: any) => row.id)).size, 2);
  assert.deepEqual(
    archive.runs.map((row: any) => row.value),
    [orphan, occurrence],
  );
  assert.equal(archive.runs[1].requiresReconciliation, true);

  assert.deepEqual(await run(restored, "prepare-rollback"), { plansPaused: 1, occurrencesFenced: 1 });
  assert.deepEqual(await run(restored, "prepare-rollback"), { plansPaused: 0, occurrencesFenced: 0 });
  for (const directory of [source, restored]) {
    const host = openLegacyCodexQueue(directory);
    try {
      const queue = new ThreadQueueStore(nodeSqlDatabase(host));
      assert.equal(queue.findByClientId(occurrence.threadId, occurrence.id)?.state, "discarded");
      assert.equal(queue.findByClientId(occurrence.threadId, "ordinary-queued-message")?.state, "queued");
    } finally {
      host.close();
    }
  }
  const db = open(join(restored, "codex"));
  try {
    assert.deepEqual(JSON.parse(String(db.prepare("SELECT value FROM schedules").get()?.value)), {
      ...active,
      status: "paused",
    });
    assert.deepEqual(
      JSON.parse(String(db.prepare("SELECT value FROM schedule_runs WHERE id=?").get(occurrence.id)?.value)),
      { ...occurrence, state: "unknown" },
    );
  } finally {
    db.close();
  }
});

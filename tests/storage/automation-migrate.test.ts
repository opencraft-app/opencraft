import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { promisify } from "node:util";
import { CONVERSATION_SCHEDULE_MIGRATIONS } from "@opencraft/host-schedules";
import { OPENCRAFT_HOST_STATE_CURRENT_MIGRATIONS } from "@opencraft/opencraft-daemon/opencraft-host-state-database";
import { openServerDatabase, SERVER_MIGRATIONS } from "@opencraft/storage-node/server";
import { ThreadQueueStore } from "@opencraft/thread-queue";
import { acquireProcessWriter, nodeSqlDatabase, openManagedDatabase } from "@opencraft/sqlite-node";

const exec = promisify(execFile);
const entry = new URL("../../scripts/admin/automation-migrate.ts", import.meta.url);
const manifestScript = new URL("../../scripts/container-deployment/gateway-composition-manifest.mjs", import.meta.url);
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
  const dsh = { ...paused, threadId: "dsh_fixture" };
  const dshAcp = { ...paused, threadId: "dsh_acp_fixture" };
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
    ["agent", dshAcp],
    ["agent", dsh],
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
  await writeFile(join(source, "machine-id"), "1ec536df-8c2d-4353-8ff2-306201de0311\n");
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
  assert.deepEqual(result.plans, { imported: 3, archived: 1 });
  assert.deepEqual(result.runs, { imported: 1, archived: 1 });
  const archive = JSON.parse(await readFile(join(source, result.archive), "utf8"));
  assert.deepEqual(
    archive.plans.map((row: any) => row.value),
    [dshAcp, dsh, active, paused],
  );
  assert.equal(new Set(archive.plans.map((row: any) => row.id)).size, 4);
  assert.deepEqual(
    archive.runs.map((row: any) => row.value),
    [orphan, occurrence],
  );
  assert.equal(archive.runs[1].requiresReconciliation, true);

  const server = await openServerDatabase(source);
  try {
    const [acpArchive, dshImport] = archive.plans.filter((plan: any) => plan.source === "agent");
    assert.equal(acpArchive.disposition, "archived");
    assert.equal(dshImport.disposition, "imported");
    const definition = server.database.prepare("SELECT value FROM project_automations WHERE id=?");
    assert.equal(definition.get(acpArchive.id), undefined);
    const dshTask = JSON.parse(String(definition.get(dshImport.id)?.value));
    assert.equal(dshTask.serverId, "server:1ec536df-8c2d-4353-8ff2-306201de0311:dsh");
    assert.equal(dshTask.target.threadId, dsh.threadId);
    assert.equal(dshTask.target.environment, "opencraft-server");
    assert.equal(dshTask.legacy.status, "paused");
    assert.equal(dshTask.enabled, false);
    assert.equal(dshTask.blockedReason, "authorization_required");
    const codexId = archive.plans.find((plan: any) => plan.source === "codex").id;
    const task = JSON.parse(
      String(server.database.prepare("SELECT value FROM project_automations WHERE id=?").get(codexId)?.value),
    );
    assert.equal(task.blockedReason, "authorization_required");
    assert.equal(task.enabled, false);
    assert.equal(task.grantId, "");
    assert.equal(task.creatorActorId, "");
    assert.equal(task.legacy.createdBy, active.createdBy);
    assert.equal(task.legacy.permissions, active.permissions);
    assert.deepEqual(task.legacy.skills, active.skills);
    assert.equal(task.schedule.nextRunAt, at);
    assert.deepEqual(task.schedule.window, active.window);
    const run = JSON.parse(
      String(server.database.prepare("SELECT value FROM automation_runs WHERE key=?").get(task.reviewRunKey)?.value),
    );
    assert.equal(run.occurrenceId, occurrence.id);
    assert.equal(run.state, "unknown");
    assert.deepEqual(run.result.legacy, occurrence);
    assert.equal(server.database.prepare("SELECT COUNT(*) AS count FROM automation_grants").get()?.count, 0);
  } finally {
    await server.close();
  }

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

test("the offline CLI uses the verified product storage composition", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "oc-automation-product-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "data"), pack = join(root, "composition");
  await mkdir(directory, { mode: 0o700 });
  await mkdir(pack);
  const extension = {
    version: 1, name: "fixture_settings",
    sql: "CREATE TABLE fixture_settings (id INTEGER PRIMARY KEY, value TEXT)",
  };
  const legacy = [...SERVER_MIGRATIONS, { ...extension, version: SERVER_MIGRATIONS.length + 1 }];
  const migrations = {
    extensions: [{ id: "fixture", objectPrefix: "fixture_", migrations: [extension] }],
    lineages: [{ id: "fixture-legacy", migrations: legacy, adopts: [
      ...SERVER_MIGRATIONS.map(({ version }) => [{ family: "core", version }]),
      [{ family: "fixture", version: 1 }],
    ] }],
  };
  const path = join(directory, "opencraft-server.sqlite");
  const seeded = openManagedDatabase({ path, migrations: legacy, legacyPolicy: "reject" });
  seeded.database.exec("INSERT INTO fixture_settings VALUES (1, 'keep')");
  seeded.database.close();
  await writeFile(join(pack, "composition.mjs"),
    `export const gatewayCompositionApi=1; export const createGatewayComposition=()=>({serverMigrations:${JSON.stringify(migrations)}});`);
  const manifest = (await exec(process.execPath, [manifestScript.pathname, pack])).stdout;
  await writeFile(join(pack, "manifest.json"), manifest);
  const env = { ...process.env, OPENCRAFT_GATEWAY_COMPOSITION_DIRECTORY: pack,
    OPENCRAFT_GATEWAY_COMPOSITION_SHA256: createHash("sha256").update(manifest).digest("hex") };
  const importSchedules = async () => JSON.parse(
    (await exec(process.execPath, ["--import", "tsx", entry.pathname, directory, "import"], { env })).stdout,
  );
  const result = await importSchedules();
  assert.deepEqual(result.plans, { imported: 0, archived: 0 });
  assert.deepEqual(await importSchedules(), result);
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(database.prepare("SELECT value FROM fixture_settings WHERE id=1").get()?.value, "keep");
    assert.equal(database.prepare("SELECT version FROM schema_extension_migrations WHERE family='fixture'").get()?.version, 1);
  } finally {
    database.close();
  }
});

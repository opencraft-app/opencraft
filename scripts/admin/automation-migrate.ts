#!/usr/bin/env node
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { CONVERSATION_SCHEDULE_MIGRATIONS } from "@opencraft/host-schedules";
import { acquireProcessWriter, nodeSqlDatabase, openManagedDatabase } from "@opencraft/sqlite-node";
import { OPENCRAFT_HOST_STATE_CURRENT_MIGRATIONS } from "@opencraft/opencraft-daemon/opencraft-host-state-database";
import { ThreadQueueStore } from "@opencraft/thread-queue";

const sources = ["agent", "codex", "pi"] as const;
const archiveName = "legacy-automation-archive.json";
const databaseName = "conversation-schedules.sqlite";
const migrations = { schemaId: "host-schedules", migrations: CONVERSATION_SCHEDULE_MIGRATIONS } as const;
const planStates = new Set(["active", "paused", "completed", "deleted"]);
const runStates = new Set(["waiting", "submitting", "running", "unknown", "completed", "failed", "reviewed"]);
const changesOnRestore = new Set(["waiting", "submitting", "running"]);

function info(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

function scheduleStores(directory: string) {
  return sources.flatMap((source) => {
    const owner = join(directory, source);
    const folder = info(owner);
    if (!folder) return [];
    if (!folder.isDirectory()) throw new Error(`Invalid legacy schedule directory: ${source}`);
    const path = join(owner, databaseName);
    const file = info(path);
    if (!file) {
      if (["-wal", "-shm", "-journal"].some((suffix) => info(path + suffix))) {
        throw new Error(`Legacy schedule database is missing its main file: ${source}`);
      }
      return [];
    }
    if (!file.isFile() || file.nlink !== 1 || file.uid !== process.getuid?.()) {
      throw new Error(`Legacy schedule database must be an owned, unlinked regular file: ${source}`);
    }
    return [{ source, path }];
  });
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function decode(value: unknown, states: ReadonlySet<string>, source: string) {
  const parsed: unknown = JSON.parse(String(value));
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("id" in parsed) ||
    typeof parsed.id !== "string" ||
    !("threadId" in parsed) ||
    typeof parsed.threadId !== "string"
  ) {
    throw new Error(`Invalid legacy schedule record: ${source}`);
  }
  const state = "state" in parsed ? parsed.state : "status" in parsed ? parsed.status : undefined;
  if (typeof state !== "string" || !states.has(state)) {
    throw new Error(`Invalid legacy schedule state: ${source}`);
  }
  return { value: parsed, state, id: parsed.id, threadId: parsed.threadId };
}

function snapshot(stores: ReturnType<typeof scheduleStores>) {
  const plans = [],
    runs = [];
  for (const { source, path } of stores) {
    const { database } = openManagedDatabase({ ...migrations, path, readOnly: { minimumVersion: 1 } });
    try {
      for (const row of database.prepare("SELECT thread_id, value FROM schedules ORDER BY thread_id").all()) {
        const plan = decode(row.value, planStates, source);
        if (row.thread_id !== plan.threadId) throw new Error(`Legacy plan thread identity mismatch: ${source}`);
        const id = "legacy-" + digest(JSON.stringify([source, plan.threadId, plan.id])).slice(0, 32);
        plans.push({ source, id, disposition: "archived", value: plan.value });
      }
      for (const row of database.prepare("SELECT id, thread_id, value FROM schedule_runs ORDER BY id").all()) {
        const run = decode(row.value, runStates, source);
        if (row.id !== run.id || row.thread_id !== run.threadId)
          throw new Error(`Legacy occurrence identity mismatch: ${source}`);
        const requiresReconciliation = run.state === "unknown" || changesOnRestore.has(run.state);
        runs.push({
          source,
          occurrenceId: run.id,
          threadId: run.threadId,
          disposition: "archived",
          requiresReconciliation,
          value: run.value,
        });
      }
    } finally {
      database.close();
    }
  }
  return { version: 1, sources: stores.map(({ source }) => source), plans, runs };
}

function publishArchive(directory: string, bytes: string) {
  const target = join(directory, archiveName);
  const existing = info(target);
  if (existing) {
    if (
      !existing.isFile() ||
      (existing.mode & 0o077) !== 0 ||
      existing.nlink !== 1 ||
      existing.uid !== process.getuid?.() ||
      readFileSync(target, "utf8") !== bytes
    ) {
      throw new Error("Legacy schedule archive differs from the source snapshot");
    }
    return;
  }
  const pending = join(directory, `.${archiveName}.${randomUUID()}.tmp`);
  try {
    writeFileSync(pending, bytes, { flag: "wx", mode: 0o600, flush: true });
    renameSync(pending, target);
  } finally {
    rmSync(pending, { force: true });
  }
  const fd = openSync(directory, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function fenceCodexQueue(directory: string, runs: ReturnType<typeof snapshot>["runs"]) {
  const codexRuns = runs.filter(({ source }) => source === "codex");
  if (!codexRuns.length) return;
  const candidates = ["opencraft-host-state.sqlite", "codex-host-queue.sqlite"]
    .map((name) => join(directory, "codex", name))
    .filter((path) => info(path));
  if (!candidates.length) return;
  const [path] = candidates;
  const file = info(path);
  if (candidates.length !== 1 || !file?.isFile() || file.nlink !== 1 || file.uid !== process.getuid?.()) {
    throw new Error("Cannot identify the legacy Codex Host queue");
  }
  const reader = openManagedDatabase({
    path,
    migrations: OPENCRAFT_HOST_STATE_CURRENT_MIGRATIONS,
    readOnly: { minimumVersion: 1 },
  });
  reader.database.close();
  // Rollback must leave the restored queue schema readable by the old owner.
  const { database } = openManagedDatabase({
    path,
    migrations: OPENCRAFT_HOST_STATE_CURRENT_MIGRATIONS.slice(0, reader.outcome.appliedVersion),
    legacyPolicy: "reject",
  });
  try {
    const sql = nodeSqlDatabase(database);
    const queue = new ThreadQueueStore(sql, { recoverPending: false });
    sql.transaction(() => {
      for (const { threadId, occurrenceId } of codexRuns) {
        const row = queue.findByClientId(threadId, occurrenceId);
        if (row?.state === "queued") {
          // A pre-admission row remains in history as discarded. Its legacy
          // occurrence remains available for reconciliation under the same ID.
          queue.delete(threadId, row.id);
        } else if (row?.state === "dispatching" || row?.state === "steering") {
          queue.settle(threadId, row.id, "unknown", "execution-interrupted");
        }
      }
    });
  } finally {
    database.close();
  }
}

function fenceRestoredStores(stores: ReturnType<typeof scheduleStores>) {
  // If an I/O failure interrupts the write pass, repeat it while stopped.
  let plansPaused = 0,
    occurrencesFenced = 0;
  for (const { path } of stores) {
    const { database } = openManagedDatabase({ ...migrations, path });
    try {
      database.exec("BEGIN IMMEDIATE");
      plansPaused += Number(
        database
          .prepare(
            `UPDATE schedules
        SET value=json_set(value, '$.status', 'paused') WHERE json_extract(value, '$.status')='active'`,
          )
          .run().changes,
      );
      occurrencesFenced += Number(
        database
          .prepare(
            `UPDATE schedule_runs
        SET value=json_set(value, '$.state', 'unknown')
        WHERE json_extract(value, '$.state') IN ('waiting', 'submitting', 'running')`,
          )
          .run().changes,
      );
      database.exec("COMMIT");
    } finally {
      database.close();
    }
  }
  return { plansPaused, occurrencesFenced };
}

const [requestedDirectory, action] = process.argv.slice(2);
if (
  !requestedDirectory ||
  !isAbsolute(requestedDirectory) ||
  process.argv.length !== 4 ||
  (action !== "import" && action !== "prepare-rollback")
) {
  throw new Error("Usage: automation-migrate /absolute/server-data import|prepare-rollback");
}
const directory = realpathSync(requestedDirectory);
const root = lstatSync(directory);
if (!root.isDirectory() || root.uid !== process.getuid?.() || (root.mode & 0o077) !== 0) {
  throw new Error("Server data directory must be owned and private");
}

const releases = [];
try {
  // Gateway owns server.lock. The other locks cover the independent Linux
  // and Compose Host owners when present in this installation.
  for (const name of [
    "server.lock",
    "native-host.lock",
    "pi-owner.lock",
    "agent/.daemon-storage-owner.lock",
    "codex/host-overlays-owner/.codex-writer.sqlite",
  ]) {
    const path = join(directory, name);
    const existing = info(path);
    if (!existing && name !== "server.lock") continue;
    if (existing && (!existing.isFile() || existing.nlink !== 1)) {
      throw new Error(`Writer lock must be an unlinked regular file: ${name}`);
    }
    releases.push(acquireProcessWriter(path));
  }
  const stores = scheduleStores(directory);
  const archive = snapshot(stores);
  if (action === "import") {
    const bytes = JSON.stringify(archive) + "\n";
    publishArchive(directory, bytes);
    fenceCodexQueue(directory, archive.runs);
    console.log(
      JSON.stringify({
        version: archive.version,
        archive: archiveName,
        sha256: digest(bytes),
        plans: { imported: 0, archived: archive.plans.length },
        runs: { imported: 0, archived: archive.runs.length },
      }),
    );
  } else {
    fenceCodexQueue(directory, archive.runs);
    console.log(JSON.stringify(fenceRestoredStores(stores)));
  }
} finally {
  for (const release of releases.reverse()) release();
}

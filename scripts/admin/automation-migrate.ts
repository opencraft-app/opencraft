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
import { isRuntimeMachineId, validScheduleCalendar, validScheduleWindow } from "@opencraft/appserver-protocol";
import { conversationRef } from "@opencraft/appserver-protocol/collaboration";
import {
  importedRunKey,
  parseExistingConversationTarget,
  type Automation,
  type AutomationRun,
} from "../../packages/access-control/src/automation.js";
import { writeImportedAutomations } from "../../packages/access-control/src/automation-import.js";
import { installServerMigrationComposition, openServerDatabase } from "../../packages/storage-node/src/server/index.js";
import { prepareProductServerMigrations } from "@opencraft/storage-node/server-composition";
import { openConversationScheduleStore } from "@opencraft/host-schedules";
import { acquireProcessWriter } from "@opencraft/sqlite-node";
import { OpenCraftHostStateDatabase } from "@opencraft/opencraft-daemon/opencraft-host-state-database";
import { ThreadQueueStore } from "@opencraft/thread-queue";
import { loadGatewayComposition } from "../container-deployment/gateway-composition.mjs";

const sources = ["agent", "codex", "pi"] as const;
const archiveName = "legacy-automation-archive.json";
const databaseName = "conversation-schedules.sqlite";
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

function projectPlan(
  plan: ReturnType<typeof decode>,
  id: string,
  source: (typeof sources)[number],
  machineId: string | null,
): Automation | null {
  if (!machineId || plan.state === "deleted") return null;
  const value = plan.value as Record<string, unknown>;
  const nextRunAt = value.nextRunAt;
  const intervalMinutes = value.intervalMinutes ?? null;
  const calendar = value.calendar ?? null;
  const window = value.window ?? null;
  const skills = value.skills ?? [];
  const { timeZone, revision, updatedAt, createdBy, permissions } = value;
  if (
    typeof nextRunAt !== "number" ||
    !Number.isSafeInteger(nextRunAt) ||
    nextRunAt < 0 ||
    typeof timeZone !== "string" ||
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    typeof updatedAt !== "number" ||
    !Number.isSafeInteger(updatedAt) ||
    updatedAt < 0 ||
    (intervalMinutes !== null &&
      (typeof intervalMinutes !== "number" ||
        !Number.isInteger(intervalMinutes) ||
        intervalMinutes < 1 ||
        intervalMinutes > 525600)) ||
    (calendar !== null && (!validScheduleCalendar(calendar) || intervalMinutes !== null)) ||
    (window !== null && !validScheduleWindow(window)) ||
    (createdBy != null && typeof createdBy !== "string") ||
    (permissions != null && typeof permissions !== "string") ||
    !Array.isArray(skills) ||
    skills.length > 32 ||
    skills.some((skill) => typeof skill !== "string" || !skill.trim() || skill.length > 512)
  )
    return null;
  if (plan.state !== "active" && plan.state !== "paused" && plan.state !== "completed") return null;
  const engine = source === "agent" ? "dsh" : source;
  if (engine === "dsh" && plan.threadId.startsWith("dsh_acp_")) return null;
  const serverId = `server:${machineId}:${engine}`;
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format(nextRunAt);
    conversationRef({ serverId, threadId: plan.threadId });
    const suffix = skills.length
      ? `

Use these installed skills for this task: ${skills.join(", ")}`
      : "";
    const target = parseExistingConversationTarget({
      kind: "existing-conversation",
      threadId: plan.threadId,
      prompt: typeof value.prompt === "string" ? value.prompt + suffix : value.prompt,
    });
    return {
      id,
      serverId,
      projectId: null,
      creatorActorId: "",
      revision,
      enabled: false,
      grantId: "",
      blockedReason: "authorization_required",
      permissionProfile: permissions ?? "",
      target: { ...target, environment: source === "codex" ? "local-codex" : "opencraft-server" },
      schedule: { kind: "imported", nextRunAt, anchorAt: nextRunAt, intervalMinutes, timeZone, calendar, window },
      legacy: {
        scheduleId: plan.id,
        status: plan.state,
        createdBy: createdBy ?? null,
        permissions: permissions ?? null,
        skills,
      },
      concurrencyPolicy: "skip",
      failurePolicy: { consecutiveFailures: 3 },
      createdAt: updatedAt,
    };
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError || (error instanceof Error && "code" in error))
      return null;
    throw error;
  }
}

function projectRun(task: Automation, run: ReturnType<typeof decode>): AutomationRun | null {
  const value = run.value as Record<string, unknown>;
  if (typeof value.scheduledAt !== "number" || !Number.isSafeInteger(value.scheduledAt) || value.scheduledAt < 0)
    return null;
  const state =
    run.state === "completed" || run.state === "failed" ? run.state : run.state === "reviewed" ? "skipped" : "unknown";
  return {
    key: importedRunKey(task.id, run.id),
    occurrenceId: run.id,
    automationId: task.id,
    revision: task.revision,
    state,
    at: value.scheduledAt,
    result: { legacy: run.value },
  };
}

function snapshot(stores: ReturnType<typeof scheduleStores>, machineId: string | null = null) {
  const plans = [],
    runs = [];
  const tasks = new Map<string, Automation>();
  const history: AutomationRun[] = [];
  for (const { source, path } of stores) {
    const { database } = openConversationScheduleStore(path, "read");
    try {
      for (const row of database.prepare("SELECT thread_id, value FROM schedules ORDER BY thread_id").all()) {
        const plan = decode(row.value, planStates, source);
        if (row.thread_id !== plan.threadId) throw new Error(`Legacy plan thread identity mismatch: ${source}`);
        const id = "legacy-" + digest(JSON.stringify([source, plan.threadId, plan.id])).slice(0, 32);
        const task = projectPlan(plan, id, source, machineId);
        if (task) tasks.set(JSON.stringify([source, plan.threadId, plan.id]), task);
        plans.push({ source, id, disposition: task ? "imported" : "archived", value: plan.value });
      }
      for (const row of database.prepare("SELECT id, thread_id, value FROM schedule_runs ORDER BY id").all()) {
        const run = decode(row.value, runStates, source);
        if (row.id !== run.id || row.thread_id !== run.threadId)
          throw new Error(`Legacy occurrence identity mismatch: ${source}`);
        const requiresReconciliation = run.state === "unknown" || changesOnRestore.has(run.state);
        const task = tasks.get(
          JSON.stringify([source, run.threadId, (run.value as Record<string, unknown>).scheduleId]),
        );
        const projection = task ? projectRun(task, run) : null;
        if (projection) {
          history.push(projection);
          if (projection.state === "unknown") task!.reviewRunKey ??= projection.key;
        }
        runs.push({
          source,
          occurrenceId: run.id,
          threadId: run.threadId,
          disposition: projection ? "imported" : "archived",
          requiresReconciliation,
          value: run.value,
        });
      }
    } finally {
      database.close();
    }
  }
  const archive = { version: 1, sources: stores.map(({ source }) => source), plans, runs };
  return { archive, tasks: [...tasks.values()], history };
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

function fenceCodexQueue(directory: string, runs: ReturnType<typeof snapshot>["archive"]["runs"]) {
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
  // Keep the restored queue schema readable by the old owner.
  const host = new OpenCraftHostStateDatabase(join(directory, "codex"), { preserveExistingVersion: true });
  try {
    const queue = new ThreadQueueStore(host.sql, { recoverPending: false });
    host.transaction(() => {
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
    host.close();
  }
}

function fenceRestoredStores(stores: ReturnType<typeof scheduleStores>) {
  // If an I/O failure interrupts the write pass, repeat it while stopped.
  let plansPaused = 0,
    occurrencesFenced = 0;
  for (const { path } of stores) {
    const { database } = openConversationScheduleStore(path, "write");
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
const lock = info(join(directory, "server.lock"));
if (lock && (!lock.isFile() || lock.nlink !== 1))
  throw new Error("Writer lock must be an unlinked regular file: server.lock");
const gateway = action === "import" ? await loadGatewayComposition() : undefined;
let server: Awaited<ReturnType<typeof openServerDatabase>> | undefined;
try {
  if (action === "import") {
    const composition = prepareProductServerMigrations(gateway?.composition.serverMigrations);
    if (composition) installServerMigrationComposition(composition);
    server = await openServerDatabase(directory);
  }
  // Gateway owns server.lock. The other locks cover the independent Linux
  // and Compose Host owners when present in this installation.
  for (const name of [
    ...(server ? [] : ["server.lock"]),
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
  const identityPath = join(directory, "machine-id");
  const machineId = server && info(identityPath) ? readFileSync(identityPath, "utf8").trim() : null;
  const { archive, tasks, history } = snapshot(stores, isRuntimeMachineId(machineId) ? machineId : null);
  if (server) {
    const bytes = JSON.stringify(archive) + "\n";
    publishArchive(directory, bytes);
    fenceCodexQueue(directory, archive.runs);
    writeImportedAutomations(server.database, tasks, history);
    console.log(
      JSON.stringify({
        version: archive.version,
        archive: archiveName,
        sha256: digest(bytes),
        plans: { imported: tasks.length, archived: archive.plans.length - tasks.length },
        runs: { imported: history.length, archived: archive.runs.length - history.length },
      }),
    );
  } else {
    fenceCodexQueue(directory, archive.runs);
    console.log(JSON.stringify(fenceRestoredStores(stores)));
  }
} finally {
  try {
    for (const release of releases.reverse()) release();
  } finally {
    try { await server?.close(); }
    finally { await gateway?.composition.close(); }
  }
}

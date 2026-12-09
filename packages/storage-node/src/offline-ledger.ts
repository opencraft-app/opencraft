import { closeSync, lstatSync, openSync, readSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual as matches } from "node:util";
import { migrationFamilyLedgerSql, MIGRATION_FAMILY_LEDGER_TABLE } from "@opencraft/sql/families";
import {
  downgradeManagedDatabase,
  digestSql,
  inspectManagedLedger,
  ledgerAtHead,
  planLedgerDelta,
  schemaDigest,
  type ManagedLedger,
  type ManagedMigrationLayout,
  type MigrationClass,
  type MigrationIdentity,
} from "@opencraft/sqlite-node/offline";
import { resolveStoreMigrations, type StorageSchemaId } from "@opencraft/sqlite-node";
import { OFFLINE_BASELINES } from "./offline-baselines.generated.js";
import {
  DEFAULT_SERVER_MIGRATION_COMPOSITION,
  selectServerMigrationLineage,
  type ServerMigrationComposition,
} from "./server/migration-composition.js";
import { ADOPTION_RECEIPT_SQL, ADOPTION_RECEIPT_TABLE, EXTENSION_LEDGER_TABLE } from "./server/extension-families.js";

export const registeredOfflineChains = Object.entries(OFFLINE_BASELINES).map(([id, baseline]) => ({
  id,
  migrations: resolveStoreMigrations(id as StorageSchemaId, baseline),
}));

interface Observation {
  readonly path: string;
  readonly owner: string | null;
  readonly ledger: ManagedLedger;
  readonly pending: boolean;
}
export interface StorageLedger {
  readonly format: 1;
  readonly databases: readonly Observation[];
}

interface Options {
  readonly product?: ServerMigrationComposition;
}

type Scope = Options & {
  readonly dataDir: string;
  /** Explicit extra platform files with nonstandard names or without ledgers. */
  readonly include?: readonly string[];
  /** Directory basenames owned by other runtimes, e.g. a workspace tree. */
  readonly excludeDirs?: readonly string[];
};

const sorted = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const safeRelative = (path: string) =>
  path !== "" &&
  !isAbsolute(path) &&
  !path.split(sep).some((segment) => !segment || segment === "." || segment === "..") &&
  !path.includes("\0");
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function exists(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
function hasTable(db: DatabaseSync, table: string) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
}

function layout(
  path: string,
  rows: readonly MigrationIdentity[],
  options: Options,
):
  | {
      owner: string;
      layout: ManagedMigrationLayout;
      adopts?: boolean;
    }
  | undefined {
  if (basename(path) === "opencraft-server.sqlite") {
    // The product Gateway owns the top-level Server. Brain's embedded
    // collaboration Server uses the unextended core composition.
    const composition = (path === "opencraft-server.sqlite" && options.product) || DEFAULT_SERVER_MIGRATION_COMPOSITION;
    const lineage = selectServerMigrationLineage(composition, rows);
    if (lineage)
      return {
        owner: "server",
        layout: {
          main: lineage.migrations,
          families: composition.extensions,
          familyTable: EXTENSION_LEDGER_TABLE,
          auxiliary: { [ADOPTION_RECEIPT_TABLE]: ADOPTION_RECEIPT_SQL },
        },
        adopts: Boolean(lineage.adopts),
      };
  }
  const first = rows[0];
  if (!first) return;
  const stores = registeredOfflineChains.filter(
    ({ migrations }) =>
      rows.length <= migrations.length &&
      rows.every((row, index) => {
        const step = migrations[index]!;
        return row.version === step.version && row.name === step.name && row.checksum === digestSql(step.sql);
      }),
  );
  if (stores.length === 1) return { owner: stores[0]!.id, layout: { main: stores[0]!.migrations } };
}

function observe(path: string, file: string, options: Options, explicit: boolean): Observation | undefined {
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try {
    const families = [EXTENSION_LEDGER_TABLE, MIGRATION_FAMILY_LEDGER_TABLE].filter((table) => hasTable(db, table));
    const main = hasTable(db, "schema_migrations");
    if (!main && !families.length && !explicit) return;
    const raw = main ? db.prepare("SELECT version,name,checksum FROM schema_migrations ORDER BY version").all() : [];
    const rows = raw.map((row) => identity(row));
    const selected = layout(path, rows, options);
    const pending = exists(file + ".pending-migration.json") !== undefined;
    if (selected) {
      // A matching checksum is not sufficient if this file has drifted.
      try {
        return { path, owner: selected.owner, ledger: inspectManagedLedger(db, selected.layout), pending };
      } catch {
        /* Retain the observed fingerprint as unsupported, never authorise its downgrade. */
      }
    }
    const familyRows = families.flatMap((table) => {
      migrationFamilyLedgerSql(table);
      return db.prepare(`SELECT family,version,name,checksum FROM ${table} ORDER BY family,version`).all();
    });
    const grouped = new Map<string, MigrationIdentity[]>();
    for (const row of familyRows) {
      const id = String(row.family);
      const entries = grouped.get(id) ?? [];
      entries.push(identity(row));
      grouped.set(id, entries);
    }
    return {
      path,
      owner: null,
      pending,
      ledger: {
        main: rows,
        families: Object.fromEntries(grouped),
        familyTable: Boolean(families.length),
        auxiliary: [],
        schema: schemaDigest(db),
      },
    };
  } finally {
    db.close();
  }
}

function sqliteFile(path: string): boolean {
  const fd = openSync(path, "r");
  try {
    const header = Buffer.alloc(16);
    return readSync(fd, header, 0, 16, 0) === 16 && header.toString() === "SQLite format 3\0";
  } finally {
    closeSync(fd);
  }
}

const metadataFile = /(?:\.pre-v\d+-|\.legacy-|\.retired-)/u;
function inventory(scope: Scope): string[] {
  const { dataDir, include = [], excludeDirs = [] } = scope;
  check(
    isAbsolute(dataDir) && realpathSync(dataDir) === dataDir && lstatSync(dataDir).isDirectory(),
    "Data directory must be a canonical directory",
  );
  const files = new Set<string>();
  const walk = (root: string) => {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const path = join(root, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && !excludeDirs.includes(entry.name)) walk(path);
      } else if (
        entry.isFile() &&
        !entry.name.startsWith(".") &&
        /\.(?:sqlite3?|db)$/iu.test(entry.name) &&
        !metadataFile.test(entry.name)
      ) {
        if (sqliteFile(path)) files.add(relative(dataDir, path));
      }
    }
  };
  walk(dataDir);
  for (const name of include) {
    check(safeRelative(name), "Invalid inventory path");
    const path = join(dataDir, name),
      info = exists(path);
    if (!info) continue;
    check(
      info.isFile() && realpathSync(path) === path && sqliteFile(path),
      "Explicit platform file is not a canonical SQLite database",
    );
    files.add(name);
  }
  return [...files].sort(sorted);
}

export function readStorageLedger(scope: Scope): StorageLedger {
  return {
    format: 1,
    databases: inventory(scope).flatMap((path) => {
      const observed = observe(path, join(scope.dataDir, path), scope, scope.include?.includes(path) === true);
      return observed ? [observed] : [];
    }),
  };
}

function identity(row: unknown): MigrationIdentity {
  check(
    row &&
      typeof row === "object" &&
      "version" in row &&
      Number.isSafeInteger(row.version) &&
      "name" in row &&
      typeof row.name === "string" &&
      "checksum" in row &&
      typeof row.checksum === "string",
    "Invalid published ledger identity",
  );
  return { version: Number(row.version), name: row.name, checksum: row.checksum };
}
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function decodeStorageLedger(value: unknown): StorageLedger {
  check(record(value) && value.format === 1 && Array.isArray(value.databases), "Invalid storage ledger format");
  const unique = new Set<string>();
  const databases = (value.databases as unknown[]).map((entry) => {
    check(
      record(entry) &&
        typeof entry.path === "string" &&
        safeRelative(entry.path) &&
        !unique.has(entry.path) &&
        (entry.owner === null || typeof entry.owner === "string") &&
        typeof entry.pending === "boolean" &&
        record(entry.ledger),
      "Invalid storage database entry",
    );
    unique.add(entry.path);
    const { main, families, familyTable, auxiliary, schema } = entry.ledger;
    check(
      Array.isArray(main) &&
        record(families) &&
        typeof familyTable === "boolean" &&
        Array.isArray(auxiliary) &&
        auxiliary.every((name: unknown) => typeof name === "string") &&
        typeof schema === "string" &&
        /^[a-f0-9]{64}$/u.test(schema),
      "Invalid storage ledger entry",
    );
    return {
      path: entry.path,
      owner: entry.owner,
      pending: entry.pending,
      ledger: {
        main: main.map(identity),
        familyTable,
        families: Object.fromEntries(
          Object.keys(families)
            .sort(sorted)
            .map((id) => {
              const rows = families[id];
              check(Array.isArray(rows), "Invalid migration family");
              return [id, rows.map(identity)];
            }),
        ),
        auxiliary: [...auxiliary].sort(sorted) as string[],
        schema,
      },
    };
  });
  return { format: 1, databases: databases.sort((a, b) => sorted(a.path, b.path)) };
}

export function planStorageLedger(before: StorageLedger, after: StorageLedger | undefined, options: Options = {}) {
  const old = new Map(before.databases.map((database) => [database.path, database]));
  const current = new Map(after?.databases.map((database) => [database.path, database]));
  const databases = [...new Set([...old.keys(), ...current.keys()])].sort(sorted).map((path) => {
    const source = old.get(path),
      observed = current.get(path);
    const result = (
      classification: MigrationClass,
      reasons: readonly string[] = [],
      steps: ReturnType<typeof planLedgerDelta>["steps"] = [],
    ) => ({ path, owner: (observed ?? source)?.owner ?? null, class: classification, reasons, steps });
    if (!source || (after && !observed)) return result("breaking", ["database-added-or-removed"]);
    if (source.pending || observed?.pending) return result("breaking", ["pending-migration"]);
    if (observed && matches(source, observed)) return result("none", ["schema-and-ledger-unchanged"]);
    if (!observed && source.owner === null) return result("breaking", ["unmanaged-unknown-owner"]);
    if (observed && source.owner === null && observed.owner === null) {
      const { schema: sourceSchema, ...sourceMigrations } = source.ledger;
      const { schema: observedSchema, ...observedMigrations } = observed.ledger;
      return result("breaking", [
        ...(sourceSchema !== observedSchema ? ["unmanaged-schema-changed"] : []),
        ...(!matches(sourceMigrations, observedMigrations) ? ["unmanaged-migration-ledger-changed"] : []),
      ]);
    }
    const candidate = observed ?? source;
    const selected = layout(path, candidate.ledger.main, options);
    if (!selected || candidate.owner !== selected.owner || source.owner !== candidate.owner)
      return result("breaking", ["unknown-or-changed-owner"]);
    if (!observed && selected.adopts) return result("breaking", ["server-lineage-adoption"]);
    try {
      const effective = observed?.ledger ?? ledgerAtHead(selected.layout, source.ledger);
      const plan = planLedgerDelta(selected.layout, source.ledger, effective);
      return result(plan.class, [], plan.steps);
    } catch {
      return result("breaking", ["non-append-only-ledger-or-schema"]);
    }
  });
  const classification = databases.some((db) => db.class === "breaking")
    ? "breaking"
    : databases.some((db) => db.class === "reversible")
      ? "reversible"
      : "none";
  return { format: 1 as const, basis: after ? "observed" : "predicted", class: classification, databases };
}

function writerFences(path: string, owner: string, root: string) {
  const writerLocks: string[] = [],
    sqliteWriterLocks: string[] = [];
  if (owner === "server") writerLocks.push(join(dirname(path), "server.lock"));
  if (owner === "agent-bridge-host") writerLocks.push(path + ".writer");
  if (owner === "artifact-catalog") {
    const schemaLock = join(dirname(path), "schema-lock.sqlite");
    if (exists(schemaLock)) sqliteWriterLocks.push(schemaLock);
  }
  // The native Host fences several stores at an ancestor. Its Codex embedded
  // owners and overlay stores use SQLite leases without owner sidecars.
  for (
    let directory = dirname(path);
    directory === root || directory.startsWith(root + sep);
    directory = dirname(directory)
  ) {
    for (const name of [".daemon-storage-owner.lock", "native-host.lock"]) {
      const lock = join(directory, name);
      if (exists(lock)) writerLocks.push(lock);
    }
    for (const name of [
      ".opencraft-owned-storage-lock.sqlite",
      ".codex-writer.sqlite",
      ".codex-runtime.sqlite",
      "host-overlays-owner/.codex-writer.sqlite",
    ]) {
      const lock = join(directory, name);
      if (exists(lock)) sqliteWriterLocks.push(lock);
    }
    if (directory === root) break;
  }
  return { writerLocks, sqliteWriterLocks };
}

export function downgradeStorage(scope: Scope, target: StorageLedger, forensicDir: string) {
  check(
    isAbsolute(forensicDir) &&
      resolve(forensicDir) === forensicDir &&
      relative(scope.dataDir, forensicDir).startsWith(".." + sep),
    "Forensic directory must be outside the data directory",
  );
  // Classify the whole inventory before changing any database. The caller
  // holds the deployment fence, and must restore cold backup on ANY refusal.
  const now = readStorageLedger(scope);
  const byPath = new Map(now.databases.map((db) => [db.path, db]));
  const plan = planStorageLedger(target, now, scope);
  const results: {
    path: string;
    status: "noop" | "refused" | "downgraded_verified";
    forensicPath?: string;
    reason?: string;
  }[] = [];
  if (plan.class === "breaking") return { format: 1, status: "refused", plan, databases: results };
  for (const before of target.databases) {
    const after = byPath.get(before.path)!;
    if (matches(before, after)) {
      results.push({ path: before.path, status: "noop" });
      continue;
    }
    const selected = layout(after.path, after.ledger.main, scope)!;
    const path = join(scope.dataDir, after.path);
    try {
      results.push({
        path: before.path,
        ...downgradeManagedDatabase({
          path,
          layout: selected.layout,
          target: before.ledger,
          expectedSource: after.ledger,
          forensicDir,
          ...writerFences(path, selected.owner, scope.dataDir),
        }),
      });
    } catch (error) {
      results.push({
        path: before.path,
        status: "refused",
        reason: error instanceof Error ? error.message : "Downgrade failed",
      });
      return { format: 1, status: "refused", plan, databases: results };
    }
  }
  const verified = matches(readStorageLedger(scope), target);
  return {
    format: 1,
    status: !verified ? "refused" : plan.class === "none" ? "noop" : "downgraded_verified",
    plan,
    databases: results,
  };
}

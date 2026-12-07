import { createHash } from "node:crypto";
import { closeSync, fsyncSync, lstatSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  migrationFamilyLedgerSql,
  readSqlMigrationFamilyLedger,
  truncateMigrationFamilyLedger,
} from "@opencraft/sql/families";
import { SqliteLifecycleError } from "./errors.js";
import { createSchemaValidator, normalizeDefinition, schemaObjects } from "./lifecycle.js";
import {
  hasLedger,
  LEDGER_SQL,
  prepareMigrations,
  transaction,
  validateHistory,
  type Migration,
} from "./migrations.js";
import { classifyMigration, quoteSqlIdentifier } from "./reversibility.js";
import { nodeSqlDatabase } from "./sql-database.js";
import { acquireProcessWriter } from "./writer-lock.js";

export interface MigrationIdentity {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
}

export interface ManagedMigrationLayout {
  readonly main?: readonly Migration[];
  readonly familyTable?: string;
  /** Same order as the writer applies the families. */
  readonly families?: readonly { readonly id: string; readonly migrations: readonly Migration[] }[];
  /** Owner-defined, immutable bookkeeping (e.g. Server lineage adoption). */
  readonly auxiliary?: Readonly<Record<string, string>>;
}

export interface ManagedLedger {
  readonly main: readonly MigrationIdentity[];
  readonly families: Readonly<Record<string, readonly MigrationIdentity[]>>;
  readonly familyTable: boolean;
  readonly auxiliary: readonly string[];
  readonly schema: string;
}

export type MigrationClass = "none" | "reversible" | "breaking";
export const digestSql = (text: string) => createHash("sha256").update(text).digest("hex");
const rowIdentities = (chain: readonly Migration[]): MigrationIdentity[] =>
  chain.map(({ version, name, sql }) => ({ version, name, checksum: digestSql(sql) }));
const isEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const badHistory = (message: string) => new SqliteLifecycleError("history-mismatch", message);
const batch = (migrations: readonly Migration[]) => migrations.map((migration) => migration.sql).join("\n;\n");
const append = (sql: string, migration: Migration) => [sql, migration.sql].join("\n;\n");
export const schemaDigest = (db: DatabaseSync) =>
  digestSql(
    JSON.stringify(schemaObjects(db).map(({ sql, ...object }) => ({ ...object, sql: normalizeDefinition(sql) }))),
  );
const hasObject = (db: DatabaseSync, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(name);

function prefix(chain: readonly Migration[], identities: readonly MigrationIdentity[]): readonly Migration[] {
  const result = chain.slice(0, identities.length);
  if (!isEqual(rowIdentities(result), identities)) throw badHistory("Requested ledger is not a published prefix");
  return result;
}

function materialize(layout: ManagedMigrationLayout, ledger: Omit<ManagedLedger, "schema">) {
  const main = prefix(layout.main ?? [], ledger.main);
  if (layout.main && !main.length) throw badHistory("Main migration ledger is empty");
  const families = (layout.families ?? []).map((family) => ({
    ...family,
    steps: prefix(family.migrations, ledger.families[family.id] ?? []),
  }));
  if (
    Object.keys(ledger.families).some((id) => !families.some((family) => family.id === id)) ||
    (!ledger.familyTable && families.some((family) => family.steps.length)) ||
    (ledger.familyTable && !layout.familyTable) ||
    ledger.auxiliary.some((name) => !Object.hasOwn(layout.auxiliary ?? {}, name))
  )
    throw badHistory("Requested family or auxiliary ledger is not declared");
  return { main, families };
}

function schemaSql(layout: ManagedMigrationLayout, ledger: Omit<ManagedLedger, "schema">): string {
  const { main, families } = materialize(layout, ledger);
  return [
    batch(main),
    ...families.map((family) => batch(family.steps)),
    ...(ledger.familyTable ? [migrationFamilyLedgerSql(layout.familyTable!)] : []),
    ...ledger.auxiliary.map((name) => layout.auxiliary![name]!),
  ].join("\n;\n");
}

/** Validates ledger DDL, all rows, and the complete strict replayed schema,
 * including the metadata tables required by a composed owner. */
export function inspectManagedLedger(database: DatabaseSync, layout: ManagedMigrationLayout): ManagedLedger {
  let main: MigrationIdentity[] = [];
  if (layout.main) {
    const definition = database
      .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='schema_migrations'")
      .get()?.sql;
    if (typeof definition !== "string" || normalizeDefinition(definition) !== normalizeDefinition(LEDGER_SQL))
      throw badHistory("Database migration ledger schema is invalid");
    main = rowIdentities(layout.main.slice(0, validateHistory(database, prepareMigrations(layout.main))));
  } else if (hasLedger(database)) throw badHistory("Unexpected main migration ledger");
  const familyTable = layout.familyTable !== undefined && hasObject(database, layout.familyTable);
  if (!layout.main && !familyTable) throw badHistory("Missing migration ledger");
  const families = layout.familyTable
    ? readSqlMigrationFamilyLedger(
        nodeSqlDatabase(database),
        (layout.families ?? []).map((family) => ({ ...family, migrations: prepareMigrations(family.migrations) })),
        { table: layout.familyTable },
      )
    : new Map<string, number>();
  const ledger = {
    main,
    familyTable,
    families: Object.fromEntries(
      [...families]
        .filter(([, version]) => version)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([id, version]) => [
          id,
          rowIdentities(layout.families!.find((family) => family.id === id)!.migrations.slice(0, version)),
        ]),
    ),
    auxiliary: Object.keys(layout.auxiliary ?? {})
      .filter((name) => hasObject(database, name))
      .sort(),
  };
  createSchemaValidator(schemaSql(layout, ledger))(database);
  return { ...ledger, schema: schemaDigest(database) };
}

export function ledgerAtHead(layout: ManagedMigrationLayout, before: ManagedLedger): ManagedLedger {
  const families = Object.fromEntries(
    [...(layout.families ?? [])]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((family) => [family.id, rowIdentities(family.migrations)]),
  );
  const ledger = {
    main: rowIdentities(layout.main ?? []),
    familyTable: before.familyTable || Object.keys(families).length > 0,
    families,
    auxiliary: before.auxiliary,
  };
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(schemaSql(layout, ledger));
    return { ...ledger, schema: schemaDigest(db) };
  } finally {
    db.close();
  }
}

export interface LedgerDelta {
  readonly class: MigrationClass;
  readonly steps: readonly (MigrationIdentity & {
    readonly family: string;
    readonly class: Exclude<MigrationClass, "none">;
    readonly reasons: readonly string[];
  })[];
  readonly reverse: readonly string[];
}

/** Compute the actual suffix from two exact ledgers, independent of which
 * stores the candidate normally enables. Changes of lineage are not suffixes. */
export function planLedgerDelta(
  layout: ManagedMigrationLayout,
  before: ManagedLedger,
  after: ManagedLedger,
): LedgerDelta {
  const target = materialize(layout, before),
    source = materialize(layout, after);
  if (!isEqual(before.auxiliary, after.auxiliary) || (before.familyTable && !after.familyTable))
    throw badHistory("Ledger bookkeeping changed");
  let context = schemaSql(layout, before);
  const steps: LedgerDelta["steps"][number][] = [],
    reverse: string[] = [];
  for (const { id, from, to } of [
    { id: "core", from: target.main, to: source.main },
    ...source.families.map((family, index) => ({
      id: family.id,
      from: target.families[index]!.steps,
      to: family.steps,
    })),
  ]) {
    if (from.length > to.length) throw badHistory("Downgrade target is ahead of the installed ledger");
    for (const migration of to.slice(from.length)) {
      const result = classifyMigration(context, migration.sql);
      steps.push({
        ...rowIdentities([migration])[0]!,
        family: id,
        class: result.class,
        reasons: result.class === "breaking" ? result.reasons : [],
      });
      if (result.class === "reversible") reverse.unshift(...result.reverse);
      context = append(context, migration);
    }
  }
  if (!before.familyTable && after.familyTable) reverse.push(`DROP TABLE ${quoteSqlIdentifier(layout.familyTable!)}`);
  const changed = steps.length > 0 || before.familyTable !== after.familyTable;
  if (!changed && before.schema !== after.schema) throw badHistory("Schema changed without a migration suffix");
  const classification = steps.some((step) => step.class === "breaking") ? "breaking" : changed ? "reversible" : "none";
  return { class: classification, steps, reverse: classification === "breaking" ? [] : reverse };
}

function assertNoPending(path: string) {
  try {
    lstatSync(`${path}.pending-migration.json`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  throw badHistory("Pending migration recovery must be completed before downgrade");
}

function assertQuickCheck(db: DatabaseSync) {
  const check = db.prepare("PRAGMA quick_check").all();
  if (check.length !== 1 || check[0]?.quick_check !== "ok")
    throw new SqliteLifecycleError("io", "SQLite quick_check refused downgrade");
}

function forensicSnapshot(db: DatabaseSync, directory: string, validate: (snapshot: DatabaseSync) => void): string {
  const root = mkdtempSync(join(directory, "downgrade-"));
  const path = join(root, "candidate.sqlite");
  try {
    writeFileSync(path, "", { flag: "wx", mode: 0o600 });
    db.prepare("VACUUM INTO ?").run(path);
    const snapshot = new DatabaseSync(path, { readOnly: true });
    try {
      assertQuickCheck(snapshot);
      validate(snapshot);
    } finally {
      snapshot.close();
    }
    for (const file of process.platform === "win32" ? [path] : [path, root, directory]) {
      const fd = openSync(file, file === path ? "r+" : "r");
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    }
    return path;
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

/** Some owners use an SQLite lease without a process-writer owner record. */
function acquireSqliteWriterLease(path: string): () => void {
  const info = lstatSync(path);
  if (
    realpathSync(path) !== path ||
    !info.isFile() ||
    info.nlink !== 1 ||
    (process.platform !== "win32" && (info.mode & 0o077 || info.uid !== process.getuid?.()))
  )
    throw badHistory("Storage writer lease must be a private independent file");
  const connection = new DatabaseSync(path, { timeout: 0 });
  try {
    if (connection.prepare("PRAGMA journal_mode").get()?.journal_mode !== "delete")
      throw badHistory("Storage writer lease must use rollback journal locking");
    connection.exec("BEGIN EXCLUSIVE");
    return () => connection.close();
  } catch (cause) {
    connection.close();
    throw new SqliteLifecycleError("busy", "Storage writer lease is active or cannot be acquired", cause);
  }
}

type DowngradeOptions = {
  readonly path: string;
  readonly forensicDir: string;
  /** The process lock(s) of this owner, when it has one. The deployment lock
   * and stopped writers are still required across the whole data directory. */
  readonly writerLocks?: readonly string[];
  readonly sqliteWriterLocks?: readonly string[];
  readonly expectedSource?: ManagedLedger;
} & (
  | { readonly layout: ManagedMigrationLayout; readonly target: ManagedLedger }
  | { readonly chain: readonly Migration[]; readonly targetVersion: number }
);

export function downgradeManagedDatabase(options: DowngradeOptions): {
  readonly status: "noop" | "downgraded_verified";
  readonly forensicPath?: string;
} {
  const { path, forensicDir } = options;
  if (
    !isAbsolute(path) ||
    !isAbsolute(forensicDir) ||
    realpathSync(path) !== path ||
    realpathSync(forensicDir) !== forensicDir ||
    !lstatSync(forensicDir).isDirectory() ||
    !lstatSync(path).isFile() ||
    lstatSync(path).nlink !== 1
  )
    throw badHistory("Downgrade requires a canonical database file and forensic directory");
  const releases: (() => void)[] = [];
  let db: DatabaseSync | undefined;
  try {
    for (const lock of [...new Set(options.writerLocks ?? [])].sort()) {
      try {
        if (lstatSync(lock).nlink !== 1) throw badHistory("Writer lock has multiple links");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      releases.push(acquireProcessWriter(lock));
    }
    for (const lock of [...new Set(options.sqliteWriterLocks ?? [])].sort())
      releases.push(acquireSqliteWriterLease(lock));
    assertNoPending(path);
    // Disabling SQLite's implicit DROP TABLE delete avoids cascading deletes
    // across surviving old tables. The transaction explicitly checks all FKs.
    db = new DatabaseSync(path, { timeout: 0, enableForeignKeyConstraints: false });
    const database = db;
    const layout = "layout" in options ? options.layout : { main: options.chain };
    const source = inspectManagedLedger(database, layout);
    if (options.expectedSource && !isEqual(source, options.expectedSource)) throw badHistory("Source ledger changed");
    const target =
      "target" in options
        ? options.target
        : (() => {
            const version = options.targetVersion;
            if (!Number.isSafeInteger(version) || version < 1 || version > options.chain.length)
              throw badHistory("Invalid downgrade target");
            return ledgerAtHead({ main: options.chain.slice(0, version) }, source);
          })();
    const plan = planLedgerDelta(layout, target, source);
    const verify = (connection: DatabaseSync, ledger: ManagedLedger) => {
      if (!isEqual(inspectManagedLedger(connection, layout), ledger))
        throw badHistory("Database does not match the expected ledger and schema");
    };
    if (plan.class === "breaking") throw badHistory("Migration suffix is not reversible");
    if (plan.class === "none") {
      assertQuickCheck(database);
      return { status: "noop" };
    }
    const forensicPath = transaction(database, () => {
      assertNoPending(path);
      verify(database, source);
      // VACUUM INTO cannot run on this transaction's handle. A separate
      // reader captures the committed candidate under the write reservation.
      const reader = new DatabaseSync(path, { readOnly: true });
      let snapshot: string;
      try {
        snapshot = forensicSnapshot(reader, forensicDir, (copy) => verify(copy, source));
      } finally {
        reader.close();
      }
      // Clear family rows before possibly removing the now-empty family ledger.
      if (layout.familyTable && source.familyTable) {
        for (const family of Object.keys(source.families)) {
          const version = target.families[family]?.length ?? 0;
          if (source.families[family]!.length > version)
            truncateMigrationFamilyLedger(nodeSqlDatabase(database), layout.familyTable, family, version);
        }
      }
      for (const sql of plan.reverse) database.exec(sql);
      if (source.main.length > target.main.length)
        database.prepare("DELETE FROM schema_migrations WHERE version>?").run(target.main.length);
      if (database.prepare("PRAGMA foreign_key_check").get()) throw badHistory("Foreign key violation after downgrade");
      assertQuickCheck(database);
      verify(database, target);
      return snapshot;
    });
    verify(database, target);
    assertQuickCheck(database);
    return { status: "downgraded_verified", forensicPath };
  } finally {
    try {
      db?.close();
    } finally {
      for (const release of releases.reverse()) release();
    }
  }
}

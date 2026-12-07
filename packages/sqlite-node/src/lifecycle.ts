import { resolveStoreMigrations, type StorageSchemaId } from "./store-migrations.js";
import { DatabaseSync } from "node:sqlite";
import { openConnection } from "./connection.js";
import { pruneBackups } from "./backup.js";
import { assertRecoveryState, beginRecovery, finishRecovery, readRecovery } from "./recovery.js";
import { classifyError, SqliteLifecycleError } from "./errors.js";
import { applyMigrations, hasLedger, LEDGER_SQL, prepareMigrations, recordMigration, schemaFingerprint, transaction, validateHistory, type Migration } from "./migrations.js";

export interface DatabaseOutcome {
  readonly status: "fresh" | "up-to-date" | "migrated" | "adopted" | "moved-aside";
  readonly appliedVersion: number;
  readonly backupPath?: string;
  readonly movedAsidePaths: readonly string[];
  readonly maintenanceWarnings?: readonly "backup-cleanup-failed"[];
}
export interface ManagedDatabaseOptions {
  readonly path: string;
  readonly migrations: readonly Migration[];
  readonly schemaId?: StorageSchemaId;
  /** Complete known unledgered target, before appended generated migrations. */
  readonly legacyVersion?: number;
  readonly backup?: { readonly keep?: number };
  /** Owner validates the final physical schema before recording the final migration. */
  readonly validateSchema?: (database: DatabaseSync) => void;
  /** Preserve owners that rejected unledgered or unknown structures before managed opening. */
  readonly legacyPolicy?: "reject-unknown" | "reject";
  /** Offline maintenance can write rows while retaining the installed, ledgered schema. */
  readonly preserveExistingVersion?: true;
  /** Owner-declared known unledgered schema; never used for ledgered databases. */
  readonly legacyMigration?: {
    readonly accepts: (fingerprint: string, objects: readonly { readonly type: string; readonly name: string; readonly sql: string }[]) => boolean;
    readonly migrate: (database: DatabaseSync) => void;
  };
}

interface ManagedDatabaseSnapshotOptions extends ManagedDatabaseOptions {
  /** Earliest ledger version whose schema supports the owner's read projection. */
  readonly readOnly: { readonly minimumVersion: number };
}

interface ManagedDatabaseOpen<Outcome = DatabaseOutcome> {
  database: DatabaseSync;
  outcome: Outcome;
}

/** Read-only preflight uses the same ledger authority as a managed writer open. */
export function verifyManagedDatabaseHistory(database: DatabaseSync, migrations: readonly Migration[]): void {
  if (validateHistory(database, prepareMigrations(migrations)) !== migrations.length) {
    throw new SqliteLifecycleError("history-mismatch", "Database requires migration before maintenance sealing");
  }
}

export function schemaObjects(database: DatabaseSync) {
  return database.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name!='schema_migrations' ORDER BY type,name")
    .all() as unknown as Array<{ type: string; name: string; tbl_name: string; sql: string }>;
}

/** Ignore layout whitespace, not whitespace inside SQL literals or identifiers. */
export function normalizeDefinition(definition: string): string {
  return definition.replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS /i, "CREATE $1 ")
    .replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|\s+/g, token => /^\s/.test(token) ? "" : token);
}

/** Strict owner-declared object validation, including constraints and index SQL.
 * `select`, when given, limits both sides to the objects one owner holds in a
 * database it shares with other ledgers (e.g. Server extension families). */
export function createSchemaValidator(sql: string, options: { readonly select?: (name: string) => boolean } = {}): (database: DatabaseSync) => void {
  return database => {
    const target = openConnection(":memory:");
    try {
      target.exec(sql);
      const normalize = (db: DatabaseSync) => schemaObjects(db).filter(object => !options.select || options.select(object.name))
        .map(object => ({ ...object, sql: normalizeDefinition(object.sql) }));
      if (JSON.stringify(normalize(database)) !== JSON.stringify(normalize(target))) {
        throw new SqliteLifecycleError("history-mismatch", "Database schema does not match its owner migrations");
      }
    } finally { target.close(); }
  };
}

/** Explicit opt-in for owners whose old constructors only created missing objects. */
export function createMissingLegacyObjects(sql: string): NonNullable<ManagedDatabaseOptions["legacyMigration"]> {
  return {
    accepts: (_fingerprint, objects) => {
      const target = openConnection(":memory:");
      try {
        target.exec(sql);
        const expected = schemaObjects(target);
        return objects.length > 0 && objects.every(object => expected.some(candidate =>
          candidate.type === object.type && candidate.name === object.name && normalizeDefinition(candidate.sql) === normalizeDefinition(object.sql)));
      } finally { target.close(); }
    },
    migrate: database => database.exec(sql.replace(/CREATE (TABLE|INDEX) /g, "CREATE $1 IF NOT EXISTS ")),
  };
}

export function openManagedDatabase(options: ManagedDatabaseSnapshotOptions): ManagedDatabaseOpen<Pick<DatabaseOutcome, "appliedVersion">>;
export function openManagedDatabase(options: ManagedDatabaseOptions & {
  readonly readOnly: ManagedDatabaseSnapshotOptions["readOnly"] | undefined;
}):
  ManagedDatabaseOpen<DatabaseOutcome | Pick<DatabaseOutcome, "appliedVersion">>;
export function openManagedDatabase(options: ManagedDatabaseOptions): ManagedDatabaseOpen;
export function openManagedDatabase(options: ManagedDatabaseOptions & Partial<Pick<ManagedDatabaseSnapshotOptions, "readOnly">>) {
  let database: DatabaseSync | undefined;
  try {
    const migrations = prepareMigrations(options.schemaId === undefined ? options.migrations : resolveStoreMigrations(options.schemaId, options.migrations));
    const legacyVersion = options.schemaId === undefined ? options.legacyVersion ?? migrations.length : options.migrations.length;
    if (!Number.isSafeInteger(legacyVersion) || legacyVersion < 1 || legacyVersion > migrations.length
      || (options.schemaId !== undefined && options.legacyVersion !== undefined && options.legacyVersion !== legacyVersion)) {
      throw new SqliteLifecycleError("history-mismatch", "Invalid legacy migration boundary");
    }
    const snapshot = options.readOnly;
    const keep = options.backup?.keep ?? 3;
    if (!Number.isSafeInteger(keep) || keep < 1) throw new SqliteLifecycleError("io", "Backup keep must be a positive integer");
    assertRecoveryState(options.path);
    database = openConnection(options.path, snapshot !== undefined);
    const applied = validateHistory(database, migrations);
    if (snapshot) {
      if (!Number.isSafeInteger(snapshot.minimumVersion) || snapshot.minimumVersion < 1 || applied < snapshot.minimumVersion)
        throw new SqliteLifecycleError("history-mismatch", "Database is too old for this read-only projection");
      createSchemaValidator(migrations.slice(0, applied).map(m => m.sql).join(";\n"))(database);
      return { database, outcome: { appliedVersion: applied } };
    }
    if (options.preserveExistingVersion) {
      if (applied < 1 || readRecovery(options.path, migrations, applied))
        throw new SqliteLifecycleError("history-mismatch", "Existing schema is not ready for maintenance");
      createSchemaValidator(migrations.slice(0, applied).map(m => m.sql).join(";\n"))(database);
      return { database, outcome: { status: "up-to-date" as const, appliedVersion: applied, movedAsidePaths: [] } };
    }
    const validateSchema = options.validateSchema ?? createSchemaValidator(migrations.map(m => m.sql).join(";\n"));
    let recovery = readRecovery(options.path, migrations, applied);
    const fingerprint = schemaFingerprint(database);
    const nonempty = fingerprint !== "[]";
    if (!nonempty && !hasLedger(database)) assertRecoveryState(options.path, true);
    const legacy = !hasLedger(database) && nonempty;
    let status: DatabaseOutcome["status"] = applied === migrations.length ? "up-to-date" : nonempty || applied > 0 ? "migrated" : "fresh";
    let backupPath: string | undefined;
    if (legacy) {
      if (options.legacyPolicy === "reject") throw new SqliteLifecycleError("unsupported-legacy", "This owner requires a database migration ledger");
      const legacyMigrations = migrations.slice(0, legacyVersion);
      let adoptionVersion = legacyVersion;
      let validateAdoption = legacyVersion === migrations.length ? validateSchema : createSchemaValidator(legacyMigrations.map(m => m.sql).join(";\n"));
      const targetFingerprint = (chain: typeof migrations) => {
        const target = openConnection(":memory:");
        try { applyMigrations(target, chain); return schemaFingerprint(target); }
        finally { target.close(); }
      };
      let adoptionFingerprint = targetFingerprint(legacyMigrations);
      // A known complete latest schema can still be adopted without replaying SQL.
      // Strict validation distinguishes versions with identical table_info fields.
      if (legacyVersion < migrations.length && fingerprint === targetFingerprint(migrations)) {
        try {
          validateSchema(database);
          adoptionVersion = migrations.length;
          adoptionFingerprint = fingerprint;
          validateAdoption = validateSchema;
        } catch (error) {
          if (!(error instanceof SqliteLifecycleError) || error.kind !== "history-mismatch") throw error;
        }
      }
      const matches = fingerprint === adoptionFingerprint;
      const objects = schemaObjects(database);
      const legacyMigration = !matches && options.legacyMigration?.accepts(fingerprint, objects) ? options.legacyMigration : undefined;
      if (!matches && !legacyMigration) throw new SqliteLifecycleError("unsupported-legacy", "Unknown owner database schema");
      recovery = beginRecovery(database, options.path, migrations, recovery);
      backupPath = recovery?.backupPath;
      if (matches || legacyMigration) {
        const connection = database;
        transaction(connection, () => {
          if (hasLedger(connection) || schemaFingerprint(connection) !== fingerprint) throw new SqliteLifecycleError("history-mismatch", "Legacy schema changed during adoption");
          if (legacyMigration && JSON.stringify(schemaObjects(connection)) !== JSON.stringify(objects)) throw new SqliteLifecycleError("history-mismatch", "Legacy objects changed during migration");
          legacyMigration?.migrate(connection);
          if (schemaFingerprint(connection) !== adoptionFingerprint) throw new SqliteLifecycleError("unsupported-legacy", "Owner legacy migration did not produce the target schema");
          validateAdoption(connection);
          connection.exec(LEDGER_SQL);
          for (const migration of migrations.slice(0, adoptionVersion)) recordMigration(connection, migration);
          // Nested savepoints retain one atomic legacy conversion + forward upgrade.
          applyMigrations(connection, migrations, validateSchema);
        });
        status = legacyMigration || adoptionVersion < migrations.length ? "migrated" : "adopted";
      }
    } else if (applied < migrations.length) {
      if (nonempty || hasLedger(database)) {
        recovery = beginRecovery(database, options.path, migrations, recovery);
        backupPath = recovery?.backupPath;
      }
      applyMigrations(database, migrations, validateSchema);
    }
    validateHistory(database, migrations);
    validateSchema(database);
    backupPath ??= recovery?.backupPath;
    const maintenanceWarnings: "backup-cleanup-failed"[] = [];
    try {
      if (backupPath) pruneBackups(options.path, keep, backupPath);
      if (recovery) finishRecovery(options.path);
    } catch { maintenanceWarnings.push("backup-cleanup-failed"); }
    return { database, outcome: { status, appliedVersion: migrations.length, ...(backupPath ? { backupPath } : {}), movedAsidePaths: [],
      ...(maintenanceWarnings.length ? { maintenanceWarnings } : {}) } };
  } catch (error) {
    database?.close();
    throw classifyError(error);
  }
}

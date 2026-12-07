import { constants as sql, DatabaseSync } from "node:sqlite";
import { normalizeDefinition, schemaObjects } from "./lifecycle.js";

export type Reversibility =
  | { readonly class: "reversible"; readonly reverse: readonly string[] }
  | { readonly class: "breaking"; readonly reasons: readonly string[] };

export const quoteSqlIdentifier = (name: string) => '"' + name.replaceAll('"', '""') + '"';
const key = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
// Triggers have a separate SQLite namespace and may share names with tables/indexes.
const objectKey = (type: string, name: string) => `${type}:${key(name)}`;
const reject = (reason: string): Reversibility => ({ class: "breaking", reasons: [reason] });
const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const objects = (db: DatabaseSync) =>
  schemaObjects(db).map((object) => ({ ...object, sql: normalizeDefinition(object.sql) }));
const columns = (db: DatabaseSync, table: string) =>
  db.prepare("SELECT * FROM pragma_table_xinfo(?) ORDER BY cid").all(table);
const breakingMarker = /^\s*--\s*opencraft:rollback breaking\b/mu;

/** Prove one forward step against its actual replay context and an independent
 * reverse replay. SQLite supplies statement effects, including trigger bodies,
 * rather than a SQL splitter inferring operations from keywords or comments. */
export function classifyMigration(prefixSql: string, migrationSql: string): Reversibility {
  if (breakingMarker.test(migrationSql)) return reject("explicit-breaking");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(prefixSql);
    const before = objects(db);
    const beforeObjects = new Set(before.map(({ type, name }) => objectKey(type, name)));
    const oldColumns = new Map(
      before.filter((object) => object.type === "table").map(({ name }) => [key(name), columns(db, name)]),
    );
    const alterations = new Map<string, number>();
    const writes: { table: string; column: string | null }[] = [];
    let denied: string | undefined;
    db.setAuthorizer((action, first, second, database, source) => {
      const table = key(first ?? "");
      const forbid = (reason: string) => {
        denied ??= reason;
        return sql.SQLITE_DENY;
      };
      if (source && [sql.SQLITE_INSERT, sql.SQLITE_UPDATE, sql.SQLITE_DELETE].includes(action))
        return forbid("trigger-write");
      switch (action) {
        case sql.SQLITE_SELECT:
        case sql.SQLITE_READ:
        case sql.SQLITE_FUNCTION:
        case sql.SQLITE_RECURSIVE:
        case sql.SQLITE_CREATE_TABLE:
        case sql.SQLITE_CREATE_INDEX:
          return sql.SQLITE_OK;
        case sql.SQLITE_REINDEX: // invoked by an ordinary CREATE INDEX
          return beforeObjects.has(objectKey("index", table)) ? forbid("reindex-existing-object") : sql.SQLITE_OK;
        case sql.SQLITE_PRAGMA:
          // SQLite itself compiles this read-only pragma for ADD COLUMN on
          // STRICT tables and columns with CHECK constraints.
          return first === "quick_check" ? sql.SQLITE_OK : forbid("non-additive-pragma");
        case sql.SQLITE_ALTER_TABLE: {
          const target = key(second ?? "");
          if (first !== "main" || !oldColumns.has(target)) return forbid("unsupported-alter");
          alterations.set(target, (alterations.get(target) ?? 0) + 1);
          return sql.SQLITE_OK;
        }
        case sql.SQLITE_INSERT:
        case sql.SQLITE_UPDATE:
        case sql.SQLITE_DELETE:
          if (table === "sqlite_master" || table === "sqlite_schema") return sql.SQLITE_OK;
          if (database !== "main" || table.startsWith("sqlite_") || table.startsWith("schema_"))
            return forbid("internal-write");
          if (oldColumns.has(table) && action !== sql.SQLITE_UPDATE) return forbid("existing-table-write");
          writes.push({ table, column: action === sql.SQLITE_UPDATE ? second : null });
          return sql.SQLITE_OK;
        default:
          return forbid("non-additive-statement");
      }
    });
    try {
      db.exec(migrationSql);
    } catch {
      return reject(denied ?? "forward-replay-failed");
    } finally {
      db.setAuthorizer(null);
    }
    const after = objects(db);
    const afterObjects = new Map(after.map((object) => [objectKey(object.type, object.name), object]));
    const indexes: string[] = [],
      addedColumns: string[] = [],
      tables: string[] = [];
    const appended = new Map<string, Set<string>>();
    for (const object of before) {
      const current = afterObjects.get(objectKey(object.type, object.name));
      if (!current || current.name !== object.name) return reject("removed-or-renamed-object");
      const count = object.type === "table" ? (alterations.get(key(object.name)) ?? 0) : 0;
      if (!count) {
        if (!equal(current, object)) return reject("changed-object");
        continue;
      }
      const old = oldColumns.get(key(object.name))!;
      const next = columns(db, object.name);
      if (next.length !== old.length + count || !equal(next.slice(0, old.length), old))
        return reject("non-additive-alter");
      const extras = next.slice(old.length);
      if (extras.some((column) => column.hidden !== 0)) return reject("non-ordinary-column");
      appended.set(key(object.name), new Set(extras.map((column) => key(String(column.name)))));
      for (const column of extras)
        addedColumns.push(
          `ALTER TABLE ${quoteSqlIdentifier(object.name)} DROP COLUMN ${quoteSqlIdentifier(String(column.name))}`,
        );
    }
    for (const object of after) {
      if (beforeObjects.has(objectKey(object.type, object.name))) continue;
      if (key(object.name).startsWith("schema_") || !["table", "index"].includes(object.type))
        return reject("unsupported-new-object");
      if (object.type === "index") {
        const index = db
          .prepare('SELECT "unique" FROM pragma_index_list(?) WHERE name=?')
          .get(object.tbl_name, object.name);
        if (!index || (index.unique !== 0 && oldColumns.has(key(object.tbl_name))))
          return reject("unique-index-on-existing-table");
        indexes.push(`DROP INDEX ${quoteSqlIdentifier(object.name)}`);
      } else tables.push(`DROP TABLE ${quoteSqlIdentifier(object.name)}`);
    }
    if (
      writes.some(({ table, column }) =>
        oldColumns.has(table)
          ? column === null || !appended.get(table)?.has(key(column))
          : !afterObjects.has(objectKey("table", table)),
      )
    )
      return reject("existing-column-write");
    const reverse = [...indexes.reverse(), ...addedColumns.reverse(), ...tables.reverse()];
    // DROP TABLE must never invoke ON DELETE on surviving rows. Check the
    // surviving references explicitly after all inverses have run.
    db.exec("PRAGMA foreign_keys=OFF");
    db.exec(reverse.join(";\n"));
    if (!equal(objects(db), before)) return reject("inverse-schema-mismatch");
    return { class: "reversible", reverse };
  } catch {
    return reject("schema-replay-failed");
  } finally {
    db.close();
  }
}

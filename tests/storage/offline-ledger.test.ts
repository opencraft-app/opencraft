import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { migrationFamilyLedgerSql } from "@opencraft/sql/families";
import {
  acquireProcessWriter,
  createSchemaValidator,
  nodeSqlDatabase,
  openManagedDatabase,
  sqliteTransaction,
  type Migration,
} from "@opencraft/sqlite-node";
import {
  classifyMigration,
  digestSql,
  downgradeManagedDatabase,
  inspectManagedLedger,
} from "@opencraft/sqlite-node/offline";
import { planStorageLedger, readStorageLedger, registeredOfflineChains } from "@opencraft/storage-node/offline-ledger";
import { SERVER_MIGRATIONS, SERVER_ALTERNATE_MIGRATIONS } from "@opencraft/storage-node/server/migrations";
import { createServerMigrationComposition } from "@opencraft/storage-node/server-composition";
import {
  applyExtensionFamilies,
  coreSchemaValidator,
  EXTENSION_LEDGER_TABLE,
  verifyExtensionFamilies,
} from "../../packages/storage-node/src/server/extension-families.js";

const step = (version: number, sql: string): Migration => ({ version, name: `step-${version}`, sql });
const sqlOf = (migrations: readonly Migration[]) => migrations.map((step) => step.sql).join("\n;\n");
function temporary(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "oc-ledger-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const data = join(root, "data"),
    forensicDir = join(root, "forensic");
  mkdirSync(data);
  mkdirSync(forensicDir);
  return { root, data, forensicDir };
}
const tables = (db: DatabaseSync) =>
  db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='schema_migrations' ORDER BY name",
    )
    .all()
    .map((row) => String(row.name));
const ident = (s: string) => '"' + s.replaceAll('"', '""') + '"';
const asRows = (db: DatabaseSync, selected: readonly string[]) =>
  selected.map((table) => {
    const names = db.prepare("SELECT name FROM pragma_table_xinfo(?) WHERE hidden=0 ORDER BY cid").all(table);
    const fields = names.map((row) => ident(String(row.name))).join(",");
    return [
      table,
      db
        .prepare(`SELECT ${fields} FROM ${ident(table)}`)
        .all()
        .map((row) => JSON.stringify(row))
        .sort(),
    ];
  });

// Frozen exceptions use published identities rather than editing old SQL.
// A newly introduced breaking step must declare the rollback directive in SQL.
const publishedBreaking = new Set([
  "im:3:im-explicit-replies",
  "ssh-connection-store:2:ssh-user-version",
  "opencraft-message-attachments:2:opencraft-message-attachments-owned-names",
  "opencraft-host-state-database:11:token-usage-actor-projections",
  "opencraft-host-state-database:12:token-usage-frozen-coverage",
  "opencraft-host-state-database:13:opencraft-host-state-owned-names",
  "opencraft-host-state-database:14:opencraft-host-bot-owned-names",
  "opencraft-host-state-database:17:input-delivery-lifecycle",
  "token-usage-cache:1:isolated-token-usage",
  "token-usage-cache:5:rollout-retained-gap-incidents",
  "token-usage-cache:6:rollout-retained-settlement-evidence",
  "token-usage-state-database:1:isolated-token-usage",
  "token-usage-state-database:4:token-usage-open-gap-thread-index",
  "model-gateway:3:execution-authority",
  "server:6:0005_native_channels",
  "server:18:0017_multi_bot_assignments",
  "generic-legacy-v13:3:0002_native_channels",
  "generic-legacy-v13:18:converge_0017_multi_bot_assignments",
]);
for (const { id, migrations } of [
  ...registeredOfflineChains,
  { id: "server", migrations: SERVER_MIGRATIONS },
  ...SERVER_ALTERNATE_MIGRATIONS,
]) {
  test(`published rollback contract for ${id}`, async (t) => {
    for (const [index, migration] of migrations.entries())
      await t.test(migration.name, (sub) => {
        const { data, forensicDir } = temporary(sub),
          path = join(data, "test.sqlite");
        const prior = migrations.slice(0, index),
          candidate = migrations.slice(0, index + 1);
        const classification = classifyMigration(sqlOf(prior), migration.sql);
        const historic = publishedBreaking.has(`${id}:${migration.version}:${migration.name}`);
        if (historic) assert.equal(classification.class, "breaking");
        if (classification.class === "breaking")
          assert(
            historic || classification.reasons.includes("explicit-breaking"),
            "Unmarked destructive migration. Use expand/contract and -- opencraft:rollback breaking.",
          );
        // A v1 initializes a new file (cold restore is the only supported path).
        // Still prove forward, its schema inverse where applicable, and reapply.
        if (!index) {
          const db = new DatabaseSync(":memory:");
          try {
            db.exec(migration.sql);
            if (classification.class === "reversible") {
              db.exec("PRAGMA foreign_keys=OFF");
              db.exec(classification.reverse.join(";\n"));
              createSchemaValidator("")(db);
              db.exec(migration.sql);
              createSchemaValidator(migration.sql)(db);
            }
          } finally {
            db.close();
          }
          return;
        }
        const old = openManagedDatabase({ path, migrations: prior, legacyPolicy: "reject" });
        const names = tables(old.database);
        // Seed a compatible old row where the published constraints allow it.
        // The explicit data-dependent fixture below also exercises backfill.
        for (const table of names) {
          if (old.database.prepare("SELECT * FROM pragma_foreign_key_list(?)").get(table)) continue;
          const fields = old.database
            .prepare(
              'SELECT name,type FROM pragma_table_xinfo(?) WHERE hidden=0 AND (pk>0 OR ("notnull"=1 AND dflt_value IS NULL)) ORDER BY cid',
            )
            .all(table);
          try {
            if (fields.length)
              old.database
                .prepare(
                  `INSERT INTO ${ident(table)}(${fields.map((f) => ident(String(f.name))).join(",")})
            VALUES(${fields.map(() => "?").join(",")})`,
                )
                .run(
                  ...fields.map((f) => {
                    const type = String(f.type).toUpperCase();
                    if (table === "browser_retirements" && f.name === "value")
                      return '{"lease":"fixture","pageIds":["page"],"tabIds":["tab"]}';
                    if (/(?:json|^payload$|^body$)/i.test(String(f.name))) return "{}";
                    return type.includes("INT") || type.includes("REAL")
                      ? 1
                      : type === "BLOB"
                        ? Buffer.from("test")
                        : "fixture";
                  }),
                );
            else old.database.exec(`INSERT INTO ${ident(table)} DEFAULT VALUES`);
          } catch {
            /* Existing CHECK rules can require owner-specific fixtures. */
          }
        }
        const before = asRows(old.database, names);
        old.database.close();
        const forward = openManagedDatabase({ path, migrations: candidate, legacyPolicy: "reject" });
        assert.equal(forward.outcome.status, "migrated");
        forward.database.close();
        if (classification.class === "breaking") {
          assert.throws(
            () => downgradeManagedDatabase({ path, chain: candidate, targetVersion: index, forensicDir }),
            /not reversible/,
          );
          return;
        }
        const result = downgradeManagedDatabase({ path, chain: candidate, targetVersion: index, forensicDir });
        assert.equal(result.status, "downgraded_verified");
        const strict = openManagedDatabase({ path, migrations: prior, legacyPolicy: "reject" });
        assert.equal(strict.outcome.status, "up-to-date");
        assert.deepEqual(asRows(strict.database, names), before);
        strict.database.close();
        const reapply = openManagedDatabase({ path, migrations: candidate, legacyPolicy: "reject" });
        assert.equal(reapply.outcome.status, "migrated");
        reapply.database.close();
      });
  });
}

test("additive backfills re-run and preserve writes to old columns; the snapshot retains candidate-only data", (t) => {
  const { data, forensicDir } = temporary(t),
    path = join(data, "thing.sqlite");
  const main = [
    step(1, "CREATE TABLE thing(id INTEGER PRIMARY KEY, label TEXT NOT NULL) STRICT;"),
    step(
      2,
      `ALTER TABLE thing ADD COLUMN note TEXT;
      UPDATE thing SET note=upper(label);
      CREATE TABLE trace(id INTEGER PRIMARY KEY, thing_id INTEGER REFERENCES thing(id));
      CREATE INDEX thing_note ON thing(note) WHERE note IS NOT NULL;`,
    ),
  ];
  const old = openManagedDatabase({ path, migrations: main.slice(0, 1) });
  old.database.exec("INSERT INTO thing VALUES(1,'old')");
  old.database.close();
  const candidate = openManagedDatabase({ path, migrations: main });
  assert.equal(candidate.database.prepare("SELECT note FROM thing").get()?.note, "OLD");
  candidate.database.exec("UPDATE thing SET label='kept'; INSERT INTO trace VALUES(1,1)");
  candidate.database.close();
  const result = downgradeManagedDatabase({ path, chain: main, targetVersion: 1, forensicDir });
  const evidence = new DatabaseSync(result.forensicPath!, { readOnly: true });
  try {
    assert.equal(evidence.prepare("SELECT COUNT(*) AS n FROM trace").get()?.n, 1);
  } finally {
    evidence.close();
  }
  const restored = openManagedDatabase({ path, migrations: main.slice(0, 1) });
  assert.equal(restored.database.prepare("SELECT label FROM thing").get()?.label, "kept");
  assert.throws(() => restored.database.prepare("SELECT note FROM thing"), /no such column/);
  restored.database.close();
  assert.equal(downgradeManagedDatabase({ path, chain: main, targetVersion: 1, forensicDir }).status, "noop");
  const reapplied = openManagedDatabase({ path, migrations: main });
  assert.equal(reapplied.database.prepare("SELECT note FROM thing").get()?.note, "KEPT");
  assert.equal(reapplied.database.prepare("SELECT COUNT(*) AS n FROM trace").get()?.n, 0);
  reapplied.database.close();
});

test("changing existing data, replacing objects, old uniqueness and a marker all refuse", () => {
  const prefix = "CREATE TABLE old(id INTEGER PRIMARY KEY, value TEXT);";
  for (const sql of [
    "UPDATE old SET value='bad' WHERE id=888",
    "DROP TABLE old; " + prefix,
    "CREATE UNIQUE INDEX idx ON old(value)",
    "CREATE VIEW v AS SELECT * FROM old",
    "CREATE TRIGGER t AFTER INSERT ON old BEGIN DELETE FROM old; END",
    "-- opencraft:rollback breaking\nCREATE TABLE added(n INT)",
  ])
    assert.equal(classifyMigration(prefix, sql).class, "breaking", sql);
});

test("the writer fence and pending recovery refuse before mutation; FK failure leaves the entire candidate intact", (t) => {
  const { data, forensicDir } = temporary(t),
    path = join(data, "db.sqlite"),
    lock = join(data, "owner.lock");
  const main = [
    step(1, "CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE child (id INTEGER REFERENCES parent(id));"),
    step(2, "CREATE TABLE extra(id INTEGER PRIMARY KEY); ALTER TABLE child ADD COLUMN note TEXT;"),
  ];
  const candidate = openManagedDatabase({ path, migrations: main });
  candidate.database.exec(
    "PRAGMA foreign_keys=OFF; INSERT INTO child VALUES(1,'untouched'); INSERT INTO extra VALUES(42);",
  );
  candidate.database.close();
  const opts = { path, chain: main, targetVersion: 1, forensicDir, writerLocks: [lock] };
  const release = acquireProcessWriter(lock);
  try {
    assert.throws(() => downgradeManagedDatabase(opts), /Writer lock/);
  } finally {
    release();
  }
  writeFileSync(path + ".pending-migration.json", "{}");
  assert.throws(() => downgradeManagedDatabase(opts), /Pending migration/);
  unlinkSync(path + ".pending-migration.json");
  assert.deepEqual(readdirSync(forensicDir), []);
  assert.throws(() => downgradeManagedDatabase(opts), /Foreign key violation/);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT note FROM child").get()?.note, "untouched");
    assert.equal(db.prepare("SELECT id FROM extra").get()?.id, 42);
    assert.equal(db.prepare("SELECT max(version) AS count FROM schema_migrations").get()?.count, 2);
  } finally {
    db.close();
  }
});

test("Server composition removes a new family ledger or only its suffix under the same owner fence", (t) => {
  const { data, forensicDir } = temporary(t),
    path = join(data, "opencraft-server.sqlite");
  const main = [
    step(1, "CREATE TABLE base(id INTEGER PRIMARY KEY);"),
    step(2, "ALTER TABLE base ADD COLUMN hint TEXT;"),
  ];
  const family = {
    id: "wecom",
    objectPrefix: "wecom_",
    migrations: [
      step(1, "CREATE TABLE wecom_group(id INTEGER PRIMARY KEY REFERENCES base(id));"),
      step(2, "ALTER TABLE wecom_group ADD COLUMN name TEXT;"),
    ],
  };
  const composition = createServerMigrationComposition({
    canonical: main,
    alternates: [],
    extensions: [family],
    productVersion: "test",
  });
  verifyExtensionFamilies(composition);
  const layout = { main, familyTable: EXTENSION_LEDGER_TABLE, families: [family] };
  const old = openManagedDatabase({ path, migrations: main.slice(0, 1) });
  old.database.exec("INSERT INTO base VALUES(7)");
  const target = inspectManagedLedger(old.database, layout);
  old.database.close();
  const f1 = { ...family, migrations: family.migrations.slice(0, 1) };
  const midpoint = createServerMigrationComposition({
    canonical: main,
    alternates: [],
    extensions: [f1],
    productVersion: "test",
  });
  const next = openManagedDatabase({ path, migrations: main });
  applyExtensionFamilies(next.database, midpoint, main);
  next.database.exec("INSERT INTO wecom_group VALUES(7)");
  const mid = inspectManagedLedger(next.database, layout);
  applyExtensionFamilies(next.database, composition, main);
  next.database.exec("UPDATE wecom_group SET name='candidate'");
  next.database.close();
  const rollback = { path, forensicDir, writerLocks: [join(data, "server.lock")], layout };
  assert.equal(downgradeManagedDatabase({ ...rollback, target: mid }).status, "downgraded_verified");
  const between = openManagedDatabase({ path, migrations: main, validateSchema: coreSchemaValidator(midpoint, main) });
  assert.equal(between.database.prepare("SELECT id FROM wecom_group").get()?.id, 7);
  assert.equal(applyExtensionFamilies(between.database, midpoint, main), false);
  between.database.close();
  assert.equal(downgradeManagedDatabase({ ...rollback, target }).status, "downgraded_verified");
  const restored = openManagedDatabase({ path, migrations: main.slice(0, 1) });
  assert.equal(restored.database.prepare("SELECT id FROM base").get()?.id, 7);
  assert.equal(
    restored.database.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(EXTENSION_LEDGER_TABLE),
    undefined,
  );
  restored.database.close();
});

test("family-only layouts truncate their independent version rows", (t) => {
  const { data, forensicDir } = temporary(t),
    path = join(data, "families.sqlite");
  const table = "schema_family_migrations";
  const layout = {
    familyTable: table,
    families: [
      {
        id: "worker",
        migrations: [
          step(1, "CREATE TABLE task(id INTEGER PRIMARY KEY);"),
          step(2, "ALTER TABLE task ADD COLUMN note TEXT;"),
        ],
      },
    ],
  };
  const db = new DatabaseSync(path);
  db.exec(migrationFamilyLedgerSql(table));
  const apply = (migration: Migration) =>
    sqliteTransaction(db, () => {
      db.exec(migration.sql);
      nodeSqlDatabase(db)
        .prepare(`INSERT INTO ${table} VALUES('worker',?,?,?,0)`)
        .run(migration.version, migration.name, digestSql(migration.sql));
    });
  apply(layout.families[0]!.migrations[0]!);
  const before = inspectManagedLedger(db, layout);
  apply(layout.families[0]!.migrations[1]!);
  db.close();
  assert.equal(downgradeManagedDatabase({ path, forensicDir, layout, target: before }).status, "downgraded_verified");
  const restored = new DatabaseSync(path, { readOnly: true });
  try {
    assert.deepEqual(inspectManagedLedger(restored, layout), before);
  } finally {
    restored.close();
  }
});

test("an existing trigger does not own a same-named new index or table column", (t) => {
  const { data, forensicDir } = temporary(t),
    path = join(data, "namespaces.sqlite");
  const chain = [
    step(
      1,
      `CREATE TABLE t(id INTEGER PRIMARY KEY);
      CREATE INDEX old_index ON t(id);
      CREATE TRIGGER shared AFTER UPDATE ON t BEGIN SELECT new.id; END;
      CREATE TRIGGER t AFTER INSERT ON t BEGIN SELECT new.id; END;`,
    ),
    step(2, "ALTER TABLE t ADD COLUMN hint TEXT; CREATE INDEX shared ON t(hint)"),
  ];
  assert.equal(classifyMigration(chain[0]!.sql, "REINDEX old_index").class, "breaking");
  const old = openManagedDatabase({ path, migrations: chain.slice(0, 1) });
  old.database.exec("INSERT INTO t VALUES(7)");
  old.database.close();
  openManagedDatabase({ path, migrations: chain }).database.close();
  assert.equal(downgradeManagedDatabase({ path, forensicDir, chain, targetVersion: 1 }).status, "downgraded_verified");
  const restored = openManagedDatabase({ path, migrations: chain.slice(0, 1) });
  try {
    assert.equal(restored.database.prepare("SELECT id FROM t").get()?.id, 7);
    assert.equal(
      restored.database.prepare("SELECT type FROM sqlite_master WHERE name='shared'").get()?.type,
      "trigger",
    );
  } finally {
    restored.database.close();
  }
});

test("offline downgrade refuses an active shared Host storage lease", (t) => {
  const { data, forensicDir } = temporary(t);
  const path = join(data, "test.sqlite"),
    leasePath = join(data, ".opencraft-owned-storage-lock.sqlite");
  const chain = [step(1, "CREATE TABLE old(id INTEGER PRIMARY KEY)"), step(2, "ALTER TABLE old ADD COLUMN hint TEXT")];
  openManagedDatabase({ path, migrations: chain }).database.close();
  writeFileSync(leasePath, "", { mode: 0o600 });
  const lease = new DatabaseSync(leasePath);
  lease.exec("CREATE TABLE storage_lease (id INTEGER PRIMARY KEY); BEGIN");
  lease.prepare("SELECT * FROM storage_lease").all();
  const opts = { path, chain, targetVersion: 1, forensicDir, sqliteWriterLocks: [leasePath] };
  try {
    assert.throws(() => downgradeManagedDatabase(opts), /Storage writer lease is active/);
  } finally {
    lease.close();
  }
  assert.deepEqual(readdirSync(forensicDir), []);
  assert.equal(downgradeManagedDatabase(opts).status, "downgraded_verified");
});

test("storage plans distinguish unknown owners, unchanged schema, and structural changes", (t) => {
  const { data } = temporary(t);
  const unmanaged = "unmanaged.sqlite";
  const path = join(data, unmanaged);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec("CREATE TABLE records (value TEXT); CREATE TABLE schema_migrations(version INTEGER, name TEXT, checksum TEXT)");
  const ssh = registeredOfflineChains.find(({ id }) => id === "ssh-connection-store")!.migrations;
  openManagedDatabase({ path: join(data, "ssh.sqlite"), migrations: ssh.slice(0, 1) }).database.close();
  const scope = { dataDir: data };
  const before = readStorageLedger(scope);
  const predicted = planStorageLedger(before, undefined);
  const result = (name: string) => predicted.databases.find(({ path }) => path === name)!;
  assert.equal(predicted.basis, "predicted");
  assert.equal(result(unmanaged).class, "breaking");
  assert.deepEqual(result(unmanaged).reasons, ["unmanaged-unknown-owner"]);
  assert.equal(result("ssh.sqlite").class, "breaking");
  assert.ok(result("ssh.sqlite").steps.some((step) => step.class === "breaking" && step.reasons.length));

  const observed = () => {
    const plan = planStorageLedger(before, readStorageLedger(scope));
    assert.equal(plan.basis, "observed");
    return plan.databases.find(({ path }) => path === unmanaged)!;
  };
  db.exec("INSERT INTO records VALUES ('data only')");
  assert.equal(observed().class, "none");
  assert.deepEqual(observed().reasons, ["schema-and-ledger-unchanged"]);
  db.exec("INSERT INTO schema_migrations VALUES (1, 'custom', 'fixture')");
  assert.equal(observed().class, "breaking");
  assert.deepEqual(observed().reasons, ["unmanaged-migration-ledger-changed"]);
  db.exec("DELETE FROM schema_migrations; ALTER TABLE records ADD COLUMN new_column TEXT");
  assert.equal(observed().class, "breaking");
  assert.deepEqual(observed().reasons, ["unmanaged-schema-changed"]);
  writeFileSync(path + ".pending-migration.json", "{}");
  assert.deepEqual(observed().reasons, ["pending-migration"]);
});

test("CLI inventories two stores, plans from a snapshot and restores the exact pre-release ledger", (t) => {
  const { data, forensicDir, root } = temporary(t),
    snapshot = join(root, "before.json"),
    after = join(root, "after.json");
  const bridge = registeredOfflineChains.find((owner) => owner.id === "agent-bridge-host")!.migrations;
  const browser = registeredOfflineChains.find((owner) => owner.id === "remote-browser")!.migrations;
  const owners = [
    ["bridge.sqlite", bridge],
    ["browser.sqlite", browser],
  ] as const;
  for (const [name, migrations] of owners)
    openManagedDatabase({ path: join(data, name), migrations: migrations.slice(0, -1) }).database.close();
  const execute = (...args: string[]) =>
    spawnSync(process.execPath, ["--import", "tsx", "scripts/admin/storage.ts", ...args, "--json"], {
      encoding: "utf8",
    });
  const cli = (...args: string[]) => {
    const p = execute(...args);
    assert.equal(p.status, 0, p.stderr + p.stdout);
    return JSON.parse(p.stdout);
  };
  const before = cli("ledger", "--data-dir", data);
  assert.equal(before.databases.length, 2);
  writeFileSync(snapshot, JSON.stringify(before));
  assert.equal(cli("plan", "--from", snapshot).class, "reversible");
  for (const [name, migrations] of owners) openManagedDatabase({ path: join(data, name), migrations }).database.close();
  writeFileSync(after, JSON.stringify(cli("ledger", "--data-dir", data)));
  const actual = cli("plan", "--from", snapshot, "--after", after);
  assert.equal(actual.basis, "observed");
  assert.equal(actual.class, "reversible");
  const leasePath = join(data, ".opencraft-owned-storage-lock.sqlite");
  writeFileSync(leasePath, "", { mode: 0o600 });
  const lease = new DatabaseSync(leasePath);
  lease.exec("CREATE TABLE storage_lease (id INTEGER PRIMARY KEY); BEGIN");
  lease.prepare("SELECT * FROM storage_lease").all();
  try {
    const refused = execute("downgrade", "--data-dir", data, "--to", snapshot, "--forensic-dir", forensicDir);
    assert.equal(refused.status, 1);
    const result = JSON.parse(refused.stdout);
    assert.equal(result.status, "refused");
    assert.match(result.databases[0].reason, /Storage writer lease is active/);
    assert.deepEqual(cli("ledger", "--data-dir", data), JSON.parse(readFileSync(after, "utf8")));
    assert.deepEqual(readdirSync(forensicDir), []);
  } finally {
    lease.close();
  }
  assert.equal(
    cli("downgrade", "--data-dir", data, "--to", snapshot, "--forensic-dir", forensicDir).status,
    "downgraded_verified",
  );
  assert.deepEqual(cli("ledger", "--data-dir", data), before);
});

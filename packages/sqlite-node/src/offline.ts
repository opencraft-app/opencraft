export { classifyMigration } from "./reversibility.js";
export {
  downgradeManagedDatabase,
  inspectManagedLedger,
  ledgerAtHead,
  planLedgerDelta,
  digestSql,
  schemaDigest,
  type ManagedLedger,
  type ManagedMigrationLayout,
  type MigrationIdentity,
  type MigrationClass,
} from "./downgrade.js";

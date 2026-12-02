import type { SqlDatabase } from '@opencraft/sql';
import { legacyMembershipBindingKeys } from './actors.js';

type Reader = Pick<SqlDatabase, 'prepare'>;
export const ACTOR_MEMBERSHIP_TRANSITION =
  "CASE WHEN json_valid(action) THEN json_extract(action,'$.actorAuthority') END = 1";
export const MEMBERSHIP_DISABLED =
  "CASE WHEN json_valid(action) THEN json_extract(action,'$.enabled') END = 0";

export function actorMembershipTransition(db: Reader, actorId: string): number {
  return Number(auditRevisions(db, actorId).transition ?? 0);
}

export function membershipDisableRevision(db: Reader, key: string): number {
  return Number(auditRevisions(db, key).disabled ?? 0);
}

function auditRevisions(db: Reader, key: string) {
  return db.prepare(`SELECT MAX(CASE WHEN ${ACTOR_MEMBERSHIP_TRANSITION} THEN id END) AS transition,
    MAX(CASE WHEN ${MEMBERSHIP_DISABLED} THEN id END) AS disabled FROM access_audit WHERE binding=?`).get(key)!;
}

/** Disable/enable cycles between reads cannot revive an older admitted claim.
 * Existing legacy proofs keep their binding revision until a native Actor
 * membership decision replaces it at a later audit revision. */
export function membershipRevocationRevision(
  db: Reader,
  actorId: string,
  legacyBindingKeys?: readonly string[],
): number {
  const audit = auditRevisions(db, actorId);
  const transition = Number(audit.transition ?? 0);
  const disabled = Number(audit.disabled ?? 0);
  if (transition) return Math.max(transition, disabled);
  const keys = legacyBindingKeys ?? legacyMembershipBindingKeys(db, actorId);
  return Math.max(disabled, ...keys.map(key => membershipDisableRevision(db, key)));
}

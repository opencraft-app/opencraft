import test from 'node:test';
import assert from 'node:assert/strict';
import { InstanceAccess, MembershipStore, type InstanceAdmissionPolicy } from '../../packages/access-control/src/index';
import { ActorStore } from '../../packages/access-control/src/actors';
import { parsePrincipal } from '../../packages/identity-core/src/index';

test('the policy port fences live and durable human access without changing membership', async () => {
  const membership = new MembershipStore(':memory:'), actors = new ActorStore(':memory:');
  const principal = parsePrincipal({ provider: 'fixture', subject: 'one', displayName: 'One', expiresAt: Date.now() + 60_000 });
  const request = { headers: {} }; let allowed = false;
  const policy: InstanceAdmissionPolicy = { prepare: async p => { assert.equal(p, principal); allowed = true; }, allows: () => allowed, allowsBinding: () => allowed };
  const access = new InstanceAccess(membership, [{ authenticate: () => principal }], actors, ['fixture'], policy);
  try {
    assert.equal(access.admissionStatus(request), 403);
    await access.prepare(request); assert.equal(access.admissionStatus(request), 204);
    const actor = actors.findHuman(principal)!;
    assert.equal(access.admitsActor(actor.id), true); assert.deepEqual(membership.list(), []);
    allowed = false;
    assert.equal(access.role(principal), null); assert.equal(access.admitsActor(actor.id), false);
    membership.set(principal, 'admin', true, 'fixture');
    assert.equal(access.role(principal), null, 'explicit grants cannot bypass a restricting policy');
    allowed = true; assert.equal(access.role(principal), 'admin');
    membership.set(principal, 'member', false, 'fixture');
    assert.equal(access.role(principal), null, 'policy cannot override revocation');
  } finally { actors.close(); membership.close(); }
});

test('a historical Human cannot bypass an existing policy denial by unlinking the denied binding', () => {
  const membership = new MembershipStore(':memory:'), actors = new ActorStore(':memory:');
  const primary = parsePrincipal({ provider: 'sso', subject: 'one', displayName: 'One', expiresAt: Date.now() + 60_000 });
  const alternative = parsePrincipal({ ...primary, provider: 'other' });
  const context = actors.resolveHuman(primary)!;
  actors.bindHuman(context, alternative);
  membership.importActorMembership(context.actorId, 'member');
  const allows = (p: { provider: string }) => p.provider !== 'sso';
  const policy: InstanceAdmissionPolicy = { prepare: async () => {}, allows, allowsBinding: allows };
  const access = new InstanceAccess(membership, [], actors, [], policy);
  try {
    assert.equal(access.admitsActor(context.actorId), false);
    actors.unbindHuman(context, primary);
    assert.equal(access.admitsActor(context.actorId), false);
    membership.setActor(context.actorId, 'member', true, 'operator');
    assert.equal(access.admitsActor(context.actorId), true);
    actors.bindHuman(context, primary);
    assert.equal(access.admitsActor(context.actorId), true);
    assert.equal(access.role(primary), null);
    assert.equal(access.role(alternative), 'member');
  } finally { actors.close(); membership.close(); }
});

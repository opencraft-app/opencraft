import assert from "node:assert/strict";
import test from "node:test";
import { restoreWorkspaceQueuedContext } from "../../apps/opencraft-daemon/src/workspace-queued-context.js";

function fixture() {
  const context = {
    actorId: "human://fixture/alice",
    generation: 1,
    credentialId: null,
    expiresAt: Date.now() + 60_000,
  };
  const binding = { provider: "local", subject: "alice" };
  let current = true;
  const bindings = [binding];
  const dependencies = {
    actors: { isCurrent: () => current, bindings: () => bindings },
    executionContext: async () => ({ context, authorityId: "original-admission" }),
    authority: () => ({ authorizer: context.actorId, expiresAt: context.expiresAt, authorityId: "original-admission" }),
  };
  return {
    context,
    bindings,
    dependencies,
    revoke: () => {
      current = false;
    },
  };
}

test("an admitted offline human input restores its original identity and expiry", async () => {
  const f = fixture();
  const restored = await restoreWorkspaceQueuedContext(
    "thread",
    "actor-input:request",
    undefined,
    f.dependencies,
    true,
  );
  assert.equal(restored.executionPrincipal?.subject, "alice");
  assert.equal(restored.executionPrincipal?.actorId, f.context.actorId);
  assert.equal(restored.validUntil, f.context.expiresAt);
  restored.resourceOwner?.assertCurrent();
  f.revoke();
  assert.throws(() => restored.resourceOwner?.assertCurrent());
});

for (const scenario of ["not-admitted", "ordinary-input", "ambiguous", "revoked", "expired", "bot"] as const)
  test(`offline queue identity refuses ${scenario}`, async () => {
    const f = fixture();
    if (scenario === "ambiguous") f.bindings.push({ provider: "other", subject: "other" });
    if (scenario === "revoked") f.revoke();
    if (scenario === "expired") f.context.expiresAt = Date.now() - 1;
    if (scenario === "bot") f.context.actorId = "session://fixture/bot";
    await assert.rejects(
      restoreWorkspaceQueuedContext(
        "thread",
        scenario === "ordinary-input" ? "ordinary" : "actor-input:request",
        undefined,
        f.dependencies,
        scenario !== "not-admitted",
      ),
    );
  });

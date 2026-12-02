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

test("multi-binding actor restores the exact authenticated binding recorded at admission", async () => {
  const f = fixture();
  f.bindings.splice(0, f.bindings.length,
    { provider: "tencentoa", subject: "1001" },
    { provider: "wecom", subject: "wx_alice" },
  );
  const restored = await restoreWorkspaceQueuedContext(
    "thread",
    "actor-input:request",
    undefined,
    {
      ...f.dependencies,
      executionContext: async () => ({
        context: f.context,
        authorityId: "original-admission",
        executionPrincipal: { provider: "wecom", subject: "wx_alice" },
      }),
    },
    true,
  );
  assert.equal(restored.executionPrincipal?.provider, "wecom");
  assert.equal(restored.executionPrincipal?.subject, "wx_alice");
  assert.equal(restored.executionPrincipal?.actorId, f.context.actorId);
  restored.resourceOwner?.assertCurrent();
  // Unbinding the recorded provider revokes the restored authority immediately.
  f.bindings.splice(1, 1);
  assert.throws(() => restored.resourceOwner?.assertCurrent(), /authority changed/);
});

test("multi-binding actor without recorded binding uses installation selectIdentity and enforces its fence", async () => {
  const f = fixture();
  f.bindings.splice(0, f.bindings.length,
    { provider: "wecom", subject: "wx_alice" },
    { provider: "tencentoa", subject: "1001" },
  );
  let selectorLive = true;
  const selectIdentity = (context: { actorId: string }, actors: { bindings(id: string): { provider: string; subject: string }[] }) => {
    const matches = actors.bindings(context.actorId).filter((b) => b.provider === "tencentoa");
    if (matches.length !== 1) throw Error("Workspace output identity unavailable");
    const subject = matches[0]!.subject;
    return {
      principal: { provider: "tencentoa", subject },
      assertCurrent() {
        const current = actors.bindings(context.actorId).filter((b) => b.provider === "tencentoa");
        if (!selectorLive || current.length !== 1 || current[0]!.subject !== subject)
          throw Error("Workspace output authority revoked");
      },
    };
  };
  const restored = await restoreWorkspaceQueuedContext(
    "thread",
    "actor-input:request",
    undefined,
    { ...f.dependencies, selectIdentity },
    true,
  );
  assert.equal(restored.executionPrincipal?.provider, "tencentoa");
  assert.equal(restored.executionPrincipal?.subject, "1001");
  restored.resourceOwner?.assertCurrent();
  selectorLive = false;
  assert.throws(() => restored.resourceOwner?.assertCurrent(), /authority revoked/);
  // Single-binding actor outside selectIdentity keeps its unambiguous sole binding (no regression).
  selectorLive = true;
  f.bindings.splice(1, 1);
  const soleRestored = await restoreWorkspaceQueuedContext(
    "thread",
    "actor-input:request",
    undefined,
    { ...f.dependencies, selectIdentity },
    true,
  );
  assert.equal(soleRestored.executionPrincipal?.provider, "wecom");
  assert.equal(soleRestored.executionPrincipal?.subject, "wx_alice");
  soleRestored.resourceOwner?.assertCurrent();

  // Ambiguous multi-binding without a matching selected provider fails closed.
  f.bindings.push({ provider: "local", subject: "alice-local" });
  await assert.rejects(
    restoreWorkspaceQueuedContext("thread", "actor-input:request", undefined, { ...f.dependencies, selectIdentity }, true),
    /identity unavailable/,
  );

  // Duplicate selected-provider bindings also fail closed.
  f.bindings.splice(0, f.bindings.length,
    { provider: "tencentoa", subject: "1001" },
    { provider: "tencentoa", subject: "1002" },
  );
  await assert.rejects(
    restoreWorkspaceQueuedContext("thread", "actor-input:request", undefined, { ...f.dependencies, selectIdentity }, true),
    /identity unavailable/,
  );
});

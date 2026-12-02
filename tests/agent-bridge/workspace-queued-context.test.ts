import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MembershipStore } from "@opencraft/access-control";
import { ActorStore } from "@opencraft/access-control/actors";
import { openServerCoreOwner } from "@opencraft/storage-node/server-owner";
import { Collaboration, type ConversationExecutionPort, type ExecutionReceipt } from "../../packages/access-control/src/collaboration.js";
import {
  ActorSshKeys,
  installationSshKeyAuthority,
  sshKeyOperator,
} from "../../apps/headless-server/src/actor-ssh-keys.ts";
import {
  ExecutionLeaseStore,
  snapshotExecutionSubmission,
} from "../../apps/opencraft-daemon/src/execution-lease-store.js";
import { OpenCraftHostStateDatabase } from "../../apps/opencraft-daemon/src/opencraft-host-state-database.js";
import { restoreWorkspaceQueuedContext } from "../../apps/opencraft-daemon/src/workspace-queued-context.js";
import { generateEd25519KeyPair } from "../support/ssh-ed25519.mjs";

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

test("2-binding human (tencentoa + wecom) keeps human execution identity across new-session first turn, CLI send, and queue follow-up", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "multi-binding-e2e-"));
  const storage = await openServerCoreOwner(join(root, "server.sqlite"));
  const actors = new ActorStore(join(root, "actors.sqlite"));
  const members = new MembershipStore(join(root, "members.sqlite"));
  const hostState = new OpenCraftHostStateDatabase(root);
  const leases = new ExecutionLeaseStore(hostState.database);
  const ref = { serverId: "server:fixture:codex", threadId: "bridge:codex:multi-binding-e2e" };
  const receipts = new Map<string, ExecutionReceipt>();
  const admittedSubmissions: Array<{ inputId: string; ownership: string; provider?: string; subject?: string; actorId?: string }> = [];

  const selectIdentity = (
    context: { readonly actorId: string },
    store: Pick<ActorStore, "isCurrent" | "bindings">,
  ) => {
    const matches = store.bindings(context.actorId).filter((b) => b.provider === "tencentoa");
    if (matches.length !== 1) throw Error("Workspace output identity unavailable");
    const subject = matches[0]!.subject;
    return {
      principal: { provider: "tencentoa", subject },
      assertCurrent() {
        const current = store.bindings(context.actorId).filter((b) => b.provider === "tencentoa");
        if (current.length !== 1 || current[0]!.subject !== subject) throw Error("Workspace output authority revoked");
      },
    };
  };

  let collaboration!: Collaboration;
  const port: ConversationExecutionPort = {
    serverId: ref.serverId,
    hostId: "local-codex",
    async discover() { return { conversations: [], nextCursor: null }; },
    async read() { return { entries: [], watermark: "w0" }; },
    async readBounded() { return { entries: [], watermark: "w0" }; },
    async validate() {},
    async receipt(_binding, id) { return receipts.get(id) ?? null; },
    async add(binding, id) {
      const inputId = `actor-input:${id}`;
      const admitted = collaboration.authorizeInput(binding.threadId, inputId, "queue");
      assert.equal(admitted, true);
      await collaboration.admittedExecution(binding.threadId, inputId);
      const restored = await restoreWorkspaceQueuedContext(
        binding.threadId,
        inputId,
        undefined,
        {
          actors,
          executionContext: (threadId, execution) => collaboration.executionContext(threadId, execution),
          authority: (threadId, targetInputId) => collaboration.modelExecutionAuthority(threadId, targetInputId),
          selectIdentity,
        },
        admitted,
      );
      const snapshot = snapshotExecutionSubmission(restored);
      leases.capture(binding.threadId, inputId, snapshot, "accepted", "queue");
      const persisted = leases.getSubmission(binding.threadId, inputId)!;
      admittedSubmissions.push({
        inputId,
        ownership: persisted.ownership,
        provider: persisted.principal?.provider,
        subject: persisted.principal?.subject,
        actorId: persisted.principal?.actorId,
      });
      const r: ExecutionReceipt = { id: `queue-${id}`, state: "queued", targetTurnId: null };
      receipts.set(id, r);
      return r;
    },
    async steer() {},
    async cancel() { return false; },
  };
  collaboration = new Collaboration(join(root, "collaboration.sqlite"), actors, port, Date.now, () => true);
  const sshKeys = await ActorSshKeys.open(
    storage.call,
    installationSshKeyAuthority({
      actors,
      access: { admitsActor: () => true, store: members },
      selectIdentity,
    }),
  );
  t.after(async () => {
    sshKeys.close();
    await collaboration.close();
    hostState.close();
    await storage.close();
    members.close();
    actors.close();
    await rm(root, { recursive: true, force: true });
  });

  // Provision a 2-binding human: tencentoa + wecom.<corpId> (same shape as Join Vela production).
  const expiresAt = Date.now() + 300_000;
  const oaContext = actors.resolveHuman({
    provider: "tencentoa",
    subject: "990000002",
    displayName: "Multi Binding Smoke",
    expiresAt,
  })!;
  actors.bindHuman(oaContext, {
    provider: "wecom.wxab249edd27d57738",
    subject: "wx_smoke_990000002",
    displayName: "Multi Binding Smoke",
    expiresAt,
  });
  assert.equal(actors.bindings(oaContext.actorId).length, 2);

  const key = generateEd25519KeyPair();
  await sshKeys.add(oaContext.actorId, { name: "cli-canary", publicKey: key.public }, sshKeyOperator.self(oaContext.actorId));
  const sshSession = sshKeys.authorize("opencraft", Buffer.from(key.public.split(" ")[1]!, "base64"))!;
  assert.deepEqual(sshSession.submissionContext.executionPrincipal, { provider: "tencentoa", subject: "990000002" });

  // 1. New-session first turn via SSH CLI records ownership='human' + tencentoa principal.
  const firstTurnSnapshot = snapshotExecutionSubmission(sshSession.submissionContext);
  leases.capture(ref.threadId, "input:first-turn", firstTurnSnapshot, "accepted", "start");
  const persistedFirstTurn = leases.getSubmission(ref.threadId, "input:first-turn")!;
  assert.equal(persistedFirstTurn.ownership, "human");
  assert.equal(persistedFirstTurn.principal?.provider, "tencentoa");
  assert.equal(persistedFirstTurn.principal?.subject, "990000002");
  assert.equal(persistedFirstTurn.principal?.actorId, oaContext.actorId);

  // 2. CLI queue send persists verified tencentoa executionPrincipal and restores ownership='human'.
  const cliSend = await collaboration.command(
    sshSession.submissionContext.actorContext!,
    { action: "send", reference: ref, content: "cli queue follow-up", idempotencyKey: "cli-queue-1" },
    sshSession.submissionContext,
  );
  await collaboration.pump();
  assert.equal(admittedSubmissions.length, 1);
  assert.deepEqual(admittedSubmissions[0], {
    inputId: `actor-input:${cliSend.requestId}`,
    ownership: "human",
    provider: "tencentoa",
    subject: "990000002",
    actorId: oaContext.actorId,
  });

  // 3a. Queue follow-up authenticated under the wecom.<corpId> binding retains that exact verified binding.
  const wecomSend = await collaboration.command(
    oaContext,
    { action: "send", reference: ref, content: "wecom queue follow-up", idempotencyKey: "wecom-queue-1" },
    {
      sender: null,
      actorContext: oaContext,
      executionPrincipal: { provider: "wecom.wxab249edd27d57738", subject: "wx_smoke_990000002" },
    },
  );
  await collaboration.pump();
  assert.equal(admittedSubmissions.length, 2);
  assert.deepEqual(admittedSubmissions[1], {
    inputId: `actor-input:${wecomSend.requestId}`,
    ownership: "human",
    provider: "wecom.wxab249edd27d57738",
    subject: "wx_smoke_990000002",
    actorId: oaContext.actorId,
  });

  // 3b. Queue follow-up without recorded executionPrincipal falls back to selectIdentity (tencentoa) and succeeds.
  const legacySend = collaboration.sendConversation(oaContext, {
    reference: ref,
    content: "legacy unrecorded queue follow-up",
    idempotencyKey: "legacy-queue-1",
  });
  await collaboration.pump();
  assert.equal(admittedSubmissions.length, 3);
  assert.deepEqual(admittedSubmissions[2], {
    inputId: `actor-input:${legacySend.requestId}`,
    ownership: "human",
    provider: "tencentoa",
    subject: "990000002",
    actorId: oaContext.actorId,
  });
});

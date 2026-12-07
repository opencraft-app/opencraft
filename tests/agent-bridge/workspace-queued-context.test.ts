import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CollaborationClient } from "@opencraft/appserver-client/collaboration";
import { MemoryTransport } from "@opencraft/appserver-transport-memory";
import type { TransportExecutionBinding } from "@opencraft/appserver-client/transport";
import { COLLABORATION_CAPABILITIES } from "@opencraft/appserver-protocol/collaboration";
import { sendMessage } from "../../apps/opencraft-cli/src/send.js";
import { ActorStore } from "@opencraft/access-control/actors";
import { Collaboration, type ConversationExecutionPort, type ExecutionReceipt } from "../../packages/access-control/src/collaboration.js";
import { ExecutionLeaseStore, snapshotExecutionSubmission, type ExecutionSubmission } from "../../apps/opencraft-daemon/src/execution-lease-store.js";
import { OpenCraftHostStateDatabase } from "../../apps/opencraft-daemon/src/opencraft-host-state-database.js";
import { restoreManagedOrchestrationQueueContext, restoreWorkspaceQueuedContext } from "../../apps/opencraft-daemon/src/workspace-queued-context.js";

function fixture() {
  const context = {
    actorId: "human://fixture/alice",
    generation: 1,
    credentialId: null,
    expiresAt: Date.now() + 60_000,
  };
  let current = true;
  let authorityId = "original-admission";
  return {
    context,
    dependencies: {
      actors: { isCurrent: () => current && context.expiresAt > Date.now() },
      executionContext: async () => ({ context, authorityId: "original-admission" }),
      authority: () => ({ authorizer: context.actorId, expiresAt: context.expiresAt, authorityId }),
    },
    revoke: () => { current = false; },
    replaceAuthority: () => { authorityId = "new-admission"; },
  };
}

test("a queued automation uses its Human authority and cannot inherit personal credentials", async () => {
  const f = fixture();
  const restored = await restoreWorkspaceQueuedContext("thread", "actor-input:request", undefined, f.dependencies, true);
  assert.equal(restored.validUntil, f.context.expiresAt);
  assert.equal(restored.executionPrincipal, undefined);
  const submission = snapshotExecutionSubmission(restored);
  assert.equal(submission.ownership, "human");
  assert.equal(submission.personalCredentials, false);
  restored.resourceOwner?.assertCurrent();
  f.replaceAuthority();
  assert.throws(() => restored.resourceOwner?.assertCurrent(), /authority changed/);
});

test("message-scoped queue recovery refuses replaced authority and personal submissions", () => {
  const f = fixture();
  let allowed = true;
  const current = () => allowed ? f.context : null;
  const restored = restoreManagedOrchestrationQueueContext(undefined, current)!;
  const saved = snapshotExecutionSubmission(restored);
  assert.equal(saved.personalCredentials, false);
  assert.equal(saved.principal, null);
  assert.equal(restoreManagedOrchestrationQueueContext(saved, current)?.actorContext?.actorId, f.context.actorId);
  const changed = [
    { ...saved, personalCredentials: true },
    { ...saved, principal: { provider: "local", subject: "alice" } },
    { ...saved, human: { actorId: "human://fixture/bob", generation: f.context.generation } },
    { ...saved, human: { actorId: f.context.actorId, generation: f.context.generation + 1 } },
  ];
  for (const submission of changed)
    assert.throws(() => restoreManagedOrchestrationQueueContext(submission, current), /authority changed/);
  allowed = false;
  assert.throws(() => restored.resourceOwner?.assertCurrent(), /authority changed/);
});

for (const scenario of ["not-admitted", "ordinary-input", "revoked", "expired", "bot", "old-generation"] as const)
  test(`queue restoration refuses ${scenario}`, async () => {
    const f = fixture();
    if (scenario === "revoked") f.revoke();
    if (scenario === "expired") f.context.expiresAt = Date.now() - 1;
    if (scenario === "bot") f.context.actorId = "session://fixture/bot";
    await assert.rejects(restoreWorkspaceQueuedContext(
      "thread",
      scenario === "ordinary-input" ? "ordinary" : "actor-input:request",
      scenario === "old-generation" ? {
        ownership: "human", principal: null, human: { actorId: f.context.actorId, generation: 2 },
      } : undefined,
      f.dependencies,
      scenario !== "not-admitted",
    ));
  });

test("Human conversation sends reach the Host queue across multiple providers and after unbinding", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "human-queue-"));
  const actors = new ActorStore(join(root, "actors.sqlite"));
  const hostState = new OpenCraftHostStateDatabase(root);
  const leases = new ExecutionLeaseStore(hostState.database);
  const ref = { serverId: "server:fixture:codex", threadId: "bridge:codex:human-queue" };
  const receipts = new Map<string, ExecutionReceipt>();
  const admitted = new Map<string, ExecutionSubmission>();
  let selected: TransportExecutionBinding | undefined;
  let beforeCapture: (() => void) | undefined;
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
      if (!collaboration.authorizeInput(binding.threadId, inputId, "queue")) throw Error("Queue not authorized");
      const dependencies = {
        actors,
        executionContext: (threadId: string, execution: { inputId: string }) => collaboration.executionContext(threadId, execution),
        authority: (threadId: string, inputId: string) => collaboration.modelExecutionAuthority(threadId, inputId),
      };
      await collaboration.admittedExecution(binding.threadId, inputId);
      beforeCapture?.();
      beforeCapture = undefined;
      const restored = await restoreWorkspaceQueuedContext(binding.threadId, inputId, undefined, dependencies, true);
      leases.capture(binding.threadId, inputId, snapshotExecutionSubmission(restored), "accepted", "queue");
      const durable = leases.getSubmission(binding.threadId, inputId)!;
      const prepared = await restoreWorkspaceQueuedContext(binding.threadId, inputId, durable, dependencies);
      prepared.resourceOwner?.assertCurrent();
      assert.equal(durable.ownership, "human");
      assert.equal(durable.personalCredentials, true);
      assert.deepEqual(snapshotExecutionSubmission(prepared).principal, durable.principal);
      assert.equal(prepared.executionPrincipal, undefined);
      admitted.set(id, durable);
      const receipt: ExecutionReceipt = { id: `queue-${id}`, state: "queued", targetTurnId: null };
      receipts.set(id, receipt);
      return receipt;
    },
    async steer() {},
    async cancel() { return false; },
  };
  collaboration = new Collaboration(join(root, "collaboration.sqlite"), actors, port, Date.now, () => true);
  t.after(async () => {
    await collaboration.close();
    hostState.close();
    actors.close();
    await rm(root, { recursive: true, force: true });
  });

  const expiresAt = Date.now() + 300_000;
  const human = actors.resolveHuman({ provider: "local", subject: "alice", displayName: "Alice", expiresAt })!;
  const marker = { provider: "wecom.fixture", subject: "wx_alice", displayName: "Alice", expiresAt };
  const external = { provider: "external", subject: "1001", displayName: "Alice", expiresAt };
  const cli = new CollaborationClient(new MemoryTransport({ server: {
    async receive(raw, peer) {
      const rpc = JSON.parse(raw);
      if (rpc.id === undefined) return;
      try {
        const result = rpc.method === "initialize"
          ? { capabilities: { extensions: { "opencraft/collaboration": COLLABORATION_CAPABILITIES } } }
          : await collaboration.command(human, rpc.params, {
            sender: null, actorContext: human, executionBinding: selected, validUntil: expiresAt,
          });
        peer.send(JSON.stringify({ id: rpc.id, result }));
      } catch {
        peer.send(JSON.stringify({ id: rpc.id, error: { code: -32003, message: "Conversation access revoked" } }));
      }
    },
  } }));
  t.after(() => cli.close());
  await cli.connect();
  async function send(key: string) {
    const result = await sendMessage(cli, ref, {
      content: key, operationKey: key, generated: false, timeoutMs: null, execution: { mode: "queue" },
    }, { instanceId: "fixture", actorId: human.actorId, recordsDirectory: root });
    await collaboration.pump();
    const submission = admitted.get(result.requestId);
    assert.ok(submission, "the admitted CLI send is observable at the Host queue");
    return submission;
  }
  assert.equal((await send("zero-external")).principal, null);
  actors.bindHuman(human, marker);
  actors.bindHuman(human, external);
  const binding = { provider: external.provider, subject: external.subject };
  const incarnation = actors.bindingIncarnation(binding, human.actorId)!;
  selected = { ...binding, incarnation, isCurrent: () => actors.bindingIncarnation(binding, human.actorId) === incarnation };
  assert.deepEqual((await send("different-providers")).principal, {
    ...binding, actorId: human.actorId, actorGeneration: human.generation, provenanceOnly: true,
  });
  const ambiguous = { ...external, subject: "1002" };
  actors.bindHuman(human, ambiguous);
  await send("same-provider");
  beforeCapture = () => {
    actors.unbindHuman(human, external);
    actors.bindHuman(human, external);
  };
  assert.equal((await send("relinked-before-capture")).principal, null);
  actors.unbindHuman(human, external);
  assert.equal((await send("after-unbind")).principal, null);
  actors.setEnabled(human.actorId, false, "fixture");
  await assert.rejects(send("disabled-human"));
});

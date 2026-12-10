import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authorizeManagedCodexSelection, authorizeProjectlessCodexSelection } from "../../apps/headless-server/src/managed-codex-workspaces.ts";
import { parseNewConversationTarget } from "../../packages/access-control/src/automation.ts";
import { createConversationExecution } from "../../packages/access-control/src/runtime/conversation-execution.mjs";

const context = { actorContext: { actorId: "actor-a" }, resourceOwner: { assertCurrent() {} } };
const root = "/managed/thread-test";
const target = { serverId: "server-a", workspace: "empty" };
function fixture({ enabled = true, allowFresh = true, allocationUnavailable = false } = {}) {
  const calls = [],
    allocations = [];
  const host = {
    accept(channel, _clientId, submission) {
      channel.subscribe((message) => {
        const { hostId } = message;
        if (message.type === "hello") return channel.postMessage({ type: "ready" });
        if (message.type === "host/connect")
          return channel.postMessage({
            type: "response",
            requestId: "connect",
            ok: true,
            result: { generation: 1 },
          });
        const request = JSON.parse(message.frame);
        calls.push({ ...request, submission });
        let result;
        switch (request.method) {
          case "initialize":
            result = {};
            break;
          case "configRequirements/read":
            result = { requirements: null };
            break;
          case "permissionProfile/list":
            result = {
              data: [{ id: ":read-only", allowed: request.params.cwd !== root || allowFresh }],
              nextCursor: null,
            };
            break;
          case "thread/start":
            result = { thread: { id: "bridge:codex:thread-test", cwd: request.params.cwd } };
            break;
          default:
            assert.fail(request.method);
        }
        channel.postMessage({
          type: "host/frame",
          generation: 1,
          hostId,
          frame: JSON.stringify({ id: request.id, result }),
        });
      });
      return { close() {} };
    },
  };
  const port = createConversationExecution(() => host, {
    serverId: target.serverId,
    hostId: "local-codex",
    ...(enabled
      ? {
          async allocatePrivateWorkspace(key) {
            allocations.push(key);
            if (allocationUnavailable) throw Error("uncertain allocation");
            return root;
          },
        }
      : {}),
  });
  return { port, calls, allocations };
}

test("empty scheduled workspace is explicit and mutually exclusive with a retained destination", () => {
  const value = { kind: "new-conversation", prompt: "test" };
  assert.equal(parseNewConversationTarget({ ...value, workspace: "empty" }).workspace, "empty");
  assert.equal(parseNewConversationTarget({ ...value, cwd: "/retained" }).workspace, undefined);
  for (const more of [
    {},
    { workspace: "empty", cwd: "/retained" },
    { workspace: "empty", projectId: "project" },
    { workspace: "other" },
  ]) {
    assert.throws(() => parseNewConversationTarget({ ...value, ...more }), /invalid_creation_target/u);
  }
});

test("scheduled plan validation is read-only, then an authorized run binds the fresh cwd and original mode", async () => {
  const { port, calls, allocations } = fixture();
  const settings = await port.prepareScheduledCreation(target, context);
  assert.deepEqual(settings, { workspace: "empty", permissions: ":read-only", approvalPolicy: "on-request" });
  assert.deepEqual(allocations, []);
  let authorizations = 0;
  const ref = await port.allocateScheduledConversation(
    settings,
    context,
    async () => {
      authorizations++;
    },
    "run-a",
  );
  assert.deepEqual(ref, { serverId: target.serverId, threadId: "bridge:codex:thread-test" });
  assert.equal(allocations.length, 1);
  assert.equal(authorizations, 2);
  assert.deepEqual(calls.find((call) => call.method === "thread/start").params, {
    cwd: root,
    runtimeWorkspaceRoots: [root],
    permissions: ":read-only",
    approvalPolicy: "on-request",
  });
  assert.ok(calls.some((call) => call.method === "permissionProfile/list" && call.params.cwd === root));
  assert.equal(calls.find((call) => call.method === "thread/start").submission.managedCodexWorkspace, root);
  assert(!Object.hasOwn(calls.find((call) => call.method === "thread/start").params, "managedCodexWorkspace"));
});

test("an unsupported host, revoked grant, changed policy, or unknown allocation cannot submit a fresh thread", async () => {
  const unsupported = fixture({ enabled: false });
  await assert.rejects(unsupported.port.prepareScheduledCreation(target, context), { code: "unsupported_capability" });
  for (const row of [
    {
      options: {},
      authorize: async () => {
        throw Object.assign(Error("revoked"), { status: 403 });
      },
      count: 0,
    },
    { options: { allowFresh: false }, authorize: async () => {}, count: 1 },
    { options: { allocationUnavailable: true }, authorize: async () => {}, count: 1 },
  ]) {
    const { port, calls, allocations } = fixture(row.options);
    const settings = await port.prepareScheduledCreation(target, context);
    await assert.rejects(port.allocateScheduledConversation(settings, context, row.authorize, "run-a"));
    assert.equal(allocations.length, row.count);
    assert.equal(calls.filter((call) => call.method === "thread/start").length, 0);
  }
});

test("caller-selected cwd, aliases and writable roots cannot claim the dedicated tree", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "managed-workspace-selection-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const managed = join(directory, "managed"),
    retained = join(directory, "retained");
  const cwd = join(managed, "thread-" + "b".repeat(64)),
    alias = join(directory, "alias");
  await mkdir(cwd, { recursive: true });
  await mkdir(retained);
  await symlink(cwd, alias);
  await authorizeManagedCodexSelection(managed, { cwd: retained, runtimeWorkspaceRoots: [retained] });
  for (const payload of [
    { cwd: managed },
    { cwd },
    { cwd: alias },
    { cwd: retained, runtimeWorkspaceRoots: [managed] },
    { cwd: retained, runtimeWorkspaceRoots: [directory] },
    { cwd: retained, sandboxPolicy: { writableRoots: [alias] } },
    { cwd: retained, environments: [{ cwd }] },
    { cwd: retained, environments: [{ cwd: retained, runtimeWorkspaceRoots: [cwd] }] },
    { cwd: retained, config: { "sandbox_workspace_write.writable_roots": [directory] } },
    { cwd: retained, config: { sandbox_workspace_write: { writable_roots: [cwd] } } },
  ]) {
    await assert.rejects(authorizeManagedCodexSelection(managed, payload), /allocation owner/u);
  }
  await assert.rejects(
    authorizeManagedCodexSelection(managed, { cwd, runtimeWorkspaceRoots: [managed] }, cwd),
    /does not match/u,
  );
  await assert.rejects(
    authorizeManagedCodexSelection(
      managed,
      { cwd, runtimeWorkspaceRoots: [cwd], sandboxPolicy: { writableRoots: [managed] } },
      cwd,
    ),
    /allocation owner/u,
  );
  await authorizeManagedCodexSelection(managed, { cwd, runtimeWorkspaceRoots: [cwd] }, cwd);
  let observations = 0;
  const readRetained = async () => {
    observations++;
    return cwd;
  };
  await authorizeManagedCodexSelection(managed, { cwd: retained }, undefined, readRetained);
  assert.equal(observations, 0);
  await authorizeManagedCodexSelection(managed, { cwd, runtimeWorkspaceRoots: [cwd] }, undefined, readRetained);
  assert.equal(observations, 1);
  for (const payload of [
    { cwd: alias },
    { cwd: join(managed, "thread-" + "c".repeat(64)) },
    { cwd, runtimeWorkspaceRoots: [cwd, retained] },
  ]) {
    await assert.rejects(
      authorizeManagedCodexSelection(managed, payload, undefined, readRetained),
      /allocation owner/u,
    );
  }
});

test("a new session cannot select a retained projectless sibling or its parent", async () => {
  const root = "/workspace/sessions/codex";
  const retained = root + "/thread-existing";
  await authorizeProjectlessCodexSelection(root, { cwd: "/workspace/project" });
  await assert.rejects(authorizeProjectlessCodexSelection(root, { cwd: retained }), /allocation owner/u);
  await assert.rejects(authorizeProjectlessCodexSelection(root, { cwd: "/workspace" }), /allocation owner/u);
  await assert.rejects(authorizeProjectlessCodexSelection(root,
    { cwd: "/workspace/project", runtimeWorkspaceRoots: [root] }), /allocation owner/u);
  await authorizeProjectlessCodexSelection(root, { cwd: retained, runtimeWorkspaceRoots: [retained] }, async () => retained);
});

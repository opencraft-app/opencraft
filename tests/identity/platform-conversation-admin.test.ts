import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ActorStore } from "@opencraft/access-control/actors";
import { ThreadAccessStore, ThreadAccessSession } from "@opencraft/access-control/thread-access";
import { serverCoreDomains } from "../../apps/headless-server/src/server-core-domains.mjs";
import { openServerDatabase } from "../../packages/storage-node/src/server/index.ts";

test("configured admin's private reads and controls are audited; ordinary membership never bypasses private access", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "oc-platform-admin-"));
  const owner = await openServerDatabase(directory);
  const domains = serverCoreDomains(owner);
  const actors = new ActorStore(owner);
  const access = new ThreadAccessStore(owner, actors, { projection: false });
  t.after(async () => {
    access.close();
    actors.close();
    await domains.close();
    await owner.close();
    await rm(directory, { recursive: true, force: true });
  });
  const human = (name: string) =>
    actors.resolveHuman({ provider: "local", subject: name, displayName: name, expiresAt: Date.now() + 60_000 })!;
  const admin = human("configured"),
    member = human("member"),
    creator = human("creator");
  const serverId = "fixture-server";
  const role = {
    allows: (context: typeof admin) => actors.isCurrent(context) && admin.actorId === context.actorId,
    audit: async (context: typeof admin, ref: { serverId: string; threadId: string }, action: string) =>
      domains.methods.recordPlatformAdminAction({ actorId: context.actorId, ...ref, action }),
  };
  const replies: Record<string, unknown>[] = [];
  const open = (context: typeof admin) =>
    new ThreadAccessSession(
      access,
      () => serverId,
      context,
      (frame) => replies.push(JSON.parse(frame)),
      undefined,
      () => {},
      undefined,
      false,
      () => false,
      role,
    );
  const ownerLane = open(admin),
    memberLane = open(member);
  t.after(() => {
    ownerLane.close();
    memberLane.close();
  });
  const methods = [
    "thread/read",
    "turn/start",
    "turn/interrupt",
    "thread/goal/get",
    "thread/goal/set",
    "thread/goal/clear",
  ];
  for (const threadId of ["private-with-execution", "private-without-execution"]) {
    access.created(serverId, threadId, creator, "private");
    for (const method of methods) {
      const request = JSON.stringify({ id: method, method, params: { threadId } });
      assert.equal(await memberLane.receive(request), true, threadId + " " + method);
      assert.equal((replies.pop()!.error as { code: number }).code, -32004);
      assert.equal(await ownerLane.receive(request), false);
      const projected = ownerLane.project(
        JSON.stringify({
          id: method,
          result: {
            thread: { id: threadId, cwd: directory, updatedAt: 1, turns: [{ items: [{ text: "private result" }] }] },
          },
        }),
      );
      assert.match(projected!, /private result/u);
    }
  }
  const audits = owner.database.prepare("SELECT * FROM actor_collaboration_audit ORDER BY rowid").all();
  assert.equal(audits.length, methods.length * 2);
  for (const [index, event] of audits.entries()) {
    assert.equal(event.actor_id, admin.actorId);
    assert.equal(event.action, "platform-admin." + methods[index % methods.length]);
    assert.equal(event.resource_id, index < methods.length ? "private-with-execution" : "private-without-execution");
    assert.ok(Number(event.happened_at) > 0);
    assert.deepEqual(JSON.parse(String(event.detail)), { serverId });
  }
  actors.setEnabled(admin.actorId, false, "fixture");
  assert.equal(
    await ownerLane.receive(
      JSON.stringify({ id: "revoked", method: "thread/read", params: { threadId: "private-without-execution" } }),
    ),
    true,
  );
  assert.equal((replies.pop()!.error as { code: number }).code, -32004);
});

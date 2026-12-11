import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileStateDocumentStore } from "@opencraft/document-storage/state-file";
import {
  releaseMaintenanceInbox,
  type HeldReleaseInput,
  type ReleaseInputDestination,
  type ReleaseInputReceipt,
} from "../../apps/headless-server/src/release-maintenance-inbox.js";

const input = (id: string, threadId = "thread"): HeldReleaseInput => ({
  actorId: "human://fixture", actorGeneration: 1, threadId, clientInputId: id, payload: JSON.stringify([{ type: "text", text: id }]),
});
const accepted = (id: string): ReleaseInputReceipt => ({ status: "delivered", queueId: id });

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const directory = await mkdtemp(join(tmpdir(), "release-inbox-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return () => releaseMaintenanceInbox(fileStateDocumentStore(directory), "instance", "a".repeat(32));
}

test("holds are durable and FIFO across restart; a retry returns the same receipt", async t => {
  const restart = await fixture(t);
  const a = restart();
  assert.deepEqual(await a.hold(input("first")), { sequence: 1, status: "held" });
  assert.deepEqual(await a.hold(input("second", "other")), { sequence: 2, status: "held" });
  assert.deepEqual(await a.hold(input("first")), { sequence: 1, status: "held" });
  await assert.rejects(a.hold({ ...input("first"), payload: "different" }), /held_input_identity_conflict/);

  const b = restart();
  const sent: string[] = [];
  const destination: ReleaseInputDestination = {
    async receipt() { throw Error("Fresh input does not need an upstream receipt"); },
    async transfer(row) {
      sent.push(row.clientInputId);
      return accepted(row.clientInputId);
    },
  };
  await assert.rejects(b.drain(destination), /release_inbox_open/);
  await b.seal();
  await assert.rejects(b.hold(input("third")), /release_inbox_sealed/);
  assert.equal(await b.drain(destination), "drained");
  assert.deepEqual(sent, ["first", "second"]);
  assert.equal(await restart().drain(destination), "drained");
  assert.deepEqual(sent, ["first", "second"]);
  assert.deepEqual(await restart().hold(input("first")), { sequence: 1, status: "delivered", queueId: "first" });
});

test("a lost transfer reply is reconciled without replay or overtaking the first input", async t => {
  const restart = await fixture(t);
  const a = restart();
  await a.hold(input("first"));
  await a.hold(input("second"));
  await a.seal();

  const committed = new Map<string, ReleaseInputReceipt>();
  const sends: string[] = [];
  let destinationReadable = false;
  const destination: ReleaseInputDestination = {
    async receipt(row) { return destinationReadable ? committed.get(row.clientInputId) ?? "absent" : "unconfirmed"; },
    async transfer(row) {
      sends.push(row.clientInputId);
      const receipt = accepted(row.clientInputId);
      committed.set(row.clientInputId, receipt);
      if (row.clientInputId === "first") throw Error("Delivery committed but reply lost");
      return receipt;
    },
  };

  await assert.rejects(a.drain(destination), /reply lost/);
  const b = restart();
  assert.equal(await b.drain(destination), "blocked");
  assert.deepEqual(sends, ["first"]);
  assert.deepEqual(await b.receipt(input("second")), { sequence: 2, status: "held" });
  destinationReadable = true;
  assert.equal(await b.drain(destination), "drained");
  assert.deepEqual(sends, ["first", "second"]);
  assert.deepEqual(await b.receipt(input("first")), { sequence: 1, status: "delivered", queueId: "first" });
});

test("a release with unresolved intake keeps its recovery fence across restart", async t => {
  const { releaseMaintenanceControl, releaseMaintenanceWindow } = await import("../../apps/headless-server/src/release-maintenance-window.js");
  const directory = await mkdtemp(join(tmpdir(), "release-inbox-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const id = "b".repeat(32);
  const store = fileStateDocumentStore(directory);
  const plan = { id, version: "candidate", startedAtMs: Date.now(), expectedDurationMs: 60000 };
  let canObserve = false;
  const operations: string[] = [];
  const received = new Map<string, ReleaseInputReceipt>();
  const controller = () => {
    const state = releaseMaintenanceWindow(fileStateDocumentStore(directory), "instance");
    const inbox = releaseMaintenanceInbox(fileStateDocumentStore(directory), "instance", id);
    return {
      inbox,
      control: releaseMaintenanceControl(state, async paused => { operations.push(paused ? "automation-pause" : "automation-resume"); },
        async (_id, paused) => { operations.push(paused ? "goal-pause" : "goal-resume"); },
        async () => {
          await inbox.seal();
          const result = await inbox.drain({
            async receipt(row) { return canObserve ? received.get(row.clientInputId) ?? "absent" : "unconfirmed"; },
            async transfer(row) {
              const receipt = accepted(row.clientInputId);
              operations.push(row.clientInputId);
              received.set(row.clientInputId, receipt);
              if (!canObserve) throw new Error("queue reply lost");
              return receipt;
            },
          });
          if (result !== "drained") throw new Error("release_intake_unsettled");
        }),
    };
  };
  const first = controller();
  await first.control.begin(plan, () => {});
  await first.inbox.hold(input("held-first"));
  await first.inbox.hold(input("held-second"));
  await assert.rejects(first.control.end(id, () => {}), /queue reply lost/);
  const restarted = controller();
  await assert.rejects(restarted.control.end(id, () => {}), /release_intake_unsettled/);
  assert.equal((await releaseMaintenanceWindow(store, "instance").read())?.phase, "recovering");
  assert.deepEqual(operations, ["automation-pause", "goal-pause", "held-first"]);
  canObserve = true;
  assert.equal((await restarted.control.end(id, () => {})).phase, "finished");
  assert.deepEqual(operations, ["automation-pause", "goal-pause", "held-first", "held-second", "goal-resume", "automation-resume"]);
});

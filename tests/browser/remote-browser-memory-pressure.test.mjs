import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import cgroup from "../../apps/headless-server/src/remote-browser/cgroup-memory.cjs";
import { RemoteBrowserService } from "../../apps/headless-server/src/remote-browser-service.mjs";

const MiB = 1024 ** 2;
const limit = 2048;
const sample = (headroom, sampledAt) => ({
  memoryMax: limit * MiB,
  memoryCurrent: (limit - headroom) * MiB,
  headroom: headroom * MiB,
  sampledAt,
  diagnostics: { someAvg10: 10, fullAvg10: 2, pgscan: 65536, max: 3 },
});
const auth = () => {};

test("the native source discounts clean file cache and does not require PSI", async () => {
  const base = "/sys/fs/cgroup/fixture/";
  const files = {
    "/proc/self/cgroup": "0::/fixture\n",
    [base + "memory.max"]: "1000\n",
    [base + "memory.current"]: "990\n",
    [base + "memory.stat"]:
      "inactive_file 700\nactive_file 120\nfile_dirty 20\nfile_writeback 10\nslab_reclaimable 50\npgscan 300\n",
    [base + "memory.events"]: "max 5\noom_kill 0\n",
  };
  const read = cgroup.createCgroupReader({
    now: () => 42,
    read: async (key) => {
      if (!Object.hasOwn(files, key)) throw Error("unavailable");
      return files[key];
    },
  });
  assert.deepEqual(await read(), {
    memoryMax: 1000,
    memoryCurrent: 990,
    headroom: 850,
    sampledAt: 42,
    diagnostics: { max: 5, oom_kill: 0, pgscan: 300 },
  });
  files[base + "memory.pressure"] = "some avg10=7.25 avg60=1.00 avg300=1.00 total=5000\n";
  assert.equal((await read()).diagnostics.someAvg10, 7.25);
  files[base + "memory.max"] = "max\n";
  assert.equal(await read(), null);
  files[base + "memory.max"] = "1000\n";
  delete files[base + "memory.stat"];
  assert.equal(await read(), null);
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "browser-pressure-service-"));
  const commands = [],
    pages = new Map(),
    ownerByPage = new Map();
  const primary = {},
    secondary = {};
  let now = 0,
    clock = 0,
    sweep,
    hold,
    failClose = false;
  const peer = Object.assign(new EventEmitter(), {
    connected: true,
    inventory: [],
    automationCancellation: 1,
    automationNavigation: 1,
    pressureSource: (id) => ownerByPage.get(id),
    kill() {
      this.connected = false;
    },
    send(message, callback) {
      const { id, page, method } = message;
      commands.push(message);
      callback();
      queueMicrotask(async () => {
        let value;
        if (method === "create") {
          if (!ownerByPage.has(page)) ownerByPage.set(page, primary);
          pages.set(page, {
            id: page,
            document: "doc-" + id,
            width: 800,
            height: 600,
            deviceProfile: "desktop",
            navigation: { url: "https://example.test/", isLoading: false },
          });
        } else if (hold?.method === method && (!hold.page || page === hold.page)) {
          const waiting = hold;
          hold = undefined;
          waiting.entered.resolve();
          await waiting.finish.promise;
        }
        if (method === "close") {
          if (failClose) {
            failClose = false;
            peer.emit("message", { type: "result", id, error: { message: "unconfirmed", outcome: "unknown" } });
            return;
          }
          pages.delete(page);
        }
        if (method === "automation") value = { title: "fixture" };
        else if (method === "inventory") value = [...pages.values()];
        else value = pages.get(page);
        peer.emit("message", { type: "result", id, value });
      });
    },
  });
  const service = new RemoteBrowserService({
    root: directory,
    dataDirectory: directory,
    pressureClock: () => now,
    ownerAvailable: async () => true,
    ownerConnector: async () => peer,
    retentionClock: {
      now: () => clock,
      setTimeout(fn) {
        sweep = fn;
        return fn;
      },
      clearTimeout() {},
    },
  });
  t.after(async () => {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  });
  await service.start();
  let next = 0;
  return {
    service,
    commands,
    pages,
    primary,
    secondary,
    peer,
    hold(method, page) {
      const entered = Promise.withResolvers(),
        finish = Promise.withResolvers();
      hold = { method, page, entered, finish };
      return { entered: entered.promise, finish: finish.resolve };
    },
    failClose() {
      failClose = true;
    },
    async open(ownerId, { state = "completed", source = primary } = {}) {
      const count = ++next;
      clock = count;
      const turnId = String(count);
      const binding = {
        ownerId,
        hostId: "host",
        threadId: "thread",
        turnId,
        callId: "open-" + turnId,
        authorize: auth,
        observeTurn: async () => ({ id: turnId, status: state }),
      };
      const { tabId } = await service.createTab(binding, { url: "https://example.test/" });
      const record = service.store.account(ownerId).pages.find((page) => page.link?.tabId === tabId);
      const lease = JSON.parse(record.key)[1],
        scopeId = record.link.scopeId;
      ownerByPage.set(record.id, source);
      return { ...record, binding: { ...binding, tabId, lease, scopeId } };
    },
    async idle() {
      await sweep();
    },
    emit(headroom, time, source = primary, arrival = time) {
      now = arrival;
      return service.receiveFromOwner(
        peer,
        { type: "owner-pressure", pressure: headroom === null ? null : sample(headroom, time) },
        source,
      );
    },
    async fill(ownerId, count) {
      await service.commit(
        (draft) => {
          for (let i = 0; i < count; i++) {
            const key = JSON.stringify([ownerId, "fixture-reservation-" + i]);
            draft.pages.push({
              key,
              id: createHash("sha256").update(key).digest("hex"),
              ownerId,
              lifecycle: "open",
              zoom: 100,
              runtime: { kind: "unknown", generation: 1 },
            });
          }
        },
        {
          ownerId,
          keys: Array.from({ length: count }, (_, i) => JSON.stringify([ownerId, "fixture-reservation-" + i])),
        },
      );
    },
    closedPages() {
      return commands.filter((command) => command.method === "close").map((command) => command.page);
    },
  };
}

const linuxOnly = { skip: process.platform !== "linux" };

test(
  "pressure observes one Owner, uses layered LRU, protects an active turn and stops after relief",
  linuxOnly,
  async (t) => {
    const f = await fixture(t);
    const foreign = await f.open("foreign", { source: f.secondary });
    const waiting = await f.open("owner", { state: "inProgress" });
    const seen = await f.service.invokeAutomation(waiting.binding, "inspect", {});
    await f.service.invokeAutomation({ ...waiting.binding, callId: "pause" }, "requestConfirmation", {
      documentToken: seen.documentToken,
    });
    const oldest = await f.open("owner");
    const newest = await f.open("owner");
    const active = await f.open("owner", { state: "inProgress" });
    await f.idle();
    f.emit(30, 0);
    f.emit(30, 500);
    f.emit(700, 0, f.secondary, 500);
    await f.emit(30, 1000);
    assert.deepEqual(f.closedPages(), [oldest.id]);
    // At least 128 MiB improvement, but still below 15%: measure before the next page.
    f.emit(200, 1500);
    f.emit(200, 2000);
    assert.deepEqual(f.closedPages(), [oldest.id]);
    await f.emit(200, 2500);
    assert.deepEqual(f.closedPages(), [oldest.id, newest.id]);
    // 100 MiB relief is not enough; sustained pressure can't run through the waiting group.
    for (const at of [3000, 3500, 4000, 4500, 5000, 5500]) await f.emit(300, at);
    assert.deepEqual(f.closedPages(), [oldest.id, newest.id]);
    for (const at of [6000, 6500, 7000]) await f.emit(500, at);
    for (const at of [7500, 8000, 8500]) await f.emit(285, at);
    assert.deepEqual(f.closedPages(), [oldest.id, newest.id, waiting.id]);
    // Use the post-ACK median, not a late low sample, to decide that pressure subsided.
    for (const [at, value] of [
      [9000, 460],
      [9500, 460],
      [10000, 280],
    ])
      await f.emit(value, at);
    assert.deepEqual([...f.pages.keys()], [foreign.id, active.id]);
    assert.equal((await f.service.catalog("owner", auth)).capacity.accountUsed, 1);
  },
);

test("missing and late samples reset sustained pressure; PSI and raw use alone cannot evict", linuxOnly, async (t) => {
  const f = await fixture(t);
  const page = await f.open("owner");
  await f.idle();
  for (const time of [0, 500, 1000, 1500]) {
    await f.service.receiveFromOwner(
      f.peer,
      { type: "owner-pressure", pressure: { ...sample(900, time), memoryCurrent: limit * MiB } },
      f.primary,
    );
  }
  for (const [time, headroom] of [
    [2000, 285],
    [2500, null],
    [3000, 285],
    [4000, 285],
    [4500, 285],
  ])
    await f.emit(headroom, time);
  assert.deepEqual(f.closedPages(), []);
  await f.emit(285, 5000);
  assert.deepEqual(f.closedPages(), [page.id]);
  // No more candidates; an unresolved shortage doesn't create pages or issue native commands.
  for (const time of [5500, 6000, 6500, 7000, 7500, 8000, 8500]) await f.emit(285, time);
  assert.deepEqual(f.closedPages(), [page.id]);
});

for (const interruption of ["gap before close ACK", "gap after close ACK", "unconfirmed close"]) {
  test(`pressure starts a fresh low-headroom window after ${interruption}`, linuxOnly, async (t) => {
    const f = await fixture(t);
    const first = await f.open("owner"),
      second = await f.open("owner");
    await f.idle();
    const close = interruption === "gap before close ACK" ? f.hold("close", first.id) : undefined;
    if (interruption === "unconfirmed close") f.failClose();
    f.emit(200, 0);
    f.emit(200, 500);
    const reclaim = f.emit(200, 1000);
    if (close) {
      await close.entered;
      f.emit(200, 2000); // An in-flight close spans a missing sample.
      close.finish();
    }
    await reclaim;
    if (interruption === "gap after close ACK") {
      f.emit(200, 1500);
      f.emit(null, 2000);
    }
    assert.deepEqual(f.closedPages(), [first.id]);
    f.emit(200, 2500);
    f.emit(200, 3000);
    assert.deepEqual(f.closedPages(), [first.id], "an incomplete round cannot borrow its prior pressure window");
    await f.emit(200, 3500);
    assert.deepEqual(f.closedPages(), [first.id, second.id]);
    assert.equal(
      (await f.service.catalog("owner", auth)).capacity.accountUsed,
      interruption === "unconfirmed close" ? 1 : 0,
    );
  });
}

test("pressure skips an executing read and rechecks a newly queued follow-up before closing", linuxOnly, async (t) => {
  const f = await fixture(t);
  const running = await f.open("owner"),
    starting = await f.open("owner");
  await f.idle();
  const read = f.hold("automation", running.id);
  const inFlight = f.service.invokeAutomation(running.binding, "inspect", {});
  await read.entered;
  const snapshot = f.hold("snapshot", starting.id);
  f.emit(250, 0);
  f.emit(250, 500);
  const reclaim = f.emit(250, 1000);
  await snapshot.entered;
  const admitted = Promise.withResolvers();
  const queue = f.service.retention.queue.bind(f.service.retention);
  f.service.retention.queue = (key) => {
    admitted.resolve(key);
    return queue(key);
  };
  const next = f.service.invokeAutomation(
    {
      ...starting.binding,
      turnId: "next",
      callId: "next",
      observeTurn: async () => ({ id: "next", status: "inProgress" }),
    },
    "inspect",
    {},
  );
  assert.equal(await admitted.promise, starting.key);
  snapshot.finish();
  try {
    await reclaim;
    await next;
    assert.deepEqual(f.closedPages(), []);
  } finally {
    read.finish();
    await inFlight;
  }
});

test(
  "personal quota leaves another account alone and retains capacity until native close ACK",
  linuxOnly,
  async (t) => {
    const f = await fixture(t);
    const foreign = await f.open("foreign");
    const eligible = await f.open("owner");
    await f.fill("owner", 15);
    await f.idle();
    const close = f.hold("close", eligible.id);
    const admission = f.open("owner");
    await close.entered;
    assert.equal((await f.service.catalog("owner", auth)).capacity.accountUsed, 16);
    close.finish();
    await admission;
    assert.deepEqual(f.closedPages(), [eligible.id]);
    assert.equal(f.pages.has(foreign.id), true);
    assert.equal((await f.service.catalog("owner", auth)).capacity.accountUsed, 16);
  },
);

test(
  "personal capacity error cannot evict globally; global capacity can use a foreign account",
  linuxOnly,
  async (t) => {
    const f = await fixture(t);
    const foreign = await f.open("foreign");
    await f.fill("owner", 16);
    await f.fill("foreign", 15);
    await f.fill("third", 16);
    await f.fill("fourth", 16);
    await f.idle();
    await assert.rejects(f.open("owner"), { code: "ACCOUNT_CAPACITY" });
    assert.deepEqual(f.closedPages(), []);
    await f.open("fifth");
    assert.deepEqual(f.closedPages(), [foreign.id]);
    assert.equal((await f.service.catalog("fifth", auth)).capacity.used, 64);
  },
);

test("unconfirmed quota suspension cannot release its native reservation", linuxOnly, async (t) => {
  const f = await fixture(t);
  const eligible = await f.open("owner");
  await f.fill("owner", 15);
  await f.idle();
  f.failClose();
  await assert.rejects(f.open("owner"), { code: "ACCOUNT_CAPACITY" });
  assert.deepEqual(f.closedPages(), [eligible.id]);
  assert.equal((await f.service.catalog("owner", auth)).capacity.accountUsed, 16);
  assert.equal(f.pages.size, 1);
});

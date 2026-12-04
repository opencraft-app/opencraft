import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, mkdir, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { RemoteBrowserService } from "../../../apps/headless-server/src/remote-browser-service.mjs";
import { connectBrowserOwner } from "../../../apps/headless-server/src/remote-browser-owner.mjs";
import owner from "../../../apps/headless-server/src/remote-browser/owner.cjs";
import cgroup from "../../../apps/headless-server/src/remote-browser/cgroup-memory.cjs";

const scenario = process.argv[2],
  MiB = 1024 ** 2;
const state = await mkdtemp(join(tmpdir(), "browser-pressure-fixture-"));
const socketPath = join(state, "owner.sock");
const profile = join(state, "profile");
await mkdir(profile);
const root = "/fixture";
const native = await owner.createBrowserOwner({
  socketPath,
  spawnWorker() {
    const env = { ...process.env, OPENCRAFT_BROWSER_DATA_DIR: profile };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(
      join(root, "runtime/browser/electron/electron"),
      [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--ozone-platform=headless",
        "--ozone-override-screen-size=1920,1080",
        "--disable-gpu",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        join(root, "runtime/browser/worker.cjs"),
      ],
      { env, stdio: ["ignore", "ignore", "pipe", "ipc"] },
    );
    child.stderr.pipe(process.stderr);
    return child;
  },
});
const service = new RemoteBrowserService({
  root,
  dataDirectory: state,
  ownerConnector: () => connectBrowserOwner(socketPath),
});
const pressureDecisions = [];
const diagnosePressure = service.diagnosePressure.bind(service);
service.diagnosePressure = (reason, before, after) => {
  diagnosePressure(reason, before, after);
  pressureDecisions.push({ reason, before, after });
};
const loaded = new Set();
let ramp = false;
const fixture = createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/ramp") {
    res.end(ramp ? "1" : "0");
    return;
  }
  if (url.pathname === "/loaded") {
    loaded.add(url.searchParams.get("id"));
    res.end();
    return;
  }
  const id = Number(url.pathname.slice(1));
  const initial = scenario === "file-cache" ? 12 : id === 0 ? 500 : 192;
  res.setHeader("Content-Type", "text/html");
  res.end(`<!doctype html><title>Pressure fixture</title><script>
    const hold = [];
    function grow(mib) {
      const bytes = new Uint8Array(mib * 1024 ** 2);
      for (let i = 0; i < bytes.length; i += 4096) bytes[i] = 1;
      hold.push(bytes);
    }
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    (async () => {
      grow(${initial});
      await fetch("/loaded?id=${id}");
      if (${scenario !== "heavy" || id === 0}) return;
      while ((await (await fetch("/ramp")).text()) !== "1") await sleep(100);
      for (let i = 0; i < 30; i++) { await sleep(850); grow(48); }
    })();
  </script>`);
});

async function cacheWorkload() {
  const file = await open(join(state, "cache.bin"), "w+");
  try {
    const block = Buffer.alloc(4 * MiB, 1);
    for (let i = 0; i < 1024; i++) {
      await file.write(block);
      if (i % 16 === 15) await file.datasync();
    }
    for (let i = 0; i < 1024; i++) await file.read(block, 0, block.length, i * block.length);
  } finally {
    await file.close();
  }
}

const read = cgroup.createCgroupReader();
const rows = [];
const log = (row) => console.log(JSON.stringify({ scenario, ...row }));
async function snapshot() {
  const pressure = await read();
  assert.ok(pressure && pressure.memoryMax === 3 * 1024 ** 3, "fixture needs a finite 3 GiB cgroup v2 limit");
  const catalog = await service.catalog("fixture", () => {});
  const evidence = {
    timeMs: Math.round(performance.now()),
    memoryCurrent: pressure.memoryCurrent,
    headroom: pressure.headroom,
    residentPages: catalog.sessions.filter((tab) => tab.runtime === "live").length,
    reservedPages: catalog.capacity.accountUsed,
    oomKill: pressure.diagnostics.oom_kill,
  };
  rows.push(evidence);
  log({ event: "sample", ...evidence });
  return evidence;
}

try {
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const { port } = fixture.address();
  const count = scenario === "heavy" ? 3 : 1;
  for (let id = 0; id < count; id++) {
    const turnId = "turn-" + id;
    await service.createTab(
      {
        ownerId: "fixture",
        hostId: "fixture-host",
        threadId: "fixture-thread",
        turnId,
        callId: "open-" + id,
        authorize() {},
        observeTurn: async () => ({ id: turnId, status: id === 0 ? "completed" : "inProgress" }),
      },
      { url: `http://127.0.0.1:${port}/${id}` },
    );
  }
  for (let i = 0; loaded.size < count && i < 100; i++) await delay(100);
  assert.equal(loaded.size, count, "every page has touched its initial memory");
  const initial = await snapshot();
  assert.equal(initial.residentPages, count);
  let cache;
  if (scenario === "file-cache") {
    cache = cacheWorkload();
    // Capture errors at the next sample, while continuing to measure fill.
    void cache.catch(() => {});
  } else ramp = true;
  let firstAfter, before;
  for (let i = 0; i < (scenario === "heavy" ? 59 : 40); i++) {
    await delay(500);
    const row = await snapshot();
    assert.equal(row.oomKill, initial.oomKill, "no cgroup OOM kill");
    if (scenario === "heavy" && row.residentPages < count) {
      firstAfter ??= row;
      before ??= rows.at(-2);
      const decision = pressureDecisions.find(({ reason }) => reason === "relieved");
      if (decision) {
        const inventory = await service.request(undefined, "inventory");
        assert.equal(inventory.length, count - 1, "confirmed by actual native inventory");
        assert.equal(row.reservedPages, count - 1);
        assert.ok(row.headroom >= before.headroom + 128 * MiB, "useful measured relief");
        log({ event: "result", before, firstAfter, after: row, oom: false, nativePages: inventory.length, decision });
        break;
      }
    }
  }
  if (scenario === "heavy")
    assert.ok(
      firstAfter && pressureDecisions.some(({ reason }) => reason === "relieved"),
      "pressure reclaimed a native page and verified relief",
    );
  else {
    await cache;
    const peak = rows.reduce((a, b) => (a.memoryCurrent > b.memoryCurrent ? a : b));
    assert.ok(peak.memoryCurrent >= 0.85 * 3 * 1024 ** 3, "cache exercised high raw usage");
    assert.ok(rows.every((row) => row.residentPages === count));
    assert.equal(pressureDecisions.length, 0);
    assert.equal((await service.request(undefined, "inventory")).length, count);
    log({ event: "result", before: initial, peak, after: rows.at(-1), oom: false, nativePages: count });
  }
} finally {
  await service.close();
  const exited =
    native.child.exitCode === null && native.child.signalCode === null ? once(native.child, "exit") : undefined;
  await native.close();
  await exited;
  await new Promise((resolve) => fixture.close(resolve));
  await rm(state, { recursive: true, force: true, maxRetries: 5 });
}

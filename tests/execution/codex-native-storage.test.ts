import assert from "node:assert/strict";
import test from "node:test";
import { appendFile, mkdtemp, mkdir, open, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { CodexNativeStorage } from "../../apps/opencraft-daemon/src/codex-native-storage.js";
import {
  isContainedRelativePath,
  readRolloutIncrement,
  RolloutSourceReplacedError,
} from "../../packages/native-history-node/src/codex-rollout-reader.js";

async function fixture(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), "oc-storage-scope-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "home"), other = join(root, "other");
  await mkdir(home); await mkdir(other);
  const path = join(home, "rollout.jsonl"), outside = join(other, "rollout.jsonl");
  for (const file of [path, outside]) await writeFile(file, '{"type":"session_meta"}\n');
  let current = home;
  const storage = new CodexNativeStorage(() => current);
  return { storage, home, other, path, outside, setHome(value: string) { current = value; } };
}

test("the single native HOME supplies Thread rollouts and file reads", async t => {
  const f = await fixture(t);
  const source = await f.storage.resolve("thread", f.path);
  assert.equal(source.nativeHome, f.home);
  await source.validate();
  const read = await readRolloutIncrement({ path: f.path, nativeHome: f.home, source,
    cursor: 0, identity: null, select: () => true, retain: () => true });
  assert.equal(read.events.length, 1);
  assert.deepEqual((await f.storage.homes()).map(home => home.nativeHome), [f.home]);
  await assert.rejects(f.storage.resolve("thread", f.outside), /outside native home/);
});

test("a changed native HOME rejects late source reads", async t => {
  const f = await fixture(t);
  const source = await f.storage.resolve("thread", f.path);
  f.setHome(f.other);
  await assert.rejects(source.validate(), /owner changed/);
  await assert.rejects(readRolloutIncrement({ path: f.path, nativeHome: f.home, source,
    cursor: 0, identity: null, select: () => true, retain: () => true }), /owner changed/);
  f.setHome("");
  await assert.rejects(f.storage.homes(), /Native HOME is unavailable/);
});

test("the native HOME never authorizes sibling directories or symlink escapes", async t => {
  const f = await fixture(t), escape = join(f.home, "escape.jsonl");
  await symlink(f.outside, escape);
  await assert.rejects(f.storage.resolve("thread", escape), /outside native home/);
});

test("readRolloutIncrement preserves 64-bit NTFS-range inode identity across incremental reads", async t => {
  const f = await fixture(t);
  const source = await f.storage.resolve("thread", f.path);
  const realStat = await stat(f.path, { bigint: true });
  // Windows NTFS 64-bit File Reference Numbers routinely exceed Number.MAX_SAFE_INTEGER.
  const ntfsIno = 0x0042_0000_0001_2345n;
  assert.notEqual(BigInt(Number(ntfsIno)), ntfsIno, "test fixture must lose precision in float64");

  const probe = await open(f.path, "r");
  const proto = Object.getPrototypeOf(probe) as { stat: typeof probe.stat };
  await probe.close();
  const originalStat = proto.stat;
  proto.stat = (async function (this: typeof probe, options?: { bigint?: boolean }) {
    const result = await originalStat.call(this, options as never);
    if (BigInt(result.ino) === realStat.ino && BigInt(result.dev) === realStat.dev) {
      return Object.assign(Object.create(Object.getPrototypeOf(result)), result, {
        ino: options?.bigint ? ntfsIno : Number(ntfsIno),
      });
    }
    return result;
  }) as typeof probe.stat;
  t.after(() => { proto.stat = originalStat; });

  const exactIdentity = `${realStat.dev}:${ntfsIno}`;
  const roundedIdentity = `${realStat.dev}:${Number(ntfsIno)}`;
  const first = await readRolloutIncrement({
    path: f.path, nativeHome: f.home, source, cursor: 0, identity: null,
    select: () => true, retain: value => value,
  });
  assert.equal(first.identity, exactIdentity);

  await appendFile(f.path, '{"type":"turn_context","payload":{"turn_id":"turn-2"}}\n');
  const second = await readRolloutIncrement({
    path: f.path, nativeHome: f.home, source, cursor: first.cursor, identity: exactIdentity,
    select: () => true, retain: value => value,
  });
  assert.equal(second.identity, exactIdentity);
  assert.equal(second.events.length, 1);

  await assert.rejects(
    readRolloutIncrement({
      path: f.path, nativeHome: f.home, source, cursor: first.cursor, identity: roundedIdentity,
      select: () => true, retain: value => value,
    }),
    RolloutSourceReplacedError,
  );
});

test("isContainedRelativePath enforces Windows backslash and cross-drive boundaries", () => {
  const home = "D:\\a\\opencraft\\native-home";
  assert.equal(isContainedRelativePath(win32.relative(home, "D:\\a\\opencraft\\other\\rollout.jsonl"), win32), false);
  assert.equal(isContainedRelativePath(win32.relative(home, "D:\\a\\opencraft"), win32), false);
  assert.equal(isContainedRelativePath(win32.relative(home, home), win32), false);
  assert.equal(isContainedRelativePath(win32.relative(home, "C:\\other\\rollout.jsonl"), win32), false);
  assert.equal(isContainedRelativePath(win32.relative(home, "D:\\a\\opencraft\\native-home\\sessions\\r.jsonl"), win32), true);
  assert.equal(isContainedRelativePath(win32.relative(home, "D:\\a\\opencraft\\native-home\\..keep\\r.jsonl"), win32), true);
});

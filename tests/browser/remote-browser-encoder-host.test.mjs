import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import test from "node:test";

const { createEncoderHost, hasEncoderRecoveryMemory } = createRequire(import.meta.url)(
  "../../apps/headless-server/src/remote-browser/encoder-host.cjs",
);

test("an encoder crash waits for memory and accepts readiness only from the replacement", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const windows = [];
  const createWindow = () => {
    const window = Object.assign(new EventEmitter(), {
      webContents: new EventEmitter(),
      loadFile: async () => {},
      isDestroyed: () => window.destroyed === true,
      destroy() {
        window.destroyed = true;
        window.emit("closed");
      },
    });
    windows.push(window);
    return window;
  };
  const advance = async (delay) => {
    t.mock.timers.tick(delay);
    await new Promise((resolve) => setImmediate(resolve));
  };
  let memory = false;
  const events = [];
  const host = createEncoderHost({
    createWindow,
    file: "encoder.html",
    hasMemory: async () => memory,
    onLost: () => events.push("lost"),
    onReady: () => events.push("ready"),
  });
  try {
    await host.start();
    const original = windows[0].webContents;
    host.ready(original);
    original.emit("render-process-gone");
    host.ready(original);
    assert.equal(host.contents, undefined);
    await advance(1000);
    assert.equal(windows.length, 1, "do not start another renderer under memory pressure");
    memory = true;
    await advance(2000);
    assert.equal(windows.length, 2);
    const replacement = windows[1].webContents;
    host.ready(replacement);
    host.fail(original);
    assert.equal(host.contents, replacement);
    assert.deepEqual(events, ["ready", "lost", "ready"]);
  } finally {
    host.stop();
  }
});

test(
  "encoder recovery accounts for cache and ancestor cgroup limits",
  { skip: process.platform !== "linux" },
  async () => {
    const dir = "/sys/fs/cgroup/test";
    const mib = 1024 * 1024;
    const files = {
      "/proc/meminfo": "MemAvailable: 1048576 kB\n",
      "/proc/self/cgroup": "0::/test\n",
      [dir + "/memory.max"]: "max\n",
      "/sys/fs/cgroup/memory.max": String(1024 * mib),
      "/sys/fs/cgroup/memory.current": String(960 * mib),
      "/sys/fs/cgroup/memory.stat": "inactive_file 0\nslab_reclaimable 0\n",
    };
    const read = async (path) => {
      assert.ok(path in files, path);
      return files[path];
    };
    assert.equal(await hasEncoderRecoveryMemory(read), false);
    files["/sys/fs/cgroup/memory.stat"] = `inactive_file ${256 * mib}\nslab_reclaimable 0\n`;
    assert.equal(await hasEncoderRecoveryMemory(read), true);
    files["/proc/meminfo"] = "MemAvailable: 65536 kB\n";
    assert.equal(await hasEncoderRecoveryMemory(read), false);
  },
);

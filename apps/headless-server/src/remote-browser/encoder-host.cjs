"use strict";
const { readFile } = require("node:fs/promises");
const { dirname, join } = require("node:path");

const recoveryReserve = 256 * 1024 * 1024;
async function hasEncoderRecoveryMemory(read = (path) => readFile(path, "utf8")) {
  if (process.platform !== "linux") return process.availableMemory() >= recoveryReserve;
  const available = /^MemAvailable:\s+(\d+) kB$/m.exec(await read("/proc/meminfo"));
  if (!available || Number(available[1]) * 1024 < recoveryReserve) return false;
  const cgroup = /^0::(\/.*)$/m.exec(await read("/proc/self/cgroup"));
  if (!cgroup) return process.availableMemory() >= recoveryReserve;
  const root = "/sys/fs/cgroup";
  // In a private cgroup namespace the container's limit is at the mount root.
  // In the host namespace a parent can impose the effective limit.
  for (let dir = join(root, cgroup[1]); dir === root || dir.startsWith(root + "/"); dir = dirname(dir)) {
    let limit;
    try {
      limit = (await read(join(dir, "memory.max"))).trim();
    } catch (error) {
      if (dir === root && error.code === "ENOENT") return process.availableMemory() >= recoveryReserve;
      throw error;
    }
    if (limit !== "max") {
      const [current, stats] = await Promise.all([read(join(dir, "memory.current")), read(join(dir, "memory.stat"))]);
      if (!/^\d+$/.test(limit) || !/^\d+$/.test(current.trim())) return false;
      const reclaimable = [...stats.matchAll(/^(?:inactive_file|slab_reclaimable) (\d+)$/gm)].reduce(
        (sum, match) => sum + Number(match[1]),
        0,
      );
      const reserve = Number(limit) - Math.max(0, Number(current.trim()) - reclaimable);
      if (!(reserve >= recoveryReserve)) return false;
    }
    if (dir === root) break;
  }
  return true;
}

function createEncoderHost({
  createWindow,
  file,
  hasMemory = hasEncoderRecoveryMemory,
  onReady,
  onLost,
  retryMs = 1000,
  maxRetryMs = 30_000,
  readyTimeoutMs = 10_000,
}) {
  let active,
    retry,
    stopped = false,
    delay = retryMs;
  function schedule() {
    if (stopped || active || retry) return;
    retry = setTimeout(async () => {
      const allowed = await Promise.resolve()
        .then(hasMemory)
        .catch(() => false);
      retry = undefined;
      if (stopped || active) return;
      if (allowed) await open();
      else schedule();
    }, delay);
    retry.unref();
    delay = Math.min(delay * 2, maxRetryMs);
  }
  function retire(record) {
    if (active !== record) return;
    active = undefined;
    clearTimeout(record.deadline);
    if (record.readyAt !== undefined && performance.now() - record.readyAt >= maxRetryMs) delay = retryMs;
    if (!record.window.isDestroyed()) record.window.destroy();
    if (!stopped) {
      onLost();
      schedule();
    }
  }
  async function open() {
    if (stopped || active) return;
    let window;
    try {
      window = createWindow();
    } catch {
      schedule();
      return;
    }
    const record = (active = { window, contents: window.webContents });
    record.contents.once("render-process-gone", () => retire(record));
    window.once("closed", () => retire(record));
    record.deadline = setTimeout(() => retire(record), readyTimeoutMs);
    record.deadline.unref();
    try {
      await window.loadFile(file);
    } catch {
      retire(record);
    }
  }
  return {
    start: open,
    stop() {
      stopped = true;
      clearTimeout(retry);
      if (active) retire(active);
    },
    ready(sender) {
      if (!active || active.contents !== sender || active.readyAt !== undefined) return;
      clearTimeout(active.deadline);
      active.readyAt = performance.now();
      onReady();
    },
    fail(sender) {
      if (active && active.contents === sender) retire(active);
    },
    get contents() {
      return active?.readyAt !== undefined ? active.contents : undefined;
    },
  };
}

module.exports = { createEncoderHost, hasEncoderRecoveryMemory };

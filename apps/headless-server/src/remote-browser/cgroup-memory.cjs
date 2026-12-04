"use strict";

const { readFile } = require("node:fs/promises");
const { join } = require("node:path");

const required = ["inactive_file", "active_file", "file_dirty", "file_writeback", "slab_reclaimable"];
const counters = ["pgscan", "pgsteal", "workingset_refault_anon", "workingset_refault_file"];
const events = ["max", "oom", "oom_kill"];
const count = (value) => (/^\d+$/u.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined);

function pick(text, keys) {
  const entries = [];
  for (const [, key, value] of (text ?? "").matchAll(/^(\w+) (\d+)$/gmu)) {
    if (keys.includes(key)) {
      const parsed = count(value);
      if (parsed !== undefined) entries.push([key, parsed]);
    }
  }
  return Object.fromEntries(entries);
}

function parseSnapshot({ max, current, stat, pressure, eventText }) {
  const memoryMax = count(max.trim()),
    memoryCurrent = count(current.trim());
  const memory = pick(stat, [...required, ...counters]);
  if (!memoryMax || memoryCurrent === undefined || required.some((key) => memory[key] === undefined)) return null;
  const cleanFile = Math.max(0, memory.inactive_file + memory.active_file - memory.file_dirty - memory.file_writeback);
  const headroom = Math.min(memoryMax, Math.max(0, memoryMax - memoryCurrent + cleanFile + memory.slab_reclaimable));
  // A controlled cgroup experiment found that clean file growth can cross PSI,
  // scan and refault thresholds. Retain them as diagnostics only.
  const diagnostics = { ...pick(stat, counters), ...pick(eventText, events) };
  for (const [, kind, avg10, total] of (pressure ?? "").matchAll(
    /^(some|full) avg10=(\d+(?:\.\d+)?) avg60=\S+ avg300=\S+ total=(\d+)$/gmu,
  )) {
    if (Number(avg10) <= 100) diagnostics[kind + "Avg10"] = Number(avg10);
    const time = count(total);
    if (time !== undefined) diagnostics[kind + "Total"] = time;
  }
  return { memoryMax, memoryCurrent, headroom, diagnostics };
}

function createCgroupReader({ read = (path) => readFile(path, "utf8"), now = () => performance.now() } = {}) {
  const optional = (path) =>
    Promise.resolve()
      .then(() => read(path))
      .catch(() => "");
  return async () => {
    try {
      const [, relative] = /^0::(\/[^\r\n]*)$/mu.exec(await read("/proc/self/cgroup")) ?? [];
      if (!relative || relative.split("/").some((part) => part === ".." || part === ".")) return null;
      const base = join("/sys/fs/cgroup", relative);
      const [max, current, stat, pressure, eventText] = await Promise.all([
        read(join(base, "memory.max")),
        read(join(base, "memory.current")),
        read(join(base, "memory.stat")),
        optional(join(base, "memory.pressure")),
        optional(join(base, "memory.events")),
      ]);
      const value = parseSnapshot({ max, current, stat, pressure, eventText });
      return value ? { ...value, sampledAt: now() } : null;
    } catch {
      return null;
    }
  };
}

function startMemoryPressureSampler({ read = createCgroupReader(), send, intervalMs }) {
  let pending = false,
    stopped = false,
    available = false;
  const timer = setInterval(async () => {
    if (pending) return;
    pending = true;
    try {
      const pressure = await read();
      if (stopped) return;
      if (pressure || available) {
        available = !!pressure;
        await send(pressure);
      }
    } catch {
      /* Unavailable telemetry does not interrupt native work. */
    } finally {
      pending = false;
    }
  }, intervalMs);
  timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

function pressureNumber(env, name, fallback, valid) {
  const input = env["OPENCRAFT_BROWSER_PRESSURE_" + name];
  const value = input?.trim() ? Number(input) : fallback;
  if (!valid(value)) throw new Error("Invalid browser pressure setting: " + name);
  return value;
}

function pressureSampleInterval(env = process.env) {
  return pressureNumber(
    env,
    "SAMPLE_MS",
    500,
    (value) => Number.isSafeInteger(value) && value >= 100 && value <= 10_000,
  );
}

module.exports = {
  createCgroupReader,
  parseSnapshot,
  startMemoryPressureSampler,
  pressureNumber,
  pressureSampleInterval,
};

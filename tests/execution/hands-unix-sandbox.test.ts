import assert from "node:assert/strict";
import test from "node:test";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConnection } from "node:net";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { createSandboxPool } from "../../packages/sandbox/src/index.js";
import { handsUnixSandboxBackend, startHandsExecutionOwner, verifyHandsCgroup } from "../../packages/sandbox-node/src/hands-unix.js";

async function probe(path: string) {
  const socket = createConnection(path); await once(socket, "connect");
  const received = once(socket, "data"); socket.write(JSON.stringify({ type: "probe", protocol: 1 }) + "\n");
  const response = JSON.parse(String((await received)[0]).trim()); socket.destroy(); return response;
}

async function openLease(endpoint: string, tokenFile: string, resources: { cpuMillis: number; memoryBytes: number }) {
  const socket = createConnection(endpoint);
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  await once(socket, "connect");
  const open = { type: "open", token: (await readFile(tokenFile, "utf8")).trim(), identity: { owner: "test" }, resources };
  socket.write(JSON.stringify(open) + "\n");
  const ready = JSON.parse((await lines.next()).value!);
  assert.equal(ready.type, "ready");
  return { socket, lines, lease: ready.lease as string };
}

test("Hands validates equivalent cgroup v2 and v1 resource controllers", async t => {
  const root = await mkdtemp(join(tmpdir(), "opencraft-hands-cgroup-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const resources = { cpuMillis: 4000, memoryBytes: 8 * 1024 ** 3 };
  await Promise.all([
    writeFile(join(root, "cpu.max"), "400000 100000\n"),
    writeFile(join(root, "memory.max"), `${resources.memoryBytes}\n`),
    writeFile(join(root, "pids.max"), "4096\n"),
  ]);
  await verifyHandsCgroup(resources, root);
  await Promise.all(["cpu.max", "memory.max", "pids.max"].map(path => rm(join(root, path))));
  await Promise.all(["cpu,cpuacct", "memory", "pids"].map(path => mkdir(join(root, path))));
  await Promise.all([
    writeFile(join(root, "cpu,cpuacct/cpu.cfs_quota_us"), "400000\n"),
    writeFile(join(root, "cpu,cpuacct/cpu.cfs_period_us"), "100000\n"),
    writeFile(join(root, "memory/memory.limit_in_bytes"), `${resources.memoryBytes}\n`),
    writeFile(join(root, "pids/pids.max"), "4096\n"),
  ]);
  await verifyHandsCgroup(resources, root);
  // A host that mounts the v1 CPU controller on its own (no cpu,cpuacct join).
  await rm(join(root, "cpu,cpuacct"), { recursive: true });
  await mkdir(join(root, "cpu"));
  await writeFile(join(root, "cpu/cpu.cfs_quota_us"), "400000\n");
  await writeFile(join(root, "cpu/cpu.cfs_period_us"), "100000\n");
  await verifyHandsCgroup(resources, root);
  await writeFile(join(root, "pids/pids.max"), "max\n");
  await assert.rejects(verifyHandsCgroup(resources, root), /does not enforce/);
});

test("Hands cgroup v1 verification accepts a separately mounted cpu controller and fails closed without one", async t => {
  const root = await mkdtemp(join(tmpdir(), "hands-cgroup-v1-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const resources = { cpuMillis: 2000, memoryBytes: 4294967296 };
  await Promise.all(["cpu", "cpuacct", "memory", "pids"].map(path => mkdir(join(root, path))));
  await Promise.all([
    writeFile(join(root, "cpu/cpu.cfs_quota_us"), "200000\n"),
    writeFile(join(root, "cpu/cpu.cfs_period_us"), "100000\n"),
    writeFile(join(root, "memory/memory.limit_in_bytes"), "4294967296\n"),
    writeFile(join(root, "pids/pids.max"), "4096\n"),
  ]);
  await verifyHandsCgroup(resources, root);
  await writeFile(join(root, "cpu/cpu.cfs_quota_us"), "100000\n");
  await assert.rejects(verifyHandsCgroup(resources, root), /does not enforce/);
  await rm(join(root, "cpu"), { recursive: true });
  await assert.rejects(verifyHandsCgroup(resources, root), /does not enforce/);
});

test("Hands Unix owner runs only the pinned Codex exec-server and fences its lease", async t => {
  const root = await mkdtemp(join(tmpdir(), "opencraft-hands-unix-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, "workspace"), endpoint = join(root, "owner.sock"), tokenFile = join(root, "owner.token"), executable = join(root, "codex");
  const actualData = join(root, "data"), alias = join(root, "data-alias");
  const projectlessWorkspace = join(alias, "projectless"), taskDirectory = join(projectlessWorkspace, "thread-a");
  await mkdir(actualData); await symlink(actualData, alias);
  await mkdir(workspace); await mkdir(taskDirectory, { recursive: true });
  await writeFile(executable, "#!/bin/sh\nwhile IFS= read -r line; do printf 'hands:%s\\n' \"$line\"; done\n"); await chmod(executable, 0o755);
  const resources = { cpuMillis: 4000, memoryBytes: 8 * 1024 ** 3 };
  const redirected = join(alias, "redirected");
  await symlink(workspace, redirected);
  await assert.rejects(startHandsExecutionOwner({ endpoint, tokenFile, executable, workspace,
    projectlessWorkspace: redirected, resources }), /Invalid Hands projectless workspace/);
  const owner = await startHandsExecutionOwner({ endpoint, tokenFile, executable, workspace, projectlessWorkspace, resources }); t.after(() => owner.close());
  const health = await probe(endpoint);
  assert.match(health.incarnation, /^[a-zA-Z0-9-]{16,80}$/u);
  assert.deepEqual(health, { type: "healthy", protocol: 1, incarnation: health.incarnation, resources });
  const pool = await createSandboxPool({ id: "hands-test", capacity: resources }, await handsUnixSandboxBackend({ endpoint, tokenFile })); t.after(() => pool.close());
  const sandbox = await pool.createSandbox({ owner: "turn:generation-7", resources });
  const output: Buffer[] = [];
  const child = await sandbox.spawn({ command: [executable, "exec-server", "--listen", "stdio"], cwd: taskDirectory, env: { PATH: "/usr/bin:/bin" } }, event => output.push(Buffer.from(event.data)));
  assert.deepEqual(await probe(endpoint), health);
  await child.writeStdin(Buffer.from("hello\n")); await child.closeStdin();
  assert.deepEqual(await child.exited, { code: 0 }); assert.equal(Buffer.concat(output).toString(), "hands:hello\n");
  await sandbox.close();
});

test("Hands accepts only a confirmed particular managed cwd, not its parent, unknown sibling or nested path", async t => {
  const root = await mkdtemp(join(tmpdir(), "opencraft-hands-allocated-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, "workspace"), managed = join(root, "managed");
  const allowed = join(managed, "allocated"), unknown = join(managed, "unknown"), nested = join(allowed, "nested"), alias = join(workspace, "alias");
  await Promise.all([mkdir(workspace), mkdir(unknown, { recursive: true }), mkdir(nested, { recursive: true })]);
  await symlink(allowed, alias);
  const endpoint = join(root, "owner.sock"), tokenFile = join(root, "owner.token"), executable = join(root, "codex");
  await writeFile(executable, "#!/bin/sh\npwd\n"); await chmod(executable, 0o755);
  const resources = { cpuMillis: 4000, memoryBytes: 8 * 1024 ** 3 };
  const owner = await startHandsExecutionOwner({ endpoint, tokenFile, executable, workspace, resources,
    managedCodexWorkspace: { root: managed, confirms: async cwd => cwd === allowed } });
  t.after(() => owner.close());
  const send = async (cwd: string) => {
    const { socket, lease, lines } = await openLease(endpoint, tokenFile, resources);
    socket.write(JSON.stringify({ type: "start", lease, command: {
      command: [executable, "exec-server", "--listen", "stdio"], cwd, env: {},
    } }) + "\n");
    try { return await lines.next(); } finally { socket.destroy(); }
  };
  for (const path of [managed, unknown, nested, alias]) assert.equal((await send(path)).done, true);
  const result = await send(allowed);
  assert.equal(JSON.parse(String(result.value)).type, "started");
});

test("Hands Unix owner rejects an arbitrary command", async t => {
  const root = await mkdtemp(join(tmpdir(), "opencraft-hands-reject-")); t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, "workspace"), endpoint = join(root, "owner.sock"), tokenFile = join(root, "owner.token"), executable = join(root, "codex");
  await mkdir(workspace); await writeFile(executable, "#!/bin/sh\nexit 0\n"); await chmod(executable, 0o755);
  const resources = { cpuMillis: 4000, memoryBytes: 8 * 1024 ** 3 };
  const owner = await startHandsExecutionOwner({ endpoint, tokenFile, executable, workspace, resources }); t.after(() => owner.close());
  const pool = await createSandboxPool({ id: "hands-reject", capacity: resources }, await handsUnixSandboxBackend({ endpoint, tokenFile })); t.after(() => pool.close().catch(() => undefined));
  const sandbox = await pool.createSandbox({ owner: "turn:generation-8" });
  await assert.rejects(sandbox.spawn({ command: [executable, "not-exec-server"], cwd: workspace, env: {} }), /transport failed|could not start/i);
  await assert.rejects(sandbox.close(), /cleanup is unconfirmed/i);
});

test("a disconnected executor sending output leaves other Hands leases usable", { timeout: 10_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "opencraft-hands-stream-"));
  const endpoint = join(root, "owner.sock"), tokenFile = join(root, "owner.token"), executable = join(root, "codex");
  const resources = { cpuMillis: 4000, memoryBytes: 8 * 1024 ** 3 };
  await writeFile(executable, `#!${process.execPath}
if (process.env.LANG === "stream") {
  process.stdout.write(String(process.pid) + "\\n");
  const data = Buffer.alloc(16 * 1024, 46);
  const write = () => { while (process.stdout.write(data)) {} };
  process.stdout.on("drain", write);
  write();
} else {
  process.stdin.pipe(process.stdout);
}
`, { mode: 0o755 });
  const owner = await startHandsExecutionOwner({ endpoint, tokenFile, executable, workspace: root, resources });
  const pool = await createSandboxPool({ id: "hands-survivor", capacity: resources }, await handsUnixSandboxBackend({ endpoint, tokenFile }));
  t.after(async () => {
    await pool.close();
    await owner.close();
    await rm(root, { recursive: true, force: true });
  });
  const healthy = await probe(endpoint);
  const sandbox = await pool.createSandbox({ owner: "survivor" });
  const command = { command: [executable, "exec-server", "--listen", "stdio"], cwd: root };
  const output: Buffer[] = [];
  const survivor = await sandbox.spawn({ ...command, env: {} }, event => output.push(Buffer.from(event.data)));

  const { socket, lines, lease } = await openLease(endpoint, tokenFile, resources);
  t.after(() => socket.destroy());
  socket.write(JSON.stringify({ type: "start", lease, command: { ...command, env: { LANG: "stream" } } }) + "\n");
  assert.equal(JSON.parse((await lines.next()).value!).type, "started");
  const firstOutput = JSON.parse((await lines.next()).value!);
  assert.equal(firstOutput.type, "output");
  const pid = Number(Buffer.from(firstOutput.data, "base64").toString().split("\n", 1)[0]);
  assert.ok(Number.isSafeInteger(pid) && pid > 1);
  socket.destroy();

  await survivor.writeStdin(Buffer.from("still running\n"));
  await survivor.closeStdin();
  assert.deepEqual(await survivor.exited, { code: 0 });
  assert.equal(Buffer.concat(output).toString(), "still running\n");
  assert.deepEqual(await probe(endpoint), healthy);
  await sandbox.close();
  await owner.close();
  assert.throws(() => process.kill(-pid, 0), { code: "ESRCH" });
});

test("Hands cannot start two executors on the same lease", { timeout: 10_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "oc-hands-double-start-"));
  const endpoint = join(root, "owner.sock"), tokenFile = join(root, "owner.token"), executable = join(root, "codex");
  const resources = { cpuMillis: 4000, memoryBytes: 8 * 1024 ** 3 };
  await writeFile(executable, "#!/bin/sh\nprintf 'started\\n' >> launches\n", { mode: 0o755 });
  const owner = await startHandsExecutionOwner({ endpoint, tokenFile, executable, workspace: root, resources });
  const { socket, lines, lease } = await openLease(endpoint, tokenFile, resources);
  t.after(async () => {
    socket.destroy();
    await owner.close();
    await rm(root, { recursive: true, force: true });
  });
  const start = JSON.stringify({
    type: "start", lease, command: { command: [executable, "exec-server", "--listen", "stdio"], cwd: root, env: {} },
  }) + "\n";
  socket.write(start.repeat(2));
  assert.equal(JSON.parse((await lines.next()).value!).type, "started");
  const next = await lines.next();
  assert.ok(next.done || JSON.parse(next.value).type !== "started", "the second start must not be acknowledged");
});

test("closing Hands during workspace validation cannot launch an executor", { timeout: 10_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "oc-hands-start-close-"));
  const endpoint = join(root, "owner.sock"), tokenFile = join(root, "owner.token"), executable = join(root, "codex");
  const resources = { cpuMillis: 4000, memoryBytes: 8 * 1024 ** 3 };
  await writeFile(executable, "#!/bin/sh\nprintf 'started\\n' > launched\n", { mode: 0o755 });
  const owner = await startHandsExecutionOwner({ endpoint, tokenFile, executable, workspace: root, resources });
  const fs = createRequire(import.meta.url)("node:fs/promises") as typeof import("node:fs/promises");
  const realpath = fs.realpath;
  const validating = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const validated = Promise.withResolvers<void>();
  const validate = t.mock.method(fs, "realpath", async (path: string) => {
    if (path === root) {
      validating.resolve();
      await resume.promise;
      validated.resolve();
    }
    return realpath(path);
  });
  syncBuiltinESMExports();
  t.after(async () => {
    resume.resolve();
    validate.mock.restore();
    syncBuiltinESMExports();
    await owner.close();
    await rm(root, { recursive: true, force: true });
  });
  const { socket, lease } = await openLease(endpoint, tokenFile, resources);
  socket.write(JSON.stringify({
    type: "start", lease, command: { command: [executable, "exec-server", "--listen", "stdio"], cwd: root, env: {} },
  }) + "\n");
  await validating.promise;
  await owner.close();
  resume.resolve();
  await validated.promise;
  // Give a wrongly launched child time to leave its observable marker.
  await delay(100);
  await assert.rejects(readFile(join(root, "launched")), { code: "ENOENT" });
});

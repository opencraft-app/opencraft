import assert from "node:assert/strict";
import test from "node:test";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConnection } from "node:net";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { createSandboxPool } from "../../packages/sandbox/src/index.js";
import { handsUnixSandboxBackend, startHandsExecutionOwner, verifyHandsCgroup } from "../../packages/sandbox-node/src/hands-unix.js";

async function probe(path: string) {
  const socket = createConnection(path); await once(socket, "connect");
  const received = once(socket, "data"); socket.write(JSON.stringify({ type: "probe", protocol: 1 }) + "\n");
  const response = JSON.parse(String((await received)[0]).trim()); socket.destroy(); return response;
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

  const socket = createConnection(endpoint);
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  t.after(() => socket.destroy());
  await once(socket, "connect");
  const send = (value: unknown) => socket.write(JSON.stringify(value) + "\n");
  send({ type: "open", token: (await readFile(tokenFile, "utf8")).trim(), identity: { owner: "disconnect" }, resources });
  const ready = JSON.parse((await lines.next()).value!);
  assert.equal(ready.type, "ready");
  send({ type: "start", lease: ready.lease, command: { ...command, env: { LANG: "stream" } } });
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

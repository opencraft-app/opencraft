import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { startHeadlessSmokeProcess } from "./headless-smoke-process.mjs";

const hostId = "script-host";
const environment = "fixture-sandbox";

export async function withScriptHost({ home, workspace }, release, use) {
  const config = join(home, "script-host.json");
  const attachment = join(home, "agent-bridges.json");
  const token = randomBytes(32).toString("base64url");
  await writeFile(
    config,
    JSON.stringify({
      database: join(home, "script-host.sqlite"),
      token,
      backend: "host-process",
      backendOptions: { stateDirectory: join(home, "sandbox") },
      policy: {
        id: "script-smoke",
        capacity: { cpuMillis: 4_000, memoryBytes: 8 * 1024 ** 3 },
        accept: { unenforcedResources: true, bestEffortContainment: true },
      },
      automation: { hostId, environment },
    }),
    { mode: 0o600 },
  );
  const owner = startHeadlessSmokeProcess(
    process.execPath,
    [join(release, "execution/codex-bridge/engine-host.mjs"), config],
    {
      cwd: workspace,
      env: { PATH: process.env.PATH, HOME: home },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stderr = "";
  owner.child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4_000);
  });
  try {
    let stdout = "";
    owner.child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    const deadline = Date.now() + 10_000;
    while (!stdout.includes("\n") && owner.child.exitCode === null && Date.now() < deadline) await delay(50);
    assert.ok(stdout.includes("\n"), "Script Host did not become ready: " + stderr);
    const { url } = JSON.parse(stdout.split("\n")[0]);
    await writeFile(attachment, JSON.stringify({ automation: { url, token } }), { mode: 0o600 });
    await use(attachment);
  } finally {
    await owner.close();
  }
}

export async function verifyScheduledScript({ workspace, actorId }, browser, cli, waitFor) {
  const args = ["automation", "create-script", "--host-id", hostId, "--environment", environment, "--cwd", workspace];
  const script = join(workspace, "automation-script.cjs");
  // Prove argv boundaries and the working directory through the script's output.
  await writeFile(
    script,
    `const { appendFileSync } = require("node:fs");
appendFileSync("script-effect", "ran\\n");
console.log(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));
console.log("x".repeat(25_000));
console.error("script diagnostic");
process.exitCode = 7;
`,
  );
  const argsToScript = ["two words; literal", "", " \t"];
  const argv = [process.execPath, script, ...argsToScript];
  const create = (key, at) =>
    cli(...args, "--argv", JSON.stringify(argv), "--key", key, "--at", new Date(at).toISOString());
  const setPermission = async (enabled) => {
    const response = await browser.call("/__opencraft_actors/grants", {
      actorId,
      resource: "actor-registry://" + new URL(actorId).hostname,
      action: "actors.manage",
      enabled,
    });
    assert.equal(response.status, 200, await response.clone().text());
  };
  const waitRun = (id) =>
    waitFor(async () => {
      const { items } = await cli("automation", "runs", id);
      assert.ok(items.length <= 1);
      const run = items[0];
      return { done: run && ["completed", "failed", "unknown", "skipped"].includes(run.state), value: run };
    }, "natural script occurrence");

  await assert.rejects(create("denied-script", Date.now() + 4_000), (error) => {
    assert.equal(JSON.parse(error.cause.stdout).error.code, "FORBIDDEN");
    return true;
  });
  assert.deepEqual((await cli("automation", "list")).items, []);
  await setPermission(true);

  const at = Date.now() + 4_000;
  const task = await create("script", at);
  assert.deepEqual(task.target, { kind: "script", hostId, environment, cwd: workspace, argv });
  assert.equal(task.permissionProfile, "sandbox-policy:script-smoke");
  assert.deepEqual(task.schedule, { kind: "once", at });
  assert.deepEqual(await cli("automation", "show", task.id), { ...task, effectiveRole: "owner" });
  assert.equal((await create("script", at)).id, task.id);
  assert.deepEqual((await cli("automation", "runs", task.id)).items, []);

  const run = await waitRun(task.id);
  assert.equal(run.occurrenceId, "utc-" + at);
  assert.equal(run.state, "failed", JSON.stringify(run));
  assert.equal(run.result.kind, "script");
  const { exit, stdout, stderr, truncated } = run.result.receipt.result;
  assert.equal(exit.code, 7);
  assert.deepEqual(JSON.parse(stdout.split("\n")[0]), { cwd: workspace, args: argsToScript });
  assert.equal(stderr, "script diagnostic\n");
  assert.equal(truncated, true);
  assert.equal(await readFile(join(workspace, "script-effect"), "utf8"), "ran\n");

  const revoked = await create("permission-removed", Date.now() + 4_000);
  await setPermission(false);
  const blocked = await waitRun(revoked.id);
  assert.equal(blocked.state, "failed");
  assert.equal(blocked.result.reason, "target_access_revoked");
  assert.equal((await cli("automation", "show", revoked.id)).enabled, false);
  assert.equal(await readFile(join(workspace, "script-effect"), "utf8"), "ran\n");
  console.log(
    JSON.stringify({
      script: "ran once",
      exit: exit.code,
      captured: true,
      denied: true,
      revoked: blocked.result.reason,
    }),
  );
}

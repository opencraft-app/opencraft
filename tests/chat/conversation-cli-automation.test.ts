import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { run } from "../../apps/opencraft-cli/src/main";

test("automation create requires a stable key and one explicit schedule", async () => {
  const args = ["automation", "create", "opencraft://conversation/v1/server/thread", "Follow up"];
  await assert.rejects(run([...args, "--at", "2030-01-01T00:00:00Z"]), { code: "AUTOMATION_KEY_REQUIRED" });
  await assert.rejects(run([...args, "--cron", "* * * * *", "--key", "test"]), { code: "INVALID_AUTOMATION_SCHEDULE" });
  await assert.rejects(
    run([...args, "--at", "2030-01-01T00:00:00Z", "--cron", "* * * * *", "--timezone", "UTC", "--key", "test"]),
    { code: "INVALID_AUTOMATION_SCHEDULE" },
  );
  assert.match(String((await run(["automation", "--help"])).help), /automation create/u);
});

test("automation create-new requires an explicit destination and directs empty workspaces to their source space", async (t) => {
  // A regression must not fall back to the developer's real CLI connections.
  const previous = process.env.OPENCRAFT_CONFIG;
  process.env.OPENCRAFT_CONFIG = join(tmpdir(), 'opencraft-cli-' + randomUUID(), 'connections.json');
  t.after(() => {
    if (previous === undefined) delete process.env.OPENCRAFT_CONFIG;
    else process.env.OPENCRAFT_CONFIG = previous;
  });
  const args = ["automation", "create-new", "Start a conversation", "--key", "new"];
  const once = ["--at", "2030-01-01T00:00:00Z"];
  const recurring = ["--cron", "* * * * *", "--timezone", "UTC"];
  await assert.rejects(run([...args, ...once]), { code: "AUTOMATION_DESTINATION_REQUIRED" });
  await assert.rejects(run([...args, "--project", "p", ...once, ...recurring]), { code: "INVALID_AUTOMATION_SCHEDULE" });
  await assert.rejects(run([...args, "--cwd", "relative", ...recurring]), { code: "INVALID_ARGUMENTS" });
  await assert.rejects(run([...args, "--empty-workspace", ...once]),
    { code: "AUTOMATION_SPACE_REQUIRED", message: /ask OpenCraft in the conversation/u });
  assert.doesNotMatch(String((await run(["automation", "--help"])).help), /--empty-workspace/u);
});

test("automation edits and operator confirmations require a revision or an exact run key", async () => {
  await assert.rejects(run(["automation", "edit", "task", "--prompt", "Follow up", "--key", "edit"]),
    { code: "AUTOMATION_REVISION_REQUIRED" });
  await assert.rejects(run(["automation", "review", "task", "task:1:utc-1"]),
    { code: "AUTOMATION_KEY_REQUIRED" });
  assert.match(String((await run(["automation", "--help"])).help), /automation run-now <id>/u);
});

test("automation create-script validates the target and schedule before connecting", async () => {
  const args = ["automation", "create-script", "--host-id", "host", "--environment", "environment",
    "--cwd", "/tmp", "--argv", '["/bin/true"]', "--key", "script"];
  const at = ["--at", "2030-01-01T00:00:00Z"];
  await assert.rejects(run([...args, ...at, "--cron", "* * * * *", "--timezone", "UTC"]), { code: "INVALID_AUTOMATION_SCHEDULE" });
  await assert.rejects(run([...args.map(value => value === "/tmp" ? "relative" : value), ...at]), { code: "INVALID_ARGUMENTS" });
  await assert.rejects(run([...args.map(value => value === '["/bin/true"]' ? "not-json" : value), ...at]), { code: "INVALID_ARGUMENTS" });
  assert.match(String((await run(["automation", "--help"])).help), /automation create-script/u);
});

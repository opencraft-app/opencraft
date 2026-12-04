import assert from "node:assert/strict";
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

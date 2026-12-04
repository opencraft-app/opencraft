import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { permissionModeProfileId } from "@opencraft/appserver-protocol";
import { encodeConversationRef } from "@opencraft/appserver-protocol/collaboration";
import { openConversationScheduleStore } from "@opencraft/host-schedules";
import { connect, readHistory, withLegacyCodexSchedule } from "./legacy-codex-schedule.mjs";
import { migrateLegacySchedules, startScheduledFixture, userInputs, waitFor } from "./scheduled-conversation-fixture.mjs";

const [baseline, candidate, dsh] = process.argv.slice(2);
assert.equal(
  process.argv.length,
  5,
  "Usage: node --import tsx scripts/smoke/server/scheduled-native-conversations.mjs BASELINE_PACKAGE CANDIDATE_PACKAGE DSH_EXECUTABLE",
);

await withLegacyCodexSchedule(baseline, async (fixture) => {
  const { origin, workspace, machineId } = fixture;
  const { browser: initialBrowser, cli, startRelease } = await startScheduledFixture(fixture, resolve(candidate), {
    dsh: resolve(dsh),
  });
  let browser = initialBrowser;
  let web = await connect(origin, browser.cookie, "opencraft-server");
  try {
    const { servers } = await cli("server", "list");
    for (const engine of ["pi", "dsh"]) {
      const serverId = `server:${machineId}:${engine}`;
      const server = servers.find((server) => server.serverId === serverId);
      assert.equal(server.engine, engine);
      assert.equal(server.capabilities.queue, true);
      assert.equal(server.capabilities.steer, false);
      const created = await cli(
        "thread",
        "create",
        `Seed ${engine}`,
        "--server",
        serverId,
        "--cwd",
        workspace,
        "--permission-mode",
        engine === "pi" ? "full" : "read-only",
        "--key",
        `thread-${engine}`,
      );
      const { ref } = created;
      assert.equal(ref.serverId, serverId);
      const threadId = ref.threadId;
      const history = () => readHistory(web.request, threadId);
      await waitFor(async () => {
        const turns = await history();
        return { done: turns?.some((turn) => turn.status === "completed"), value: turns };
      }, `${engine} seed turn completed`);
      const create = (text, at, key) =>
        cli(
          "automation",
          "create",
          encodeConversationRef(ref),
          text,
          "--at",
          new Date(at).toISOString(),
          "--key",
          `${engine}-${key}`,
        );
      const runs = async (task) => (await cli("automation", "runs", task.id)).items;
      const terminal = async (task, label) =>
        waitFor(async () => {
          const items = await runs(task);
          return { done: ["completed", "failed", "unknown"].includes(items[0]?.state), value: items[0] };
        }, label);

      await web.request("thread/resume", { threadId, excludeTurns: true });
      const legacySchedule = {
        threadId,
        expectedRevision: 0,
        prompt: "Legacy plan must not overlap",
        nextRunAt: Date.now() + 3_600_000,
        intervalMinutes: 60,
        timeZone: "UTC",
      };
      const legacySchedules = !!web.initialized.capabilities?.extensions?.["opencraft/conversation-schedules"];
      if (legacySchedules) {
        const legacy = await web.request("opencraft/schedules/save", legacySchedule);
        assert.equal(legacy.schedule.status, "active");
        await assert.rejects(
          create("Conflicting automation", Date.now() + 6_000, "legacy-conflict"),
          /LEGACY_SCHEDULE_CONFLICT/u,
        );
        await web.request("opencraft/schedules/action", {
          threadId,
          expectedRevision: legacy.schedule.revision,
          action: "delete",
        });
      } else {
        await assert.rejects(web.request("opencraft/schedules/save", legacySchedule), { code: -32601, message: /unsupported/u });
      }

      const prompt = `Scheduled ${engine} idle input`;
      const at = Date.now() + 6_000;
      const task = await create(prompt, at, "idle");
      assert.ok(task.grantId);
      const api = await browser.call("/__opencraft_actors/collaboration/automations", {
        command: "show",
        arguments: { id: task.id },
      });
      assert.equal(api.status, 200);
      assert.equal((await api.json()).id, task.id);
      assert.equal((await browser.call("/__opencraft_auth/logout", {})).status, 200);
      assert.equal((await browser.call("/__opencraft_actors/me")).status, 401);
      assert.ok(Date.now() < at);
      web.close();
      const run = await terminal(task, `${engine} scheduled execution`);
      assert.equal(run.state, "completed", JSON.stringify(run));
      assert.equal(run.occurrenceId, "utc-" + at);
      assert.equal(run.result.engine, engine);
      assert.equal(run.result.mode, "queue");
      assert.equal(run.result.deliveryState, "injected");
      ({ browser } = await fixture.login());
      web = await connect(origin, browser.cookie, "opencraft-server");
      await web.request("thread/resume", { threadId, excludeTurns: true });
      const after = await history();
      const delivered = after.filter((turn) => userInputs(turn).some((text) => text.includes(prompt)));
      assert.deepEqual(
        delivered.map((turn) => [turn.id, turn.status]),
        [[run.result.targetTurnId, "completed"]],
      );

      const busyPrompt = `Keep ${engine} active`;
      const withheld = fixture.holdReply(busyPrompt);
      try {
        const { turn } = await web.request("turn/start", {
          threadId,
          clientUserMessageId: `busy-${engine}`,
          input: [{ type: "text", text: busyPrompt }],
        });
        await Promise.race([
          withheld.requested,
          delay(15_000, undefined, { ref: false }).then(() => assert.fail("Active Turn must reach the model")),
        ]);
        const busy = await create(`Do not queue ${engine} behind the active turn`, Date.now() + 3_000, "busy");
        const declined = await terminal(busy, `${engine} busy rejection`);
        assert.equal(declined.state, "failed", JSON.stringify(declined));
        assert.equal(declined.result.engine, engine);
        assert.equal(declined.result.mode, "steer");
        assert.equal(declined.result.reason, "steer_unavailable");
        assert.equal(declined.result.expectedTurnId, turn.id);
      } finally {
        withheld.release();
      }
      if (engine === "dsh") {
        await waitFor(async () => {
          const turns = await history();
          return {
            done: turns?.some((turn) => turn.status === "completed" && userInputs(turn).includes(busyPrompt)),
            value: turns,
          };
        }, "DSH busy turn finished");
        const changedPrompt = "Scheduled with the old DSH permissions";
        const changed = await create(changedPrompt, Date.now() + 8_000, "changed-permissions");
        const { turn } = await web.request("turn/start", {
          threadId,
          clientUserMessageId: "change-dsh-permissions",
          permissions: permissionModeProfileId("full"),
          input: [{ type: "text", text: "Update the DSH conversation permission profile" }],
        });
        await waitFor(async () => {
          const turns = await history();
          return { done: turns?.some((entry) => entry.id === turn.id && entry.status === "completed"), value: turns };
        }, "DSH turn under the new permissions");
        const refused = await terminal(changed, "DSH permission change refusal");
        assert.equal(refused.state, "failed", JSON.stringify(refused));
        assert.equal(refused.result.reason, "permissions_changed");
        assert.ok((await history()).every((entry) => userInputs(entry).every((text) => !text.includes(changedPrompt))));
      }

      const revokedPrompt = `Revoked native ${engine} input`;
      const revoked = await create(revokedPrompt, Date.now() + 3_000, "revoked");
      assert.equal(
        (await cli("automation", "revoke", revoked.id, "--key", `revoke-${engine}`)).blockedReason,
        "grant_revoked",
      );
      await delay(Math.max(0, revoked.schedule.at - Date.now()) + 1_200);
      assert.deepEqual(await runs(revoked), []);
      const final = await history();
      assert.ok(
        final.every((turn) =>
          userInputs(turn).every((text) => !text.includes(revokedPrompt) && !text.includes("Do not queue")),
        ),
      );
      const restartPrompt = `Keep the scheduled ${engine} input running across Gateway restart`;
      const restartGate = fixture.holdReply(restartPrompt, { includes: true });
      let pending, beforeRestart;
      try {
        pending = await create(restartPrompt, Date.now() + 3_000, "restart");
        await Promise.race([
          restartGate.requested,
          delay(20_000, undefined, { ref: false }).then(async () => {
            assert.fail(
              `${engine} scheduled turn must reach the model: ${JSON.stringify({
                runs: await runs(pending),
                matchingModelRequests: fixture.modelRequests.filter((entry) => entry.text.includes(restartPrompt)),
              })}`,
            );
          }),
        ]);
        beforeRestart = await waitFor(async () => {
          const [item] = await runs(pending);
          return { done: !!item?.result?.requestId, value: item };
        }, `${engine} durable occurrence custody`);
        web.close();
        await fixture.restartGateway();
        const [unknown] = await runs(pending);
        assert.equal(unknown.state, "unknown", JSON.stringify(unknown));
        assert.equal(unknown.key, beforeRestart.key);
        assert.equal(unknown.result.requestId, beforeRestart.result.requestId);
        assert.equal((await cli("automation", "reconcile", pending.id)).items[0].key, beforeRestart.key);
      } finally {
        restartGate.release();
      }
      web = await connect(origin, browser.cookie, "opencraft-server");
      const settled = await waitFor(async () => {
        const [item] = await runs(pending);
        return { done: item?.state === "completed", value: item };
      }, `${engine} reconciles the original occurrence`);
      assert.equal(settled.key, beforeRestart.key);
      assert.equal(settled.result.requestId, beforeRestart.result.requestId);
      const received = await waitFor(async () => {
        const turns = (await history())?.filter((turn) =>
          userInputs(turn).some((text) => text.includes(restartPrompt)),
        );
        return {
          done: !!turns?.some((turn) => turn.id === settled.result.targetTurnId && turn.status === "completed"),
          value: turns,
        };
      }, `${engine} sees the reconciled turn in history`);
      assert.deepEqual(
        received.map((turn) => [turn.id, turn.status]),
        [[settled.result.targetTurnId, "completed"]],
      );
      if (engine === "dsh" && !legacySchedules) {
        web.close();
        await fixture.stopCandidate();
        assert.ok(pending.permissionProfile);
        const plan = { ...legacySchedule, id: "native-dsh-cutover", revision: 2, status: "paused",
          createdBy: "Legacy DSH owner", permissions: permissionModeProfileId("full"), updatedAt: Date.now() };
        const { database } = openConversationScheduleStore(join(fixture.dataDirectory, "agent/conversation-schedules.sqlite"), "write");
        try {
          database.prepare("INSERT INTO schedules VALUES(?,?)").run(threadId, JSON.stringify(plan));
        } finally {
          database.close();
        }
        const receipt = await migrateLegacySchedules(resolve(candidate), fixture.dataDirectory, "import");
        assert.deepEqual(receipt.plans, { imported: 2, archived: 0 });
        await startRelease();
        const { items } = await cli("automation", "list", "--conversation", encodeConversationRef(ref));
        const imported = items.find((item) => item.legacy?.scheduleId === plan.id);
        assert.equal(imported?.serverId, serverId);
        assert.equal(imported.target.environment, "opencraft-server");
        assert.equal(imported.enabled, false);
        assert.equal(imported.blockedReason, "authorization_required");
        const authorized = await cli("automation", "reauthorize", imported.id,
          "--revision", String(imported.revision), "--key", "authorize-imported-dsh");
        assert.ok(authorized.grantId);
        assert.equal(authorized.id, imported.id);
        assert.equal(authorized.permissionProfile, pending.permissionProfile);
        assert.equal(authorized.legacy.permissions, plan.permissions);
        assert.equal(authorized.enabled, false);
        assert.equal(authorized.legacy.status, "paused");
        assert.deepEqual(authorized.schedule, imported.schedule);
      }
      console.log(
        JSON.stringify({
          engine,
          idle: run.state,
          delivery: run.result.deliveryState,
          busy: "steer_unavailable",
          legacySchedules: legacySchedules ? "conflict" : "unsupported",
          revoked: true,
          reconciled: settled.state,
        }),
      );
    }
  } catch (error) {
    console.error(fixture.deliveryDiagnostics().join("\n"));
    throw error;
  } finally {
    web.close();
  }
});

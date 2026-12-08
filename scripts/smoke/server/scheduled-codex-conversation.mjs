import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, readFile, rename } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { encodeConversationRef } from "@opencraft/appserver-protocol/collaboration";
import {
  assertScheduledTurnDelivered,
  connect,
  readHistory,
  withLegacyCodexSchedule,
} from "./legacy-codex-schedule.mjs";
import { migrateLegacySchedules, startScheduledFixture, userInputs, waitFor } from "./scheduled-conversation-fixture.mjs";
import { verifyScheduledScript, withScriptHost } from "./scheduled-script.mjs";
import { exerciseAutomationLifecycle, exerciseStaleReviewConfirmation } from "./automation-lifecycle.mjs";

const [baseline, candidateArg, mode] = process.argv.slice(2);
assert.ok(
  baseline && candidateArg && (mode === undefined || mode === "--script") && process.argv.length <= 5,
  "Usage: node --import tsx scripts/smoke/server/scheduled-codex-conversation.mjs BASELINE_PACKAGE CANDIDATE_PACKAGE [--script]",
);
const candidate = resolve(candidateArg);

await withLegacyCodexSchedule(baseline, async (fixture) => {
  if (mode === "--script") {
    return withScriptHost(fixture, candidate, async (agentBridgeConfig) => {
      const { browser, cli } = await startScheduledFixture(fixture, candidate, { agentBridgeConfig });
      await verifyScheduledScript(fixture, browser, cli, waitFor);
    });
  }
  const { dataDirectory, origin, seed, serverId } = fixture;
  const backup = join(dirname(dataDirectory), "before-automation-import");
  await cp(dataDirectory, backup, { recursive: true });
  const migrate = (directory, action) => migrateLegacySchedules(candidate, directory, action);
  const imported = await migrate(dataDirectory, "import");
  assert.deepEqual(await migrate(dataDirectory, "import"), imported);
  assert.deepEqual(imported.plans, { imported: 2, archived: 0 });
  assert.deepEqual(imported.runs, { imported: 2, archived: 0 });
  const archive = JSON.parse(await readFile(join(dataDirectory, imported.archive), "utf8"));
  const codexImport = archive.plans.find((plan) => plan.value.id === seed.scheduleId);
  const piImport = archive.plans.find((plan) => plan.source === "pi");
  const legacyPlan = codexImport.value;
  assert.deepEqual(piImport.value, fixture.pausedPi);
  assert.equal(legacyPlan.intervalMinutes, 1);
  assert.equal(legacyPlan.permissions, "opencraft:permission-mode:read-only");
  assert.equal(legacyPlan.nextRunAt, seed.dueAt + 60_000);
  assert.ok(legacyPlan.window.endAt > legacyPlan.nextRunAt);
  assert.ok(archive.runs.some((run) => run.occurrenceId === fixture.run.id && run.value.state === "failed"));
  const legacyPath = join(dataDirectory, "codex/conversation-schedules.sqlite");
  const legacyDigest = async () => createHash("sha256").update(await readFile(legacyPath)).digest("hex");
  const beforeUpgrade = await legacyDigest();
  const { browser, cli } = await startScheduledFixture(fixture, candidate);
  const web = await connect(origin, browser.cookie);
  const pi = await connect(origin, browser.cookie, "opencraft-server");
  try {
    const engines = pi.initialized.capabilities?.extensions?.["opencraft/execution-engines"];
    assert.ok(engines.providers.some((provider) => provider.id === "pi"));
    assert.ok(engines.providers.every((provider) => !provider.extensions?.["opencraft/conversation-schedules"]));
    await assert.rejects(pi.request("opencraft/schedules/list"), { code: -32601, message: /unsupported/u });
  } finally {
    pi.close();
  }
  const threadId = seed.threadId;
  const ref = encodeConversationRef({ serverId, threadId });
  const create = (prompt, at, key) =>
    cli("automation", "create", ref, prompt, "--at", new Date(at).toISOString(), "--key", key);
  const runs = async (id) => (await cli("automation", "runs", id)).items;
  const waitRun = (id, test, label) =>
    waitFor(async () => {
      const items = await runs(id);
      return { done: test(items[0]), value: items[0] };
    }, label);
  const history = async (client) =>
    waitFor(async () => {
      const turns = await readHistory(client.request, threadId);
      return { done: !!turns, value: turns };
    }, "original conversation history");
  try {
    assert.equal(web.initialized.capabilities?.extensions?.["opencraft/conversation-schedules"], undefined);
    for (const method of ["list", "read", "save", "action"]) {
      await assert.rejects(
        web.request("opencraft/schedules/" + method, method === "list" ? {} : { threadId }),
        { code: -32601, message: /unsupported/u },
      );
    }

    const before = await history(web);
    const at = legacyPlan.nextRunAt;
    const imported = await cli("automation", "show", codexImport.id);
    assert.equal(imported.enabled, false);
    assert.equal(imported.blockedReason, "executor_unavailable");
    assert.equal(imported.grantId, "");
    assert.equal(imported.target.threadId, threadId);
    assert.equal(imported.schedule.nextRunAt, at);
    assert.equal(imported.schedule.intervalMinutes, 1);
    assert.deepEqual(imported.schedule.window, legacyPlan.window);
    assert.equal(imported.legacy.status, "active");
    const visibleBeforeGrant = await cli("automation", "list", "--conversation", ref);
    assert.equal(visibleBeforeGrant.items.find((item) => item.id === imported.id)?.grantId, "");
    assert.ok(visibleBeforeGrant.items.every((item) => item.id !== piImport.id));
    const piTask = await cli("automation", "show", piImport.id);
    assert.equal(piTask.enabled, false);
    assert.equal(piTask.blockedReason, "executor_unavailable");
    assert.equal(piTask.legacy.status, "paused");
    assert.equal(piTask.schedule.nextRunAt, fixture.pausedPi.nextRunAt);
    assert.equal(piTask.schedule.timeZone, "Asia/Shanghai");
    const historical = await runs(imported.id);
    assert.deepEqual(new Set(historical.map(run => run.occurrenceId)), new Set([fixture.firstRun.id, fixture.run.id]));
    assert.equal(historical.find(run => run.occurrenceId === fixture.run.id).state, "failed");
    await assert.rejects(cli("automation", "resume", imported.id, "--key", "missing-executor"), /executor_unavailable/iu);
    const takeOver = () => cli("automation", "take-over", imported.id, "--key", "take-over-import");
    const receipt = await takeOver();
    assert.equal(receipt.executorActorId, fixture.actorId);
    assert.equal(receipt.enabled, true);
    assert.deepEqual(await takeOver(), receipt);
    const task = await cli("automation", "show", imported.id);
    assert.equal(task.legacy.permissions, legacyPlan.permissions);
    assert.equal(task.grantId, "");
    assert.deepEqual(await runs(task.id), historical);
    assert.equal(
      (await cli("automation", "list")).items.find((item) => item.id === task.id)?.target.threadId,
      threadId,
    );
    const api = await browser.call("/__opencraft_actors/collaboration/automations", {
      command: "show",
      arguments: { id: task.id },
    });
    assert.equal(api.status, 200);
    assert.equal((await api.json()).id, task.id);
    assert.equal((await browser.call("/__opencraft_auth/logout", {})).status, 200);
    assert.equal((await browser.call("/__opencraft_actors/me")).status, 401);
    assert.ok(Date.now() < at, "The Human must log out before the occurrence becomes due");
    web.close();
    const naturalOccurrence = "schedule:" + seed.scheduleId + ":" + at;
    const idle = await waitFor(async () => {
      const run = (await runs(task.id)).find(row => row.occurrenceId === naturalOccurrence);
      return { done: run?.state === "completed" || run?.state === "failed", value: run };
    }, "migrated scheduled occurrence must settle", 90_000);
    assert.equal(idle.state, "completed", JSON.stringify(idle));
    assert.equal(idle.result?.mode, "queue");
    const pause = await cli("automation", "pause", task.id, "--key", "pause-imported-interval");
    assert.equal(pause.enabled, false);
    assert.equal(pause.schedule.nextRunAt, at + 60_000);
    assert.equal((await runs(task.id)).filter(run => run.occurrenceId === naturalOccurrence).length, 1);
    const reader = await fixture.login();
    let client = await connect(origin, reader.browser.cookie);
    try {
      const after = await waitFor(async () => {
        const turns = await history(client);
        return { done: turns.some((turn) => turn.id === idle.result.targetTurnId), value: turns };
      }, "the new idle turn in the original conversation");
      const previousIds = new Set(before.map((turn) => turn.id));
      assertScheduledTurnDelivered({
        state: idle.state,
        newTurns: after.filter((turn) => !previousIds.has(turn.id)).length,
      });
      assert.equal(
        fixture.modelRequests.filter((entry) => !entry.title && entry.text.includes(seed.scheduledPrompt)).length,
        2,
      );
      const delivered = after.find((turn) => turn.id === idle.result.targetTurnId);
      assert.equal(delivered?.status, "completed");
      assert.deepEqual(userInputs(delivered), [seed.scheduledPrompt]);

      const steerText = "Scheduled steer fixture";
      const busyText = "Wait for a scheduled steer";
      const gate = fixture.holdReply(busyText);
      let active, busy;
      try {
        ({ turn: active } = await client.request("turn/start", {
          threadId,
          clientUserMessageId: "busy-fixture",
          input: [{ type: "text", text: busyText, text_elements: [] }],
        }));
        await Promise.race([
          gate.requested,
          delay(10_000, undefined, { ref: false }).then(() => assert.fail("Busy Turn must reach the model")),
        ]);
        const steer = await create(steerText, Date.now() + 2_000, "busy");
        busy = await waitRun(
          steer.id,
          (run) => run?.state === "completed" || run?.state === "failed",
          "busy occurrence must settle with native evidence",
        );
      } finally {
        gate.release();
      }
      assert.equal(busy.state, "completed", JSON.stringify(busy));
      assert.equal(busy.result.mode, "steer");
      assert.equal(busy.result.expectedTurnId, active.id);
      assert.equal(busy.result.targetTurnId, active.id);
      assert.equal(busy.result.deliveryState, "injected");
      const sameTurn = await waitFor(async () => {
        const turns = await history(client);
        const turn = turns.find((turn) => turn.id === active.id);
        return { done: turn?.status === "completed", value: turns };
      }, "the steered turn must complete");
      const existingIds = new Set([...before, ...after].map((turn) => turn.id));
      assert.deepEqual(
        sameTurn.filter((turn) => !existingIds.has(turn.id)).map((turn) => turn.id),
        [active.id],
      );
      assert.deepEqual(
        sameTurn.flatMap(userInputs).filter((text) => text === steerText),
        [steerText],
      );
      assert.ok(userInputs(sameTurn.find((turn) => turn.id === active.id)).includes(steerText));

      const paused = await create("Paused task fixture", Date.now() + 6_000, "to-pause");
      const pauseReceipt = await cli("automation", "pause", paused.id, "--key", "pause-task");
      assert.equal(pauseReceipt.enabled, false);
      await delay(Math.max(0, paused.schedule.at - Date.now()) + 1_200);
      assert.deepEqual(await runs(paused.id), []);
      assert.ok((await history(client)).every((turn) => !userInputs(turn).includes("Paused task fixture")));

      const models = await client.request("model/list");
      const secondaryModel = models.data.find(entry => entry.model.startsWith("configured/schedule-fixture/"));
      assert.ok(secondaryModel, "The second target uses the deterministic Codex model");
      const { thread: secondary } = await client.request("thread/start", { cwd: fixture.workspace, model: secondaryModel.model });
      const { turn: secondaryTurn } = await client.request("turn/start", {
        threadId: secondary.id,
        clientUserMessageId: "second-automation-target",
        input: [{ type: "text", text: "Materialize the second automation target", text_elements: [] }],
      });
      await waitFor(async () => {
        const turns = await readHistory(client.request, secondary.id);
        return { done: turns?.some(turn => turn.id === secondaryTurn.id && turn.status === "completed"), value: turns };
      }, "the second target must have a durable native conversation");
      const viewer = await fixture.loginMember("automation-viewer", "Automation Viewer");
      const unlisted = await fixture.loginMember("automation-unlisted", "Unlisted Member");
      assert.equal(new Set([reader.actorId, viewer.actorId, unlisted.actorId]).size, 3);
      for (const { browser: member } of [viewer, unlisted]) {
        assert.equal((await (await member.call("/__opencraft_access/session")).json()).role, "member");
      }
      const threadAccess = await client.request("opencraft/thread-access/read", { threadId });
      if (threadAccess.accessMode === "private") {
        await client.request("opencraft/thread-access/set", { threadId, accessMode: "shared", expectedRevision: threadAccess.revision });
      }
      await exerciseAutomationLifecycle({ cli, create, runs, waitRun, origin, browser: reader.browser, threadId, ref, shareIdentities: { viewer, unlisted },
        secondRef: encodeConversationRef({ serverId, threadId: secondary.id }), importedPausedPlan: piTask });

      const recoveringPrompt = "Wait while the Gateway restarts";
      const restartGate = fixture.holdReply(recoveringPrompt);
      let recovering, recovered;
      try {
        recovering = await create(recoveringPrompt, Date.now() + 2_000, "restart");
        const admitted = await waitRun(
          recovering.id,
          (run) => run?.result?.requestId,
          "the occurrence must persist its delivery identity",
        );
        await Promise.race([
          restartGate.requested,
          delay(15_000, undefined, { ref: false }).then(() => assert.fail("The scheduled Turn must reach the model")),
        ]);
        client.close();
        await fixture.restartGateway();
        recovered = (await runs(recovering.id))[0];
        assert.equal(recovered.key, admitted.key);
        assert.equal(recovered.occurrenceId, admitted.occurrenceId);
        assert.equal(recovered.result.requestId, admitted.result.requestId);
        assert.equal(recovered.state, "unknown", JSON.stringify(recovered));
        const reconciliation = await cli("automation", "reconcile", recovering.id);
        assert.equal(reconciliation.items[0]?.key, recovered.key);
      } finally {
        restartGate.release();
      }
      client = await connect(origin, reader.browser.cookie);
      const evidence = await waitFor(async () => {
        const turns = await history(client);
        const matches = turns.filter((turn) => userInputs(turn).includes(recoveringPrompt));
        return { done: matches.length === 1 && matches[0].status === "completed", value: matches };
      }, "the resumed server must observe one completed native turn");
      const reconciled = await waitRun(
        recovering.id,
        (run) => run?.state === "completed",
        "the original occurrence must reconcile",
      );
      assert.equal(reconciled.key, recovered.key);
      assert.equal(reconciled.result.requestId, recovered.result.requestId);
      assert.equal(reconciled.result.targetTurnId, evidence[0].id);
      assert.deepEqual(
        (await runs(recovering.id)).map((run) => run.key),
        [recovered.key],
      );
      assert.equal(
        fixture.modelRequests.filter((entry) => !entry.title && entry.text.includes(recoveringPrompt)).length,
        1,
      );
      const projectClient = await connect(origin, reader.browser.cookie, "opencraft-server");
      const { project } = await projectClient.request("project/create", {
        idempotencyKey: "scheduled-new-conversation-project",
        name: "Scheduled conversation project",
        roots: [{ path: fixture.workspace }],
      }).finally(() => projectClient.close());
      const model = "configured/schedule-fixture/gpt-test";
      const selected = ["--server", serverId, "--model", model, "--reasoning-effort", "low", "--permission-mode", "read-only"];
      const newThreads = new Set([threadId]);
      async function createNew(prompt, key, destination, schedule, expectedSchedule, projectId) {
        const args = ["automation", "create-new", prompt, "--key", key, ...selected, ...destination, ...schedule];
        const task = await cli(...args);
        assert.equal((await cli(...args)).id, task.id);
        assert.deepEqual(await cli("automation", "show", task.id), { ...task, effectiveRole: "owner" });
        assert.equal(task.target.kind, "new-conversation");
        assert.equal(task.projectId, projectId);
        assert.equal(task.target.model, model);
        assert.equal(task.target.reasoningEffort, "low");
        assert.equal(task.target.initialPermissionMode, "read-only");
        assert.deepEqual(task.schedule, expectedSchedule);
        return task;
      }
      async function assertNewRun(task, at) {
        const occurrence = await waitFor(async () => {
          const [run] = await runs(task.id);
          return { done: run && ["completed", "failed"].includes(run.state), value: run };
        }, "the new conversation occurrence must settle", 110_000);
        assert.equal(occurrence.state, "completed", JSON.stringify(occurrence));
        assert.equal(occurrence.occurrenceId, "utc-" + at);
        const { threadId: newThreadId, targetTurnId } = occurrence.result;
        assert.equal(occurrence.result.serverId, serverId);
        assert.ok(newThreadId && targetTurnId && !newThreads.has(newThreadId));
        newThreads.add(newThreadId);
        const read = await client.request("thread/read", { threadId: newThreadId, includeTurns: false });
        assert.equal(read.thread.cwd, fixture.workspace);
        assert.equal(read.thread.projectId ?? null, task.projectId);
        const turns = await waitFor(async () => {
          const history = await readHistory(client.request, newThreadId);
          return { done: history?.some((turn) => turn.id === targetTurnId && turn.status === "completed"), value: history };
        }, "the new conversation history must contain the completed turn");
        assert.deepEqual(turns.map((turn) => [turn.id, turn.status, userInputs(turn)]),
          [[targetTurnId, "completed", [task.target.prompt]]]);
        assert.equal(fixture.modelRequests.filter((entry) => !entry.title && entry.text === task.target.prompt).length, 1);
        await cli("automation", "reconcile", task.id);
        assert.deepEqual(await runs(task.id), [occurrence]);
        return occurrence;
      }

      const projectPrompt = "Start in the selected project";
      const creationGate = fixture.holdReply(projectPrompt);
      const projectAt = Date.now() + 15_000;
      let projectTask, pending;
      try {
        projectTask = await createNew(projectPrompt, "new-project", ["--project", project.id],
          ["--at", new Date(projectAt).toISOString()], { kind: "once", at: projectAt }, project.id);
        assert.ok(Date.now() < projectAt, "The project task is created before its occurrence");
        pending = await waitRun(projectTask.id, (run) => run?.result?.requestId, "the first input must be bound to the created conversation");
        await Promise.race([
          creationGate.requested,
          delay(15_000, undefined, { ref: false }).then(() => assert.fail("The new conversation must reach the model")),
        ]);
        client.close();
        await fixture.restartGateway();
        assert.equal((await runs(projectTask.id))[0].state, "unknown");
        const { items: [observed] } = await cli("automation", "reconcile", projectTask.id);
        assert.equal(observed.key, pending.key);
        assert.equal(observed.result.threadId, pending.result.threadId);
        assert.equal(observed.result.requestId, pending.result.requestId);
      } finally {
        creationGate.release();
      }
      client = await connect(origin, reader.browser.cookie);
      const projectRun = await assertNewRun(projectTask, projectAt);
      assert.equal(projectRun.key, pending.key);
      assert.equal(projectRun.result.threadId, pending.result.threadId);
      assert.equal(projectRun.result.requestId, pending.result.requestId);

      const recurringAt = new Date(Math.ceil((Date.now() + 12_000) / 60_000) * 60_000);
      const cron = `${recurringAt.getUTCMinutes()} ${recurringAt.getUTCHours()} * * *`;
      const environmentTask = await createNew("Start in the selected environment", "new-environment", ["--cwd", fixture.workspace],
        ["--cron", cron, "--timezone", "UTC"], { kind: "cron", expression: cron, timezone: "UTC" }, null);
      assert.ok(Date.now() < recurringAt.getTime(), "The recurring task is created before its first occurrence");
      await assertNewRun(environmentTask, recurringAt.getTime());

      const operatorPrompt = "Review the uncertain manual occurrence";
      const operatorGate = fixture.holdReply(operatorPrompt);
      try {
        const reviewable = await create(operatorPrompt, Date.now() + 3_600_000, "operator-review-task");
        const manual = await cli("automation", "run-now", reviewable.id, "--key", "operator-review-run");
        await Promise.race([
          operatorGate.requested,
          delay(15_000, undefined, { ref: false }).then(() => assert.fail("The manual Turn must reach the model")),
        ]);
        client.close();
        await fixture.restartGateway();
        const uncertain = (await runs(reviewable.id))[0];
        assert.equal(uncertain.key, manual.key);
        assert.equal(uncertain.state, "unknown");
        await assert.rejects(
          cli("automation", "resume", reviewable.id, "--key", "operator-resume-too-early"),
          /AUTOMATION_RECONCILIATION_REQUIRED/u,
        );
        await exerciseStaleReviewConfirmation({
          origin,
          browser: reader.browser,
          id: reviewable.id,
          name: reviewable.target.prompt.split("\n")[0],
          runKey: uncertain.key,
          reviewAndResume: async () => {
            const reviewed = await cli(
              "automation",
              "review",
              reviewable.id,
              uncertain.key,
              "--key",
              "operator-review-confirm",
            );
            assert.equal(reviewed.enabled, false);
            const resumed = await cli("automation", "resume", reviewable.id, "--key", "operator-resume-future");
            assert.equal(resumed.enabled, true);
            assert.ok(resumed.schedule.at > Date.now());
          },
        });
        const receipts = await runs(reviewable.id);
        assert.deepEqual(receipts.map(run => [run.key, run.state]), [[uncertain.key, "unknown"]]);
        assert.ok(receipts[0].reviewedAt >= uncertain.at);
        assert.equal(fixture.modelRequests.filter(entry => !entry.title && entry.text.includes(operatorPrompt)).length, 1);
      } finally {
        operatorGate.release();
      }
      console.log(
        JSON.stringify({
          legacyState: fixture.run.state,
          idle: idle.state,
          steer: busy.state,
          paused: !pauseReceipt.enabled,
          stateAfterRestart: recovered.state,
          reconciled: reconciled.state,
          newConversationOccurrences: 2,
        }),
      );
    } catch (error) {
      const diagnostics = fixture.deliveryDiagnostics();
      if (diagnostics.length) console.error(diagnostics.join("\n"));
      throw error;
    } finally {
      client.close();
    }
  } finally {
    web.close();
  }
  await fixture.stopCandidate();
  assert.equal(await legacyDigest(), beforeUpgrade, "retired processes must preserve the original schedule store");

  await rename(dataDirectory, join(dirname(dataDirectory), "after-automation-import"));
  await rename(backup, dataDirectory);
  const rollback = await migrate(dataDirectory, "prepare-rollback");
  assert.equal(rollback.plansPaused, 1);
  await fixture.startCandidate(baseline);
  const rollbackLogin = await fixture.login();
  const restored = await connect(origin, rollbackLogin.browser.cookie);
  try {
    const view = await restored.request("opencraft/schedules/read", { threadId });
    assert.equal(view.schedule.status, "paused");
    assert.ok(view.runs.some((run) => run.id === fixture.firstRun.id && run.state === "completed"));
    assert.ok(view.runs.some((run) => run.id === fixture.run.id && run.state === "failed"));
    const before = fixture.modelRequests.filter((entry) => !entry.title && entry.text.includes(seed.scheduledPrompt)).length;
    await delay(Math.max(0, view.schedule.nextRunAt - Date.now()) + 2_000);
    assert.equal(fixture.modelRequests.filter((entry) => !entry.title && entry.text.includes(seed.scheduledPrompt)).length, before);
  } finally {
    restored.close();
  }
}, { seedPausedPi: mode !== "--script", seedCodexPermission: mode !== "--script" });

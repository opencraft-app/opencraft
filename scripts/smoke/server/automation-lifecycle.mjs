import assert from "node:assert/strict";
import { chromium } from "playwright";

function observeAutomationCommands(page) {
  const commands = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const message = JSON.parse(payload.toString());
      const request = message.type === "host/send" ? JSON.parse(message.frame) : message;
      if (request.method === "opencraft/collaboration" && request.params?.action === "automation") {
        commands.push(request.params);
      }
    });
  });
  return commands;
}

async function openTaskManager(page, origin, id) {
  page.setDefaultTimeout(25_000);
  await page.goto(origin + "/settings/opencraft.schedules");
  const task = page.getByRole("listitem").filter({ hasText: id });
  await task
    .getByText(id, { exact: true })
    .waitFor()
    .catch(async (error) => {
      throw new Error(
        `Automation page did not show the task at ${page.url()}: ${(await page.locator("body").innerText()).slice(0, 1000)}`,
        { cause: error },
      );
    });
  await task.getByRole("button", { name: "Manage automation" }).click();
  return page.getByRole("dialog");
}

async function expectStaleConfirmation(page, manager) {
  await manager.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.getByText("Could not confirm the operation. Refresh and check its result.", { exact: true }).waitFor();
}

function fixtureCookies(browser, origin) {
  return [...browser.cookies].map(([name, value]) => ({ name, value, url: origin }));
}

export async function exerciseStaleReviewConfirmation({ origin, browser, id, runKey, reviewAndResume }) {
  const chromiumBrowser = await chromium.launch({ executablePath: process.env.OPENCRAFT_CHROMIUM_EXECUTABLE });
  try {
    const context = await chromiumBrowser.newContext({ locale: "en-US" });
    await context.addCookies(fixtureCookies(browser, origin));
    const page = await context.newPage();
    const commands = observeAutomationCommands(page);
    const manager = await openTaskManager(page, origin, id);
    await manager.getByRole("button", { name: "Confirm review", exact: true }).click();
    await reviewAndResume();
    await manager.getByText("Scheduled", { exact: true }).waitFor();
    await expectStaleConfirmation(page, manager);
    assert.deepEqual(commands.find((item) => item.command === "review")?.arguments, { id, runKey });
  } finally {
    await chromiumBrowser.close();
  }
}

export async function exerciseAutomationLifecycle({
  cli,
  create,
  runs,
  waitRun,
  origin,
  browser,
  threadId,
  ref,
  secondRef,
  importedPausedPlan,
}) {
  const original = await create("Automation lifecycle fixture", Date.now() + 3_600_000, "lifecycle-create");
  const id = original.id;
  const shown = () => cli("automation", "show", id);
  const run = await cli("automation", "run-now", id, "--key", "lifecycle-run");
  const delivered = await waitRun(id, (item) => item?.state === "completed", "manual run must complete");
  assert.equal(delivered.key, run.key);
  assert.equal((await cli("automation", "run-now", id, "--key", "lifecycle-run")).key, run.key);
  assert.equal((await shown()).enabled, true, "a manual run must preserve the scheduled occurrence");
  const nextAt = Date.now() + 7_200_000;
  const delayed = await cli(
    "automation",
    "edit",
    id,
    "--revision",
    String(original.revision),
    "--at",
    new Date(nextAt).toISOString(),
    "--key",
    "lifecycle-delay",
  );
  assert.equal(delayed.schedule.at, nextAt);
  assert.equal(delayed.grantId, original.grantId);
  const edit = [
    "automation",
    "edit",
    id,
    "--revision",
    String(delayed.revision),
    "--prompt",
    "Edited automation lifecycle fixture",
    "--conversation",
    secondRef,
    "--key",
    "lifecycle-edit",
  ];
  const edited = await cli(...edit);
  assert.equal(edited.id, id);
  assert.equal(edited.executorActorId, original.executorActorId);
  assert.notEqual(edited.target.threadId, threadId);
  assert.equal(edited.target.prompt, "Edited automation lifecycle fixture");
  assert.equal((await cli(...edit)).grantId, edited.grantId);
  assert.deepEqual(
    (await cli("automation", "list", "--conversation", ref)).items.filter((item) => item.id === id),
    [],
  );
  assert.equal(
    (await cli("automation", "list", "--conversation", secondRef)).items.find((item) => item.id === id)?.id,
    id,
  );
  await cli("automation", "pause", id, "--key", "lifecycle-pause-for-run");
  await assert.rejects(cli("automation", "run-now", id, "--key", "lifecycle-paused-run"), /AUTOMATION_PAUSED/u);
  assert.deepEqual(
    (await runs(id)).map((item) => item.key),
    [delivered.key],
  );
  await cli("automation", "resume", id, "--key", "lifecycle-resume");
  assert.equal((await shown()).enabled, true);
  await cli("automation", "pause", id, "--key", "lifecycle-pause");
  assert.equal((await shown()).enabled, false);
  await cli("automation", "delete", id, "--key", "lifecycle-delete");
  await assert.rejects(shown(), /UNAVAILABLE/u);
  assert.ok(!(await cli("automation", "list")).items.some((item) => item.id === id));

  const shared = await create(
    "Automation visible from both Web entry points",
    Date.now() + 3_600_000,
    "browser-lifecycle",
  );
  const chromiumBrowser = await chromium.launch({ executablePath: process.env.OPENCRAFT_CHROMIUM_EXECUTABLE });
  try {
    const cookies = fixtureCookies(browser, origin);
    const conversationUrl = origin + "/local/" + encodeURIComponent(threadId) + "?hostId=local-codex";
    const touch = await chromiumBrowser.newContext({
      locale: "en-US",
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await touch.addCookies(cookies);
    const phone = await touch.newPage();
    phone.setDefaultTimeout(25_000);
    await phone.goto(conversationUrl);
    await phone.getByRole("button", { name: "Conversation actions", exact: true }).tap();
    await phone.getByRole("menuitem", { name: "Automations", exact: true }).tap();
    const phoneDialog = phone.getByRole("dialog");
    const phoneTask = phoneDialog.getByRole("listitem").filter({ hasText: shared.id });
    await phoneTask.getByText("Scheduled", { exact: true }).waitFor();
    assert.equal(
      await phoneTask.evaluate((row) => getComputedStyle(row).display),
      "flex",
      "Conversation menu cards must have their shared styles before visiting the Scheduled tasks page",
    );
    await phoneDialog.getByRole("button", { name: "New automation", exact: true }).tap();
    assert.equal(await phoneDialog.getByLabel("Target conversation").inputValue(), threadId);
    await touch.close();

    const context = await chromiumBrowser.newContext({ locale: "en-US", viewport: { width: 1060, height: 860 } });
    await context.addCookies(cookies);
    const page = await context.newPage();
    const manager = await openTaskManager(page, origin, shared.id);
    assert.equal(await manager.getByRole("button", { name: "Re-authorize", exact: true }).count(), 0);
    await manager.getByRole("button", { name: "Pause", exact: true }).click();
    await manager.getByText("Paused", { exact: true }).waitFor();
    assert.equal((await cli("automation", "show", shared.id)).enabled, false);
    await page.goto(conversationUrl);
    await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Automations", exact: true }).click();
    const menuManager = page.getByRole("dialog");
    const sameTask = menuManager.getByRole("listitem").filter({ hasText: shared.id });
    await sameTask.getByText("Paused", { exact: true }).waitFor();
    if (importedPausedPlan) {
      const imported = await openTaskManager(page, origin, importedPausedPlan.id);
      await imported.getByText("Executor unavailable", { exact: true }).waitFor();
      await imported.getByText(importedPausedPlan.schedule.timeZone, { exact: false }).waitFor();
      assert.equal(await imported.getByRole("button", { name: "Resume", exact: true }).isDisabled(), true);
      await imported.getByRole("button", { name: "Take over", exact: true }).click();
      await imported.getByText("Scheduled", { exact: true }).waitFor();
      const takenOver = await cli("automation", "show", importedPausedPlan.id);
      assert.equal(takenOver.id, importedPausedPlan.id);
      assert.equal(takenOver.enabled, true);
      assert.ok(takenOver.executorActorId);
      assert.equal(takenOver.grantId, "");
      assert.equal(takenOver.schedule.kind, importedPausedPlan.schedule.kind);
      await imported.getByRole("button", { name: "Pause", exact: true }).click();
      await imported.getByText("Paused", { exact: true }).waitFor();
      await imported.getByRole("button", { name: "Edit automation", exact: true }).click();
      const editedPrompt = importedPausedPlan.target.prompt + " after cutover";
      await imported.getByRole("textbox", { name: "Prompt", exact: true }).fill(editedPrompt);
      await imported.getByRole("button", { name: "Save automation", exact: true }).click();
      await imported.getByRole("heading", { name: editedPrompt, exact: true }).waitFor();
      const editedImport = await cli("automation", "show", importedPausedPlan.id);
      assert.equal(editedImport.target.prompt, editedPrompt);
      assert.equal(editedImport.enabled, false);
      assert.deepEqual(editedImport.schedule, takenOver.schedule);
      await page.goto(origin + "/overhome");
      const applications = page.getByRole("main", { name: "Applications", exact: true });
      await applications.waitFor();
      const launcher = applications.getByRole("list", { name: "Applications", exact: true });
      await launcher.waitFor({ state: "attached" });
      assert.equal(await launcher.locator('[data-miniapp-id="opencraft.schedules.app"]').count(), 0);
    }
    await context.close();
  } finally {
    await chromiumBrowser.close();
  }
  console.log("Automation lifecycle, executor takeover, and browser cross-entry checks passed");
}

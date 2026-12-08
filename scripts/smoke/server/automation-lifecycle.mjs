import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";
import { parseConversationRef } from "@opencraft/appserver-protocol/collaboration";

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

function automationRow(surface, name) {
  return surface.getByRole("button", { name, exact: false }).and(surface.locator(".ui-navigation-item"));
}

async function openAutomationList(page, origin) {
  page.setDefaultTimeout(25_000);
  await page.goto(origin + "/settings/opencraft.schedules");
  await page.getByRole("heading", { name: "Automations", exact: true }).waitFor();
}

async function openTaskManager(page, origin, name, id) {
  await openAutomationList(page, origin);
  const row = automationRow(page, name);
  await row.waitFor();
  assert.ok(!(await row.innerText()).includes(id), "The automation row must not render internal IDs");
  await row.click();
  const dialog = page.getByRole("dialog");
  await dialog.locator(".settings-panel").getByRole("heading", { name, exact: true }).waitFor().catch(async error => {
    throw new Error(`Could not open automation "${name}": ${(await page.locator("body").innerText()).slice(0, 1600)}`, { cause: error });
  });
  return dialog;
}

async function exerciseAutomationSharing({ chromiumBrowser, origin, owner, viewer, unlisted, name, id }) {
  const openAs = async identity => {
    const context = await chromiumBrowser.newContext({ locale: "en-US" });
    await context.addCookies(fixtureCookies(identity.browser, origin));
    return context.newPage();
  };
  const ownerPage = await openAs(owner);
  const otherPage = await openAs(unlisted);
  const viewerPage = await openAs(viewer);
  const viewErrors = [];
  viewerPage.on("pageerror", error => viewErrors.push(error.message));
  try {
    await openAutomationList(otherPage, origin);
    await automationRow(otherPage, name).waitFor();
    const commands = observeAutomationCommands(ownerPage);
    const manager = await openTaskManager(ownerPage, origin, name, id);
    const screenshots = process.env.OPENCRAFT_AUTOMATION_SCREENSHOTS;
    if (screenshots) {
      await manager.locator(".settings-panel").getByRole("heading", { name, exact: true }).waitFor();
      await ownerPage.screenshot({ path: join(screenshots, "detail-light.png") });
    }
    await manager.getByRole("button", { name: "Share", exact: true }).click();
    const generalAccess = manager.getByRole("combobox", { name: "General access", exact: true });
    assert.equal(await generalAccess.inputValue(), "all-members");
    const newRole = manager.getByRole("combobox", { name: "New member role", exact: true });
    await newRole.waitFor();
    assert.equal(await newRole.inputValue(), "editor");
    assert.equal(await newRole.locator('option[value="viewer"]').isDisabled(), true);
    if (screenshots) await ownerPage.screenshot({ path: join(screenshots, "share-light.png") });
    await generalAccess.selectOption("added-members");
    await manager.getByRole("combobox", { name: "General access role", exact: true }).waitFor({ state: "detached" });

    await manager.locator(".settings-panel").getByRole("heading", { name, exact: true }).waitFor();
    const share = manager.getByRole("button", { name: "Share", exact: true });
    assert.equal(await share.getAttribute("aria-expanded"), "true");
    await share.click();
    await generalAccess.waitFor({ state: "hidden" });
    assert.equal(await share.evaluate(button => document.activeElement === button), true);
    await manager.getByRole("button", { name: "Close", exact: true }).click();
    const locked = automationRow(ownerPage, name);
    await locked.getByRole("img", { name: "Private", exact: true }).waitFor();
    if (screenshots) await ownerPage.screenshot({ path: join(screenshots, "list-light.png") });
    assert.ok(commands.some(command => command.command === "access.set-general" && command.idempotencyKey));
    await locked.click();
    await manager.getByRole("button", { name: "Share", exact: true }).click();
    await manager.getByRole("combobox", { name: "Choose a member", exact: true }).selectOption(viewer.actorId);
    await manager.getByRole("button", { name: "Add", exact: true }).click();
    await manager.getByRole("combobox", { name: "Role for Automation Viewer", exact: true }).waitFor();
    assert.ok(commands.some(command => command.command === "access.add-member" && command.idempotencyKey));
    await generalAccess.selectOption("all-members");
    const memberRole = manager.getByRole("combobox", { name: "Role for Automation Viewer", exact: true });
    await memberRole.getByText("Viewer (effective: Editor)", { exact: true }).waitFor({ state: "attached" });
    await manager.getByRole("button", { name: "Remove Automation Viewer from members; general access remains" }).waitFor();
    await generalAccess.selectOption("added-members");
    await manager.getByRole("combobox", { name: "General access role", exact: true }).waitFor({ state: "detached" });

    await openAutomationList(otherPage, origin);
    await otherPage.getByText("No automations here yet.", { exact: true }).or(otherPage.locator(".automation-management__list")).waitFor();
    assert.equal(await automationRow(otherPage, name).count(), 0, "An unlisted Human must not see the private automation");

    const granted = await viewer.browser.call("/__opencraft_actors/collaboration/automations", { command: "show", arguments: { id } });
    assert.equal(granted.status, 200, await granted.clone().text());
    assert.equal((await granted.json()).effectiveRole, "viewer");
    const viewerDetails = await openTaskManager(viewerPage, origin, name, id);
    await viewerDetails.locator(".settings-panel").getByRole("heading", { name: name, exact: true }).waitFor();
    await viewerDetails.locator(".settings-panel").getByRole("heading", { name: "Run history", exact: true }).waitFor();
    for (const action of ["Edit automation", "Pause", "Resume", "Run now", "Take over", "Delete automation", "Share", "Re-authorize", "Revoke authorization"]) {
      assert.equal(await viewerDetails.getByRole("button", { name: action, exact: true }).count(), 0, `Viewer must not see ${action}`);
    }
  } catch (error) {
    throw new Error(`Automation sharing browser flow failed${viewErrors.length ? ": " + viewErrors.join("; ") : ""}`, { cause: error });
  } finally {
    await Promise.all([ownerPage, otherPage, viewerPage].map(page => page.context().close()));
  }
}

async function expectStaleConfirmation(page, manager) {
  await manager.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.getByText("Could not confirm the operation. Refresh and check its result.", { exact: true }).waitFor();
}

function fixtureCookies(browser, origin) {
  return [...browser.cookies].map(([name, value]) => ({ name, value, url: origin }));
}

export async function exerciseStaleReviewConfirmation({ origin, browser, id, name, runKey, reviewAndResume }) {
  const chromiumBrowser = await chromium.launch({ executablePath: process.env.OPENCRAFT_CHROMIUM_EXECUTABLE });
  try {
    const context = await chromiumBrowser.newContext({ locale: "en-US" });
    await context.addCookies(fixtureCookies(browser, origin));
    const page = await context.newPage();
    const commands = observeAutomationCommands(page);
    const manager = await openTaskManager(page, origin, name, id);
    await manager.getByRole("button", { name: "Confirm review", exact: true }).click();
    const reviewStatus = manager.getByText("Run needs review", { exact: true });
    assert.equal(await reviewStatus.isVisible(), true);
    await reviewAndResume();
    await reviewStatus.waitFor({ state: "hidden" });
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
  shareIdentities,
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

  const name = "Automation visible from both Web entry points";
  const shared = await create(
    name,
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
    const phoneTask = automationRow(phoneDialog, name);
    await phoneTask.waitFor();
    await phoneTask.tap();
    await phoneDialog.locator(".settings-panel").getByRole("heading", { name, exact: true }).waitFor();
    await phoneDialog.getByRole("button", { name: "Back to automations", exact: true }).tap();
    await phoneDialog.getByRole("button", { name: "New automation", exact: true }).tap();
    assert.equal(await phoneDialog.getByLabel("Target conversation").inputValue(), threadId);
    await touch.close();

    const context = await chromiumBrowser.newContext({ locale: "en-US", viewport: { width: 1060, height: 860 }, timezoneId: "America/Los_Angeles" });
    await context.addCookies(cookies);
    const page = await context.newPage();
    const secondConversation = parseConversationRef(secondRef);
    assert.ok(secondConversation);
    await page.goto(origin + "/local/" + encodeURIComponent(secondConversation.threadId) + "?hostId=local-codex");
    await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Automations", exact: true }).click();
    const emptyManager = page.getByRole("dialog");
    await emptyManager.getByText("No automations here yet.", { exact: true }).waitFor();
    const newAutomation = emptyManager.getByRole("button", { name: "New automation", exact: true });
    assert.equal(await newAutomation.count(), 1);
    await newAutomation.press("Enter");
    const firstName = "First automation in the second conversation";
    await emptyManager.getByRole("textbox", { name: "Prompt", exact: true }).fill(firstName);
    await emptyManager.getByRole("button", { name: "Save automation", exact: true })
      .and(emptyManager.locator("button:enabled")).press("Enter");
    await emptyManager.locator(".settings-panel").getByRole("heading", { name: firstName, exact: true }).waitFor();
    await emptyManager.getByRole("button", { name: "Back to automations", exact: true }).press("Enter");
    await automationRow(emptyManager, firstName).waitFor();
    await newAutomation.and(emptyManager.locator("button:focus")).waitFor();
    const first = (await cli("automation", "list", "--conversation", secondRef)).items.find(item => item.target.prompt === firstName);
    assert.ok(first, "The first automation was saved");
    await cli("automation", "delete", first.id, "--key", "first-empty-browser-cleanup");
    await exerciseAutomationSharing({ chromiumBrowser, origin, owner: { browser }, ...shareIdentities, name, id: shared.id });
    if (importedPausedPlan) {
      await openAutomationList(page, origin);
      const scheduledTime = automationRow(page, name).locator("time");
      const missingTime = automationRow(page, importedPausedPlan.target.prompt.split("\n")[0])
        .getByRole("img", { name: "No upcoming run", exact: true });
      await Promise.all([scheduledTime.waitFor(), missingTime.waitFor()]);
      const [scheduledBox, missingBox] = await Promise.all([scheduledTime.boundingBox(), missingTime.boundingBox()]);
      assert.ok(scheduledBox && missingBox && Math.abs(scheduledBox.x - missingBox.x) < 1,
        "Next run dates and missing dates share a column across cadences");
    }
    const manager = await openTaskManager(page, origin, name, shared.id);
    await manager.getByText("Runs as Example Person", { exact: true }).waitFor();
    assert.equal(await manager.getByText("Scheduled", { exact: true }).count(), 0);
    assert.equal(await manager.locator(".settings-panel").getByText(name, { exact: true }).count(), 1, "A prompt used as the title is not repeated");
    assert.equal(await manager.getByRole("button", { name: "Re-authorize", exact: true }).count(), 0);
    const rename = async value => {
      await manager.getByRole("button", { name: "Edit automation", exact: true }).click();
      await manager.getByRole("textbox", { name: "Name (optional)", exact: true }).fill(value);
      await manager.getByRole("button", { name: "Save automation", exact: true }).click();
    };
    const named = "Cross-entry availability";
    await rename("  " + named + "  ");
    await manager.locator(".settings-panel").getByRole("heading", { name: named, exact: true }).waitFor();
    assert.equal((await cli("automation", "show", shared.id)).name, named);
    await manager.getByText(name, { exact: true }).waitFor();
    await manager.getByRole("button", { name: "Close", exact: true }).click();
    await automationRow(page, named).click();
    await rename("");
    await manager.locator(".settings-panel").getByRole("heading", { name, exact: true }).waitFor();
    assert.equal((await cli("automation", "show", shared.id)).name, undefined);
    await manager.getByRole("button", { name: "Pause", exact: true }).click();
    await manager.getByText("Paused", { exact: true }).waitFor();
    assert.equal((await cli("automation", "show", shared.id)).enabled, false);
    await page.goto(conversationUrl);
    await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Automations", exact: true }).click();
    const menuManager = page.getByRole("dialog");
    const sameTask = automationRow(menuManager, name);
    await sameTask.getByText("Paused", { exact: true }).waitFor();
    if (importedPausedPlan) {
      const imported = await openTaskManager(page, origin, importedPausedPlan.target.prompt.split("\n")[0], importedPausedPlan.id);
      await imported.getByText("Executor unavailable", { exact: true }).waitFor();
      const { timeZone, nextRunAt } = importedPausedPlan.schedule;
      await imported.getByText(timeZone, { exact: true }).waitFor();
      if (nextRunAt !== null) {
        const expected = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone }).format(nextRunAt);
        await imported.getByText(expected, { exact: false }).waitFor();
      }
      await imported.getByRole("button", { name: "Share", exact: true }).click();
      await imported.getByText("Add an Owner before limiting access.", { exact: true }).waitFor();
      const access = imported.getByRole("combobox", { name: "General access", exact: true });
      assert.equal(await access.locator('option[value="added-members"]').isDisabled(), true);
      assert.equal(await imported.getByRole("combobox", { name: "New member role", exact: true }).inputValue(), "owner");
      await imported.getByRole("button", { name: "Share", exact: true }).click();
      assert.equal(await imported.getByRole("button", { name: "Resume", exact: true }).isDisabled(), true);
      await imported.getByRole("button", { name: "Take over", exact: true }).click();
      await imported.getByRole("button", { name: "Pause", exact: true }).and(imported.locator("button:enabled")).waitFor();
      assert.equal(await imported.getByText("Executor unavailable", { exact: true }).count(), 0);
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
      await imported.locator(".settings-panel").getByRole("heading", { name: editedPrompt, exact: true }).waitFor();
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

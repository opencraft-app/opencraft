import assert from "node:assert/strict";
import { chromium } from "playwright";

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
  assert.notEqual(edited.grantId, original.grantId);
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
  const revoked = await cli("automation", "revoke", id, "--key", "lifecycle-revoke");
  await assert.rejects(cli("automation", "run-now", id, "--key", "lifecycle-revoked-run"), /AUTOMATION_PAUSED/u);
  const renewed = await cli(
    "automation",
    "reauthorize",
    id,
    "--revision",
    String(revoked.revision),
    "--key",
    "lifecycle-renew",
  );
  assert.equal(renewed.id, id);
  assert.notEqual(renewed.grantId, revoked.grantId);
  assert.equal(renewed.enabled, false);
  assert.equal(renewed.blockedReason, undefined);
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
    const cookies = [...browser.cookies].map(([name, value]) => ({ name, value, url: origin }));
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
    page.setDefaultTimeout(25_000);
    await page.goto(origin + "/settings/opencraft.schedules");
    const task = page.getByRole("listitem").filter({ hasText: shared.id });
    await task
      .getByText(shared.id, { exact: true })
      .waitFor()
      .catch(async (error) => {
        throw new Error(
          `Automation page did not show the task at ${page.url()}: ${(await page.locator("body").innerText()).slice(0, 1000)}`,
          { cause: error },
        );
      });
    await task.getByRole("button", { name: "Manage automation" }).click();
    const manager = page.getByRole("dialog");
    await manager.getByRole("button", { name: "Pause", exact: true }).click();
    await manager.getByText("Paused", { exact: true }).waitFor();
    assert.equal((await cli("automation", "show", shared.id)).enabled, false);
    await page.goto(conversationUrl);
    await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Automations", exact: true }).click();
    const menuManager = page.getByRole("dialog");
    const sameTask = menuManager.getByRole("listitem").filter({ hasText: shared.id });
    await sameTask.getByText("Paused", { exact: true }).waitFor();
    await context.close();
  } finally {
    await chromiumBrowser.close();
  }
  console.log("Automation lifecycle, grant replacement, and browser cross-entry checks passed");
}

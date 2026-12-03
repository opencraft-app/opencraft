import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { selectorFixture } from "../../../tests/fixtures/server-selector";

const serverPaths = { aliases: { join: "main", lighthouse: "research" }, defaultServer: "join" };
const browser = await chromium.launch({
  executablePath: process.env.OPENCRAFT_CHROMIUM_EXECUTABLE,
  args: ["--no-sandbox", "--no-proxy-server", "--host-resolver-rules=MAP *.selection.test 127.0.0.1"],
});
const inert =
  '<script>fetch("/fixture-inert-script")</script><link rel="preload" as="image" href="/fixture-inert-preload">';

try {
  for (const mode of ["branding", "bounds", "timeout"]) {
    const fixture = await selectorFixture({
      serverPaths,
      fixtureHead: (id) => {
        if (mode === "timeout") {
          return id === "join"
            ? ""
            : '<link rel="icon" href="/fixture-stalled-icon.png"><link rel="icon" href="/fixture-logo.svg">';
        }
        if (mode === "bounds") {
          return id === "join"
            ? " ".repeat(70 * 1024) + '<link rel="icon" href="/fixture-logo.svg">'
            : Array.from({ length: 16 }, (_, i) => `<link rel="icon" href="/fixture-missing-icon/${i}.png">`).join("");
        }
        const pluginBrand = JSON.stringify([{ branding: { markUrl: "./fixture-logo.svg" } }]);
        return (
          inert +
          (id === "join"
            ? '<link rel="icon" href="/opencraft-icon.svg"><link rel="icon" href="/fixture-logo.svg">'
            : `<script type="application/json" id="opencraft-user-plugins">${pluginBrand}</script>`)
        );
      },
    });
    const context = await browser.newContext({ locale: "zh-CN", extraHTTPHeaders: { "x-fixture-user": "alice" } });
    let releaseStalled!: () => void;
    const stalled = new Promise<void>((resolve) => {
      releaseStalled = resolve;
    });
    try {
      const page = await context.newPage();
      const requests: string[] = [];
      const errors: string[] = [];
      page.on("request", (request) => requests.push(new URL(request.url()).pathname));
      page.on("pageerror", (error) => errors.push(error.message));
      await context.route("**/fixture-missing-icon/**", (route) => route.fulfill({ status: 404 }));
      await context.route("**/fixture-stalled-icon.png", async (route) => {
        await stalled;
        await route.abort().catch(() => {});
      });
      const stalledRequest = mode === "timeout" ? page.waitForRequest("**/fixture-stalled-icon.png") : null;
      await page.goto(fixture.origin + "/servers", { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "选择服务器", exact: true }).waitFor();
      if (mode === "branding") {
        for (const id of ["join", "lighthouse"] as const) {
          const image = page.locator(`[data-server="${id}"] img`);
          await image.waitFor({ state: "visible" });
          assert.equal(
            new URL((await image.getAttribute("src"))!).pathname,
            `/servers/${serverPaths.aliases[id]}/fixture-logo.svg`,
          );
        }
        assert.equal(
          requests.some((request) => /fixture-inert-|opencraft-icon\.svg/u.test(request)),
          false,
        );
      } else if (mode === "bounds") {
        await page.waitForLoadState("networkidle");
        assert.equal(await page.locator(".server-default-logo:visible").count(), 2);
        assert.equal(
          requests.some((request) => request.endsWith("/fixture-logo.svg")),
          false,
        );
        assert.deepEqual(
          requests.filter((request) => request.includes("/fixture-missing-icon/")),
          [0, 1, 2, 3].map((i) => `/servers/research/fixture-missing-icon/${i}.png`),
        );
      } else {
        await stalledRequest;
        await page.waitForFunction(
          () => document.querySelector('[data-server="lighthouse"] img')?.getAttribute("src") === null,
        );
        assert.equal(await page.locator(".server-default-logo:visible").count(), 2);
        assert.equal(
          requests.some((request) => request.endsWith("/fixture-logo.svg")),
          false,
        );
      }
      assert.deepEqual(errors, []);
    } finally {
      releaseStalled();
      await context.close();
      await fixture.close();
    }
  }
  console.log("Relay chooser logos, scopes and discovery limits verified");
} finally {
  await browser.close();
}

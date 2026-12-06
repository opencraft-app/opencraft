import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "vite";
const { chromium } = await import(process.env.OPENCRAFT_PLAYWRIGHT_MODULE ?? "playwright");

// The Server drawer replaces the conversation sidebar while Shell chrome keeps
// its own titlebar band. This smoke mounts the real Shell, header projection and
// drawer content, then asserts the two owners never share the same pixels.
const output = resolve(process.env.OPENCRAFT_SERVER_DRAWER_OUTPUT ?? ".local/server-drawer-title");
type Box = { x: number; y: number; width: number; height: number };
type Sample = { x: number; y: number; hit: string; owned: boolean };
type Geometry = {
  title: Box;
  brand: Box | null;
  drawer: Box;
  overlap: boolean;
  samples: Sample[];
  brandOwned: boolean | null;
  toolbar: string;
};
const vite = await createServer({
  configFile: false,
  root: process.cwd(),
  logLevel: "error",
  publicDir: "apps/workbench-web/public",
  cacheDir: "node_modules/.vite-server-drawer-title",
  esbuild: { jsx: "automatic", target: "esnext" },
  resolve: { dedupe: ["react", "react-dom", "react-intl"] },
  optimizeDeps: {
    include: [
      "react",
      "react-dom/client",
      "react/jsx-runtime",
      "motion/react",
      "react-intl",
      "@radix-ui/react-focus-scope",
      "@radix-ui/react-popover",
      "tslib",
    ],
  },
  server: { host: "127.0.0.1", port: 0, hmr: false },
  plugins: [
    {
      name: "server-drawer-title-fixture",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const url = new URL(request.url ?? "/", "http://127.0.0.1");
          if (url.pathname !== "/" || !request.headers.accept?.includes("text/html")) return next();
          response.setHeader("content-type", "text/html");
          // Touch is an installation presentation; publish it before the first
          // render so the fixture starts in the same Shell mode as a phone.
          const touch = url.searchParams.get("touch") === "1";
          response.end(
            '<meta name="viewport" content="width=device-width,initial-scale=1">' +
              (touch ? '<script>document.documentElement.dataset.uiDensity="touch"</script>' : "") +
              '<div id="root"></div><script type="module" src="/tests/fixtures/server-drawer-title.tsx"></script>',
          );
        });
      },
    },
  ],
});
const readGeometry = (page: import("playwright").Page) =>
  page.evaluate((): Geometry => {
    const box = (element: Element | null): Box | null => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const label = (element: Element | null) =>
      element ? `${element.tagName.toLowerCase()}.${(element.className?.toString() ?? "").split(" ")[0]}` : "none";
    const title = document.querySelector<HTMLElement>(".server-spaces__header h2")!;
    const brand = document.querySelector<HTMLElement>(".shell-chrome button.application-brand");
    const titleBox = box(title)!,
      brandBox = box(brand),
      drawerBox = box(document.querySelector(".app-shell-server-drawer"))!;
    const intersects = (a: Box, b: Box) =>
      !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
    const samples = [0.1, 0.3, 0.5, 0.7, 0.9].map((fraction) => {
      const x = titleBox.x + titleBox.width * fraction,
        y = titleBox.y + titleBox.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, hit: label(hit), owned: hit !== null && (hit === title || title.contains(hit)) };
    });
    const brandCenter = brandBox ? { x: brandBox.x + brandBox.width / 2, y: brandBox.y + brandBox.height / 2 } : null;
    const brandHit = brandCenter ? document.elementFromPoint(brandCenter.x, brandCenter.y) : null;
    return {
      title: titleBox,
      brand: brandBox,
      drawer: drawerBox,
      overlap: brandBox !== null && intersects(titleBox, brandBox),
      samples,
      brandOwned: brand ? brandHit !== null && (brandHit === brand || brand.contains(brandHit)) : null,
      toolbar: getComputedStyle(document.documentElement).getPropertyValue("--height-toolbar").trim(),
    };
  });
const assertSeparated = (value: Geometry, label: string) => {
  assert.ok(value.title.width > 0 && value.title.height > 0, `${label}: the Server title has geometry`);
  assert.ok(
    value.title.y >= value.drawer.y && value.title.y + value.title.height <= value.drawer.y + value.drawer.height,
    `${label}: the Server title stays inside the drawer`,
  );
  assert.equal(
    value.overlap,
    false,
    `${label}: the Server title must not intersect the Shell brand (${JSON.stringify(value)})`,
  );
  for (const sample of value.samples) {
    assert.equal(sample.owned, true, `${label}: title pixel (${sample.x},${sample.y}) is covered by ${sample.hit}`);
  }
};
const brandClicks = (page: import("playwright").Page) =>
  page.evaluate(() => (window as unknown as { drawerBrandClicks?: number }).drawerBrandClicks ?? 0);
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const evidence: Record<string, unknown>[] = [];
try {
  await mkdir(output, { recursive: true });
  await vite.listen();
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.OPENCRAFT_CHROMIUM_EXECUTABLE,
    args: ["--no-sandbox"],
  });
  const origin = vite.resolvedUrls!.local[0]!;
  for (const width of [1440, 1024]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage(),
      errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      (window as unknown as { __name: unknown }).__name = (value: unknown) => value;
    });
    await page.goto(origin);
    await page
      .locator('.server-spaces__panel[data-server-depth="0"] .server-spaces__header h2')
      .waitFor({ timeout: 60_000 });
    await page.waitForTimeout(50);
    const value = await readGeometry(page);
    evidence.push({ width, ...value });
    assertSeparated(value, `${width}px`);
    assert.ok(value.brand && value.brand.width > 0, `${width}px: desktop Shell keeps the brand visible`);
    assert.equal(value.brandOwned, true, `${width}px: the brand hit target is not covered`);
    // The brand is a real control in the same corner, and the drawer must not
    // break it while its open state owns the leading edge.
    const before = await brandClicks(page);
    await page.locator(".shell-chrome button.application-brand").click();
    assert.equal(
      await brandClicks(page),
      before + 1,
      `${width}px: the brand button remains usable while the drawer is open`,
    );
    assert.deepEqual(errors, [], `${width}px: no page errors`);
    await page.screenshot({ path: resolve(output, `${width}.png`) });
    await context.close();
  }
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  const page = await context.newPage(),
    errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    (window as unknown as { __name: unknown }).__name = (value: unknown) => value;
  });
  await page.goto(origin + "?touch=1&sidebar=closed");
  await page
    .locator('.server-spaces__panel[data-server-depth="0"] .server-spaces__header h2')
    .waitFor({ timeout: 60_000 });
  await page.waitForTimeout(50);
  const mobile = await readGeometry(page);
  evidence.push({ width: 390, ...mobile });
  assertSeparated(mobile, "390px");
  assert.equal(mobile.brand, null, "390px: the floating Sidebar owns the brand, not the drawer band");
  assert.ok(mobile.title.x + mobile.title.width <= 390, "390px: the drawer title stays inside the viewport");
  // Closing still works from the mobile drawer header.
  await page.locator('.server-spaces__panel[data-server-depth="0"] .server-spaces__header button').click();
  assert.equal(
    await page.locator(".app-shell-server-drawer").getAttribute("aria-hidden"),
    "true",
    "390px: the drawer header close action still works",
  );
  assert.deepEqual(errors, [], "390px: no page errors");
  await page.screenshot({ path: resolve(output, "390.png") });
  await context.close();
  await writeFile(resolve(output, "geometry.json"), JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify({ status: "passed", evidence }));
} finally {
  await browser?.close();
  await vite.close();
}

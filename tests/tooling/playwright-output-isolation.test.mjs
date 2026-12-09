import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { playwrightOutputPaths, playwrightRunId } from "../../config/playwright-output.mjs";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));

test("Playwright run ids are explicit or generated once and remain safe path segments", () => {
  const env = { OPENCRAFT_PLAYWRIGHT_RUN_ID: "run-2026_12-09" };
  assert.equal(playwrightRunId(env), "run-2026_12-09");
  const generated = { OPENCRAFT_PLAYWRIGHT_RUN_ID: "" };
  const first = playwrightRunId(generated);
  assert.match(first, /^[0-9T-]+Z-[0-9]+$/u);
  assert.equal(playwrightRunId(generated), first);
  assert.throws(() => playwrightRunId({ OPENCRAFT_PLAYWRIGHT_RUN_ID: "../escape" }), /may contain only/u);
});

test("two concurrent Playwright configs resolve distinct result and report directories", () => {
  const configs = [
    ["config/playwright.web-updates.config.mjs", 1, true],
    ["config/playwright.web-updates.live.config.mjs", 1, false],
  ];
  for (const [configPath, reporterIndex, expectReport] of configs) {
    const read = (runId) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `import config from ${JSON.stringify("./" + configPath)};` +
              `const html = Array.isArray(config.reporter) ? config.reporter[${reporterIndex}] : null;` +
              "console.log(JSON.stringify({ outputDir: config.outputDir, report: html?.[1]?.outputFolder ?? null }))",
          ],
          { cwd: repositoryRoot, encoding: "utf8", env: { ...process.env, OPENCRAFT_PLAYWRIGHT_RUN_ID: runId } },
        ),
      );
    const first = read("run-a"),
      second = read("run-b");
    assert.match(first.outputDir, /\/runs\/run-a\/results$/u, configPath);
    assert.match(second.outputDir, /\/runs\/run-b\/results$/u, configPath);
    assert.notEqual(first.outputDir, second.outputDir, configPath);
    if (expectReport) {
      assert.match(first.report, /\/runs\/run-a\/report$/u, configPath);
      assert.notEqual(first.report, second.report, configPath);
    } else {
      assert.equal(first.report, null, configPath);
    }
  }
});

test("an explicit absolute artifact root keeps concurrent runs separated", () => {
  const first = playwrightOutputPaths("web-updates", {
    OPENCRAFT_PLAYWRIGHT_OUTPUT_DIR: "/tmp/playwright-artifacts",
    OPENCRAFT_PLAYWRIGHT_RUN_ID: "run-a",
  });
  const second = playwrightOutputPaths("web-updates", {
    OPENCRAFT_PLAYWRIGHT_OUTPUT_DIR: "/tmp/playwright-artifacts",
    OPENCRAFT_PLAYWRIGHT_RUN_ID: "run-b",
  });
  assert.equal(first.results, "/tmp/playwright-artifacts/web-updates/runs/run-a/results");
  assert.equal(first.report, "/tmp/playwright-artifacts/web-updates/runs/run-a/report");
  assert.notEqual(first.results, second.results);
  assert.notEqual(first.report, second.report);
  assert.throws(
    () =>
      playwrightOutputPaths("web-updates", {
        OPENCRAFT_PLAYWRIGHT_OUTPUT_DIR: "relative",
        OPENCRAFT_PLAYWRIGHT_RUN_ID: "run-a",
      }),
    /absolute/u,
  );
});

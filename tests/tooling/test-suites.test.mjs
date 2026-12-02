import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  buildRunnerInvocation,
  expandSuiteEntries,
  isSortedEntries,
  loadSuiteManifest,
  parseScriptTestSteps,
  parseSuiteCliArgs,
  parseSuiteManifest,
  repositoryRoot,
  runSuite,
} from "../../scripts/check/run-test-suite.mjs";

const runnerScript = resolve(repositoryRoot, "scripts/check/run-test-suite.mjs");

test("every multi-file root test script uses a valid, sorted manifest under tests/suites/", () => {
  const pkg = JSON.parse(readFileSync(resolve(repositoryRoot, "package.json"), "utf8"));
  const referenced = new Set();

  for (const [name, command] of Object.entries(pkg.scripts)) {
    if (!(name === "test" || name.startsWith("test:") || name.startsWith("pretest:"))) continue;
    const steps = parseScriptTestSteps(command, repositoryRoot);
    for (const step of steps) {
      if (step.kind === "inline-test") {
        assert.equal(
          step.entries.length,
          1,
          `${name}: multi-file test commands belong in tests/suites/*.txt instead of inline in package.json`,
        );
      } else if (step.kind === "suite-manifest") {
        assert.match(
          step.manifestPath,
          /^tests\/suites\/[a-z0-9][a-z0-9-]*\.txt$/u,
          `${name}: manifest path must live under tests/suites/*.txt`,
        );
        assert.equal(
          isSortedEntries(step.entries),
          true,
          `${name}: ${step.manifestPath} must stay strictly sorted alphabetically to avoid merge conflicts`,
        );
        referenced.add(step.manifestPath);
      }
    }
  }

  const onDisk = readdirSync(resolve(repositoryRoot, "tests/suites"))
    .filter((entry) => entry.endsWith(".txt"))
    .map((entry) => `tests/suites/${entry}`)
    .sort();
  assert.ok(onDisk.length > 0, "expected suite manifests under tests/suites/");
  assert.deepEqual(
    onDisk,
    [...referenced].sort(),
    "every tests/suites/*.txt manifest must be referenced by a root package.json test script",
  );
});

test("manifest parser and expander reject invalid, duplicate, missing, or escaping entries", () => {
  assert.throws(() => parseSuiteManifest("# comments only\n\n"), /at least one test entry/u);
  assert.throws(() => parseSuiteManifest("tests/a.test.mjs tests/b.test.mjs\n"), /without whitespace/u);
  assert.throws(() => parseSuiteManifest("/abs/a.test.mjs\n"), /repo-relative POSIX path/u);
  assert.throws(() => parseSuiteManifest("tests\\a.test.mjs\n"), /repo-relative POSIX path/u);
  assert.throws(() => parseSuiteManifest("../outside/a.test.mjs\n"), /repo-relative POSIX path/u);
  assert.throws(() => parseSuiteManifest("products/private/a.test.mjs\n"), /private workspace/u);
  assert.throws(() => parseSuiteManifest("tests/not-a-test.mjs\n"), /must name a test file or glob/u);
  assert.throws(() => parseSuiteManifest("tests/a.test.mjs\ntests/a.test.mjs\n"), /duplicate manifest entry/u);

  const dir = mkdtempSync(join(tmpdir(), "opencraft-suite-expand-"));
  try {
    mkdirSync(join(dir, "tests"), { recursive: true });
    writeFileSync(join(dir, "tests/b.test.mjs"), "");
    writeFileSync(join(dir, "tests/a.test.mjs"), "");
    assert.deepEqual(expandSuiteEntries(["tests/*.test.mjs"], dir), ["tests/a.test.mjs", "tests/b.test.mjs"]);
    assert.throws(() => expandSuiteEntries(["tests/missing.test.mjs"], dir), /missing test file/u);
    assert.throws(() => expandSuiteEntries(["tests/none-*.test.mjs"], dir), /matched no test files/u);
    assert.throws(
      () => expandSuiteEntries(["tests/a.test.mjs", "tests/*.test.mjs"], dir),
      /duplicate resolved test file/u,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI argument parser and invocation builder preserve runner, concurrency, and extra flags", () => {
  assert.deepEqual(
    parseSuiteCliArgs([
      "--runner=node-tsx",
      "--test-concurrency=2",
      "tests/suites/example.txt",
      "--",
      "--test-name-pattern=focus",
    ]),
    {
      runner: "node-tsx",
      concurrency: "2",
      manifestPath: "tests/suites/example.txt",
      extraArgs: ["--test-name-pattern=focus"],
    },
  );
  assert.throws(() => parseSuiteCliArgs(["tests/suites/example.txt"]), /--runner must be one of/u);
  assert.throws(
    () => parseSuiteCliArgs(["--runner=node", "--test-concurrency=0", "a.txt"]),
    /Invalid --test-concurrency/u,
  );
  assert.throws(() => parseSuiteCliArgs(["--runner=node"]), /Missing suite manifest path/u);

  assert.deepEqual(
    buildRunnerInvocation({
      runner: "node",
      concurrency: "1",
      files: ["tests/a.test.mjs"],
      extraArgs: ["--test-only"],
    }).args,
    ["--test", "--test-concurrency=1", "--test-only", "tests/a.test.mjs"],
  );
  assert.deepEqual(
    buildRunnerInvocation({
      runner: "node-tsx",
      concurrency: "2",
      files: ["tests/a.test.ts"],
      extraArgs: [],
    }).args,
    ["--import", "tsx", "--test", "--test-concurrency=2", "tests/a.test.ts"],
  );

  const fakeRoot = realpathSync(mkdtempSync(join(tmpdir(), "opencraft-suite-tsx-")));
  try {
    mkdirSync(join(fakeRoot, "node_modules/tsx/dist"), { recursive: true });
    writeFileSync(join(fakeRoot, "package.json"), JSON.stringify({ name: "fixture", private: true }));
    writeFileSync(
      join(fakeRoot, "node_modules/tsx/package.json"),
      JSON.stringify({ name: "tsx", bin: { tsx: "./dist/cli.mjs" } }),
    );
    writeFileSync(join(fakeRoot, "node_modules/tsx/dist/cli.mjs"), "");
    const invocation = buildRunnerInvocation({
      runner: "tsx",
      concurrency: null,
      files: ["tests/a.test.ts"],
      extraArgs: ["--test-name-pattern=smoke"],
      root: fakeRoot,
    });
    assert.equal(invocation.command, process.execPath);
    assert.deepEqual(invocation.args, [
      join(fakeRoot, "node_modules/tsx/dist/cli.mjs"),
      "--test",
      "--test-name-pattern=smoke",
      "tests/a.test.ts",
    ]);
  } finally {
    rmSync(fakeRoot, { recursive: true, force: true });
  }
});

test("run-test-suite.mjs executes manifests, forwards extra flags, and propagates failure exit codes", () => {
  const dir = mkdtempSync(join(tmpdir(), "opencraft-suite-exec-"));
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  try {
    mkdirSync(join(dir, "tests"), { recursive: true });
    writeFileSync(
      join(dir, "tests/sample.test.mjs"),
      [
        "import test from 'node:test';",
        "test('alpha pass', () => {});",
        "test('beta fail', () => { throw new Error('boom'); });",
      ].join("\n"),
    );
    writeFileSync(join(dir, "suite.txt"), "# comment line\ntests/*.test.mjs\n");

    const filtered = runSuite(["--runner=node", "suite.txt", "--", "--test-name-pattern=alpha pass"], {
      root: dir,
      stdio: "pipe",
      env: childEnv,
    });
    assert.equal(filtered.status, 0, `${filtered.stdout}${filtered.stderr}`);
    assert.match(String(filtered.stdout), /alpha pass/u);

    const failing = runSuite(["--runner=node", "suite.txt"], {
      root: dir,
      stdio: "pipe",
      env: childEnv,
    });
    assert.equal(failing.status, 1, `${failing.stdout}${failing.stderr}`);
    assert.match(`${failing.stdout}${failing.stderr}`, /beta fail/u);

    const repoManifest = join(dir, "repo-suite.txt");
    writeFileSync(repoManifest, "# comment line\ntests/tooling/workspace-typecheck-plan.test.mjs\n");
    const { entries, files } = loadSuiteManifest(repoManifest, repositoryRoot);
    assert.deepEqual(entries, ["tests/tooling/workspace-typecheck-plan.test.mjs"]);
    assert.deepEqual(files, ["tests/tooling/workspace-typecheck-plan.test.mjs"]);

    const cliOk = spawnSync(process.execPath, [runnerScript, "--runner=node", repoManifest], {
      cwd: repositoryRoot,
      env: childEnv,
      encoding: "utf8",
    });
    assert.equal(cliOk.status, 0, cliOk.stderr + cliOk.stdout);

    const badManifest = join(dir, "bad.txt");
    writeFileSync(badManifest, "tests/tooling/does-not-exist.test.mjs\n");
    const cliBad = spawnSync(process.execPath, [runnerScript, "--runner=node", badManifest], {
      cwd: repositoryRoot,
      env: childEnv,
      encoding: "utf8",
    });
    assert.notEqual(cliBad.status, 0);
    assert.match(cliBad.stderr, /missing test file/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

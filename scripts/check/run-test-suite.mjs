#!/usr/bin/env node
// Runs a node:test suite whose test paths live in a per-suite line-based
// manifest under tests/suites/*.txt so adding or removing tests does not edit
// a shared single line in package.json.
//
//   node scripts/check/run-test-suite.mjs --runner=<node|node-tsx|tsx> [--test-concurrency=<N>] <manifest> [-- <extra node:test args...>]
import { spawnSync } from "node:child_process";
import { existsSync, globSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const VALID_RUNNERS = new Set(["node", "node-tsx", "tsx"]);

const TEST_PATH_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const PRIVATE_PATH_PATTERN = /(?:^|\/)(?:products|frontend)(?:\/|$)/u;

function compareCodepoint(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function isSortedEntries(entries) {
  for (let index = 1; index < entries.length; index += 1) {
    if (compareCodepoint(entries[index - 1], entries[index]) >= 0) return false;
  }
  return true;
}

export function parseSuiteManifest(text, label = "suite manifest") {
  const entries = [];
  const seen = new Set();
  for (const [lineIndex, rawLine] of text.split(/\r?\n/u).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const location = `${label}:${lineIndex + 1}`;
    if (/\s/u.test(line)) {
      throw new Error(`${location}: manifest entry must contain a single path without whitespace: ${line}`);
    }
    if (line.startsWith("/") || line.startsWith("\\") || line.includes("\\") || line.split("/").includes("..")) {
      throw new Error(`${location}: manifest entry must be a repo-relative POSIX path: ${line}`);
    }
    if (PRIVATE_PATH_PATTERN.test(line)) {
      throw new Error(`${location}: public test manifest must not reference a private workspace: ${line}`);
    }
    if (!TEST_PATH_PATTERN.test(line)) {
      throw new Error(`${location}: manifest entry must name a test file or glob: ${line}`);
    }
    if (seen.has(line)) {
      throw new Error(`${location}: duplicate manifest entry: ${line}`);
    }
    seen.add(line);
    entries.push(line);
  }
  if (!entries.length) {
    throw new Error(`${label}: manifest must list at least one test entry`);
  }
  return entries;
}

export function expandSuiteEntries(entries, root = repositoryRoot, label = "suite manifest") {
  const expanded = [];
  const seen = new Set();
  for (const entry of entries) {
    let matches;
    if (entry.includes("*")) {
      matches = globSync(entry, { cwd: root })
        .map((match) => match.replaceAll("\\", "/"))
        .filter((match) => {
          try {
            return statSync(resolve(root, match)).isFile();
          } catch {
            return false;
          }
        })
        .sort(compareCodepoint);
      if (!matches.length) {
        throw new Error(`${label}: glob matched no test files: ${entry}`);
      }
    } else {
      const absolute = resolve(root, entry);
      let isFile = false;
      try {
        isFile = statSync(absolute).isFile();
      } catch {
        isFile = false;
      }
      if (!isFile) {
        throw new Error(`${label}: missing test file: ${entry}`);
      }
      matches = [entry];
    }
    for (const file of matches) {
      if (PRIVATE_PATH_PATTERN.test(file) || file.split("/").includes("..")) {
        throw new Error(`${label}: resolved path escapes public test scope: ${file}`);
      }
      if (seen.has(file)) {
        throw new Error(`${label}: duplicate resolved test file: ${file}`);
      }
      seen.add(file);
      expanded.push(file);
    }
  }
  return expanded;
}

export function loadSuiteManifest(manifestPath, root = repositoryRoot) {
  const absolute = resolve(root, manifestPath);
  const text = readFileSync(absolute, "utf8");
  const entries = parseSuiteManifest(text, manifestPath);
  const files = expandSuiteEntries(entries, root, manifestPath);
  return { entries, files };
}

export function parseSuiteCliArgs(argv) {
  let runner = null;
  let concurrency = null;
  let manifestPath = null;
  const extraArgs = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (manifestPath !== null) {
      if (arg === "--" && extraArgs.length === 0) continue;
      extraArgs.push(arg);
      continue;
    }
    if (arg.startsWith("--runner=")) {
      if (runner !== null) throw new Error("Duplicate --runner option");
      runner = arg.slice("--runner=".length);
      continue;
    }
    if (arg.startsWith("--test-concurrency=")) {
      if (concurrency !== null) throw new Error("Duplicate --test-concurrency option");
      const raw = arg.slice("--test-concurrency=".length);
      if (!/^[1-9]\d*$/u.test(raw)) {
        throw new Error(`Invalid --test-concurrency value: ${raw}`);
      }
      concurrency = raw;
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown option before manifest path: ${arg}`);
    }
    manifestPath = arg;
  }

  if (!runner || !VALID_RUNNERS.has(runner)) {
    throw new Error(`--runner must be one of ${[...VALID_RUNNERS].join(", ")}`);
  }
  if (!manifestPath) {
    throw new Error("Missing suite manifest path");
  }
  return { runner, concurrency, manifestPath, extraArgs };
}

function resolveTsxCli(root = repositoryRoot) {
  const requireFromRoot = createRequire(resolve(root, "package.json"));
  const pkgPath = requireFromRoot.resolve("tsx/package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const binEntry = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.tsx;
  if (!binEntry) {
    throw new Error(`Unable to locate tsx CLI binary from ${pkgPath}`);
  }
  return resolve(dirname(pkgPath), binEntry);
}

export function buildRunnerInvocation({ runner, concurrency = null, files, extraArgs = [], root = repositoryRoot }) {
  if (!VALID_RUNNERS.has(runner)) {
    throw new Error(`Unsupported runner: ${runner}`);
  }
  const testFlags = ["--test"];
  if (concurrency !== null) {
    testFlags.push(`--test-concurrency=${concurrency}`);
  }
  const prefix = runner === "node" ? [] : runner === "node-tsx" ? ["--import", "tsx"] : [resolveTsxCli(root)];
  return {
    command: process.execPath,
    args: [...prefix, ...testFlags, ...extraArgs, ...files],
  };
}

export function parseScriptTestSteps(command, root = repositoryRoot) {
  const inlinePattern = /^(node(?:\s+--import\s+tsx)?|tsx)\s+--test(?:\s+--test-concurrency=(\d+))?\s+(.+)$/u;
  const manifestPattern = /^node\s+scripts\/check\/run-test-suite\.mjs\s+(.+)$/u;
  return command.split(/\s*&&\s*/u).map((rawSegment) => {
    const segment = rawSegment.trim();
    const manifestMatch = segment.match(manifestPattern);
    if (manifestMatch) {
      const parsed = parseSuiteCliArgs(manifestMatch[1].trim().split(/\s+/u));
      const { entries, files } = loadSuiteManifest(parsed.manifestPath, root);
      return {
        kind: "suite-manifest",
        runner: parsed.runner,
        concurrency: parsed.concurrency,
        manifestPath: parsed.manifestPath,
        extraArgs: parsed.extraArgs,
        entries,
        files,
      };
    }
    const inlineMatch = segment.match(inlinePattern);
    if (inlineMatch) {
      const runner = inlineMatch[1] === "tsx" ? "tsx" : inlineMatch[1].includes("--import") ? "node-tsx" : "node";
      const concurrency = inlineMatch[2] ?? null;
      const entries = inlineMatch[3].trim().split(/\s+/u);
      const files = expandSuiteEntries(entries, root, segment);
      return {
        kind: "inline-test",
        runner,
        concurrency,
        entries,
        files,
      };
    }
    return { kind: "command", command: segment };
  });
}

export function resolveDirectSuiteFiles(command, root = repositoryRoot) {
  return parseScriptTestSteps(command, root)
    .filter((step) => step.kind === "suite-manifest" || step.kind === "inline-test")
    .flatMap((step) => step.files);
}

export function runSuite(argv, { root = repositoryRoot, stdio = "inherit", env = process.env } = {}) {
  const { runner, concurrency, manifestPath, extraArgs } = parseSuiteCliArgs(argv);
  const { files } = loadSuiteManifest(manifestPath, root);
  const { command, args } = buildRunnerInvocation({
    runner,
    concurrency,
    files,
    extraArgs,
    root,
  });
  return spawnSync(command, args, {
    cwd: root,
    env,
    stdio,
  });
}

function main() {
  const result = runSuite(process.argv.slice(2));
  if (result.error) throw result.error;
  if (result.signal) {
    process.kill(process.pid, result.signal);
    return;
  }
  process.exitCode = result.status ?? 1;
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main();
}

import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

/** A filesystem- and shell-safe identifier shared by every artifact of one run. */
export function playwrightRunId(env = process.env) {
  const explicit = env.OPENCRAFT_PLAYWRIGHT_RUN_ID?.trim();
  if (explicit) {
    if (!/^[A-Za-z0-9._-]{1,80}$/u.test(explicit)) {
      throw new Error("OPENCRAFT_PLAYWRIGHT_RUN_ID may contain only letters, digits, dot, underscore and dash");
    }
    return explicit;
  }
  const generated = `${new Date().toISOString().replace(/[:.]/gu, "-")}-${process.pid}`;
  // Playwright starts workers after loading the config; export the chosen ID so
  // a worker that evaluates the config cannot select a different run.
  env.OPENCRAFT_PLAYWRIGHT_RUN_ID = generated;
  return generated;
}

/**
 * Results and HTML reports are scoped to one Playwright run. Two concurrent
 * runs in the same checkout therefore never share a directory. Within a run,
 * Playwright names each test's artifact directory uniquely; retries and
 * repeat-each runs are suffixed by the runner.
 */
export function playwrightOutputPaths(suite, env = process.env) {
  if (!/^[A-Za-z0-9._-]{1,80}$/u.test(suite)) throw new Error(`Invalid Playwright suite name: ${suite}`);
  const override = env.OPENCRAFT_PLAYWRIGHT_OUTPUT_DIR?.trim();
  if (override && !isAbsolute(override)) {
    throw new Error("OPENCRAFT_PLAYWRIGHT_OUTPUT_DIR must be an absolute path");
  }
  const runId = playwrightRunId(env);
  const runRoot = join(
    override ? resolve(override) : join(repositoryRoot, ".local", "playwright"),
    suite,
    "runs",
    runId,
  );
  return { runId, runRoot, results: join(runRoot, "results"), report: join(runRoot, "report") };
}

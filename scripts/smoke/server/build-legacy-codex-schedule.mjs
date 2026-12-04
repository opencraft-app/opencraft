// Build the affected managed Linux Headless release with a synthetic deployment
// identity adapter. The gateway, app-server, scheduler and storage use the
// pinned checkout's release entry points.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const revision = "e2bec5d4c1ecee7c4d35725655e8716511a907b1";
const [checkoutArg, outputArg] = process.argv.slice(2);
assert.ok(
  checkoutArg && outputArg && process.argv.length === 4,
  "Usage: node scripts/smoke/server/build-legacy-codex-schedule.mjs BASELINE_CHECKOUT OUTPUT_DIRECTORY",
);
const checkout = resolve(checkoutArg);
const output = resolve(outputArg);
const git = (...args) => execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), revision);
assert.equal(git("status", "--porcelain", "--untracked-files=no"), "", "The baseline source must be clean");

const load = (relative) => import(pathToFileURL(join(checkout, relative)).href);
const { buildHeadlessWeb } = await load("scripts/packaging/headless-web-build.mjs");
const { packageWebServer } = await load("scripts/packaging/package-web-server.mjs");
const { productVersion } = await load("scripts/release/product-version.mjs");
const entryDirectory = await mkdtemp(join(checkout, "scripts/server-deployment/.schedule-fixture-"));
try {
  const entry = join(entryDirectory, "gateway.mjs");
  await writeFile(
    entry,
    `
import { runHeadlessGateway } from "../headless-gateway-application.mjs";
import { startHeadlessServer } from "../../../apps/headless-server/src/headless-application.mjs";

await runHeadlessGateway({
  startServer: options => startHeadlessServer(options, {
    // The built-in OIDC provider verifies the Human and owns the session.
    // Older Codex schedules also used a deployment-supplied sender login name.
    createIdentity: async ({ resolveIdentity }) => ({
      providers: [],
      service: {
        admissionStatus: request => resolveIdentity(request) ? 204 : 401,
        connectionContext(request) {
          const principal = resolveIdentity(request);
          return principal?.provider === "oidc" ? {
            sender: { kind: "employee", loginName: principal.subject },
            validUntil: principal.expiresAt,
          } : null;
        },
        handle: () => false,
      },
      close() {},
    }),
  }),
});
`,
  );
  await buildHeadlessWeb({ env: { OPENCRAFT_SOURCE_REVISION: revision } });
  const result = await packageWebServer({
    version: productVersion(checkout),
    output,
    execution: true,
    executionProfile: "headless",
    completeRuntime: true,
    dryRun: true,
    headlessGatewayEntry: entry,
  });
  console.log(result.packageRoot);
} finally {
  await rm(entryDirectory, { recursive: true, force: true });
}

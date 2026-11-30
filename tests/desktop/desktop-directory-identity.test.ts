import assert from "node:assert/strict";
import { access, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  nodeDesktopDirectoryFileSystem,
  prepareDesktopDirectories,
  resolveDesktopDirectoryPlan,
} from "../../apps/desktop/src/desktop-directories.ts";
import { desktopPreviewProduct, desktopProduct } from "../../apps/desktop/src/product-identity.ts";
import { daemonLaunchSpec } from "../../apps/desktop/src/daemon-client.ts";

const appDataDirectory = "/Users/test/Library/Application Support";
const homeDirectory = "/Users/test";
const legacyProduct = {
  ...desktopProduct,
  legacyProfileDirectoryNames: ["Legacy Workbench"],
  legacyDaemonName: "legacy-daemon",
};
const legacyPreviewProduct = {
  ...desktopPreviewProduct,
  legacyProfileDirectoryNames: ["Legacy Workbench Preview"],
  legacyDaemonName: "legacy-daemon",
};

test("production and Preview resolve stable product-free directory identities", () => {
  const production = resolveDesktopDirectoryPlan({
    appDataDirectory,
    homeDirectory,
    product: legacyProduct,
  });
  assert.equal(production.userDataDirectory, `${appDataDirectory}/OpenCraft`);
  assert.equal(production.legacyUserDataDirectory, `${appDataDirectory}/Legacy Workbench`);
  assert.equal(production.runtimeDirectory, `${appDataDirectory}/OpenCraft/runtime`);
  assert.equal(production.dshDataDirectory, `${appDataDirectory}/OpenCraft/dsh`);
  assert.equal(production.codexDataDirectory, `${appDataDirectory}/OpenCraft/codex`);
  assert.equal(production.daemonEndpoint, `${appDataDirectory}/OpenCraft/opencraft-daemon.sock`);
  assert.equal(production.daemonTokenPath, `${appDataDirectory}/OpenCraft/opencraft-daemon.token`);
  assert.equal(production.productHomeDirectory, `${homeDirectory}/.opencraft`);
  assert.equal(production.migrationAllowed, true);

  const preview = resolveDesktopDirectoryPlan({
    appDataDirectory,
    homeDirectory,
    product: legacyPreviewProduct,
  });
  assert.equal(preview.userDataDirectory, `${appDataDirectory}/OpenCraft Preview`);
  assert.equal(preview.legacyUserDataDirectory, `${appDataDirectory}/Legacy Workbench Preview`);
  assert.notEqual(preview.runtimeDirectory, production.runtimeDirectory);
});

test("explicit profile and product-home overrides stay authoritative and skip migration", () => {
  const plan = resolveDesktopDirectoryPlan({
    appDataDirectory,
    homeDirectory,
    product: legacyProduct,
    requestedUserDataDirectory: "/tmp/opencraft-test-profile",
    requestedProductHomeDirectory: "/tmp/opencraft-product-home",
  });
  assert.equal(plan.userDataDirectory, "/tmp/opencraft-test-profile");
  assert.equal(plan.legacyUserDataDirectory, null);
  assert.equal(plan.productHomeDirectory, "/tmp/opencraft-product-home");
  assert.equal(plan.migrationAllowed, false);

  const longProfile = `/var/folders/fq/706fv_6x1mg9bds7n27srsgw0000gn/T/opencraft-live-rehearsal-ppZh89/profile-switch`;
  const longPlan = resolveDesktopDirectoryPlan({
    appDataDirectory,
    homeDirectory,
    product: legacyProduct,
    requestedUserDataDirectory: longProfile,
    platform: "darwin",
  });
  assert.ok(
    Buffer.byteLength(longPlan.daemonEndpoint, "utf8") <= 100,
    `Expected Unix socket path <= 100 bytes, got ${longPlan.daemonEndpoint}`,
  );
});

test("legacy production state migrates atomically and retains a rollback link", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencraft-directory-migration-"));
  try {
    const plan = resolveDesktopDirectoryPlan({
      appDataDirectory: root,
      homeDirectory: root,
      product: legacyProduct,
      platform: "darwin",
    });
    assert.ok(plan.legacyUserDataDirectory);
    await mkdir(plan.legacyUserDataDirectory, { recursive: true });
    await writeFile(join(plan.legacyUserDataDirectory, "opencraft-ui.sqlite"), "durable");
    await writeFile(join(plan.legacyUserDataDirectory, "legacy-daemon.token"), "legacy-token");
    await writeFile(join(plan.legacyUserDataDirectory, "legacy-daemon.sock"), "stale-socket");

    const prepared = await prepareDesktopDirectories(plan, {
      legacyDaemonIsActive: async () => false,
    });

    assert.equal(prepared.status, "migrated");
    assert.equal(await readFile(join(plan.userDataDirectory, "opencraft-ui.sqlite"), "utf8"), "durable");
    assert.equal(await readFile(plan.daemonTokenPath, "utf8"), "legacy-token");
    await assert.rejects(access(join(plan.userDataDirectory, "legacy-daemon.sock")));
    assert.equal((await lstat(plan.legacyUserDataDirectory)).isSymbolicLink(), true);
    assert.equal(await realpath(plan.legacyUserDataDirectory), await realpath(plan.userDataDirectory));
    assert.equal((await lstat(plan.runtimeDirectory)).isDirectory(), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an active legacy daemon keeps the launch on the intact legacy profile", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencraft-directory-active-"));
  try {
    const plan = resolveDesktopDirectoryPlan({
      appDataDirectory: root,
      homeDirectory: root,
      product: legacyProduct,
      platform: "darwin",
    });
    assert.ok(plan.legacyUserDataDirectory);
    await mkdir(plan.legacyUserDataDirectory, { recursive: true });
    await writeFile(join(plan.legacyUserDataDirectory, "kept"), "yes");
    const prepared = await prepareDesktopDirectories(plan, { legacyDaemonIsActive: async () => true });
    assert.equal(prepared.status, "legacy-active");
    assert.equal(prepared.paths.userDataDirectory, plan.legacyUserDataDirectory);
    assert.equal(await readFile(join(plan.legacyUserDataDirectory, "kept"), "utf8"), "yes");
    await assert.rejects(access(plan.userDataDirectory));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a failed post-rename migration rolls back and launches from the legacy profile", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencraft-directory-rollback-"));
  try {
    const plan = resolveDesktopDirectoryPlan({
      appDataDirectory: root,
      homeDirectory: root,
      product: legacyProduct,
      platform: "darwin",
    });
    assert.ok(plan.legacyUserDataDirectory);
    await mkdir(plan.legacyUserDataDirectory, { recursive: true });
    await writeFile(join(plan.legacyUserDataDirectory, "legacy-daemon.token"), "legacy-token");
    const prepared = await prepareDesktopDirectories(plan, {
      legacyDaemonIsActive: async () => false,
      fileSystem: {
        ...nodeDesktopDirectoryFileSystem,
        async rename(source, destination) {
          if (source.endsWith("legacy-daemon.token")) throw new Error("injected token migration failure");
          await nodeDesktopDirectoryFileSystem.rename(source, destination);
        },
      },
    });
    assert.equal(prepared.status, "legacy-fallback");
    assert.equal(prepared.paths.userDataDirectory, plan.legacyUserDataDirectory);
    assert.equal(await readFile(join(plan.legacyUserDataDirectory, "legacy-daemon.token"), "utf8"), "legacy-token");
    await assert.rejects(access(plan.userDataDirectory));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("daemon launch consumes resolver-owned endpoint, token and runtime cwd", () => {
  const spec = daemonLaunchSpec(
    {
      endpoint: "/state/OpenCraft/opencraft-daemon.sock",
      tokenPath: "/state/OpenCraft/opencraft-daemon.token",
      runtimeDirectory: "/state/OpenCraft/runtime",
      daemonEntry: "/app/runtime/opencraft-daemon.cjs",
      dshExecutable: "/app/runtime/dsh/bin.js",
      dshCapabilityPlugin: "/app/runtime/dsh/plugin.mjs",
      dataDirectory: "/state/OpenCraft/dsh",
      modelStorageDirectory: "/Users/test/.opencraft",
      skillsDirectory: "/Users/test/.opencraft/skills",
      codexExecutable: "/Users/test/.local/bin/codex",
      codexDataDirectory: "/state/OpenCraft/codex",
      nativeCodexHomeDirectory: "/Users/example/.codex",
      executable: "/Applications/OpenCraft.app/Contents/MacOS/OpenCraft",
    },
    "secret",
  );
  assert.equal(spec.options.cwd, "/state/OpenCraft/runtime");
  assert.equal(spec.options.env.OPENCRAFT_DAEMON_AUTH_TOKEN, "secret");
  assert.deepEqual(spec.args.slice(0, 4), [
    "/app/runtime/opencraft-daemon.cjs",
    "--endpoint",
    "/state/OpenCraft/opencraft-daemon.sock",
    "--runtime-directory",
  ]);
  assert.ok(spec.args.includes("/state/OpenCraft/runtime"));
  assert.ok(spec.args.includes("/Users/test/.local/bin/codex"));
  assert.ok(spec.args.includes("/state/OpenCraft/codex"));
  assert.ok(spec.args.includes("/Users/example/.codex"));
  assert.equal(spec.args.includes("--machine-name"), false);
  const named = daemonLaunchSpec(
    {
      endpoint: "/srv/state/daemon.sock",
      tokenPath: "/srv/state/daemon.token",
      runtimeDirectory: "/srv/runtime",
      daemonEntry: "/srv/runtime/opencraft-daemon.cjs",
      dshExecutable: "/srv/runtime/dsh/bin.js",
      dataDirectory: "/srv/state/data",
      codexExecutable: "/usr/local/bin/codex",
      codexDataDirectory: "/srv/state/codex",
      nativeCodexHomeDirectory: "/srv/home/.codex",
      executable: "/usr/bin/node",
      machineName: "我的服务器",
    },
    "secret",
  );
  assert.deepEqual(named.args.slice(-2), ["--machine-name", "我的服务器"]);
});

test("the desktop asks for local Codex Host overlays only together with a Core endpoint", () => {
  const base = {
    endpoint: "/state/daemon.sock",
    tokenPath: "/state/daemon.token",
    runtimeDirectory: "/state/runtime",
    daemonEntry: "/app/daemon.cjs",
    dshExecutable: "/app/dsh",
    dshCapabilityPlugin: "/app/plugin.mjs",
    dataDirectory: "/state/dsh",
    codexExecutable: "/app/codex",
    codexDataDirectory: "/state/codex",
    nativeCodexHomeDirectory: "/home/.codex",
    executable: "/app/OpenCraft",
  } as Parameters<typeof daemonLaunchSpec>[0];
  const args = (options: Partial<Parameters<typeof daemonLaunchSpec>[0]>) =>
    daemonLaunchSpec({ ...base, ...options }, "token").args;
  const withCore = args({ codexCoreEndpoint: "/state/core.sock", codexCoreHostOverlays: true });
  assert.ok(withCore.includes("--codex-core-host-overlays"));
  assert.equal(withCore[withCore.indexOf("--codex-core-endpoint") + 1], "/state/core.sock");
  assert.ok(
    !args({ codexCoreEndpoint: "/state/core.sock" }).includes("--codex-core-host-overlays"),
    "pass-through stays the default",
  );
  assert.ok(!args({ codexCoreHostOverlays: true }).includes("--codex-core-host-overlays"), "no overlays without Core");
});

test("the desktop asks the daemon for its Codex bridge stack only without an explicit Core", () => {
  const base = {
    endpoint: "/state/daemon.sock",
    tokenPath: "/state/daemon.token",
    runtimeDirectory: "/state/runtime",
    daemonEntry: "/app/daemon.cjs",
    dshExecutable: "/app/dsh",
    dataDirectory: "/state/dsh",
    codexExecutable: "/app/codex",
    codexDataDirectory: "/state/codex",
    nativeCodexHomeDirectory: "/home/.codex",
    executable: "/app/OpenCraft",
  } as Parameters<typeof daemonLaunchSpec>[0];
  const args = (options: Partial<Parameters<typeof daemonLaunchSpec>[0]>) =>
    daemonLaunchSpec({ ...base, ...options }, "token").args;
  const stack = args({ codexBridgeStack: "/app/runtime/codex-bridge" });
  assert.equal(stack[stack.indexOf("--codex-bridge-stack") + 1], "/app/runtime/codex-bridge");
  assert.ok(!args({}).includes("--codex-bridge-stack"), "off by default");
  assert.ok(
    !args({ codexBridgeStack: "/app/runtime/codex-bridge", codexCoreEndpoint: "/state/core.sock" }).includes(
      "--codex-bridge-stack",
    ),
  );
});

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { PersonalMachines } from "../../apps/local-agent-host/src/personal-machines";
import {
  DaemonCloudHubMachineService,
  clampParamsToPermissionCeiling,
  parseCloudHubPairingInput,
} from "../../apps/opencraft-daemon/src/cloud-hub-machine";
import { createDesktopLocaleRuntime } from "../../apps/desktop/src/desktop-locale";
import { buildDesktopTrayTemplate } from "../../apps/desktop/src/desktop-tray-model";
import {
  canDisplayHostThreadCatalog,
  canReadHostThreadCatalog,
} from "../../apps/workbench-web/src/runtime/host-thread-catalog";
import type { HostConnectionProfile } from "@opencraft/workbench-runtime";

const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");

const desktopIdentity = {
  machineId: "22222222-2222-4222-8222-222222222222",
  name: "Jindong's MacBook Pro",
  platform: "macos" as const,
};

async function waitUntil(predicate: () => boolean, timeoutMs = 6_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Condition did not settle before timeout");
}

async function createMockAgentHost(onRequest: (method: string, params: unknown) => unknown) {
  const server = createServer();
  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws) => {
    ws.on("message", (raw) => {
      const frame = JSON.parse(String(raw)) as { id?: unknown; method: string; params?: unknown };
      const result = onRequest(frame.method, frame.params);
      if (frame.id !== undefined) {
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: frame.id, result }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    websocketUrl: `ws://127.0.0.1:${port}/rpc`,
    async close() {
      for (const client of wss.clients) client.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function createCloudHubFixture(t: test.TestContext, hubLabel: string) {
  const root = await mkdtemp(join(tmpdir(), `cloud-hub-${hubLabel}-`));
  const archive = join(root, "source.tgz");
  const installer = join(root, "install.sh");
  const updater = join(root, "update.mjs");
  await writeFile(archive, "archive");
  await writeFile(installer, "#!/bin/bash\n");
  await writeFile(updater, "export const ok = true;\n");

  const enrollmentOrigin = `https://${hubLabel}.cloudhub.example`;
  const ownerToken = randomBytes(24).toString("base64url");
  const personalMachines = new PersonalMachines({
    directory: root,
    ownerActorId: `human://${hubLabel}/alice`,
    ownerToken,
    archive,
    digest: sha256Hex("archive"),
    installer,
    updater,
    enrollmentOrigin,
  });
  await personalMachines.ready();

  const server = createServer((req, res) => {
    void personalMachines.http(req, res).then((handled) => {
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
  });
  server.on("upgrade", (req, socket, head) => {
    if (!personalMachines.upgrade(req, socket, head)) socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const localOrigin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  t.after(async () => {
    await personalMachines.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  });

  return { root, personalMachines, enrollmentOrigin, localOrigin, ownerToken };
}

test("parseCloudHubPairingInput extracts origin and key from install commands, bootstrap JSON, and bare tokens", () => {
  const key = "A".repeat(43);
  const fromCurl = parseCloudHubPairingInput(
    `bash -o pipefail -c 'curl -fsS https://hub.opencraft.app/__opencraft_machines/install.sh | bash -s -- ${key}'`,
    undefined,
    false,
  );
  assert.deepEqual(fromCurl, {
    kind: "pairing-key",
    origin: "https://hub.opencraft.app",
    pairingKey: key,
  });

  const bootstrapJson = JSON.stringify({
    schemaVersion: 1,
    origin: "https://team.opencraft.app",
    hubId: "hub-team-1",
    id: "11111111-1111-4111-8111-111111111111",
    secret: key,
  });
  const fromBootstrap = parseCloudHubPairingInput(
    `OPENCRAFT_MACHINE_BOOTSTRAP='${bootstrapJson}' bash -c 'curl ...'`,
    undefined,
    false,
  );
  assert.equal(fromBootstrap.kind, "bootstrap");
  assert.equal(fromBootstrap.bootstrap.origin, "https://team.opencraft.app");
  assert.equal(fromBootstrap.bootstrap.hubId, "hub-team-1");
});

test("CloudHubMachineConnector enrolls over PersonalMachines, enforces directory allowlist, symlink fence, permission ceiling, and per-Hub isolation", async (t) => {
  const hubA = await createCloudHubFixture(t, "team-a");
  const hubB = await createCloudHubFixture(t, "team-b");

  const daemonRoot = await mkdtemp(join(tmpdir(), "desktop-daemon-hub-test-"));
  const workspaceBase = join(daemonRoot, "OpenCraft", "hubs");
  const authorizedProject = join(daemonRoot, "projects", "authorized-repo");
  const secretOutsideDir = join(daemonRoot, "private-secrets");
  await mkdir(authorizedProject, { recursive: true });
  await mkdir(secretOutsideDir, { recursive: true });
  await writeFile(join(secretOutsideDir, "secret.txt"), "top-secret");
  // Symlink inside authorizedProject pointing outside to secretOutsideDir (CHR-04 symlink escape check!)
  await symlink(secretOutsideDir, join(authorizedProject, "escape-symlink"));

  t.after(async () => {
    await rm(daemonRoot, { recursive: true, force: true });
  });

  const actualFetch = globalThis.fetch;
  const customFetch: typeof fetch = (input, init) => {
    const url = String(input)
      .replace(hubA.enrollmentOrigin, hubA.localOrigin)
      .replace(hubB.enrollmentOrigin, hubB.localOrigin);
    return actualFetch(url, init);
  };
  // Also mock global fetch briefly for PersonalMachines.command({ action: 'create' }) self-probe.
  t.mock.method(globalThis, "fetch", customFetch);

  const observedCallsByHub = new Map<
    string,
    Array<{ method: string; params: unknown; dataDir: string; workspaceDir: string }>
  >();
  const service = new DaemonCloudHubMachineService({
    dataDirectory: daemonRoot,
    runtimeDirectory: daemonRoot,
    dshExecutable: "/bin/echo",
    machineIdentity: desktopIdentity,
    workspaceBaseDirectory: workspaceBase,
    allowLoopbackInsecure: true,
    fetchImpl: customFetch,
    startHost: async ({ hubId, dataDirectory, projectlessWorkspaceDirectory, machineIdentity }) => {
      return await createMockAgentHost((method, params) => {
        const list = observedCallsByHub.get(hubId) ?? [];
        list.push({ method, params, dataDir: dataDirectory, workspaceDir: projectlessWorkspaceDirectory });
        observedCallsByHub.set(hubId, list);
        if (method === "runtime/machine/read") {
          return { machine: machineIdentity, agent: "OpenCraft" };
        }
        return { ok: true, hubId, params };
      });
    },
  });
  t.after(() => service.close());

  // 1. Issue enrollment commands on both Cloud Hubs and enroll this Desktop!
  const createdA = await hubA.personalMachines.command({ action: "create" });
  const createdB = await hubB.personalMachines.command({ action: "create" });
  assert.ok(createdA.command && createdB.command);

  const rewriteCommandOrigin = (cmd: string, fromOrigin: string, toOrigin: string) =>
    cmd.replaceAll(fromOrigin, toOrigin);

  const entryA = await service.enroll({
    pairingInput: rewriteCommandOrigin(createdA.command!, hubA.enrollmentOrigin, hubA.localOrigin),
    allowedRoots: [authorizedProject],
    permissionCeiling: "accept-edits",
  });
  const entryB = await service.enroll({
    pairingInput: rewriteCommandOrigin(createdB.command!, hubB.enrollmentOrigin, hubB.localOrigin),
    allowedRoots: [],
    permissionCeiling: "read-only",
  });

  await waitUntil(() => hubA.personalMachines.directory().machines[0]?.connected === true);
  await waitUntil(() => hubB.personalMachines.directory().machines[0]?.connected === true);
  assert.equal(service.statusSummary().hubMachinesConnectedCount, 2);

  // Verify credentials are stored with 0600 permissions and omitted from public list()
  const storeStat = await stat(join(daemonRoot, "cloud-hub-machines.json"));
  assert.equal(storeStat.mode & 0o777, 0o600);
  const publicJson = JSON.stringify(service.list());
  assert.equal(publicJson.includes("credential"), false);
  assert.notEqual(entryA.isolatedWorkspaceRoot, entryB.isolatedWorkspaceRoot, "CHR-05: per-Hub isolated workspaces");

  // 2. Open an authenticated Cloud Hub RPC client to Hub A's personal machine tunnel
  const connectHubRpc = async (hub: typeof hubA, machineRowId: string) => {
    const ws = new WebSocket(`${hub.localOrigin.replace("http", "ws")}/__opencraft_machines/${machineRowId}/rpc`, {
      headers: { authorization: `Bearer ${hub.ownerToken}` },
    });
    await once(ws, "open");
    let seq = 0;
    const rpc = (method: string, params: unknown = {}) =>
      new Promise<{ result?: any; error?: { code: number; message: string } }>((resolve) => {
        const id = ++seq;
        const onMsg = (raw: WebSocket.RawData) => {
          const parsed = JSON.parse(String(raw));
          if (parsed.id === id) {
            ws.off("message", onMsg);
            resolve(parsed);
          }
        };
        ws.on("message", onMsg);
        ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
      });
    return { ws, rpc };
  };

  const clientA = await connectHubRpc(hubA, entryA.id);
  t.after(() => clientA.ws.close());

  const machineInfo = await clientA.rpc("runtime/machine/read");
  assert.deepEqual(machineInfo.result, { machine: desktopIdentity, agent: "OpenCraft" });

  // 3. CHR-04: Authorized folder succeeds AND full-access request is clamped to 'accept-edits' ceiling!
  const allowedCall = await clientA.rpc("thread/start", {
    cwd: join(authorizedProject, "subdir"),
    approvalPolicy: "never",
    sandbox: "danger-full-access",
    permissionMode: "full-access",
  });
  assert.equal(allowedCall.error, undefined);
  assert.equal(allowedCall.result.params.approvalPolicy, "on-request");
  assert.equal(allowedCall.result.params.sandbox, "workspace-write");
  assert.equal(allowedCall.result.params.permissionMode, "accept-edits");

  // 4. CHR-04: Unauthorized path & symlink escape are both rejected before reaching the engine!
  const outsideCall = await clientA.rpc("thread/start", { cwd: secretOutsideDir });
  assert.equal(outsideCall.error?.code, -32003);

  const symlinkEscapeCall = await clientA.rpc("thread/start", {
    cwd: join(authorizedProject, "escape-symlink"),
  });
  assert.equal(symlinkEscapeCall.error?.code, -32003, "Symlink escaping authorized folder must be rejected");

  // 5. Blocked recursive management methods are rejected with -32601!
  const recursiveEnroll = await clientA.rpc("opencraft/personal-machines", { action: "list" });
  assert.equal(recursiveEnroll.error?.code, -32601);

  // 6. Hub B has 'read-only' ceiling: blocks terminal spawn and isolates storage from Hub A (CHR-05 & CHR-06)
  const clientB = await connectHubRpc(hubB, entryB.id);
  t.after(() => clientB.ws.close());

  const blockedSpawn = await clientB.rpc("process/spawn", { command: "/bin/sh" });
  assert.equal(blockedSpawn.error?.code, -32003);

  const readCallB = await clientB.rpc("thread/list", {});
  assert.equal(readCallB.error, undefined);
  const callsA = observedCallsByHub.get(entryA.hubId)!;
  const callsB = observedCallsByHub.get(entryB.hubId)!;
  assert.notEqual(callsA[0]!.dataDir, callsB[0]!.dataDir, "CHR-06: separate Host databases per Cloud Hub");

  // 7. Pausing Hub A disconnects live tunnel immediately
  await service.updatePolicy({ id: entryA.id, enabled: false });
  await waitUntil(() => hubA.personalMachines.directory().machines[0]?.connected === false);
  assert.equal(service.statusSummary().hubMachinesConnectedCount, 1);
});

test("CHR-07 & CHR-08: unified catalog reads online personal machines, retains offline rows for graying, and projects Cloud Hub compute in Tray", async () => {
  const baseProfile: HostConnectionProfile = {
    hostId: "personal:11111111-1111-4111-8111-111111111111",
    displayName: "Jindong's MacBook Pro",
    providerId: "opencraft.websocket",
    providerConfig: { url: "wss://cloud.opencraft.app/__opencraft_machines/11111111-1111-4111-8111-111111111111/rpc" },
    providerConfigVersion: 1,
    hostKind: "remote-control",
    enabled: true,
    autoConnect: false,
    includeInSidebar: true,
    credentialRef: null,
    transportEndpoint: null,
    executionLocation: "Jindong's MacBook Pro",
    workspaceBrowseRoots: [],
    revision: 1,
    machineIdentity: desktopIdentity,
    machinePresence: "online",
    agent: "OpenCraft",
  };

  // Online personal machine is admitted to read catalog automatically even with autoConnect: false
  assert.equal(canReadHostThreadCatalog(baseProfile, undefined, null), true);
  assert.equal(canDisplayHostThreadCatalog(baseProfile, null), true);

  // Offline personal machine stops reading (so interactionAvailable becomes false -> grayed out)
  // while keeping cached rows displayable in the unified sidebar!
  const offlineProfile: HostConnectionProfile = { ...baseProfile, machinePresence: "offline" };
  assert.equal(canReadHostThreadCatalog(offlineProfile, "ready", null), false);
  assert.equal(canDisplayHostThreadCatalog(offlineProfile, null), true);

  // clampParamsToPermissionCeiling unit check for read-only
  const clamped = clampParamsToPermissionCeiling(
    "turn/start",
    { approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" } },
    "read-only",
  ) as Record<string, unknown>;
  assert.equal(clamped.approvalPolicy, "on-request");
  assert.deepEqual(clamped.sandboxPolicy, { type: "readOnly" });

  // Tray projection for active Cloud Hub compute
  const locale = createDesktopLocaleRuntime();
  await locale.update({ localeOverride: "zh-CN", localeSource: "EXPLICIT", systemLocale: "zh-CN" });
  const menu = buildDesktopTrayTemplate({ open() {}, quit() {} }, locale, {
    relay: { status: "disabled", activeWatchers: 0, sleepProtectionMode: "ac", sleepBlockerActive: true },
    cloudHubMachines: { activeCount: 1, connectedCount: 1 },
  });
  assert.ok(menu.some((item) => item.label === "● 云端空间算力接入：已连接 1 个"));
  locale.dispose();
});

test("opencraft://enroll-hub deep link keeps enrollment secret in fragment and validates origin", async () => {
  const { formatHubEnrollUrl, parseHubEnrollUrl } = await import("@opencraft/relay-protocol");
  const cmd = "curl -fsSL https://hub.example.com/__opencraft_machines/install.sh | sh -s -- --token secret-tok-123";
  const encoded = formatHubEnrollUrl({ origin: "https://hub.example.com", command: cmd });
  assert.ok(encoded.startsWith("opencraft://enroll-hub?origin=https%3A%2F%2Fhub.example.com#command="));
  assert.equal(new URL(encoded).searchParams.get("command"), null, "secret command must stay in hash fragment");
  const parsed = parseHubEnrollUrl(encoded);
  assert.deepEqual(parsed, {
    origin: "https://hub.example.com",
    command: cmd,
  });
  assert.equal(parseHubEnrollUrl("https://hub.example.com/enroll-hub#command=abc"), null);
  assert.equal(parseHubEnrollUrl("opencraft://enroll-hub?origin=ftp://bad.example#command=abc"), null);
});

test("Cloud Relay error classification and View-Only share host detection", async () => {
  const { classifyCloudRelayErrorCode, isReadOnlyRelayHostProfile } =
    await import("../../apps/workbench-web/src/runtime/cloud-relay-client.js");

  assert.equal(classifyCloudRelayErrorCode(new Error("invalid_pairing_code")), "invalid_or_expired_code");
  assert.equal(classifyCloudRelayErrorCode(new Error("Share link could not be claimed (404)")), "share_expired");
  assert.equal(classifyCloudRelayErrorCode(new Error("Failed to fetch")), "network");
  assert.equal(classifyCloudRelayErrorCode(new Error("Too many requests"), 429), "rate_limited");

  assert.equal(
    isReadOnlyRelayHostProfile({
      providerId: "opencraft.cloud-relay",
      providerConfig: { allowExecution: false },
    }),
    true,
  );
  assert.equal(
    isReadOnlyRelayHostProfile({
      providerId: "opencraft.cloud-relay",
      providerConfig: { allowExecution: true },
    }),
    false,
  );
  assert.equal(isReadOnlyRelayHostProfile({ providerId: "opencraft.websocket", providerConfig: {} }), false);
});

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AccountPoolStore, CodexAccountPoolProxy, CodexCoreControlClient } from "@opencraft/account-pool-host";
import { parseReleaseSmokeModelScope, ReleaseSmokeModelRoutes } from "@opencraft/account-pool-host/release-smoke-model";
import { startCodexCore } from "../../apps/codex-core/src/main.js";

const actorId = "human://fixture/canary";
const spaceId = "space-canary";
const endpoint = "http://127.0.0.1:19001/v1";
const scopeInput = { endpoint, spaces: [{ spaceId, actorIds: [actorId], creationCwd: "/workspace/release-smoke" }] };

test("a release smoke scope admits exact Actor-space pairs and literal loopback only", () => {
  const scope = parseReleaseSmokeModelScope(scopeInput);
  assert.equal(scope.allows(actorId, spaceId), true);
  assert.equal(scope.allows(actorId, "other-space"), false);
  assert.equal(scope.allows("human://fixture/observer", spaceId), false);
  assert.equal(scope.creationSpace("human://fixture/observer", "/workspace/release-smoke"), undefined);
  assert.equal(scope.creationSpace(actorId, "/workspace/ordinary"), undefined);
  assert.equal(scope.creationSpace(actorId, "/workspace/release-smoke"), spaceId);
  for (const endpoint of [
    "https://model.example/v1",
    "http://192.168.1.2:19001/v1",
    "http://localhost:19001/v1",
    "http://127.0.0.1:19001/v1?other=1",
  ]) {
    assert.throws(() => parseReleaseSmokeModelScope({ ...scopeInput, endpoint }), /Invalid release smoke model/);
  }
});

test("Codex forwards only the privately admitted native turn to the loopback fixture", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "release-smoke-routes-"));
  const store = new AccountPoolStore({
    databasePath: join(root, "pool.sqlite"),
    secretsDirectory: join(root, "secrets"),
  });
  t.after(async () => {
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  store.addAccount(
    {
      id: "ordinary",
      provider: "codex",
      label: "Ordinary",
      upstreamAccountId: "test-account",
      priority: 1,
      enabled: true,
    },
    { accessToken: "ordinary-key", refreshToken: null, expiresAt: null },
  );
  const hostToken = store.issueHostToken("native-host");
  let now = 100;
  const routes = new ReleaseSmokeModelRoutes(parseReleaseSmokeModelScope(scopeInput), "fixture-key", () => now);
  const observed: string[] = [];
  const proxy = (releaseSmokeModel?: ReleaseSmokeModelRoutes) =>
    new CodexAccountPoolProxy({
      store,
      releaseSmokeModel,
      upstreamBaseUrl: "https://upstream.example/backend-api/codex",
      fetch: async (url, init) => {
        const requestUrl = new URL(String(url));
        const headers = new Headers(init?.headers);
        if (requestUrl.origin === new URL(endpoint).origin) {
          assert.equal(requestUrl.href, endpoint + "/responses");
          assert.equal(headers.get("authorization"), "Bearer fixture-key");
          assert.equal(headers.get("chatgpt-account-id"), null);
          assert.equal(headers.get("x-opencraft-account-pool-token"), null);
          assert.equal(init?.redirect, "error");
          assert.equal(JSON.parse(String(init?.body)).model, "smoke-v1");
          observed.push("fixture");
        } else {
          assert.equal(requestUrl.href, "https://upstream.example/backend-api/codex/responses");
          assert.equal(headers.get("authorization"), "Bearer ordinary-key");
          assert.equal(JSON.parse(Buffer.from(init?.body as Uint8Array).toString()).model, "ordinary-model");
          observed.push("ordinary");
        }
        return new Response('data: {"type":"response.completed"}\n\n', {
          headers: { "content-type": "text/event-stream" },
        });
      },
    });
  async function ask(instance: CodexAccountPoolProxy, threadId: string, authenticate = true) {
    const response = await instance.handle(
      new Request("http://127.0.0.1/v1/responses", {
        method: "POST",
        headers: { "thread-id": threadId, ...(authenticate ? { "x-opencraft-account-pool-token": hostToken } : {}) },
        body: JSON.stringify({ model: "ordinary-model", input: "test", stream: true }),
      }),
    );
    await response.text();
    return response.status;
  }

  const enabled = proxy(routes),
    disabled = proxy();
  const authorization = { actorId, spaceId, nativeThreadId: "canary", inputId: "first", expiresAt: 200 };
  assert.equal(routes.admit({ ...authorization, actorId: "human://fixture/observer" }), false);
  assert.equal(routes.admit({ ...authorization, spaceId: "other-space" }), false);
  assert.equal(await ask(enabled, "canary"), 200);
  assert.equal(routes.admit(authorization), "created");
  assert.equal(routes.admit(authorization), "already-active");
  assert.equal(await ask(disabled, "canary"), 200, "off retains the original upstream");
  assert.equal(await ask(enabled, "other-thread"), 200, "another Actor's thread retains the original upstream");
  assert.equal(await ask(enabled, "canary", false), 401);
  assert.equal(await ask(enabled, "canary"), 200);
  now = 201;
  assert.equal(await ask(enabled, "canary"), 403, "expired fixture admission never falls back upstream");
  routes.retire("canary", "first");
  assert.equal(await ask(enabled, "canary"), 200);
  assert.deepEqual(observed, ["ordinary", "ordinary", "ordinary", "fixture", "ordinary"]);
});

test("only the opt-in private account control can admit a release smoke turn", async () => {
  const root = await mkdtemp(join(tmpdir(), "release-smoke-control-"));
  const endpoint = join(root, "account.sock");
  const authToken = "control-fixture-token-".repeat(2);
  const reservation = createServer().listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const proxyPort = (reservation.address() as AddressInfo).port;
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  const options = {
    accountsOnly: true,
    endpoint,
    authToken,
    proxyPort,
    executable: process.execPath,
    runtimeDirectory: root,
    dataDirectory: root,
    nativeCodexHomeDirectory: join(root, "unused-native"),
  };
  const controller = new CodexCoreControlClient(endpoint, authToken);
  const untrusted = new CodexCoreControlClient(endpoint, "different-token");
  const admission = {
    nativeThreadId: "native-session",
    inputId: "admitted-input",
    actorId,
    spaceId,
    expiresAt: Date.now() + 60_000,
  };
  let core;
  try {
    core = await startCodexCore(options);
    await assert.rejects(controller.admitReleaseSmokeModel(admission), /Unknown operation/);
    await core.close();
    core = await startCodexCore({
      ...options,
      releaseSmokeModel: new ReleaseSmokeModelRoutes(parseReleaseSmokeModelScope(scopeInput), "fixture-test-key"),
    });
    await assert.rejects(untrusted.admitReleaseSmokeModel(admission), /authentication failed/);
    await assert.rejects(
      controller.admitReleaseSmokeModel({ ...admission, spaceId: "ordinary-space" }),
      /scope denied/,
    );
    assert.equal(await controller.admitReleaseSmokeModel(admission), true);
    assert.equal(await controller.admitReleaseSmokeModel(admission), false);
    await controller.retireReleaseSmokeModel(admission.nativeThreadId, admission.inputId);
  } finally {
    await core?.close();
    await rm(root, { recursive: true, force: true });
  }
});

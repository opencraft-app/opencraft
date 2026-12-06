import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import WebSocket from "ws";
import { WebSocketTransport, type AppServerWebSocket } from "@opencraft/appserver-transport-websocket";
import { CollaborationClient } from "@opencraft/appserver-client/collaboration";
import { fileStateDocumentStore } from "@opencraft/document-storage/state-file";
import { fileSecretStore } from "@opencraft/secret-storage/file";
import { SERVER_SPACES_METHOD } from "@opencraft/appserver-protocol/server-spaces";
import { RemoteSessionCapabilities } from "@opencraft/session-capabilities/remote";
import { startHeadlessServer } from "../../apps/headless-server/src/headless-server.mjs";
import { readDaemonMachineIdentity } from "../../apps/opencraft-daemon/src/machine-identity.js";
import { startLocalAgentHost } from "../../apps/local-agent-host/src/main.js";
import {
  ModelConfigurationRepository,
  ModelCredentialRepository,
} from "../../apps/local-agent-host/src/model-config/repository.js";

const executable = resolve("runtime/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js");

test(
  "Gateway admits a managed CLI first turn and a retained DSH continuation to the private model route",
  {
    skip: !existsSync(executable),
    timeout: 50_000,
  },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "gateway-managed-smoke-"));
    const webRoot = join(root, "web"),
      dataDirectory = join(root, "state"),
      cwd = join(root, "canary-cwd");
    await mkdir(webRoot);
    await mkdir(cwd);
    await writeFile(join(webRoot, "index.html"), "<title>Gateway fixture</title>");
    await writeFile(
      join(webRoot, "version.json"),
      JSON.stringify({ schemaVersion: 1, buildId: "test", headlessServer: true, headlessHostId: "opencraft-server" }),
    );
    const admissions = new Map<string, { actorId: string; spaceId: string; inputId: string }>();
    const routed: Array<{ actorId: string; spaceId: string; inputId: string; messages: string }> = [];
    const requests: string[] = [];
    const body = async (stream: AsyncIterable<Buffer>) => {
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      return JSON.parse(Buffer.concat(chunks).toString());
    };
    const privateCore = createServer(async (req, res) => {
      if (req.url !== "/release-smoke-model") {
        res.writeHead(404).end();
        return;
      }
      assert.equal(req.headers.authorization, "Bearer test-core-token");
      const value = await body(req);
      res.setHeader("content-type", "application/json");
      if (value.action === "admit") {
        admissions.set(value.admission.nativeThreadId, value.admission);
        res.end('{"created":true}');
      } else {
        admissions.delete(value.nativeThreadId);
        res.end("{}");
      }
    });
    const model = createServer(async (req, res) => {
      const payload = await body(req);
      const messages = JSON.stringify(payload.messages);
      requests.push(messages);
      const key = req.headers["x-opencraft-release-smoke-route"];
      const admission = typeof key === "string" ? admissions.get("managed:dsh:" + key) : undefined;
      if (admission) routed.push({ ...admission, messages });
      const chunk = { id: "fixture", object: "chat.completion.chunk", model: "fixture", created: 1 };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(
        `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: { role: "assistant", content: admission ? "fixture reply" : "ordinary reply" }, finish_reason: null }] })}\n\n` +
          `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    let app: Awaited<ReturnType<typeof startHeadlessServer>> | undefined, cli: CollaborationClient | undefined;
    t.after(async () => {
      cli?.close();
      await app?.close();
      for (const server of [privateCore, model])
        await new Promise<void>((done) => {
          server.closeAllConnections();
          server.close(() => done());
        });
      await rm(root, { force: true, recursive: true });
    });
    const socketPath = join(root, "core.sock");
    privateCore.listen(socketPath);
    model.listen(0, "127.0.0.1");
    await Promise.all([once(privateCore, "listening"), once(model, "listening")]);
    const address = model.address();
    assert.ok(address && typeof address !== "string");
    const proxyOrigin = "http://127.0.0.1:" + address.port;
    const modelDirectory = join(dataDirectory, "models");
    await new ModelCredentialRepository(fileSecretStore(modelDirectory)).set("FIXTURE_KEY", "synthetic");
    await new ModelConfigurationRepository(fileStateDocumentStore(modelDirectory)).initialize({
      schemaVersion: 1,
      revision: 0,
      defaultModel: null,
      providers: [
        {
          id: "fixture-provider",
          name: "Fixture",
          protocol: "openai-completions",
          enabled: true,
          credentialRef: "FIXTURE_KEY",
          baseUrl: proxyOrigin + "/providers/fixture-provider/v1",
          models: [{ id: "fixture", enabled: true, reasoningEfforts: false, contextWindow: 2048, maxTokens: 256 }],
        },
      ],
    });
    const machine = await readDaemonMachineIdentity(dataDirectory);
    const serverId = `server:${machine.machineId}:dsh`;
    const principal = {
      provider: "fixture",
      subject: "operator",
      displayName: "Operator",
      expiresAt: Date.now() + 90_000,
    };
    const headers = { "x-test-identity": "verified" };
    const open = async (scoped: boolean) => {
      app = await startHeadlessServer(
        {
          root,
          webRoot,
          dataDirectory,
          runtimeDirectory: root,
          port: 0,
          engines: ["dsh"],
          accessMemberProviders: ["fixture"],
          ...(scoped
            ? {
                codexCoreEndpoint: socketPath,
                codexCoreAuthToken: "test-core-token",
                codexAgentBridge: { url: "http://127.0.0.1:1/", token: "unused-local-codex-fixture" },
              }
            : {}),
          startAgentHost: (options) =>
            startLocalAgentHost({
              ...options,
              dshExecutable: executable,
              dshCapabilityPlugin: resolve("apps/local-agent-host/src/dsh-capability-plugin.mjs"),
              executionContext: "legacy",
              ...(scoped ? { releaseSmokeModel: { dataDirectory, serverId, proxyOrigin } } : {}),
            }),
        },
        {
          createIdentity: async ({ membership }) => {
            membership.set(principal, "admin", true, "fixture");
            return {
              providers: [
                { authenticate: (req) => (req.headers["x-test-identity"] === "verified" ? principal : null) },
              ],
              close() {},
            };
          },
        },
      );
      const url = app.url;
      cli = new CollaborationClient(
        new WebSocketTransport({
          url: url.replace("http:", "ws:") + "/appserver",
          createSocket: (uri) =>
            new WebSocket(uri, { headers: { ...headers, origin: url } }) as unknown as AppServerWebSocket,
        }),
      );
      await cli.connect();
      return cli;
    };
    const initial = await open(false);
    const actor = (await (await fetch(app!.url + "/__opencraft_actors/me", { headers })).json()).actor;
    const { spaceId } = (await initial.connection.request(SERVER_SPACES_METHOD, {
      action: "create",
      name: "Isolated release smoke",
    })) as { spaceId: string };
    initial.close();
    await app!.close();
    app = undefined;
    const scopeFile = join(root, "scope.json");
    await writeFile(
      scopeFile,
      JSON.stringify({ endpoint: proxyOrigin + "/v1", spaces: [{ spaceId, actorIds: [actor.id], creationCwd: cwd }] }),
      { mode: 0o600 },
    );
    process.env.OPENCRAFT_RELEASE_SMOKE_MODEL_SCOPE_FILE = scopeFile;
    t.after(() => {
      delete process.env.OPENCRAFT_RELEASE_SMOKE_MODEL_SCOPE_FILE;
    });
    const client = await open(true);
    const target = {
      serverId,
      model: "dsh-model:fixture-provider:fixture",
      initialPermissionMode: "read-only" as const,
    };
    const first = await client.create(
      { ...target, cwd },
      "scoped first " + "prior canary history ".repeat(375),
      "scoped-first",
    );
    assert.equal(first.firstMessageState, "submitted");
    assert.ok(first.ref);
    const readReplies = async (ref: NonNullable<typeof first.ref>, reply: string, count: number) => {
      let last: unknown;
      for (let n = 0; n < 85; n++) {
        try {
          const entries = [];
          let cursor: string | undefined;
          do {
            const { history } = await client.read(ref, cursor);
            entries.push(...history.entries);
            cursor = history.nextCursor ?? undefined;
          } while (cursor);
          last = entries.map((row) => row.text);
          if (entries.filter((row) => row.role === "assistant" && !row.partial && row.text === reply).length === count)
            return entries.map((row) => row.text);
        } catch (error) {
          if ((error as { data?: { code?: string } }).data?.code !== "history_changed") throw error;
        }
        await setTimeout(50);
      }
      assert.fail(
        "Missing durable reply: " +
          reply +
          " " +
          JSON.stringify({
            last,
            requests: requests.length,
            routed: routed.length,
            thread: await client.metadata(ref),
            spaces: await client.connection.request(SERVER_SPACES_METHOD, { action: "list" }),
          }),
      );
    };
    await readReplies(first.ref, "fixture reply", 1);
    await client.send(first.ref, "scoped continuation", "scoped-continue", { mode: "queue" });
    const history = await readReplies(first.ref, "fixture reply", 2);
    assert.ok(
      history.some((text) => text.includes("scoped first")) &&
        history.some((text) => text.includes("scoped continuation")),
    );
    assert.deepEqual(
      routed.map((row) => [row.actorId, row.spaceId]),
      [
        [actor.id, spaceId],
        [actor.id, spaceId],
      ],
    );
    assert.ok(routed[0]!.messages.includes("scoped first") && routed[1]!.messages.includes("scoped continuation"));
    assert.notEqual(routed[0]!.inputId, routed[1]!.inputId);
    assert.equal(requests.length, 2, "retained canary history never invokes auxiliary ordinary inference");
    const wrongOwner = new RemoteSessionCapabilities(dataDirectory, `server:${machine.machineId}:pi`);
    const correctOwner = new RemoteSessionCapabilities(dataDirectory, serverId);
    await assert.rejects(
      wrongOwner.prepareReleaseSmokeModel(first.ref.threadId, routed[0]!.inputId),
      /admission unavailable/i,
    );
    await assert.rejects(
      correctOwner.prepareReleaseSmokeModel(first.ref.threadId, "unadmitted-input"),
      /admission unavailable/i,
    );
    assert.equal(admissions.size, 0);
    assert.equal(requests.length, 2);
    const ordinary = await client.create({ ...target, cwd: root }, "ordinary first", "ordinary-first");
    assert.ok(ordinary.ref);
    await readReplies(ordinary.ref, "ordinary reply", 1);
    assert.equal(routed.length, 2);
    assert.ok(requests.length > routed.length);
  },
);

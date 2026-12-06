import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";
import { startLocalAgentHost } from "../../apps/local-agent-host/src/main.js";
import {
  ModelConfigurationRepository,
  ModelCredentialRepository,
} from "../../apps/local-agent-host/src/model-config/repository.js";
import { fileStateDocumentStore } from "@opencraft/document-storage/state-file";
import { fileKeyMaterial, fileSecretStore } from "@opencraft/secret-storage/file";
import { SessionCapabilities } from "@opencraft/session-capabilities";
import { SessionCapabilityMcp, capabilitySigningKey } from "@opencraft/session-capabilities/mcp";

const executable = resolve("runtime/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js");

test(
  "owned DSH marks the first native model request and an old retained thread, but not an ordinary turn",
  {
    skip: !existsSync(executable),
    timeout: 50_000,
  },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "dsh-release-smoke-"));
    let host: Awaited<ReturnType<typeof startLocalAgentHost>> | undefined;
    let socket: WebSocket | undefined;
    const byKey = new Map<string, string>();
    const requests: { inputId?: string; text: string }[] = [];
    const model = createServer(async (req, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const key = req.headers["x-opencraft-release-smoke-route"];
      const inputId = typeof key === "string" ? byKey.get(key) : undefined;
      requests.push({ inputId, text: JSON.stringify(body.messages) });
      const base = { id: "dsh-route-fixture", object: "chat.completion.chunk", model: "fixture", created: 1 };
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "fixture reply" }, finish_reason: null }] })}\n\n` +
          `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    model.listen(0, "127.0.0.1");
    await once(model, "listening");
    const address = model.address();
    assert.ok(address && typeof address !== "string");
    const proxyOrigin = `http://127.0.0.1:${address.port}`;
    const modelDirectory = join(directory, "models");
    const repository = new ModelConfigurationRepository(fileStateDocumentStore(modelDirectory));
    await new ModelCredentialRepository(fileSecretStore(modelDirectory)).set("FIXTURE_KEY", "synthetic");
    await repository.initialize({
      schemaVersion: 1,
      revision: 0,
      providers: [
        {
          id: "fixture-provider",
          name: "Fixture",
          protocol: "openai-completions",
          baseUrl: proxyOrigin + "/providers/fixture-provider/v1",
          credentialRef: "FIXTURE_KEY",
          enabled: true,
          models: [{ id: "fixture", enabled: true, reasoningEfforts: false }],
        },
      ],
      defaultModel: null,
    });
    const serverId = "server:test-fixture:dsh";
    const mcp = new SessionCapabilityMcp(
      new SessionCapabilities(),
      await capabilitySigningKey(fileKeyMaterial(directory)),
      undefined,
      {
        descriptorPath: join(directory, "session-capabilities.json"),
        releaseSmokeModel: async (session, action, key) => {
          assert.equal(session.serverId, serverId);
          if (action === "retire") {
            byKey.delete(key);
            return false;
          }
          byKey.set(key, session.execution!.inputId!);
          return true;
        },
      },
    );
    await mcp.listen();
    t.after(async () => {
      socket?.terminate();
      await host?.close();
      await mcp.close();
      await new Promise<void>((accept) => {
        model.closeAllConnections();
        model.close(() => accept());
      });
      await rm(directory, { recursive: true, force: true });
    });
    const notifications: any[] = [];
    let id = 0;
    const call = (method: string, params: object) =>
      new Promise<any>((accept, reject) => {
        const request = ++id;
        const connection = socket!;
        const receive = (raw: WebSocket.RawData) => {
          const frame = JSON.parse(String(raw));
          if (frame.id !== request) return;
          clearTimeout(timer);
          connection.off("message", receive);
          frame.error ? reject(Error(frame.error.message)) : accept(frame.result);
        };
        const timer = setTimeout(() => {
          connection.off("message", receive);
          reject(Error(method + " timed out"));
        }, 15_000);
        connection.on("message", receive);
        connection.send(JSON.stringify({ id: request, method, params }));
      });
    const open = async () => {
      host = await startLocalAgentHost({
        dataDirectory: join(directory, "agent"),
        modelStorageDirectory: modelDirectory,
        dshExecutable: executable,
        executionContext: "legacy",
        releaseSmokeModel: { dataDirectory: directory, serverId, proxyOrigin },
      });
      socket = new WebSocket(host.websocketUrl);
      socket.on("message", (raw) => {
        const frame = JSON.parse(String(raw));
        if (frame.method) notifications.push(frame);
      });
      await once(socket, "open");
      await call("initialize", { clientInfo: { name: "native-dsh-test", version: "1" }, capabilities: {} });
    };
    await open();
    const { thread } = await call("thread/start", { cwd: directory, model: "dsh-model:fixture-provider:fixture" });
    const threadId = thread.id;
    const run = async (inputId: string, scoped: boolean) => {
      const result = await call("turn/start", {
        threadId,
        clientUserMessageId: inputId,
        ...(scoped ? { __opencraftReleaseSmokeInput: true } : {}),
        input: [{ type: "text", text: inputId }],
      });
      const end = Date.now() + 10_000;
      while (Date.now() < end) {
        const found = notifications.find(
          (frame) => frame.method === "turn/completed" && frame.params.turn.id === result.turn.id,
        );
        if (found) {
          assert.equal(found.params.turn.status, "completed");
          return;
        }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
      }
      assert.fail("Native DSH turn did not complete");
    };
    await run("first-fixture-input", true);
    socket!.terminate();
    await host!.close();
    await open();
    await call("thread/resume", { threadId });
    await run("retained-fixture-input", true);
    await run("out-of-scope-input", false);
    assert.equal(requests.length, 3);
    assert.deepEqual(
      requests.map((item) => item.inputId),
      ["first-fixture-input", "retained-fixture-input", undefined],
    );
    assert.ok(requests[1]!.text.includes("first-fixture-input"));
    assert.ok(requests[1]!.text.includes("retained-fixture-input"));
    assert.equal(byKey.size, 0);
  },
);

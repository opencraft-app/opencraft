import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { CodexOwnerConnection } from "../../apps/agent-bridge-host/src/codex-owner.js";
import { CodexBridgeError } from "../../apps/agent-bridge-host/src/codex.js";

// Opt in with the deployment's pinned native executable; no login or model service is needed.
const executable = process.env.OPENCRAFT_CODEX_NATIVE_TEST_BIN;
for (const concurrentPin of [false, true])
  test(
    `native empty allocation diagnostics and first-Turn environment refresh (concurrent pin=${concurrentPin})`,
    { skip: !executable, timeout: 30_000 },
    async (t) => {
      const root = await mkdtemp(join(tmpdir(), "codex-native-first-turn-"));
      await writeFile(
        join(root, "config.toml"),
        '\nmodel_provider = "fixture"\n[model_providers.fixture]\nname = "fixture"\nbase_url = "http://127.0.0.1:1"\nwire_api = "responses"\nrequires_openai_auth = false\n',
      );
      const native = spawn(executable!, ["app-server", "-c", "thread_unload_delay_secs=0"], {
        env: { ...process.env, CODEX_HOME: root },
        stdio: ["pipe", "pipe", "ignore"],
      });
      const exited = once(native, "exit");
      const owner = new CodexOwnerConnection(
        "/unused",
        "unused",
        () => {},
        () => {},
        () => {},
      );
      const lines = createInterface({ input: native.stdout });
      const calls: { method: string; params: any }[] = [];
      lines.on("line", (line) => {
        const frame = JSON.parse(line);
        if (frame.error) t.diagnostic(JSON.stringify(frame.error));
        (owner as any).receive(frame);
      });
      let pin: string | undefined;
      (owner as any).write = (frame: any) => {
        calls.push(frame);
        if (pin && frame.method === "thread/section/move" && frame.params.sectionId === "opencraft:materialize-only") {
          const sectionId = pin;
          pin = undefined;
          void owner
            .request("thread/section/move", { threadId: frame.params.threadId, sectionId })
            .then(() => native.stdin.write(JSON.stringify(frame) + "\n"));
          return;
        }
        native.stdin.write(JSON.stringify(frame) + "\n");
      };
      t.after(async () => {
        owner.close();
        native.kill();
        await exited;
        lines.close();
        await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      });
      await owner.request("initialize", {
        clientInfo: { name: "opencraft-native-regression", version: "1" },
        capabilities: { experimentalApi: true },
      });
      native.stdin.write('{"method":"initialized"}\n');
      const created: any = await owner.request("thread/start", {
        cwd: root,
        model: "fixture",
        historyMode: "paginated",
        approvalPolicy: "never",
        sandbox: "read-only",
        config: {
          "shell_environment_policy.set": { ORIGINAL: "kept" },
          model_provider: "fixture",
          "model_providers.fixture": {
            name: "fixture",
            base_url: "http://127.0.0.1:1",
            wire_api: "responses",
            requires_openai_auth: false,
          },
        },
      });
      const { id, path } = created.thread;
      await assert.rejects(stat(path), { code: "ENOENT" });
      const section: any = concurrentPin
        ? await owner.request("threadSection/create", { name: "Concurrent pin" })
        : null;
      pin = section?.section.id;
      await assert.rejects(
        owner.request("thread/turns/list", { threadId: id, limit: 1, itemsView: "notLoaded" }),
        (error: unknown) => error instanceof CodexBridgeError && error.nativeReason === "unmaterialized",
      );
      await assert.rejects(stat(path), { code: "ENOENT" });
      const environment = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "fixture" };
      await owner.configureExecution(id, environment, Date.now() + 20_000);
      assert.ok((await stat(path)).size > 0);
      assert.ok(calls.some((call) => call.method === "thread/section/move"));
      assert.ok(!calls.some((call) => call.method === "thread/section/move" && call.params.sectionId === null));
      const metadata: any = await owner.request("thread/read", { threadId: id, includeTurns: false });
      assert.equal(metadata.thread.section?.id ?? null, section?.section.id ?? null);
      assert.ok(!calls.some((call) => call.method === "thread/read" && call.params.includeTurns));
      const applied = calls.find((call) => call.method === "thread/resume" && call.params.config);
      assert.deepEqual(applied?.params.config["shell_environment_policy.set"], environment);
      assert.equal(applied?.params.sandbox, "read-only");
      assert.equal(applied?.params.approvalPolicy, "never");
      const started: any = await owner.request("turn/start", {
        threadId: id,
        input: [{ type: "text", text: "hello" }],
      });
      assert.equal(typeof started.turn.id, "string");
      const headers: any = await owner.request("thread/turns/list", { threadId: id, limit: 1, itemsView: "notLoaded" });
      assert.ok(Array.isArray(headers.data));
      // Exercise Native's older full-read diagnostic only as a compatibility control.
      // The production refresh above has already proved it issues no full read.
      const control: any = await owner.request("thread/start", {
        cwd: root,
        model: "fixture",
        historyMode: "paginated",
        config: {},
      });
      await assert.rejects(
        owner.request("thread/read", { threadId: control.thread.id, includeTurns: true }),
        (error: unknown) => error instanceof CodexBridgeError && error.nativeReason === "turns-unavailable",
      );
      assert.ok((await stat(control.thread.path)).size > 0);
    },
  );

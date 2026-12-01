/** The Docker Gateway reaches Brain and Hands owners only as `workspace://default/
 * endpoints/<name>` through the static-docker provider: real workspace agents with
 * their link servers in this process, no container and no Docker socket. */
import assert from "node:assert/strict";
import test from "node:test";
import { createServer as createHttpServer } from "node:http";
import { createConnection, createServer } from "node:net";
import { once } from "node:events";
import { access, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import WebSocket, { WebSocketServer } from "ws";
import { CodexCoreReadIsolation } from "@opencraft/account-pool-host/codex-core-read-isolation";
import { startOrchestrationCallbackRelay } from "../../apps/codex-core/src/orchestration-callback-lane.ts";
import {
  createAgentIncarnation,
  createWorkspaceAgentSupervisor,
  prepareAgentRunDirectory,
} from "../../scripts/container-deployment/workspace-agent-supervisor.mjs";
import { serveAgentLink } from "../../scripts/container-deployment/workspace-agent-application.mjs";
import { openGatewayWorkspace } from "../../scripts/container-deployment/gateway-workspace.mjs";
import { readEngineHostIdentity } from "../../apps/headless-server/src/server-deployment/engine-host-client.mjs";

const budget = { cpuMillis: 4000, memoryBytes: 8 * 1024 ** 3, tasks: 4096 };
const listen = async (server, path) => {
  server.listen(path);
  await once(server, "listening");
  return server;
};
const echo = (path) =>
  listen(
    createServer({ allowHalfOpen: true }, (socket) => {
      socket.on("data", (data) => socket.write(data));
      socket.on("end", () => socket.end());
      socket.on("error", () => {});
    }),
    path,
  );
const until = async (condition, ms = 10_000) => {
  const deadline = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > deadline) throw Error("condition not reached");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

/** One fake workspace container: an agent whose owners are published endpoints, plus its static-docker link. */
async function container(root, service, owners) {
  const run = join(root, `${service}-run`),
    link = join(root, "links", service);
  await mkdir(link, { recursive: true, mode: 0o700 });
  await prepareAgentRunDirectory(run);
  const agent = createWorkspaceAgentSupervisor({
    runDirectory: run,
    incarnation: await createAgentIncarnation(),
    roles: [service],
    log: () => {},
  });
  await agent.serveControl();
  const servers = [];
  for (const [name, make, describe] of owners(run)) {
    const path = join(run, `${name}.sock`);
    servers.push(await make(path));
    await agent.publishEndpoint(name, path, describe);
  }
  agent.markReady();
  await serveAgentLink(
    agent,
    { agentLinkDirectory: link, agentEndpointDirectory: join(run, "endpoints") },
    {},
    { limits: async () => budget },
  );
  return {
    incarnation: agent.incarnation.id,
    endpoints: join(run, "endpoints"),
    endpointsReplaced: () => agent.endpointsReplaced(),
    async stop() {
      await agent.stop(0);
      await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
    },
  };
}

test(
  "the Gateway reaches Brain/Hands owners only as workspace endpoints, re-attaches after its restart and rebinds a new incarnation",
  { timeout: 120_000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "oc-gw-"));
    const data = join(root, "data");
    await mkdir(data, { mode: 0o700 });
    t.after(() => rm(root, { recursive: true, force: true }));
    const controlToken = randomBytes(32).toString("hex"),
      terminalToken = randomBytes(32).toString("hex"),
      piToken = randomBytes(16).toString("hex");
    let activeIssuer = "old-issuer";
    const brainOwners = (run) => [
      [
        "codex-control",
        (path) =>
          listen(
            createHttpServer((request, response) => {
              if (request.headers.authorization !== `Bearer ${controlToken}`) {
                response.writeHead(401).end("{}");
                return;
              }
              response.end(
                JSON.stringify({
                  protocolVersion: 1,
                  pid: 41,
                  codexPid: 42,
                  nativeSocket: join(run, "codex-native.sock"),
                }),
              );
            }),
            path,
          ),
        () => ({ token: controlToken, environmentIssuer: activeIssuer }),
      ],
      ["codex-native", echo],
      [
        "pi",
        (path) =>
          listen(
            createHttpServer((request, response) => {
              if (request.url !== "/health" || request.headers.authorization !== `Bearer ${piToken}`) {
                response.writeHead(403).end();
                return;
              }
              response.end(
                JSON.stringify({
                  ok: true,
                  protocolVersion: 1,
                  pid: 43,
                  machineId: "machine",
                  engines: ["dsh", "pi"],
                  defaultEngine: "pi",
                }),
              );
            }),
            path,
          ),
        () => ({
          schemaVersion: 1,
          pid: 43,
          machineId: "machine",
          dataDirectory: data,
          engines: ["dsh", "pi"],
          defaultEngine: "pi",
          websocketUrl: `ws+unix://${join(run, "pi.sock")}:/rpc?token=${piToken}`,
          token: piToken,
        }),
      ],
    ];
    const handsOwners = () => [
      ["terminal", echo, () => ({ token: terminalToken })],
      ["files", echo, () => ({ token: terminalToken })],
      ["browser", echo],
    ];
    const brain = await container(root, "brain", brainOwners);
    let hands = await container(root, "hands", handsOwners);
    t.after(() => Promise.allSettled([brain.stop(), hands.stop()]));
    const events = [];
    const open = () =>
      openGatewayWorkspace({
        dataDirectory: data,
        env: { OPENCRAFT_WORKSPACE_LINK_ROOT: join(root, "links") },
        endpointDirectories: { brain: brain.endpoints, hands: hands.endpoints },
        log: (event) => events.push(event),
      });
    const changes = () =>
      events
        .splice(0)
        .filter((event) => event.type === "workspace-placement")
        .map((event) => `${event.environment} ${event.change}`)
        .sort();
    const roundTrip = async (path, text) => {
      const socket = createConnection({ path, allowHalfOpen: true });
      await once(socket, "connect");
      let received = "";
      socket.on("data", (data) => {
        received += data;
      });
      socket.write(text);
      await until(() => received === text);
      socket.destroy();
    };

    let workspace = await open();
    t.after(() => workspace.close().catch(() => {}));
    await roundTrip(workspace.sockets.terminal, "terminal bytes");
    await roundTrip(workspace.sockets["codex-native"], "native bytes");
    await roundTrip(workspace.sockets.browser, "browser bytes");
    assert.equal((await workspace.codexHealth()).codexPid, 42);
    await assert.rejects(workspace.awaitEnvironmentPin("new-issuer", { timeoutMs: 15, pollMs: 5 }), /did not activate/);
    const nextPin = workspace.awaitEnvironmentPin("new-issuer", { timeoutMs: 1000, pollMs: 5 });
    activeIssuer = "new-issuer";
    brain.endpointsReplaced();
    await nextPin;
    // The engine descriptor's in-environment socket is replaced by the Gateway's private listener.
    assert.match(
      (await workspace.piDescriptor()).websocketUrl,
      new RegExp(`^ws\\+unix://${workspace.sockets.pi}:/rpc\\?token=`),
    );
    assert.deepEqual(await readEngineHostIdentity(workspace.piDescriptor), { pid: 43 });
    assert.equal((await readFile(workspace.tokenFiles.terminal, "utf8")).trim(), terminalToken);
    assert.deepEqual(changes(), ["static-docker://brain created", "static-docker://hands created"]);
    const placement = JSON.parse(await readFile(join(data, "workspaces", "default", "host", "placement.json"), "utf8"));
    assert.deepEqual(placement["static-docker://hands"], {
      receipt: { backend: "static-docker", instanceId: hands.incarnation },
      agentIncarnation: hands.incarnation,
    });
    await workspace.close();
    assert.deepEqual(changes(), ["static-docker://brain released", "static-docker://hands released"]);

    // A Gateway restart re-attaches the same incarnations by receipt; nothing restarts in the containers.
    workspace = await open();
    await roundTrip(workspace.sockets.terminal, "after Gateway restart");
    await workspace.observe();
    assert.deepEqual(changes(), ["static-docker://brain attached", "static-docker://hands attached"]);

    // Hands restarts (new incarnation): its receipt no longer attaches; the binding is
    // recreated and the change is reported. Brain is untouched.
    await hands.stop();
    hands = await container(root, "hands", handsOwners);
    await workspace.observe();
    assert.deepEqual(changes(), [
      "static-docker://hands attach-failed",
      "static-docker://hands created",
      "static-docker://hands released",
    ]);
    assert.equal(
      JSON.parse(await readFile(join(data, "workspaces", "default", "host", "placement.json"), "utf8"))[
        "static-docker://hands"
      ].agentIncarnation,
      hands.incarnation,
    );
    await roundTrip(workspace.sockets.terminal, "new Hands incarnation");
    await workspace.close();

    // The shared run directory is never consulted for Brain/Hands owners: it does not exist.
    await assert.rejects(access(join(data, "run")), { code: "ENOENT" });
  },
);

test(
  "isolated Codex history crosses the Brain and Gateway relays without interrupting control",
  {
    timeout: 60_000,
  },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "oc-gw-history-"));
    const data = join(root, "data");
    const ownerPath = join(root, "native-internal.sock");
    const token = randomBytes(32).toString("hex");
    const mib = 1024 * 1024;
    let brain, hands, workspace, reader, control;
    const native = createHttpServer();
    const upstream = new WebSocketServer({ server: native });
    t.after(async () => {
      reader?.close();
      control?.terminate();
      await workspace?.close();
      await Promise.all([brain?.stop(), hands?.stop()]);
      for (const socket of upstream.clients) socket.terminate();
      upstream.close();
      await new Promise((resolve) => native.close(resolve));
      await rm(root, { recursive: true, force: true });
    });
    await mkdir(data);
    await listen(native, ownerPath);

    let releaseRead;
    const held = new Promise((resolve) => {
      releaseRead = resolve;
    });
    const slowSockets = new Set();
    let overflowNativeRequests = 0;
    let atLimitTextBytes;
    let historyReached;
    const started = new Promise((resolve) => {
      historyReached = resolve;
    });
    upstream.on("connection", (socket) => {
      socket.on("error", () => {});
      socket.on("message", async (raw) => {
        const { id, method, params } = JSON.parse(String(raw));
        if (id === undefined) return;
        if (params?.threadId === "overflow") overflowNativeRequests++;
        if (params?.threadId?.startsWith("slow-")) {
          slowSockets.add(socket);
          socket.once("close", () => slowSockets.delete(socket));
          return;
        }
        if (method === "thread/start") {
          socket.send(JSON.stringify({ id, result: { thread: { id: "private-thread" } } }));
          return;
        }
        if (params?.threadId === "alias") {
          socket.send('{"id":' + JSON.stringify(id) + ',"result":{"thread":{"\\u0069d":"private-thread"}}}');
          return;
        }
        if (params?.threadId === "delivery") {
          socket.send(JSON.stringify({ id, result: { text: "x".repeat(3 * mib) } }));
          return;
        }
        if (method === "thread/turns/list" && params.threadId === "large") {
          historyReached();
          await held;
          socket.send(JSON.stringify({ id, result: { data: [{ id: "old", text: "x".repeat(64 * mib) }] } }));
        } else if (method === "thread/turns/list" && ["at-limit", "oversize"].includes(params.threadId)) {
          const prefix = Buffer.from(JSON.stringify({ id }).slice(0, -1) + ',"result":{"number":1e+20,"text":"');
          const suffix = 'z"}}';
          const payloadBytes = (params.threadId === "at-limit" ? 100 : 112) * mib;
          const textBytes = payloadBytes - prefix.length - suffix.length;
          if (params.threadId === "at-limit") atLimitTextBytes = textBytes + 1;
          socket.send(prefix, { fin: false, binary: false });
          const chunk = Buffer.alloc(mib, "x");
          for (let left = textBytes; left > 0 && socket.readyState === WebSocket.OPEN; left -= mib) {
            await new Promise((resolve) =>
              socket.send(chunk.subarray(0, Math.min(left, mib)), { fin: false }, resolve),
            );
          }
          if (socket.readyState === WebSocket.OPEN) socket.send(suffix);
        } else {
          socket.send(JSON.stringify({ id, result: { method, threadId: params?.threadId } }));
        }
      });
    });
    brain = await container(root, "brain", () => [
      [
        "codex-native",
        async (path) => {
          const relay = await startOrchestrationCallbackRelay(path, ownerPath, { historyDeliveryTimeoutMs: 4000 });
          return {
            close: (done) => {
              void relay.close().then(done, done);
            },
          };
        },
      ],
      [
        "codex-control",
        (path) =>
          listen(
            createHttpServer((req, res) => {
              if (req.headers.authorization !== `Bearer ${token}`) {
                res.writeHead(401).end();
                return;
              }
              res.end(JSON.stringify({ protocolVersion: 1, pid: 41, codexPid: 42, nativeSocket: ownerPath }));
            }),
            path,
          ),
        () => ({ token }),
      ],
      ["pi", echo],
      ["dsh", echo],
    ]);
    hands = await container(root, "hands", () => [
      ["terminal", echo, () => ({ token })],
      ["files", echo, () => ({ token })],
      ["browser", echo],
    ]);
    workspace = await openGatewayWorkspace({
      dataDirectory: data,
      env: { OPENCRAFT_WORKSPACE_LINK_ROOT: join(root, "links") },
      endpointDirectories: { brain: brain.endpoints, hands: hands.endpoints },
      log: () => {},
    });
    const health = async () => ({
      ...(await workspace.codexHealth()),
      nativeSocket: workspace.codexRuntime.nativeSocket,
    });
    reader = new CodexCoreReadIsolation(health);
    control = new WebSocket(`ws+unix://${workspace.codexRuntime.nativeSocket}:/?opencraftLane=test-control`);
    await once(control, "open");
    const callControl = async (method, params) => {
      const response = once(control, "message");
      control.send(JSON.stringify({ id: method, method, params }));
      return JSON.parse(String((await response)[0]));
    };
    assert.equal((await callControl("initialize")).result.method, "initialize");
    const read = async (id) =>
      JSON.parse(
        await reader.read({
          id,
          method: "thread/turns/list",
          params: { threadId: id, limit: 1 },
        }),
      );
    const large = read("large");
    await started;
    try {
      assert.equal((await callControl("model/list")).id, "model/list");
      assert.equal((await workspace.codexHealth()).codexPid, 42);
      assert.equal((await read("peer")).result.threadId, "peer");
    } finally {
      releaseRead();
    }
    const page = await large;
    assert.equal(page.error?.code, undefined, JSON.stringify(page.error));
    assert.equal(page.id, "large");
    assert.equal(page.result.data[0].id, "old");
    assert.equal(page.result.data[0].text.length, 64 * mib);

    {
      const atLimit = await read("at-limit");
      assert.equal(atLimit.error?.code, undefined, JSON.stringify(atLimit.error));
      assert.equal(atLimit.result.number, 1e20);
      assert.equal(atLimit.result.text.length, atLimitTextBytes);
      assert.equal(atLimit.result.text.at(-1), "z");
    }

    const [oversize, peer] = await Promise.all([read("oversize"), read("other")]);
    assert.equal(oversize.id, "oversize");
    assert.equal(oversize.error?.code, -32072);
    assert.deepEqual(oversize.error.data, { code: "HISTORY_RESPONSE_TOO_LARGE", retryable: false });
    assert.equal(peer.result.threadId, "other");
    assert.equal((await callControl("model/list")).id, "model/list");
    assert.equal((await workspace.codexHealth()).codexPid, 42);
    assert.equal((await read("later")).result.threadId, "later");
    assert.equal(
      (
        await callControl("thread/start", {
          __opencraftOrchestrationOperation: "allocation",
          __opencraftDeferPublication: true,
        })
      ).result.thread.id,
      "private-thread",
    );
    assert.equal((await read("private-thread")).error.code, -32004);
    assert.equal((await read("alias")).error.code, -32004, "a response reference is checked before raw delivery");
    assert.equal(
      (await callControl("opencraft/orchestration/publish", { operationId: "allocation" })).result.published,
      true,
    );
    assert.equal((await read("alias")).result.thread.id, "private-thread");

    await t.test(
      "read disconnects and Host deadlines release all native sockets before the next admission",
      async () => {
        for (const trigger of ["disconnect", "deadline"]) {
          const departing = new CodexCoreReadIsolation(health, {
            maxPayload: 100 * mib,
            concurrency: 4,
            queue: 0,
            timeoutMs: trigger === "deadline" ? 2000 : 30_000,
          });
          try {
            const pending = Array.from({ length: 4 }, (_, i) =>
              departing.read({
                id: i,
                method: "thread/turns/list",
                params: { threadId: "slow-" + i },
              }),
            );
            await until(() => slowSockets.size === 4, 1500);
            if (trigger === "disconnect") {
              const start = performance.now();
              const overflow = await read("overflow");
              assert.equal(overflow.error?.code, -32073);
              assert.deepEqual(overflow.error.data, { code: "HISTORY_READ_UNAVAILABLE", retryable: true });
              assert(performance.now() - start < 1000, "a saturated Brain rejects the fifth read before a slot opens");
              assert.equal(slowSockets.size, 4);
              assert.equal(overflowNativeRequests, 0);
              departing.close();
            }
            for (const reply of await Promise.all(pending)) assert.equal(JSON.parse(reply).error.code, -32073);
            await until(() => slowSockets.size === 0, 1000);
            const start = performance.now();
            assert.equal((await read("fifth")).result.threadId, "fifth");
            assert(performance.now() - start < 1000, "a replacement read acquires released capacity promptly");
            assert.equal(overflowNativeRequests, 0, "rejected work is never forwarded when a slot opens");
          } finally {
            departing.close();
          }
        }
      },
    );

    await t.test(
      "the Gateway carries history fragments with stale and duplicate pongs while control stays responsive",
      async () => {
        const connect = async () => {
          const socket = new WebSocket(`ws+unix://${workspace.codexRuntime.nativeSocket}:/?opencraftHistory=1`, {
            autoPong: false,
            maxPayload: 100 * mib,
          });
          t.after(() => socket.terminate());
          await once(socket, "open");
          const initialized = once(socket, "message");
          socket.send(JSON.stringify({ id: "init", method: "initialize" }));
          assert.deepEqual(JSON.parse(String((await initialized)[0])), { id: "init", result: {} });
          return socket;
        };
        const request = {
          id: "opencraft-history-00000000000",
          method: "thread/turns/list",
          params: { threadId: "delivery" },
        };
        const socket = await connect();
        const first = once(socket, "ping");
        const frame = once(socket, "message");
        socket.send(JSON.stringify(request));
        const [marker] = await first;
        const start = performance.now();
        assert.equal((await callControl("model/list")).id, "model/list");
        assert.equal((await workspace.codexHealth()).codexPid, 42);
        assert(performance.now() - start < 1000, "control responds while a 1 MiB fragment waits for its pong");
        const acknowledge = (next) => {
          socket.pong(marker);
          socket.pong(next);
        };
        socket.on("ping", acknowledge);
        socket.pong(Buffer.alloc(8));
        socket.pong(marker);
        assert.equal(JSON.parse(String((await frame)[0])).result.text.length, 3 * mib);
        socket.terminate();

        const stalled = await connect();
        const ping = once(stalled, "ping");
        const closed = once(stalled, "close");
        stalled.send(JSON.stringify(request));
        await ping;
        // A missing pong closes only this socket at its delivery deadline.
        assert.equal((await closed)[0], 1006);
        assert.equal((await read("after-stall")).result.threadId, "after-stall");
        assert.equal((await callControl("model/list")).id, "model/list");
      },
    );
  },
);

test("the Gateway composition holds no shared-directory paths for Brain/Hands owners", async () => {
  // Guard: the Gateway entry and its workspace composition never name the 4b descriptors,
  // native sockets or Hands owner sockets; only AccountCore paths remain (§5).
  for (const file of ["gateway-application.mjs", "gateway-workspace.mjs"]) {
    const source = await readFile(new URL(`../../scripts/container-deployment/${file}`, import.meta.url), "utf8");
    for (const forbidden of [
      "paths.engineDescriptor",
      "paths.dshDescriptor",
      "paths.appServerEndpoint",
      "paths.appServerNativeSocket",
      "paths.terminalToken",
      "paths.fileSystemToken",
      "paths.terminalEndpoint",
      "paths.fileSystemEndpoint",
      "paths.terminalDirectory",
      "paths.runDirectory",
      "paths.handsExecution",
      "native.sock",
      "terminal.sock",
      "files.sock",
      "owner.sock",
      "engine-host.json",
      "dsh-host.json",
      "OPENCRAFT_BROWSER_OWNER_SOCKET",
      "coreHealth",
    ])
      assert.equal(source.includes(forbidden), false, `${file} names ${forbidden}`);
  }
});

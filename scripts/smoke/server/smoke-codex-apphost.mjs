import assert from "node:assert/strict";
import { dirname } from "node:path";

// The container distribution job runs this probe without installed npm dependencies.
export async function smokeCodexAppHost(origin, projectPath = null, { legacyScheduleProbeOnly = false } = {}) {
  const socket = new WebSocket(`${origin.replace(/^http/u, "ws")}/apphost`, { headers: { origin } });
  const frames = [];
  socket.addEventListener("message", event => frames.push(JSON.parse(event.data)));
  const waitFor = async (predicate, label) => {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const frame = frames.find(predicate);
      if (frame) return frame;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Codex ${label} timed out`);
  };
  try {
    await new Promise((resolvePromise, reject) => {
      socket.addEventListener("open", resolvePromise, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    socket.send(JSON.stringify({ type: "hello", protocolVersion: 2, rendererId: "headless-smoke" }));
    await waitFor(frame => frame.type === "ready", "AppHost hello");
    socket.send(JSON.stringify({ type: "host/connect", requestId: "codex-connect", hostId: "local-codex", leaseId: "smoke-lease" }));
    const connected = await waitFor(frame => frame.type === "response" && frame.requestId === "codex-connect", "Host connect");
    assert.equal(connected.ok, true, JSON.stringify(connected.error));
    const send = (requestId, id, method, params = {}) => {
      socket.send(JSON.stringify({
        type: "host/send", requestId, hostId: "local-codex", leaseId: "smoke-lease",
        generation: connected.result.generation,
        frame: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      }));
    };
    send("codex-initialize-send", "codex-initialize", "initialize", {
      clientInfo: { name: "opencraft-headless-smoke", version: "1" },
      capabilities: { experimentalApi: true },
    });
    const initialized = await waitFor(frame => frame.type === "host/frame" && JSON.parse(frame.frame).id === "codex-initialize", "initialize");
    const initializeResult = JSON.parse(initialized.frame);
    assert.ok(initializeResult.result, JSON.stringify(initializeResult.error));
    assert.equal(initializeResult.result.capabilities?.extensions?.["opencraft/conversation-schedules"], undefined);
    send("codex-legacy-schedules-send", "codex-legacy-schedules", "opencraft/schedules/list");
    const retired = await waitFor(frame => frame.type === "host/frame" && JSON.parse(frame.frame).id === "codex-legacy-schedules", "retired schedule RPC");
    assert.equal(JSON.parse(retired.frame).error?.code, -32601);
    if (legacyScheduleProbeOnly) return;
    assert.equal(initializeResult.result.opencraftQueueSteerVersion, undefined);
    assert.deepEqual(initializeResult.result.capabilities?.extensions?.["opencraft/thread-queue"], {
      version: 2, reorder: true, atomicSteer: true, unconfirmedSteerDiscard: true, unconfirmedDeliveryRetry: true, perItemPause: false,
    });
    const lifecycle = initializeResult.result.capabilities?.extensions?.["opencraft/thread-lifecycle"];
    assert.equal(lifecycle?.rename, true);
    assert.equal(lifecycle?.archive, true);
    send("codex-queue-list-send", "codex-queue-list", "thread/queue/list", {
      threadId: "00000000-0000-0000-0000-000000000000",
    });
    const queueListed = await waitFor(frame => frame.type === "host/frame" && JSON.parse(frame.frame).id === "codex-queue-list", "Host queue list");
    assert.deepEqual(JSON.parse(queueListed.frame).result, { data: [], nextCursor: null, steering: [] });
    send("codex-accounts-send", "codex-accounts", "opencraft/codex/accounts/list");
    const accounts = await waitFor(frame => frame.type === "host/frame" && JSON.parse(frame.frame).id === "codex-accounts", "account list");
    assert.ok(Array.isArray(JSON.parse(accounts.frame).result?.accounts));
    if (projectPath !== null) {
      send("codex-directory-send", "codex-directory", "fs/readDirectory", { path: dirname(projectPath) });
      const directory = await waitFor(frame => frame.type === "host/frame" && JSON.parse(frame.frame).id === "codex-directory", "directory browse");
      assert.ok(JSON.parse(directory.frame).result?.entries.some(entry => entry.fileName === "picker-project" && entry.isDirectory));
      send("codex-project-send", "codex-project", "project/create", {
        name: "picker-project",
        roots: [{ path: projectPath }],
        idempotencyKey: `headless-smoke:${projectPath}`,
      });
      const created = await waitFor(frame => frame.type === "host/frame" && JSON.parse(frame.frame).id === "codex-project", "project create");
      assert.ok(JSON.parse(created.frame).result?.project?.roots.some(root => root.path === projectPath),
        JSON.stringify(JSON.parse(created.frame).error));
    }
  } finally {
    socket.close();
  }
}

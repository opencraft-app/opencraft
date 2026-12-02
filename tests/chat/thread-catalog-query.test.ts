import assert from "node:assert/strict";
import test from "node:test";
import { changesThreadCatalog, mergeThreadCatalogPages, threadCatalogPhase, sidebarThreadCatalogQueryKey, managedCatalogDiscoveryPhase, catalogCachedAt, refreshThreadCatalogFirstPage } from "../../apps/workbench-web/src/runtime/thread-catalog-query.js";
import { MemoryTransport } from "@opencraft/appserver-transport-memory";
import { OPENCRAFT_THREAD_PINS_CAPABILITY, OPENCRAFT_THREAD_PINS_EXTENSION } from "@opencraft/appserver-protocol";
import { createAppServerWorkbenchRuntime } from "@opencraft/workbench-runtime";
import { QueryClient } from "@tanstack/react-query";
test("thread metadata changes and completed work invalidate catalog queries, not token deltas", () => {
  assert.equal(changesThreadCatalog("thread/name/updated"), true);
  assert.equal(changesThreadCatalog("thread/archived"), true);
  assert.equal(changesThreadCatalog("thread/unarchived"), true);
  assert.equal(changesThreadCatalog("turn/completed"), true);
  assert.equal(changesThreadCatalog("thread/status/changed"), true);
  assert.equal(changesThreadCatalog("thread/pins/updated"), true);
  assert.equal(changesThreadCatalog("item/agentMessage/delta"), false);
});

test("older pin backfill remains unique when later recent pages contain the same thread", () => {
  const pinned = { id: "old", pinned: true };
  assert.deepEqual(mergeThreadCatalogPages([
    { data: [pinned, { id: "recent", pinned: false }] },
    { data: [{ id: "old", pinned: false }, { id: "other", pinned: false }] },
  ]), [pinned, { id: "recent", pinned: false }, { id: "other", pinned: false }]);
});

test("connection discovery failure is observable even before there are any Host profiles", () => {
  assert.equal(managedCatalogDiscoveryPhase(null), null);
  assert.equal(managedCatalogDiscoveryPhase({ available: null, refreshing: true, error: null }), "loading");
  assert.equal(managedCatalogDiscoveryPhase({ available: null, refreshing: false, error: "failed" }), "error");
  assert.equal(managedCatalogDiscoveryPhase({ available: null, refreshing: true, error: "failed" }), "loading");
  assert.equal(managedCatalogDiscoveryPhase({ available: true, refreshing: false, error: "failed" }), "error");
  assert.equal(managedCatalogDiscoveryPhase({ available: true, refreshing: true, error: null }), null, "background status reads must be visually quiet");
  assert.equal(managedCatalogDiscoveryPhase({ available: true, refreshing: false, error: null }), null, "locked or empty success is not failure");
  assert.equal(managedCatalogDiscoveryPhase({ available: false, refreshing: false, error: null }), null, "a backend without SSH stays unchanged");
});

test("catalog loading, error and empty success stay distinct; revoked queries cannot paint", () => {
  assert.equal(threadCatalogPhase({ admitted: false, status: "pending", isFetching: false }), "unavailable");
  assert.equal(threadCatalogPhase({ admitted: false, status: "success", isFetching: false }), "unavailable");
  assert.equal(threadCatalogPhase({ admitted: true, status: "pending", isFetching: false }), "loading");
  assert.equal(threadCatalogPhase({ admitted: true, status: "error", isFetching: false }), "error");
  assert.equal(threadCatalogPhase({ admitted: true, status: "error", isFetching: true }), "loading");
  assert.equal(threadCatalogPhase({ admitted: true, status: "success", isFetching: false }), "ready");
  const scope = { revision: 1, authorizationEpoch: 2 };
  assert.notDeepEqual(sidebarThreadCatalogQueryKey("ssh:a", scope), sidebarThreadCatalogQueryKey("ssh:b", scope));
});

test("cached history belongs to one recipe and authorization incarnation, not just a Host ID", () => {
  const client = new QueryClient();
  const key = sidebarThreadCatalogQueryKey("ssh:a", { revision: 1, authorizationEpoch: 2 });
  client.setQueryData(key, { data: ["old-private-history"] });
  assert.equal(client.getQueryData(sidebarThreadCatalogQueryKey("ssh:a", { revision: 1, authorizationEpoch: 3 })), undefined);
  assert.equal(client.getQueryData(sidebarThreadCatalogQueryKey("ssh:a", { revision: 2, authorizationEpoch: 2 })), undefined);
  const local = sidebarThreadCatalogQueryKey("local", { revision: 1, authorizationEpoch: null });
  client.setQueryData(local, { data: ["local-history"] });
  assert.deepEqual(client.getQueryData(local), { data: ["local-history"] });
  client.clear();
});

test("Workbench uses indexed catalog reads across Hosts; repair remains explicit", async () => {
  const pinned = {
    id: "old-pin", cwd: "/workspace", createdAt: 1, updatedAt: 1, preview: "", turns: [],
    status: { type: "idle" }, source: "cli",
  };
  for (const hostKind of ["remote-ssh", "local", "durable"] as const) {
    const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
    const transport = new MemoryTransport({ receive(frame, peer) {
      const request = JSON.parse(frame);
      if (request.id === undefined) return;
      requests.push(request);
      let result: unknown = { data: [], nextCursor: null };
      if (request.method === "initialize") {
        result = {
          userAgent: "catalog-test", platform: "linux", codexHome: "/synthetic",
          capabilities: { extensions: { [OPENCRAFT_THREAD_PINS_EXTENSION]: OPENCRAFT_THREAD_PINS_CAPABILITY } },
        };
      } else if (request.method === "opencraft/thread-pins/list") {
        result = { supported: true, data: [pinned] };
      } else if (request.method === "thread/list" && request.params.limit === 50) {
        result = { data: [{ ...pinned, id: "recent", updatedAt: 2 }], nextCursor: "page-two" };
      }
      peer.send(JSON.stringify({ id: request.id, result }));
    } });
    const runtime = createAppServerWorkbenchRuntime({ hostId: hostKind, hostKind, transport, autoReconnect: false });
    try {
      await runtime.connect();
      const first = await runtime.resources.threads.list({ cursor: null, limit: 50 });
      assert.deepEqual(first.data.map(row => [row.id, row.pinned]), [["old-pin", true], ["recent", false]]);
      assert.equal(first.nextCursor, "page-two");
      await runtime.resources.threads.list({ cursor: first.nextCursor, limit: 30 });
      await runtime.resources.threads.list({ archived: true, limit: 1 });
      await runtime.resources.threads.list({ useStateDbOnly: false });
      const lists = requests.filter(request => request.method === "thread/list");
      assert.equal(lists.length, 4);
      for (const request of lists.slice(0, 3)) {
        assert.equal(request.params.useStateDbOnly, true, hostKind);
        assert.equal(request.params.modelProviders, undefined, "Do not widen provider filtering");
        assert.equal(request.params.sourceKinds, undefined, "Do not widen source filtering");
      }
      assert.equal(lists[1]!.params.cursor, "page-two");
      assert.equal(lists[2]!.params.archived, true);
      assert.equal(lists[3]!.params.useStateDbOnly, false);
      assert.equal(requests.some(request => ["thread/start", "thread/resume", "turn/start", "turn/steer"].includes(request.method)), false);
    } finally { await runtime.dispose(); }
  }
});


test("durable catalog failure exposes saved-data state only with valid metadata", () => {
  assert.equal(catalogCachedAt({data:[]}),undefined);
  assert.equal(catalogCachedAt({catalog:{state:"error",lastSuccessAt:123}}),123);
  assert.equal(catalogCachedAt({catalog:{state:"ready",lastSuccessAt:123}}),undefined);
  assert.equal(catalogCachedAt({catalog:{state:"error",lastSuccessAt:null}}),undefined);
  assert.equal(catalogCachedAt({catalog:{state:"error",lastSuccessAt:-1}}),undefined);
});


test("successful pages with a cursor are ready for explicit continuation, and failed continuation is retryable", () => {
  assert.equal(threadCatalogPhase({ admitted: true, status: "success", isFetching: false, partial: true }), "ready");
  assert.equal(threadCatalogPhase({ admitted: true, status: "error", isFetching: false, partial: true }), "error");
});
test("inbox refresh reads only the first page and preserves cached pages on failure or reconnect", async () => {
  const requests: unknown[] = [];
  const firstPage = { data: [], nextCursor: "fresh-cursor" };
  const cached = {
    pages: [{ data: [], nextCursor: "previous-cursor" }, { data: [], nextCursor: null }],
    pageParams: [null, "previous-cursor"],
  };
  let generation = 1;
  let list = async () => firstPage;
  const runtime = {
    getSnapshot: () => ({ phase: "ready", connectionGeneration: generation }),
    resources: { threads: { list: (params: unknown) => { requests.push(params); return list(); } } },
  } as Parameters<typeof refreshThreadCatalogFirstPage>[0];
  const client = new QueryClient();
  const key = ["appserver", "bot", "threads"];
  try {
    client.setQueryData(key, cached);
    list = async () => { throw new Error("offline"); };
    await assert.rejects(refreshThreadCatalogFirstPage(runtime, client, key), /offline/);
    assert.deepEqual(client.getQueryData(key), cached);
    list = async () => { generation++; return firstPage; };
    await assert.rejects(refreshThreadCatalogFirstPage(runtime, client, key), /owner changed/);
    assert.deepEqual(client.getQueryData(key), cached);
    list = async () => firstPage;
    await refreshThreadCatalogFirstPage(runtime, client, key);
    assert.deepEqual(client.getQueryData(key), { pages: [firstPage], pageParams: [null] });
    assert.deepEqual(requests, Array.from({ length: 3 }, () => ({ cursor: null, limit: 30 })));
  } finally {
    client.clear();
  }
});

const seededHistory = new Set();
const unsupportedItemHistory = new Set();
const legacyItems = new Set();
const smallHistoryBudgets = new Set();
const systemErrorThreads = new Set();
import readline from "node:readline";

const input = readline.createInterface({ input: process.stdin });
let initialized = 0;
let nextServerRequestId = 901;
let nextTurnId = 1;
const turns = new Map();
const threadTurns = new Map();
const threadPaths = new Map();
const methodCounts = {};
const threadMethodCounts = new Map();
const history = new Map();
const acceptedInputs = [];
const permissionRequests = [];
const testTools = new Map();
const toolResults = [];
const deferredSteerHistory = new Map();
const loadedThreads = new Set();
// stdio is one physical AppServer connection even when OpenCraft has many logical Clients.
const subscribedThreads = new Set();
const archivedThreads = new Set();
const threadNames = new Map();
const threadMetadata = new Map();
const titleThreads = new Set();
let nextTitleThread = 0;
let threadReadsPaused = false;
const heldThreadReads = [];
let itemReadsPaused = false;
const heldItemReads = [];
const delayedThreadReads = new Set();
const delayedReadWaiters = [];
const send = value => process.stdout.write(`${JSON.stringify(value)}\n`);
function readThread(message) {
  const active = turns.get(message.params.threadId);
  const type = !loadedThreads.has(message.params.threadId) ? "notLoaded" : active ? "active" : systemErrorThreads.has(message.params.threadId) ? "systemError" : "idle";
  const metadata = {
    ...threadMetadata.get(message.params.threadId),
    ...(process.env.OPENCRAFT_TEST_ARCHIVE_STATE ? { archived: archivedThreads.has(message.params.threadId) } : {}),
  };
  const reply = () => send({ id: message.id, result: { thread: { ...metadata, id: message.params.threadId, path: threadPaths.get(message.params.threadId) ?? (loadedThreads.has(message.params.threadId) ? `/synthetic/${message.params.threadId}.jsonl` : null), createdAt: 123, name: threadNames.get(message.params.threadId) ?? null, status: { type, ...(active ? { activeFlags: metadata.activeFlags ?? [] } : {}) }, turns: message.params.includeTurns ? threadTurns.get(message.params.threadId) ?? [] : [] } } });
  if (metadata.readDelayMs) {
    const timer = setTimeout(() => {
      reply(); delayedThreadReads.delete(timer);
      if (!delayedThreadReads.size) for (const id of delayedReadWaiters.splice(0)) send({id,result:{}});
    }, metadata.readDelayMs);
    delayedThreadReads.add(timer);
  } else reply();
}
function readItems(message) {
  if (unsupportedItemHistory.has(message.params.threadId)) {send({id:message.id,error:{code:-32601,message:"Item pagination unsupported"}});return;}
  if (smallHistoryBudgets.has(message.params.threadId) && message.params.limit > 1) {
    send({id:message.id,error:{code:-32072,message:"budget exceeded",data:{code:"HISTORY_RESPONSE_TOO_LARGE"}}});return;
  }
  const items = (seededHistory.has(message.params.threadId) || legacyItems.has(message.params.threadId) || !history.has(message.params.threadId) ? (threadTurns.get(message.params.threadId) ?? []).flatMap(turn => turn.items.map(item => ({turnId:turn.id,item}))) : history.get(message.params.threadId) ?? []).filter(entry => !message.params.turnId || entry.turnId === message.params.turnId);
  if (message.params.sortDirection === 'desc') items.reverse();
  const offset = message.params.cursor ? Number(message.params.cursor) : 0;
  const limit = message.params.limit ?? 100;
  send({ id: message.id, result: { data: items.slice(offset, offset + limit), nextCursor: offset + limit < items.length ? String(offset + limit) : null } });
}
input.on("line", line => {
  const message = JSON.parse(line);
  if (message.method === 'test/waitForDelayedReads') {
    if (delayedThreadReads.size) delayedReadWaiters.push(message.id); else send({id:message.id,result:{}});
    return;
  }
  if (message.method === 'test/setMetadata') { threadMetadata.set(message.params.threadId, message.params.metadata); send({id: message.id, result: {}}); return; }
  if (typeof message.params?.permissions === "string") permissionRequests.push({ method: message.method, params: message.params });
  if (message.method === "test/readPermissionRequests") { send({ id: message.id, result: { data: permissionRequests } }); return; }
  if (message.method) methodCounts[message.method] = (methodCounts[message.method] ?? 0) + 1;
  if (message.method && message.params?.threadId) {
    const counts = threadMethodCounts.get(message.params.threadId) ?? {};
    counts[message.method] = (counts[message.method] ?? 0) + 1;
    threadMethodCounts.set(message.params.threadId, counts);
  }
  if (message.method === "test/readMethodCounts") {
    send({ id: message.id, result: message.params?.threadId ? threadMethodCounts.get(message.params.threadId) ?? {} : methodCounts }); return;
  }
  if (message.method === undefined && testTools.has(String(message.id))) {
    toolResults.push({id:message.id,...testTools.get(String(message.id)),result:message.result,error:message.error});testTools.delete(String(message.id));return;
  }
  if (message.method === "test/readToolResults") {send({id:message.id,result:{data:toolResults}});return;}
  if (message.method === "test/pauseThreadReads") {
    threadReadsPaused = message.params.paused;
    if (!threadReadsPaused) for (const read of heldThreadReads.splice(0)) readThread(read);
    send({ id: message.id, result: {} }); return;
  }
  if (message.method === "test/pauseItemReads") {
    itemReadsPaused = message.params.paused;
    if (!itemReadsPaused) for (const read of heldItemReads.splice(0)) readItems(read);
    send({ id: message.id, result: {} }); return;
  }
  if (message.method === "test/setHistory") {seededHistory.add(message.params.threadId);if(message.params.unsupportedItems)unsupportedItemHistory.add(message.params.threadId);threadTurns.set(message.params.threadId,message.params.turns);if(message.params.path)threadPaths.set(message.params.threadId,message.params.path);if(message.params.legacyItems)legacyItems.add(message.params.threadId);if(message.params.smallHistoryBudget)smallHistoryBudgets.add(message.params.threadId);send({id:message.id,result:{}});return;}
  if (message.method === "test/emitTool") {
    const id=nextServerRequestId++;testTools.set(String(id),message.params);send({id,method:"item/tool/call",params:{...message.params,callId:String(id)}});send({id:message.id,result:{requestId:id}});return;
  }
  if (message.method === "initialize") {
    initialized += 1;
    send({ id: message.id, result: { codexHome: process.env.CODEX_HOME, platformFamily: "unix", platformOs: "darwin", userAgent: "fake", serverInfo: { name: "fake-codex", version: String(initialized) }, ...(process.env.OPENCRAFT_TEST_NATIVE_QUEUE_STEER ? { opencraftQueueSteerVersion: Number(process.env.OPENCRAFT_TEST_NATIVE_QUEUE_STEER) } : {}) } });
    return;
  }
  if (message.method === "initialized") return;
  if (message.method === "account/login/start" && process.env.OPENCRAFT_TEST_REJECT_POOL_AUTH) {
    send({ id: message.id, error: { code: -32000, message: "Native external auth rejected" } }); return;
  }
  if (process.env.OPENCRAFT_TEST_CLI_MODEL_OPTIONS === "1") {
    if (message.method === "model/list") {
      const ids = ["fixture-model", "fixture-hidden-by-policy", ...Array.from({ length: 29 }, (_, i) => `fixture-model-${i + 1}`)];
      const offset = Number(message.params.cursor ?? 0), limit = message.params.limit ?? 30;
      const data = ids.slice(offset, offset + limit).map(id => ({
        id, model: id, hidden: false, isDefault: id === "fixture-model",
        supportedReasoningEfforts: [{ reasoningEffort: "medium" }, { reasoningEffort: "high" }],
        defaultReasoningEffort: "medium",
        serviceTiers: [{ id: "fast", name: "Fast", description: "synthetic" }],
      }));
      send({ id: message.id, result: { data, nextCursor: offset + limit < ids.length ? String(offset + limit) : null } });
      return;
    }
    if (message.method === "configRequirements/read") {
      send({ id: message.id, result: { requirements: {
        allowedApprovalPolicies: ["on-request"], allowedSandboxModes: ["read-only", "workspace-write"],
        allowedPermissionProfiles: null, additionalDeveloperInstructions: "private fixture settings",
      } } });
      return;
    }
    if (message.method === "collaborationMode/list") {
      send({ id: message.id, result: { data: [{ mode: "default" }, { mode: "plan" }] } });
      return;
    }
  }
  if (message.method === "model/list" && process.env.OPENCRAFT_TEST_AUTO_TITLES) {
    send({ id: message.id, result: { data: [{ model: "gpt-6-luna" }], nextCursor: null } });
    return;
  }
  if (message.method === "thread/name/set") {
    if (!loadedThreads.has(message.params.threadId)) {
      send({ id: message.id, error: { code: -32600, message: "thread not found" } });
      return;
    }
    threadNames.set(message.params.threadId, message.params.name);
    send({ id: message.id, result: {} });
    if (process.env.OPENCRAFT_TEST_AUTO_TITLES) send({ method: "thread/name/updated", params: { threadId: message.params.threadId, threadName: message.params.name } });
    return;
  }
  if (message.method === "thread/archive") {
    if (threadMetadata.get(message.params.threadId)?.archiveOutcomeUnknown) {
      send({ id: message.id, error: { code: 403, message: "Archive reply unknown", data: { resultUnknown: true } } });
      return;
    }
    if (process.env.OPENCRAFT_TEST_ARCHIVE_STATE && archivedThreads.has(message.params.threadId)) {
      send({ id: message.id, error: { code: -32600, message: "Thread is already archived" } });
      return;
    }
    archivedThreads.add(message.params.threadId);
    send({ id: message.id, result: {} });
    return;
  }
  if (message.method === "thread/unarchive") {
    if (process.env.OPENCRAFT_TEST_ARCHIVE_STATE && !archivedThreads.has(message.params.threadId)) {
      send({ id: message.id, error: { code: -32600, message: "Thread is already active" } });
      return;
    }
    archivedThreads.delete(message.params.threadId);
    send({ id: message.id, result: { thread: { id: message.params.threadId, preview: "", ephemeral: false, turns: [] } } });
    return;
  }
  if (message.method === "thread/list") {
    const thread = { ...(threadMetadata.get('fixture-thread-1') ?? {}), id: "fixture-thread-1", name: threadNames.get("fixture-thread-1") ?? null, preview: "", ephemeral: false, turns: [] };
    const matchesArchiveFilter = message.params?.archived === true ? archivedThreads.has(thread.id) : !archivedThreads.has(thread.id);
    const matchesFilters = (message.params.projectId === undefined || message.params.projectId === thread.projectId)
      && (message.params.cwd === undefined || (Array.isArray(message.params.cwd) ? message.params.cwd.includes(thread.cwd) : message.params.cwd === thread.cwd));
    send({ id: message.id, result: { data: loadedThreads.has(thread.id) && matchesArchiveFilter && matchesFilters ? [thread] : [], nextCursor: null } });
    return;
  }
  if (message.method === "permissionProfile/list") {
    send({ id: message.id, result: { data: [
      { id: ":read-only", description: "Inspect files", allowed: true },
      { id: ":workspace", description: "Edit workspace", allowed: true },
      { id: ":danger-full-access", description: "Unrestricted", allowed: true },
      { id: "team-custom", description: "Team policy", allowed: true },
    ], nextCursor: null } });
    return;
  }
  if (message.method === "thread/read") {
    if (threadReadsPaused) heldThreadReads.push(message);
    else readThread(message);
    return;
  }
  if (message.method === "thread/turns/list") {
    if (smallHistoryBudgets.has(message.params.threadId) && message.params.itemsView === "full"
      && (!unsupportedItemHistory.has(message.params.threadId) || message.params.limit > 2)) {
      send({id:message.id,error:{code:-32072,message:"budget exceeded",data:{code:"HISTORY_RESPONSE_TOO_LARGE"}}});return;
    }
    const rows = [...(threadTurns.get(message.params.threadId) ?? [])];
    if (message.params.sortDirection !== "asc") rows.reverse();
    const offset = Number(message.params.cursor ?? 0), limit = message.params.limit ?? 100;
    send({ id: message.id, result: { data: rows.slice(offset, offset + limit).map(turn => ({ ...(message.params.itemsView === "notLoaded" && systemErrorThreads.has(message.params.threadId) ? { id: turn.id, status: turn.status } : turn), items: message.params.itemsView === "full" && !legacyItems.has(message.params.threadId) ? turn.items : [], ...(legacyItems.has(message.params.threadId) ? {itemsView:"notLoaded"} : {}) })),
      nextCursor: offset + limit < rows.length ? String(offset + limit) : null } }); return;
  }
  if (message.method === "thread/items/list") {
    if (itemReadsPaused) heldItemReads.push(message);
    else readItems(message);
    return;
  }
  if (message.method === "test/refuseExecution") { globalThis.refuseFixtureExecution = message.params.enabled; send({id: message.id, result: {}}); return; }
  if (message.method === "turn/start") {
    if (globalThis.refuseFixtureExecution) {send({id: message.id, error: {code: -32084, message: "Execution environment unavailable", data: {notSubmitted: true}}}); return;}

    acceptedInputs.push({ method: message.method, params: message.params });
    const threadId = message.params.threadId;
    if (turns.has(threadId)) {
      send({ id: message.id, error: { code: -32600, message: "thread already has an active or pending turn" } });
      return;
    }
    const turnId = `turn-${nextTurnId++}`;
    systemErrorThreads.delete(threadId);
    turns.set(threadId, turnId);
    threadTurns.set(threadId, [...(threadTurns.get(threadId) ?? []), { id: turnId, status: "inProgress", items: [] }]);
    subscribedThreads.add(threadId);
    if (message.params.clientUserMessageId) {
      const entries = history.get(threadId) ?? [];
      entries.push({ turnId, item: { type: "userMessage", id: `user-${entries.length}`, clientId: message.params.clientUserMessageId, content: message.params.input } });
      history.set(threadId, entries);
    }
    send({ id: message.id, result: { turn: { id: turnId, status: "inProgress", items: [] } } });
    send({ method: "turn/started", params: { threadId, turn: { id: turnId, status: "inProgress", items: [] } } });
    if (process.env.OPENCRAFT_TEST_CLI_ROUNDTRIP === "1") setTimeout(() => {
      const item = { type: "agentMessage", id: `assistant-${turnId}`, text: `fixture reply ${turnId}` };
      history.set(threadId, [...(history.get(threadId) ?? []), { turnId, item }]);
      const turn = threadTurns.get(threadId).find(row => row.id === turnId);
      turn.status = "completed";
      turns.delete(threadId);
      send({ method: "item/completed", params: { threadId, turnId, item } });
      send({ method: "turn/completed", params: { threadId, turn } });
    }, 40);
    if (titleThreads.has(threadId)) setTimeout(() => {
      send({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: "title-output", text: '{"title":"修复自动会话标题"}' } } });
      turns.delete(threadId);
      send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed", items: [] } } });
    }, 40);
    else if (process.env.OPENCRAFT_TEST_PACKAGED_TURN === "1") {
      const text = message.params.input.find(item => item.type === "text")?.text;
      const item = { type: "agentMessage", id: "packaged-reply", text: `Fixture received: ${text}` };
      const completed = { id: turnId, status: "completed", items: [item] };
      turns.delete(threadId);
      threadTurns.set(threadId, [...(threadTurns.get(threadId) ?? []).slice(0, -1), completed]);
      send({ method: "item/completed", params: { threadId, turnId, item } });
      send({ method: "turn/completed", params: { threadId, turn: completed } });
    }
    return;
  }
  if (message.method === "turn/steer") {
    if (globalThis.refuseFixtureExecution) {send({id: message.id, error: {code: -32084, message: "Execution environment unavailable", data: {notSubmitted: true}}}); return;}
    acceptedInputs.push({ method: message.method, params: message.params });
    const threadId = message.params.threadId;
    const turnId = turns.get(threadId);
    if (!turnId) {
      send({ id: message.id, error: { code: -32600, message: "no active turn to steer" } });
      return;
    }
    if (turnId !== message.params.expectedTurnId) {
      send({ id: message.id, error: { code: -32600, message: `expected active turn id \`${message.params.expectedTurnId}\` but found \`${turnId}\`` } });
      return;
    }
    if (process.env.OPENCRAFT_TEST_STEER_RESPONSE === "ambiguous") {
      send({ id: message.id, error: { code: -32000, message: "connection lost after input might have been accepted" } });
      return;
    }
    if (message.params.clientUserMessageId) {
      const targetHistory = process.env.OPENCRAFT_TEST_STEER_RESPONSE === "defer-history"
        ? deferredSteerHistory : history;
      const entries = targetHistory.get(threadId) ?? [];
      entries.push({ turnId, item: { type: "userMessage", id: `user-${entries.length}`, clientId: message.params.clientUserMessageId, content: message.params.input } });
      targetHistory.set(threadId, entries);
    }
    send({ id: message.id, result: { turnId } });
    return;
  }
  if (message.method === "test/completeTurn") {
    const threadId = message.params.threadId;
    const turnId = turns.get(threadId);
    turns.delete(threadId);
    if (message.params.testSystemError) systemErrorThreads.add(threadId);
    const items = [];
    if (message.params.replyToInput) {
      const entries = history.get(threadId) ?? [];
      const input = entries.find(entry => entry.turnId === turnId && entry.item.clientId === message.params.replyToInput);
      const text = input?.item.content?.find(part => part.type === "text")?.text;
      if (text && !text.includes("do not automatically reply or forward")) {
        const item = { type: "agentMessage", id: `reply-${turnId}`, text: `Fixture replied: ${text}` };
        items.push(item);
        history.set(threadId, [...entries, { turnId, item }]);
        send({ method: "item/completed", params: { threadId, turnId, item } });
      }
    }
    const completed = { id: turnId, status: message.params.status ?? (message.params.codexErrorInfo ? "failed" : "completed"), items, ...(message.params.codexErrorInfo ? { error: { message: "Selected model is at capacity.", codexErrorInfo: message.params.codexErrorInfo } } : {}) };
    threadTurns.set(threadId, (threadTurns.get(threadId) ?? []).map(turn => turn.id === turnId ? completed : turn));
    const deferred = deferredSteerHistory.get(threadId) ?? [];
    if (deferred.length > 0 && !message.params.dropDeferredInput) {
      history.set(threadId, [...(history.get(threadId) ?? []), ...deferred]);
      deferredSteerHistory.delete(threadId);
    }
    send({ id: message.id, result: {} });
    if (turnId && subscribedThreads.has(threadId) && !message.params.suppressNotification) {
      send({ method: "turn/completed", params: { threadId, turn: completed } });
      send({ method: "thread/status/changed", params: { threadId, status: { type: "idle" } } });
    }
    return;
  }
  if (message.method === "test/emitThreadNotification") {
    const threadId = message.params.threadId;
    send({ id: message.id, result: { nativeSubscribed: subscribedThreads.has(threadId) } });
    if (message.params.method) send({ method: message.params.method, params: {threadId} });
    if (subscribedThreads.has(threadId)) send({ method: "thread/status/changed", params: { threadId, status: { type: "active" } } });
    return;
  }
  if (typeof message.method === "string" && message.method.startsWith("thread/queue/")) {
    send({ id: message.id, error: { code: -32601, message: "native queue must not receive Host queue requests" } });
    return;
  }
  if (message.method === "thread/resume") {
    loadedThreads.add(message.params.threadId);
    subscribedThreads.add(message.params.threadId);
    const respond = () => {
      send({ id: message.id, result: {
        thread: { id: message.params.testWrongThreadId ? "different-thread" : message.params.threadId, preview: "", ephemeral: false, turns: [] },
        sandbox: { type: "dangerFullAccess" },
      } });
      if (message.params.testDelayMs) send({ method: "test/delayedResponseSent", params: { requestId: message.id } });
    };
    if (message.params.testDelayMs) setTimeout(respond, message.params.testDelayMs);
    else respond();
    return;
  }
  if (message.method === "thread/unsubscribe") {
    const threadId = message.params.threadId;
    const status = !loadedThreads.has(threadId) ? "notLoaded"
      : subscribedThreads.delete(threadId) ? "unsubscribed" : "notSubscribed";
    if (process.env.OPENCRAFT_TEST_UNLOAD_ON_UNSUBSCRIBE === "1") loadedThreads.delete(threadId);
    send({ id: message.id, result: { status } });
    return;
  }
  if (message.method === "test/emitServerRequest") {
    const requestId = nextServerRequestId++;
    send({ id: requestId, method: "item/tool/requestUserInput", params: {
      threadId: message.params.threadId, turnId: null, itemId: `question-${requestId}`, questions: [],
    } });
    send({ id: message.id, result: { requestId } });
    return;
  }
  if (message.method === "thread/fork") {
    if (message.params.testFail) {
      send({ id: message.id, error: { code: -32000, message: "fixture fork rejected" } });
      return;
    }
    const respond = () => {
      const thread = { id: message.params.testDelayMs ? "fixture-fork-late" : "fixture-fork-1", forkedFromId: message.params.threadId, preview: "", ephemeral: message.params.ephemeral === true, turns: [] };
      loadedThreads.add(thread.id);
      subscribedThreads.add(thread.id);
      send({ id: message.id, result: { thread, model: "gpt-test", modelProvider: "opencraft-account-pool", cwd: process.cwd() } });
      send({ method: "thread/started", params: { thread } });
      if (message.params.testDelayMs) send({ method: "test/delayedResponseSent", params: { requestId: message.id } });
    };
    if (message.params.testDelayMs) setTimeout(respond, message.params.testDelayMs);
    else respond();
    return;
  }
  if (message.method === "thread/start") {
    if (message.params.testRejectCreation) { send({ id: message.id, error: { code: -32602, message: "synthetic creation rejected" } }); return; }
    const respond = () => {
      const title = process.env.OPENCRAFT_TEST_AUTO_TITLES && message.params.threadSource === "thread_title";
      const distinct = process.env.OPENCRAFT_TEST_DISTINCT_THREADS === "1";
      const id = title ? `title-thread-${++nextTitleThread}` : distinct ? `fixture-thread-${++nextTitleThread}` : "fixture-thread-1";
      const thread = { id, preview: "", ephemeral: message.params.ephemeral === true, modelProvider: "opencraft-account-pool", createdAt: 1, updatedAt: 1, status: { type: "idle" }, turns: [] };
      if (title) titleThreads.add(thread.id);
      if (process.env.OPENCRAFT_TEST_CLI_MODEL_OPTIONS === "1") {
        threadMetadata.set(thread.id, { cwd: message.params.cwd, model: "fixture-model", reasoningEffort: "medium" });
      }
      loadedThreads.add(thread.id);
      subscribedThreads.add(thread.id);
      send({ id: message.id, result: { thread, model: "gpt-test", modelProvider: "opencraft-account-pool", cwd: message.params.cwd, approvalPolicy: "never", approvalsReviewer: "user", sandbox: { type: "dangerFullAccess" }, serviceTier: null, testNativePermission: message.params.permissions ?? null } });
      send({ method: "thread/started", params: { thread } });
      if (!title && !message.params.testNoServerRequest && process.env.OPENCRAFT_TEST_CLI_ROUNDTRIP !== "1") send({ id: 900, method: "item/tool/requestUserInput", params: { threadId: thread.id, turnId: null, itemId: "question-1", questions: [] } });
      if (message.params.testDelayMs) send({ method: "test/delayedResponseSent", params: { requestId: message.id } });
    };
    if (message.params.testDelayMs) setTimeout(respond, message.params.testDelayMs);
    else respond();
    return;
  }
  if (typeof message.id === "number" && (message.result || message.error)) {
    send({ method: "serverRequest/resolved", params: { threadId: "fixture-thread-1", requestId: message.id } });
    return;
  }
  if (message.method === "test/readAcceptedInputs") { send({ id: message.id, result: { data: acceptedInputs } }); return; }
  send({ id: message.id, result: {} });
});

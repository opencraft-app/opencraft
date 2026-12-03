import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

import {
  createPortableAbortController,
  createPortableAbortError,
  decodeBase64Bytes,
  decodeUtf8,
  encodeUtf8,
  parsePortableHttpUrl,
  portableNowMs,
  portableRandomUuid,
  portableStructuredClone,
} from "@opencraft/appserver-protocol/portable-runtime";
import {
  PortableSessionStateMachine,
  createPortableSessionKernel,
} from "@opencraft/appserver-session/portable-kernel";
import {
  PortableSessionStateMachine as ValdiPortableSessionStateMachine,
} from "../../packages/design-system-valdi/src/presenters/PortableSessionStateMachine.generated";

test("@opencraft/appserver-session and its protocol/client/replica closure compile strictly under lib: [ES2022] with zero DOM/Node types", () => {
  const cfgPath = path.resolve("packages/appserver-session/tsconfig.json");
  const raw = ts.readConfigFile(cfgPath, ts.sys.readFile);
  assert.equal(raw.error, undefined);
  assert.deepEqual(raw.config.compilerOptions.lib, ["ES2022"]);

  const strictConfig = {
    ...raw.config,
    compilerOptions: {
      ...raw.config.compilerOptions,
      lib: ["ES2022"],
      types: [],
      composite: false,
    },
  };
  const parsed = ts.parseJsonConfigFileContent(strictConfig, ts.sys, path.dirname(cfgPath));
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(
    diagnostics.length,
    0,
    diagnostics
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "))
      .join("\n"),
  );
});

const STRIPPED_GLOBAL_KEYS = [
  "AbortController",
  "DOMException",
  "TextEncoder",
  "TextDecoder",
  "atob",
  "crypto",
  "performance",
  "structuredClone",
] as const;

async function withStrippedHostGlobals<T>(fn: () => T | Promise<T>): Promise<T> {
  const descriptors = new Map<string, PropertyDescriptor | undefined>();
  for (const key of STRIPPED_GLOBAL_KEYS) {
    descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      value: undefined,
      configurable: true,
      writable: true,
    });
  }
  try {
    return await fn();
  } finally {
    for (const [key, desc] of descriptors.entries()) {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  }
}

test("Pure-ES2022 portable runtime fallbacks execute accurately when WinterCG/DOM globals are absent (QuickJS / JSCore simulation)", async () => {
  await withStrippedHostGlobals(async () => {
    // 1. UTF-8 round-trip including CJK & astral plane surrogate pairs + fatal validation
    const sample = "OpenCraft 跨端内核 🚀 Café";
    const encoded = encodeUtf8(sample);
    assert.equal(decodeUtf8(encoded, { fatal: true }), sample);
    assert.throws(() => decodeUtf8(new Uint8Array([0xff, 0xfe]), { fatal: true }), TypeError);

    // 2. Base64 decoding without atob
    const b64 = Buffer.from(encoded).toString("base64");
    assert.deepEqual(decodeBase64Bytes(b64), encoded);

    // 3. Fallback AbortController + once listener + reason + throwIfAborted
    const ctrl = createPortableAbortController();
    let fired = 0;
    ctrl.signal.addEventListener("abort", () => {
      fired += 1;
    }, { once: true });
    const reason = createPortableAbortError("QuickJS cancelled");
    ctrl.abort(reason);
    ctrl.abort(new Error("ignored second abort"));
    assert.equal(ctrl.signal.aborted, true);
    assert.equal(ctrl.signal.reason, reason);
    assert.equal(fired, 1);
    assert.throws(() => ctrl.signal.throwIfAborted(), (err) => err === reason);

    // 4. UUID v4 format, monotonic clock, structuredClone, and HTTP URL parser
    const id1 = portableRandomUuid();
    const id2 = portableRandomUuid();
    assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    assert.notEqual(id1, id2);
    assert.equal(typeof portableNowMs(), "number");

    const cloned = portableStructuredClone({ a: [1, { b: "ok" }], bytes: new Uint8Array([7, 8]) });
    assert.deepEqual(cloned, { a: [1, { b: "ok" }], bytes: new Uint8Array([7, 8]) });

    const url = parsePortableHttpUrl("https://api.example.com:8443/v1/chat?conversation=ref%3A1#frag");
    assert.ok(url);
    assert.equal(url.protocol, "https:");
    assert.equal(url.hostname, "api.example.com");
    assert.equal(url.port, "8443");
    assert.equal(url.getSearchParam("conversation"), "ref:1");
  });
});

test("createPortableSessionKernel drives unified four-platform session state machine (initialize, resume, streaming delta, plan updates, older pagination, server approvals, and disconnect fencing) with globals stripped", async () => {
  await withStrippedHostGlobals(async () => {

    const outboundFrames: Array<Record<string, unknown>> = [];
    const seenApprovals: string[] = [];

    let kernelRef!: Awaited<ReturnType<typeof createPortableSessionKernel>>;

    const kernel = await createPortableSessionKernel({
      hostId: "portable-host-1",
      frameScheduler: {
        schedule(flush) {
          flush();
          return () => {};
        },
      },
      onServerRequest: async (_params, req) => {
        seenApprovals.push(req.method);
        return { decision: "accept" };
      },
      channel: {
        sendFrame(frame) {
          const parsed = JSON.parse(frame) as Record<string, unknown>;
          outboundFrames.push(parsed);
          const id = parsed.id as string | number | undefined;
          const method = parsed.method as string | undefined;
          if (id !== undefined && method === "initialize") {
            queueMicrotask(() => {
              kernelRef.receiveFrame(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id,
                  result: {
                    userAgent: "opencraft-mock-server/1.0",
                    capabilities: { experimentalApi: true },
                  },
                }),
              );
            });
          } else if (id !== undefined && method === "thread/resume") {
            queueMicrotask(() => {
              kernelRef.receiveFrame(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id,
                  result: {
                    thread: {
                      id: "thread-unified-1",
                      preview: "Hello portable kernel",
                      modelProvider: "openai",
                      createdAt: 1700000000,
                      updatedAt: 1700000010,
                      cwd: "/workspace/app",
                      cliVersion: "1.0.0",
                      source: "cli",
                      status: { type: "idle" },
                      turns: [
                        {
                          id: "turn-2",
                          status: "completed",
                          error: null,
                          items: [
                            {
                              id: "msg-u2",
                              type: "userMessage",
                              content: [{ type: "text", text: "Second turn" }],
                            },
                            {
                              id: "msg-a2",
                              type: "agentMessage",
                              text: "Initial assistant answer",
                            },
                          ],
                        },
                      ],
                    },
                    model: "gpt-5",
                    modelProvider: "openai",
                    cwd: "/workspace/app",
                    approvalPolicy: "on-request",
                    approvalsReviewer: null,
                    sandbox: { type: "workspaceWrite" },
                    runtimeWorkspaceRoots: ["/workspace/app"],
                  },
                }),
              );
            });
          } else if (id !== undefined && method === "thread/read") {
            queueMicrotask(() => {
              kernelRef.receiveFrame(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id,
                  result: {
                    thread: {
                      id: "thread-unified-1",
                      preview: "Hello portable kernel",
                      modelProvider: "openai",
                      createdAt: 1700000000,
                      updatedAt: 1700000010,
                      cwd: "/workspace/app",
                      cliVersion: "1.0.0",
                      source: "cli",
                      status: { type: "idle" },
                      turns: [
                        {
                          id: "turn-2",
                          status: "completed",
                          error: null,
                          items: [
                            {
                              id: "msg-u2",
                              type: "userMessage",
                              content: [{ type: "text", text: "Second turn" }],
                            },
                            {
                              id: "msg-a2",
                              type: "agentMessage",
                              text: "Initial assistant answer",
                            },
                          ],
                        },
                      ],
                    },
                  },
                }),
              );
            });
          } else if (id !== undefined && method === "thread/turns/list") {
            queueMicrotask(() => {
              kernelRef.receiveFrame(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id,
                  result: {
                    data: [
                      {
                        id: "turn-1",
                        status: "completed",
                        error: null,
                        items: [
                          {
                            id: "msg-u1",
                            type: "userMessage",
                            content: [{ type: "text", text: "Older first turn" }],
                          },
                        ],
                      },
                    ],
                    nextCursor: null,
                  },
                }),
              );
            });
          }
        },
      },
    });
    kernelRef = kernel;

    // 1. Connect & initialize
    const initRes = await kernel.connectAndInitialize();
    assert.equal(initRes.userAgent, "opencraft-mock-server/1.0");

    // 2. Resume thread
    const resumed = await kernel.resumeThread("thread-unified-1");
    assert.equal(resumed.threadId, "thread-unified-1");
    assert.equal(resumed.turns.length, 1);
    assert.equal(resumed.turns[0]?.id, "turn-2");

    // 3. Live streaming turn + delta + plan update (uses portableRandomUuid!)
    kernel.receiveFrame(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "turn/started",
        params: {
          threadId: "thread-unified-1",
          turn: { id: "turn-3", status: "inProgress", items: [], error: null },
        },
      }),
    );
    kernel.receiveFrame(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "item/started",
        params: {
          threadId: "thread-unified-1",
          turnId: "turn-3",
          item: { id: "msg-a3", type: "agentMessage", text: "Streaming " },
        },
      }),
    );
    kernel.receiveFrame(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "item/agentMessage/delta",
        params: {
          threadId: "thread-unified-1",
          turnId: "turn-3",
          itemId: "msg-a3",
          delta: "across 4 platforms!",
        },
      }),
    );
    kernel.receiveFrame(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "turn/plan/updated",
        params: {
          threadId: "thread-unified-1",
          turnId: "turn-3",
          turn: { id: "turn-3", status: "inProgress", items: [], error: null },
          explanation: "Executing unified steps",
          plan: [{ step: "Verify JSCore & QuickJS", status: "inProgress" }],
        },
      }),
    );

    const liveView = kernel.getThreadView("thread-unified-1");
    assert.ok(liveView);
    assert.equal(liveView.turns.length, 2);
    const turn3 = liveView.turns.find((t) => t.id === "turn-3");
    assert.ok(turn3);
    const agentItem = turn3.items.find((i) => i.id === "msg-a3") as { text?: string } | undefined;
    assert.equal(agentItem?.text, "Streaming across 4 platforms!");
    assert.ok(turn3.items.some((i) => i.type === "todo-list"));

    // 4. Server-initiated approval request round-trip
    kernel.receiveFrame(
      JSON.stringify({
        jsonrpc: "2.0",
        id: "srv-req-99",
        method: "item/commandExecution/requestApproval",
        params: {
          threadId: "thread-unified-1",
          turnId: "turn-3",
          itemId: "cmd-1",
          command: "npm test",
        },
      }),
    );
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    assert.deepEqual(seenApprovals, ["item/commandExecution/requestApproval"]);
    const approvalReply = outboundFrames.find((f) => f.id === "srv-req-99");
    assert.ok(approvalReply);
    assert.deepEqual(approvalReply.result, { decision: "accept" });

    // 5. Disconnect epoch fencing: frames arriving after disconnect are ignored
    kernel.notifyDisconnected("network drop");
    kernel.receiveFrame(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "item/agentMessage/delta",
        params: {
          threadId: "thread-unified-1",
          turnId: "turn-3",
          itemId: "msg-a3",
          delta: "STALE_AFTER_DROP",
        },
      }),
    );
    const afterDrop = kernel.getThreadView("thread-unified-1")!;
    const msgAfterDrop = afterDrop.turns.find((t) => t.id === "turn-3")!.items.find((i) => i.id === "msg-a3") as {
      text?: string;
    };
    assert.equal(msgAfterDrop.text, "Streaming across 4 platforms!");

    await kernel.dispose();
  });
});

test("Valdi PortableSessionStateMachine enforces generation fencing, immutable CoW turns, diff indexing, catalog digest, and offline outbox replay", () => {
  for (const Ctor of [PortableSessionStateMachine, ValdiPortableSessionStateMachine]) {
    const sm = new Ctor();
    const gen1 = sm.beginConnectionGeneration("srv-1");
    assert.equal(gen1, 1);

    // 1. Seed initial settled turn + live streaming turn
    const initial = sm.ingestAuthoritativeTurns("srv-1", gen1, "t-1", [
      { id: "turn-1", status: "completed", items: [{ id: "m-1", type: "agentMessage", text: "Done 1" }] },
    ]);
    assert.ok(initial);
    const settledTurnRef = initial.turns[0]!;

    sm.applyNotification("srv-1", gen1, "turn/started", {
      threadId: "t-1",
      turn: { id: "turn-2", status: "inProgress", items: [] },
    });
    sm.applyNotification("srv-1", gen1, "item/agentMessage/delta", {
      threadId: "t-1",
      turnId: "turn-2",
      itemId: "m-2",
      delta: "Live chunk A",
    });

    // Immutable CoW: settled turn-1 keeps exact object reference!
    const afterDelta = sm.getThreadState("srv-1:t-1")!;
    assert.equal(afterDelta.turns[0], settledTurnRef);
    assert.equal(afterDelta.running, true);

    // 2. Late thread/read snapshot missing turn-2 does NOT clobber live turn-2
    const mergedLate = sm.ingestAuthoritativeTurns("srv-1", gen1, "t-1", [
      { id: "turn-1", status: "completed", items: [{ id: "m-1", type: "agentMessage", text: "Done 1" }] },
    ])!;
    assert.equal(mergedLate.turns.length, 2);
    assert.equal(mergedLate.activeTurnId, "turn-2");

    // 3. turn/diff/updated indexes per-file additions/deletions
    sm.applyNotification("srv-1", gen1, "turn/diff/updated", {
      threadId: "t-1",
      turnId: "turn-2",
      diff: [
        "diff --git a/src/a.ts b/src/a.ts",
        "--- a/src/a.ts",
        "+++ b/src/a.ts",
        "@@ -1,2 +1,3 @@",
        "-oldLine",
        "+newLine1",
        "+newLine2",
      ].join("\n"),
    });
    const diffRec = sm.getThreadState("srv-1:t-1")!.diffsByTurnId["turn-2"]!;
    assert.deepEqual(diffRec.files, [{ path: "src/a.ts", additions: 2, deletions: 1 }]);

    // 4. Connection generation supersede rejects zombie gen1 notifications
    const gen2 = sm.beginConnectionGeneration("srv-1");
    assert.equal(gen2, 2);
    const zombie = sm.applyNotification("srv-1", gen1, "item/agentMessage/delta", {
      threadId: "t-1",
      turnId: "turn-2",
      itemId: "m-2",
      delta: "ZOMBIE",
    });
    assert.equal(zombie.kind, "ignored");

    // 5. Catalog digest skips duplicate thread/list payloads
    const rawCatalog = [{ id: "t-1", updatedAt: 1700000000, name: "Task 1", preview: "Hi" }];
    assert.equal(sm.shouldIngestCatalog("srv-1", false, rawCatalog), true);
    assert.equal(sm.shouldIngestCatalog("srv-1", false, rawCatalog), false);

    // 6. Durable offline outbox serialize + hydrate + FIFO drain
    sm.enqueueOutbox({
      id: "ob-1",
      serverId: "srv-1",
      conversationKey: "srv-1:t-1",
      threadId: "t-1",
      isLocalDraft: false,
      text: "Offline follow-up",
      modelId: "gpt-5.4",
      effort: "high",
      permissionMode: "on-request",
      createdAtMs: 12345,
    });
    const smRestored = new Ctor();
    smRestored.hydrateOutbox(JSON.parse(JSON.stringify(sm.getAllOutbox())));
    const drained = smRestored.drainOutboxForServer("srv-1");
    assert.equal(drained.length, 1);
    assert.equal(drained[0]!.text, "Offline follow-up");
    assert.equal(smRestored.getAllOutbox().length, 0);
  }
});

import { describe, expect, test } from "bun:test";
import { HermesAppServerAdapter, mapMessages } from "../src/adapter";

describe("Hermes to AppServer mapping", () => {
  test("groups transcript messages into turns", () => {
    const turns = mapMessages("s-1", [
      { role: "user", content: "hello", row_id: 1 },
      { role: "assistant", content: "world", row_id: 2 },
      { role: "user", content: [{ type: "text", text: "again" }], row_id: 3 },
    ]);
    expect(turns).toHaveLength(2);
    expect(turns[0]?.items.map((item) => item.type)).toEqual(["userMessage", "agentMessage"]);
  });

  test("marks the newest turn active while Hermes is running", () => {
    expect(mapMessages("s-1", [{ role: "user", content: "hello" }], true)[0]?.status).toBe("inProgress");
  });

  test("keeps attachment-only history turns and lifts Hermes image directives", () => {
    const turns = mapMessages("s-1", [{ role: "user", content: "@image:`/tmp/a b.png`", row_id: 4 }]);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.items[0]).toMatchObject({
      type: "userMessage",
      content: [{ type: "localImage", path: "/tmp/a b.png" }],
    });
  });

  test("projects native Hermes vision history without duplicating its persisted image ref", () => {
    const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const turns = mapMessages("s-1", [{
      role: "user",
      content: [
        { type: "text", text: "@image:/tmp/a.png\ncaption\n[screenshot]" },
        { type: "image_url", image_url: { url: dataUrl } },
      ],
      row_id: 5,
    }]);
    expect(turns[0]?.items[0]).toMatchObject({
      type: "userMessage",
      content: [
        { type: "text", text: "caption" },
        { type: "image", url: dataUrl },
      ],
    });
  });
});

describe("AppServer queue projection", () => {
  test("supports add, list, update, reorder and delete with stable ids", () => {
    const gateway = { onEvent: () => () => undefined };
    const adapter = new HermesAppServerAdapter(gateway as never, "/tmp");
    const first = adapter.addQueuedSubmission("thread-1", [{ type: "text", text: "first" }], "client-1");
    const second = adapter.addQueuedSubmission("thread-1", [{ type: "text", text: "second" }], "client-2");
    expect(adapter.listQueuedSubmissions("thread-1", null, 100).data.map((item) => item.id)).toEqual([first.id, second.id]);

    const updated = adapter.updateQueuedSubmission("thread-1", first.id, [{ type: "text", text: "updated" }]);
    expect(updated.input).toEqual([{ type: "text", text: "updated" }]);
    adapter.reorderQueuedSubmissions("thread-1", [second.id, first.id]);
    expect(adapter.listQueuedSubmissions("thread-1", null, 100).data.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(adapter.deleteQueuedSubmission("thread-1", second.id)).toBe(true);
    expect(adapter.deleteQueuedSubmission("thread-1", "missing")).toBe(false);
  });
});

describe("Hermes image submission", () => {
  test("stages image bytes before prompt.submit and preserves optimistic image content", async () => {
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const gateway = {
      onEvent: () => () => undefined,
      async call(method: string, params: Record<string, unknown>) {
        calls.push({ method, params });
        if (method === "session.create") return { session_id: "live-1", stored_session_id: "stored-1", message_count: 0, messages: [] };
        if (method === "image.attach_bytes") return { attached: true, path: "/tmp/upload.png" };
        if (method === "prompt.submit") return { status: "streaming" };
        throw new Error(`unexpected ${method}`);
      },
    };
    const adapter = new HermesAppServerAdapter(gateway as never, "/tmp");
    const thread = await adapter.startThread();
    const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const turn = await adapter.startTurn(thread.id, [
      { type: "text", text: "inspect this" },
      { type: "image", url: dataUrl },
    ]);
    expect(calls.slice(1).map((call) => call.method)).toEqual(["image.attach_bytes", "prompt.submit"]);
    expect(calls[1]?.params).toMatchObject({
      session_id: "live-1",
      content_base64: "iVBORw0KGgo=",
      filename: "image-2.png",
    });
    expect(calls[2]?.params).toEqual({ session_id: "live-1", text: "inspect this" });
    expect(turn.items[0]).toMatchObject({
      type: "userMessage",
      content: [{ type: "text", text: "inspect this" }, { type: "image", url: dataUrl }],
    });
  });

  test("allows an image-only turn and rolls staged images back when submit fails", async () => {
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const gateway = {
      onEvent: () => () => undefined,
      async call(method: string, params: Record<string, unknown>) {
        calls.push({ method, params });
        if (method === "session.create") return { session_id: "live-1", stored_session_id: "stored-1", message_count: 0, messages: [] };
        if (method === "image.attach_bytes") return { attached: true, path: "/tmp/upload.png" };
        if (method === "image.detach") return { detached: true };
        if (method === "prompt.submit") throw new Error("submit failed");
        throw new Error(`unexpected ${method}`);
      },
    };
    const adapter = new HermesAppServerAdapter(gateway as never, "/tmp");
    const thread = await adapter.startThread();
    await expect(adapter.startTurn(thread.id, [{ type: "image", url: "data:image/png;base64,iVBORw0KGgo=" }])).rejects.toThrow("submit failed");
    expect(calls.map((call) => call.method)).toEqual(["session.create", "image.attach_bytes", "prompt.submit", "image.detach"]);
    expect(calls.at(-1)?.params).toEqual({ session_id: "live-1", path: "/tmp/upload.png" });
  });
});

describe("Hermes clientId reconciliation and active-turn resume", () => {
  test("reconciles clientUserMessageId across startTurn, queued submissions, and loadThread reloads", async () => {
    let historyMessages: Array<Record<string, unknown>> = [{ role: "user", text: "repeat", row_id: 1 }, { role: "assistant", text: "ok", row_id: 2 }];
    const gateway = {
      onEvent: () => () => undefined,
      async call(method: string) {
        if (method === "session.resume") return { session_id: "live-1", stored_session_id: "stored-1", message_count: historyMessages.length, messages: [] };
        if (method === "session.history") return { count: historyMessages.length, messages: historyMessages };
        if (method === "session.list") return { sessions: [{ id: "stored-1", title: "Session", preview: "", started_at: 1000, message_count: historyMessages.length, source: "desktop" }] };
        if (method === "prompt.submit") return { status: "streaming" };
        throw new Error(`unexpected ${method}`);
      },
    };
    const adapter = new HermesAppServerAdapter(gateway as never, "/tmp");
    const started = await adapter.startTurn("stored-1", [{ type: "text", text: "repeat" }], "client-live-1");
    expect(started.items[0]?.clientId).toBe("client-live-1");

    historyMessages = [
      ...historyMessages,
      { role: "user", text: "repeat", row_id: 3 },
      { role: "assistant", text: "done", row_id: 4 },
    ];
    const reloaded = await adapter.loadThread("stored-1", true);
    expect(reloaded.turns[0]?.items[0]?.clientId).toBeNull();
    expect(reloaded.turns[1]?.items[0]?.clientId).toBe("client-live-1");
  });

  test("seeds activeByLive when resuming a running Hermes session so streaming deltas and completion emit", async () => {
    let eventHandler: ((event: Record<string, unknown>) => void) | null = null;
    const gateway = {
      onEvent(listener: (event: Record<string, unknown>) => void) {
        eventHandler = listener;
        return () => { eventHandler = null; };
      },
      async call(method: string) {
        if (method === "session.resume") return { session_id: "live-run", stored_session_id: "stored-run", running: true, message_count: 1, messages: [] };
        if (method === "session.history") return { count: 1, messages: [{ role: "user", text: "hello", row_id: 1 }] };
        if (method === "session.list") return { sessions: [{ id: "stored-run", title: "Run", preview: "hello", started_at: 1000, message_count: 1, source: "desktop" }] };
        throw new Error(`unexpected ${method}`);
      },
    };
    const adapter = new HermesAppServerAdapter(gateway as never, "/tmp");
    const notifications: Array<{ method: string; params: unknown }> = [];
    adapter.subscribeNotification((method, params) => notifications.push({ method, params }));

    const thread = await adapter.loadThread("stored-run", true);
    expect(thread.status.type).toBe("active");
    expect(thread.turns[0]?.status).toBe("inProgress");

    eventHandler?.({ type: "message.delta", session_id: "live-run", payload: { text: "streamed " } });
    eventHandler?.({ type: "message.complete", session_id: "live-run", payload: { text: "streamed reply", status: "complete" } });

    expect(notifications.map((entry) => entry.method)).toEqual([
      "item/started",
      "item/agentMessage/delta",
      "item/completed",
      "turn/completed",
    ]);
  });
});

import { LOGICAL_CLIENT_FIELD } from "@opencraft/app-host-protocol";

// The existing App Host id also owns platform settings, tasks and usage. A
// disabled engine is not a disconnected platform: initialize locally and only
// let the explicitly composed services answer requests on this transport.
export function createPlatformHostTransport(requestSettings) {
  let status = { state: "idle" };
  const messages = new Set();
  const statuses = new Set();
  const clients = new Set();
  const publish = (state) => {
    status = { state };
    for (const listener of statuses) listener(status);
  };
  const subscribe = (set, listener) => {
    set.add(listener);
    return () => set.delete(listener);
  };
  return {
    get status() {
      return status;
    },
    async connect(signal) {
      signal?.throwIfAborted();
      if (status.state === "closed") throw new Error("Platform transport is closed");
      publish("open");
    },
    subscribeMessage: (listener) => subscribe(messages, listener),
    subscribeStatus: (listener) => subscribe(statuses, listener),
    send(frame, signal) {
      return this.sendWithContext(frame, { sender: null }, signal);
    },
    async sendWithContext(raw, context, signal) {
      signal?.throwIfAborted();
      if (status.state !== "open") throw new Error("Platform transport is not open");
      const { id, method, params, [LOGICAL_CLIENT_FIELD]: client } = JSON.parse(raw);
      if (method === "runtime/client/disconnect") clients.delete(client);
      if (id === undefined) return;
      const reply = { jsonrpc: "2.0", id, [LOGICAL_CLIENT_FIELD]: client };
      try {
        context.resourceOwner?.assertCurrent();
        if (method === "initialize") {
          clients.add(client);
          reply.result = { serverInfo: { name: "OpenCraft Platform" }, capabilities: { extensions: {} } };
        } else if (!clients.has(client)) {
          reply.error = { code: -32600, message: "Client is not initialized" };
        } else {
          const result = await requestSettings(method, params);
          if (result === undefined)
            reply.error = { code: -32601, message: "Method unavailable on the platform-only host" };
          else reply.result = result;
        }
        context.resourceOwner?.assertCurrent();
      } catch (error) {
        try {
          context.resourceOwner?.assertCurrent();
        } catch {
          return;
        }
        delete reply.result;
        reply.error = { code: -32000, message: error instanceof Error ? error.message : "Platform request failed" };
      }
      if (!signal?.aborted && status.state === "open") {
        for (const listener of messages) listener(JSON.stringify(reply));
      }
    },
    async close() {
      publish("closed");
      statuses.clear();
      messages.clear();
      clients.clear();
    },
  };
}

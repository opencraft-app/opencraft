import type { CapabilitySession } from "./index.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

interface SmokeBinding {
  session: CapabilitySession & { execution: { inputId: string } };
  configuration: { url: string; http_headers: Record<string, string> };
  shell: { launcher: boolean; connection: boolean; pathEntry: boolean };
}

export async function checkAutomationSmoke(bindings: readonly SmokeBinding[], authorized: () => Promise<boolean>) {
  if (
    bindings.length !== 2 ||
    bindings.some((binding) => !binding) ||
    bindings[0].session.threadId === bindings[1].session.threadId
  )
    throw Error("Two active fixture turns required");
  const clients = bindings.map(({ configuration }) => {
    const client = new Client({ name: "opencraft-automation-release-smoke", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL(configuration.url), {
      requestInit: { headers: configuration.http_headers, signal: AbortSignal.timeout(5_000) },
    });
    return { client, transport };
  });
  const tool = { name: "automation_list", arguments: { limit: 1 } };
  try {
    if (!(await authorized())) throw Error("Fixture scope unavailable");
    const lists = await Promise.all(
      clients.map(async ({ client, transport }) => {
        await client.connect(transport);
        const reply = await client.callTool(tool);
        return (
          reply.isError !== true &&
          Array.isArray(reply.content) &&
          reply.content.some(
            (item) =>
              item.type === "text" &&
              (() => {
                try {
                  return Array.isArray(JSON.parse(item.text).items);
                } catch {
                  return false;
                }
              })(),
          )
        );
      }),
    );
    if (lists.some((ok) => !ok) || !(await authorized())) throw Error("Fixture MCP list unavailable");
    const cross = await Promise.all(
      bindings.map(async ({ configuration }, index) => {
        const sessionId = clients[1 - index].transport.sessionId;
        if (!sessionId) throw Error("MCP transport unavailable");
        const response = await fetch(configuration.url, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(5_000),
          headers: {
            ...configuration.http_headers,
            "mcp-session-id": sessionId,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: "crossed-transport", method: "tools/call", params: tool }),
        });
        await response.body?.cancel();
        return response.status;
      }),
    );
    if (!(await authorized())) throw Error("Fixture turn ended during the probe");
    return {
      version: 1,
      turns: bindings.map(({ session, shell }, i) => ({
        threadId: session.threadId,
        inputId: session.execution.inputId,
        authority: "execution-binding",
        list: lists[i],
        shell,
      })),
      crossedTransportStatus: cross,
    };
  } finally {
    await Promise.allSettled(
      clients.map(async ({ client, transport }) => {
        try {
          await transport.terminateSession();
        } finally {
          await client.close();
        }
      }),
    );
  }
}

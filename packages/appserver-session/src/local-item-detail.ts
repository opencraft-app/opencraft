import type { AppServerThreadItem } from "@opencraft/appserver-protocol";

const PREFIX = "client-history-item:";
export function localItemCursor(turnId: string, cursor: string | null): string {
  return PREFIX + encodeURIComponent(JSON.stringify({ turnId, cursor }));
}
export function parseLocalItemCursor(cursor: string): { turnId: string; cursor: string | null } | null {
  if (!cursor.startsWith(PREFIX)) return null;
  const value = JSON.parse(decodeURIComponent(cursor.slice(PREFIX.length)));
  if (typeof value.turnId !== "string" || !(value.cursor === null || typeof value.cursor === "string"))
    throw new Error("Invalid local history cursor");
  return value;
}

/** Retain identity and verified public metadata while releasing large bodies
 * from legacy Item pagination. The original bounded page is read on disclosure. */
export function deferredLocalItem(
  item: AppServerThreadItem,
  turnId: string,
  cursor: string | null,
): AppServerThreadItem {
  const retained = ["id", "type", "clientId", "status", "sender", "attachments", "startedAtMs", "completedAtMs"];
  return {
    ...Object.fromEntries(retained.flatMap((key) => (Object.hasOwn(item, key) ? [[key, item[key]]] : []))),
    ...(item.type === "userMessage"
      ? { content: [{ type: "text", text: "…" }] }
      : item.type === "agentMessage"
        ? { text: "…" }
        : {}),
    historyDetail: { cursor: localItemCursor(turnId, cursor) },
  } as AppServerThreadItem;
}

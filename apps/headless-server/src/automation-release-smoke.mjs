import { chmod } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { checkAutomationSmoke } from "@opencraft/session-capabilities/automation-smoke";

/** Only the Gateway's validated private runtime directory may publish this diagnostic. */
export async function openAutomationReleaseSmoke(directory, lookup, authorize) {
  let busy = false;
  const server = createServer({ headersTimeout: 5_000, requestTimeout: 8_000 }, async (req, res) => {
    const send = (status, body) =>
      res
        .writeHead(status, { "content-type": "application/json", "cache-control": "no-store" })
        .end(JSON.stringify(body));
    if (req.method !== "POST" || req.url !== "/automation" || req.headers.origin !== undefined)
      return send(404, { error: "unavailable" });
    if (busy) return send(409, { error: "probe_busy" });
    busy = true;
    try {
      let bytes = 0;
      const chunks = [];
      for await (const data of req) {
        bytes += data.length;
        if (bytes > 4_096) return send(413, { error: "too_large" });
        chunks.push(data);
      }
      const { threads } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (
        !Array.isArray(threads) ||
        threads.length !== 2 ||
        threads.some((id) => typeof id !== "string" || !/^bridge:codex:[a-zA-Z0-9-]{1,128}$/u.test(id))
      )
        return send(400, { error: "two_fixture_threads_required" });
      const current = threads.map(lookup);
      if (current.some((entry) => !entry)) return send(409, { error: "fixture_turn_not_ready" });
      const result = await checkAutomationSmoke(current, async () => {
        if (current.some((entry, index) => lookup(threads[index])?.session !== entry.session)) return false;
        return (await Promise.all(current.map((entry) => authorize(entry.session)))).every(Boolean);
      });
      return send(200, result);
    } catch {
      return send(409, { error: "fixture_probe_unavailable" });
    } finally {
      busy = false;
    }
  });
  const path = join(directory, "automation-smoke.sock");
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.off("error", reject);
      resolve();
    });
  });
  try {
    await chmod(path, 0o600);
  } catch (error) {
    server.close();
    throw error;
  }
  return {
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

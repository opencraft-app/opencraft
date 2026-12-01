import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:net";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

for (const firstAttachment of ["closed", "stalled"])
  for (const loseAfterSpawn of [false, true])
    test(`terminal probe ${firstAttachment} attachment retries only before commands, loss after spawn=${loseAfterSpawn}`, async (t) => {
      const root = await mkdtemp(join(tmpdir(), "terminal-probe-"));
      await mkdir(join(root, "endpoints"));
      await mkdir(join(root, "credentials"));
      await writeFile(join(root, "credentials/terminal.token"), "synthetic-probe-token", { mode: 0o600 });
      let connections = 0,
        spawns = 0;
      const server = createServer((socket) => {
        connections++;
        let buffer = "";
        socket.setEncoding("utf8");
        socket.on("data", (chunk) => {
          buffer += chunk;
          for (;;) {
            const end = buffer.indexOf("\n");
            if (end < 0) break;
            const request = JSON.parse(buffer.slice(0, end));
            buffer = buffer.slice(end + 1);
            if (request.type === "attach") {
              assert.equal(request.token, "synthetic-probe-token");
              if (connections === 1) {
                if (firstAttachment === "closed") socket.destroy();
                return;
              }
              socket.write(JSON.stringify({ type: "attached" }) + "\n");
              continue;
            }
            if (request.method === "process/spawn") {
              spawns++;
              if (loseAfterSpawn) {
                socket.destroy();
                return;
              }
            }
            const result =
              request.method === "process/attach"
                ? {
                    output: [
                      { deltaBase64: Buffer.from("OWNER_PID=123 OWNER_CGROUPNS=cgroup:[456]\n").toString("base64") },
                    ],
                    nextSequence: 1,
                  }
                : {};
            socket.write(JSON.stringify({ id: request.id, result }) + "\n");
          }
        });
      });
      await new Promise((resolve) => server.listen(join(root, "endpoints/terminal"), resolve));
      t.after(async () => {
        await new Promise((resolve) => server.close(resolve));
        await rm(root, { recursive: true, force: true });
      });
      const run = promisify(execFile)(
        process.execPath,
        [resolve("scripts/smoke/server/hands-terminal-probe.mjs"), "start", root],
        { env: { ...process.env, OPENCRAFT_GATEWAY_RUN_DIR: root }, timeout: 20000 },
      );
      if (loseAfterSpawn) await assert.rejects(run, (error) => error.stderr.includes("Owner disconnected"));
      else assert.equal(JSON.parse((await run).stdout).pid, "123");
      assert.equal(connections, 2);
      assert.equal(spawns, 1, "an ambiguous PTY command is never replayed");
    });

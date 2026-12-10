import assert from "node:assert/strict";
import test from "node:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkbenchStaticServer } from "../../apps/headless-server/src/serve-workbench-static.mjs";

test("desktop static server survives a file that stats but cannot be read", { skip: process.getuid?.() === 0 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "opencraft-static-unreadable-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<html></html>");
  await writeFile(join(root, "version.json"), "{}");
  await writeFile(join(root, "locked.txt"), "secret");
  await chmod(join(root, "locked.txt"), 0o000);
  const uncaught = [];
  const onUncaught = error => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  t.after(() => process.off("uncaughtException", onUncaught));
  const server = await createWorkbenchStaticServer({ root });
  t.after(() => server.close());
  const address = await server.listen({ host: "127.0.0.1", port: 0 });
  await fetch(`http://127.0.0.1:${address.port}/locked.txt`).then(r => r.arrayBuffer(), () => null);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(uncaught.map(error => error.code), []);
  const health = await fetch(`http://127.0.0.1:${address.port}/__opencraft_health`);
  assert.equal(health.status, 200);
});

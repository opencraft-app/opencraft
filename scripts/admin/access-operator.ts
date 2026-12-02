#!/usr/bin/env node
import { request } from "node:http";
import { isAbsolute } from "node:path";
import { accessOperatorSocket } from "../../apps/headless-server/src/access-operator.js";

const usage =
  "Usage: access-operator /absolute/data-dir list|audit\n" +
  "       access-operator /absolute/data-dir grant|revoke member|admin --actor ACTOR_ID\n" +
  "       access-operator /absolute/data-dir grant|revoke member|admin --binding PROVIDER SUBJECT";

function command(args: string[]) {
  const [directory, action, role, selector, ...target] = args;
  if (!directory || !isAbsolute(directory)) throw new Error(usage);
  const socketPath = accessOperatorSocket(directory);
  if ((action === "list" || action === "audit") && args.length === 2)
    return { socketPath, path: action === "list" ? "/members" : "/audit", method: "GET" };
  if ((action !== "grant" && action !== "revoke") || (role !== "member" && role !== "admin")) throw new Error(usage);
  const enabled = action === "grant";
  const selection =
    selector === "--actor" && target.length === 1
      ? { actorId: target[0] }
      : selector === "--binding" && target.length === 2
        ? { provider: target[0], subject: target[1] }
        : null;
  if (!selection) throw new Error(usage);
  const body = JSON.stringify({ ...selection, role, enabled });
  return { socketPath, path: "/members", method: "POST", body };
}

async function run(args: string[]) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return;
  }
  const { socketPath, path, method, body } = command(args);
  const result = await new Promise<string>((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path,
        method,
        signal: AbortSignal.timeout(15_000),
        headers: body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {},
      },
      (res) => {
        res.setEncoding("utf8");
        let output = "";
        res.on("data", (chunk: string) => (output += chunk));
        res.on("error", reject);
        res.on("end", () =>
          res.statusCode === 200
            ? resolve(output)
            : reject(new Error(`Operator request failed (${res.statusCode}): ${output}`)),
        );
      },
    );
    req.on("error", (error: NodeJS.ErrnoException) =>
      reject(new Error(`Cannot reach the instance access operator (${error.code ?? "connection error"})`)),
    );
    req.end(body);
  });
  console.log(result);
}

await run(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

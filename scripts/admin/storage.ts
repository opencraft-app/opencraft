#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  decodeStorageLedger,
  downgradeStorage,
  planStorageLedger,
  readStorageLedger,
} from "@opencraft/storage-node/offline-ledger";
import { prepareProductServerMigrations } from "@opencraft/storage-node/server-composition";
import { loadGatewayComposition } from "../container-deployment/gateway-composition.mjs";

const usage = [
  "storage ledger --data-dir DIR [--include FILE] [--exclude-dir NAME] --json",
  "storage plan --from LEDGER [--after LEDGER] --json",
  "storage downgrade --data-dir DIR --to LEDGER --forensic-dir DIR [--include FILE] [--exclude-dir NAME] --json",
].join("\n");
const option = { type: "string" } as const;
const read = (path: string) => JSON.parse(readFileSync(path, "utf8")) as unknown;

try {
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      "data-dir": option,
      from: option,
      after: option,
      to: option,
      "forensic-dir": option,
      include: { ...option, multiple: true },
      "exclude-dir": { ...option, multiple: true },
    },
  });
  const [command] = positionals;
  if (!command || values.help) process.stdout.write(usage + "\n");
  else {
    const allowed =
      command === "ledger"
        ? ["data-dir", "include", "exclude-dir"]
        : command === "plan"
          ? ["from", "after"]
          : command === "downgrade"
            ? ["data-dir", "to", "forensic-dir", "include", "exclude-dir"]
            : [];
    const seen = new Set<string>();
    if (
      positionals.length !== 1 ||
      !allowed.length ||
      tokens.some((token) => {
        if (token.kind !== "option") return false;
        const valid =
          (token.name === "json" || allowed.includes(token.name)) &&
          (!seen.has(token.name) || token.name === "include" || token.name === "exclude-dir");
        seen.add(token.name);
        return !valid;
      })
    )
      throw new Error(usage);
    const gateway = await loadGatewayComposition();
    try {
      const product = prepareProductServerMigrations(gateway?.composition.serverMigrations);
      const options = product ? { product } : {};
      const scope = {
        ...options,
        dataDir: values["data-dir"] ?? "",
        include: values.include ?? [],
        excludeDirs: values["exclude-dir"] ?? [],
      };
      const result =
        command === "ledger" && scope.dataDir
          ? readStorageLedger(scope)
          : command === "plan" && values.from
            ? planStorageLedger(
                decodeStorageLedger(read(values.from)),
                values.after ? decodeStorageLedger(read(values.after)) : undefined,
                options,
              )
            : command === "downgrade" && scope.dataDir && values.to && values["forensic-dir"]
              ? downgradeStorage(scope, decodeStorageLedger(read(values.to)), values["forensic-dir"])
              : undefined;
      if (!result) throw new Error(usage);
      process.stdout.write(JSON.stringify(result, null, 2) + "\n");
      if ("status" in result && result.status === "refused") process.exitCode = 1;
    } finally {
      await gateway?.composition.close();
    }
  }
} catch (error) {
  process.stderr.write(`storage: ${error instanceof Error ? error.message : "Offline command failed"}\n`);
  process.exitCode = 1;
}

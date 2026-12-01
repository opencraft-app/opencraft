import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { computeValdiInputFingerprint } from "../../../packages/valdi-artifacts/src/fingerprint.mjs";

export * from "../../../packages/valdi-artifacts/src/fingerprint.mjs";

function parsePlatformArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--platform" && argv[i + 1]) return argv[i + 1];
    if (argv[i]?.startsWith("--platform=")) return argv[i].slice("--platform=".length);
  }
  return "ios";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const platform = parsePlatformArg(process.argv.slice(2));
  const { inputFingerprint } = computeValdiInputFingerprint(undefined, platform);
  process.stdout.write(`${inputFingerprint}\n`);
}

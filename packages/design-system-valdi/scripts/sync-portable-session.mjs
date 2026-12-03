import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const valdiRoot = resolve(scriptDir, "..");
const repoRoot = resolve(valdiRoot, "../..");
const canonicalSourcePath = resolve(repoRoot, "packages/appserver-session/src/session-state-machine.ts");
const generatedTargetPath = resolve(valdiRoot, "src/presenters/PortableSessionStateMachine.generated.ts");

const banner = [
  "// AUTO-GENERATED from packages/appserver-session/src/session-state-machine.ts via scripts/sync-portable-session.mjs.",
  "// DO NOT EDIT MANUALLY — edit packages/appserver-session/src/session-state-machine.ts and run sync-portable-session.mjs.",
  "",
].join("\n");

const sourceBody = readFileSync(canonicalSourcePath, "utf8");
const expected = `${banner}${sourceBody}`;

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(generatedTargetPath, "utf8");
  } catch {
    console.error("PortableSessionStateMachine.generated.ts is missing; run sync-portable-session.mjs");
    process.exit(1);
  }
  if (current !== expected) {
    console.error(
      "PortableSessionStateMachine.generated.ts is out of sync with @opencraft/appserver-session; run: node packages/design-system-valdi/scripts/sync-portable-session.mjs",
    );
    process.exit(1);
  }
  console.log("Valdi portable session state machine is in sync with @opencraft/appserver-session.");
} else {
  writeFileSync(generatedTargetPath, expected, "utf8");
  console.log("Synced packages/design-system-valdi/src/presenters/PortableSessionStateMachine.generated.ts");
}

import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { buildClaudeAgentAcpRuntime } from "./package-claude-agent-acp-runtime.mjs";

/** Builds the native-history worker and bundled Claude ACP adapter next to the
 * Host entry that starts them. Source `.mjs` shims use `tsx` for development;
 * packaged Hosts receive self-contained bundles under the same names instead. */
export async function buildConnectedAgentHistoryRuntime(directory) {
  await Promise.all([
    build({
      entryPoints: [
        fileURLToPath(new URL("../../apps/local-agent-host/src/connected-agent-history.worker.ts", import.meta.url)),
      ],
      outfile: join(directory, "connected-agent-history-worker.mjs"),
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node26",
      logLevel: "warning",
    }),
    buildClaudeAgentAcpRuntime(directory),
  ]);
}

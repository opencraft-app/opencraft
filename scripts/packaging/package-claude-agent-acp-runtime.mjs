import { build } from "esbuild";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Bundles the pinned Claude Code ACP adapter next to the Host entry so
 * desktop and headless environments launch it directly with their built-in
 * Node runtime instead of fetching `@agentclientprotocol/claude-agent-acp`
 * over `npx -y` at conversation start.
 */
export async function buildClaudeAgentAcpRuntime(directory) {
  await build({
    entryPoints: [fileURLToPath(new URL("../../apps/local-agent-host/src/claude-agent-acp.entry.ts", import.meta.url))],
    outfile: join(directory, "claude-agent-acp-runtime.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    minify: true,
    legalComments: "eof",
    banner: {
      js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
    },
    logLevel: "warning",
  });
}

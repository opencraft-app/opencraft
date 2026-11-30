import { statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

function isExecutable(filePath: string): boolean {
  try {
    const info = statSync(filePath);
    if (!info.isFile()) return false;
    return process.platform === "win32" ? true : (info.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function resolveLocalClaudeExecutable(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.CLAUDE_CODE_EXECUTABLE?.trim() || env.OPENCRAFT_CLAUDE_EXECUTABLE?.trim();
  if (explicit && isExecutable(explicit)) return explicit;

  const binName = process.platform === "win32" ? "claude.exe" : "claude";
  const home = env.HOME || env.USERPROFILE || homedir();
  const candidates = [
    ...(env.PATH ?? "")
      .split(delimiter)
      .filter(Boolean)
      .map((dir) => join(dir, binName)),
    join(home, ".claude", "local", binName),
    join(home, ".local", "bin", binName),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ];
  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

if (!process.env.CLAUDE_CODE_EXECUTABLE?.trim()) {
  const found = resolveLocalClaudeExecutable(process.env);
  if (found) process.env.CLAUDE_CODE_EXECUTABLE = found;
}

import { serveAcp, type AcpProtocols } from "@agentclientprotocol/claude-agent-acp";
import packageJson from "@agentclientprotocol/claude-agent-acp/package.json" with { type: "json" };

if (process.argv.includes("--version") || process.argv.includes("-v")) {
  process.stdout.write(`${packageJson.version}\n`);
  process.exit(0);
}

// Keep stdout strictly reserved for ACP JSON-RPC frames.
console.log = console.error;
console.info = console.error;
console.warn = console.error;
console.debug = console.error;

process.on("unhandledRejection", (reason, promise) => {
  console.error("Unhandled Rejection at:", promise, "reason:", reason);
});

const rawProtocol = process.env.CLAUDE_AGENT_ACP_PROTOCOL?.trim();
const protocols: AcpProtocols = rawProtocol === "v1" || rawProtocol === "v2" ? rawProtocol : "auto";
const acp = serveAcp(undefined, { protocols });

async function shutdown(): Promise<void> {
  await acp.dispose().catch((err) => {
    console.error("Error during Claude ACP cleanup:", err);
  });
  process.exit(0);
}

void acp.closed.then(shutdown);
process.on("SIGTERM", () => {
  void shutdown();
});
process.on("SIGINT", () => {
  void shutdown();
});
process.stdin.resume();

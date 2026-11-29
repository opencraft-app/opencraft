import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

function sanitizeSlugSegment(value) {
  const cleaned = String(value || "dev")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return (cleaned || "dev").slice(0, 36);
}

export function detectGitWorktreeBranch(repoRoot) {
  try {
    const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (branch && branch !== "HEAD") return branch;
    const sha = execFileSync("git", ["rev-parse", "--short=8", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return sha ? `detached-${sha}` : "detached";
  } catch {
    return "local";
  }
}

/**
 * Keep `userDataDir` short enough on macOS/Linux so `${userDataDir}/opencraft-daemon.sock`
 * always stays well under Darwin's 104-byte `sockaddr_un.sun_path` kernel limit,
 * even when the git worktree itself lives under a deeply nested directory.
 */
function selectShortProfileRoot(rootDigest, explicitBaseDir) {
  if (explicitBaseDir) return resolve(explicitBaseDir);
  const homeCandidate = join(homedir(), ".cache/oc-dev", rootDigest);
  const daemonSockLength = Buffer.byteLength(join(homeCandidate, "u/opencraft-daemon.sock"), "utf8");
  if (daemonSockLength <= 96) {
    return homeCandidate;
  }
  return join("/tmp", `oc-dev-${rootDigest}`);
}

export function resolveWorktreeDevEnvironment({
  repoRoot,
  branchName,
  baseDir,
} = {}) {
  const resolvedRoot = (() => {
    const candidate = resolve(repoRoot ?? process.cwd());
    try {
      return realpathSync(candidate);
    } catch {
      return candidate;
    }
  })();

  const branch = (branchName?.trim() || detectGitWorktreeBranch(resolvedRoot)).trim();
  const rootDigest = createHash("sha1").update(resolvedRoot).digest("hex").slice(0, 10);
  const slug = `${sanitizeSlugSegment(branch)}-${rootDigest.slice(0, 8)}`;
  const containerRoot = selectShortProfileRoot(rootDigest, baseDir);

  void tmpdir;
  return {
    repoRoot: resolvedRoot,
    branch,
    devLabel: branch,
    slug,
    rootDir: containerRoot,
    userDataDir: join(containerRoot, "u"),
    opencraftHomeDir: join(containerRoot, "home"),
    loopbackStateFile: join(containerRoot, "loopback-origin.json"),
  };
}

export function allocateFreePort(host = "127.0.0.1") {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", reject);
    server.listen({ host, port: 0 }, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Failed to allocate TCP port")));
        return;
      }
      const { port } = address;
      server.close((closeError) => {
        if (closeError) reject(closeError);
        else resolvePort(port);
      });
    });
  });
}

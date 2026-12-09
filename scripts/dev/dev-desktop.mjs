#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, watch } from "node:fs";
import { request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import { bundleDesktopHost } from "../../apps/desktop/build-host.mjs";
import { resolveWorktreeDevEnvironment } from "./worktree-dev-env.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../..");
const desktopRoot = join(repoRoot, "apps/desktop");
const workbenchWebRoot = join(repoRoot, "apps/workbench-web");

/** Chromium writes the chosen port here when started with --remote-debugging-port=0. */
async function waitForDevToolsPort(userDataDir, timeoutMs = 20_000) {
  const file = join(userDataDir, "DevToolsActivePort");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const port = Number(readFileSync(file, "utf8").split(/\r?\n/u, 1)[0]);
      if (Number.isSafeInteger(port) && port > 0 && port <= 65_535) return port;
    } catch {
      // The file is published once DevTools is actually listening.
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("Electron did not publish its DevTools port");
}

export function parseDevDesktopArgs(argv = process.argv.slice(2)) {
  let cleanProfile = false;
  let cdpPort = null;
  let vitePort = null;
  let smokeExitAfterReady = false;
  const electronArgs = [];

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--clean") cleanProfile = true;
    else if (arg === "--smoke-ready") smokeExitAfterReady = true;
    else if (arg === "--cdp-port" && argv[index + 1]) cdpPort = Number.parseInt(argv[++index], 10);
    else if (arg === "--port" && argv[index + 1]) vitePort = Number.parseInt(argv[++index], 10);
    else if (arg === "--help" || arg === "-h") {
      console.log("Usage: npm run dev:desktop -- [--clean] [--port <vitePort>] [--cdp-port <port>] [--smoke-ready]");
      process.exit(0);
    } else {
      electronArgs.push(arg);
    }
  }

  return { cleanProfile, cdpPort, vitePort, smokeExitAfterReady, electronArgs };
}

function runStep(label, command, args, cwd = repoRoot) {
  console.log(`[dev:desktop] ${label}...`);
  const result = spawnSync(command, args, { cwd, stdio: "inherit", env: process.env });
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? 1}`);
  }
}

function isLoopbackHostRoute(pathname) {
  return (
    pathname === "/setup" ||
    pathname === "/__opencraft_health" ||
    pathname.startsWith("/__opencraft_account") ||
    pathname.startsWith("/__opencraft_auth") ||
    pathname.startsWith("/__opencraft_assets/")
  );
}

function createElectronLoopbackProxyPlugin(loopbackStateFile) {
  let cachedOrigin = null;
  const resolveLoopbackOrigin = () => {
    if (cachedOrigin) return cachedOrigin;
    try {
      const parsed = JSON.parse(readFileSync(loopbackStateFile, "utf8"));
      if (typeof parsed?.loopbackOrigin === "string" && parsed.loopbackOrigin.startsWith("http://127.0.0.1:")) {
        cachedOrigin = parsed.loopbackOrigin;
      }
    } catch {
      // Loopback host may still be starting during early preflight.
    }
    return cachedOrigin;
  };

  return {
    name: "opencraft-electron-dev-loopback-proxy",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url || "/";
        const pathname = rawUrl.split("?")[0] || "/";
        if (!isLoopbackHostRoute(pathname)) {
          next();
          return;
        }
        const origin = resolveLoopbackOrigin();
        if (!origin) {
          res.statusCode = 503;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "electron_loopback_starting" }));
          return;
        }
        const target = new URL(rawUrl, origin);
        const proxyReq = httpRequest(
          target,
          {
            method: req.method,
            headers: {
              ...req.headers,
              host: target.host,
            },
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
            proxyRes.pipe(res);
          },
        );
        proxyReq.on("error", (error) => {
          cachedOrigin = null;
          if (!res.headersSent) {
            res.statusCode = 502;
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ error: error.message }));
          } else {
            res.destroy(error);
          }
        });
        req.pipe(proxyReq);
      });
    },
  };
}

function resolveElectronBinary() {
  const override = process.env.OPENCRAFT_ELECTRON_EXECUTABLE?.trim();
  if (override) return resolve(override);
  const distribution = process.env.OPENCRAFT_ELECTRON_DISTRIBUTION?.trim();
  if (distribution) {
    const candidate =
      process.platform === "darwin"
        ? join(resolve(distribution), "Electron.app/Contents/MacOS/Electron")
        : join(resolve(distribution), process.platform === "win32" ? "electron.exe" : "electron");
    if (existsSync(candidate)) return candidate;
  }
  const requireFromDesktop = createRequire(join(desktopRoot, "package.json"));
  return requireFromDesktop("electron");
}

async function terminateWorktreeDaemonAndWait(userDataDir, timeoutMs = 4_000) {
  const sockPath = join(userDataDir, "opencraft-daemon.sock");
  const findPids = () => {
    const res = spawnSync("pgrep", ["-f", sockPath], { encoding: "utf8" });
    if (res.status !== 0 || !res.stdout) return [];
    return res.stdout
      .split(/\s+/u)
      .map((line) => Number.parseInt(line, 10))
      .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
  };
  const initialPids = findPids();
  if (initialPids.length === 0) return;
  for (const pid of initialPids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* Already exited. */
    }
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && findPids().length > 0) {
    await new Promise((r) => setTimeout(r, 100));
  }
  for (const pid of findPids()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* Already exited. */
    }
  }
}

function terminateElectronAndWait(child, timeoutMs = 5_000) {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((resolveExit) => {
    let forceTimer = null;
    const onExit = () => {
      if (forceTimer) clearTimeout(forceTimer);
      resolveExit();
    };
    child.once("exit", onExit);
    if (!child.killed) {
      child.kill("SIGTERM");
    }
    forceTimer = setTimeout(() => {
      if (child.exitCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          /* Already exited. */
        }
      }
    }, timeoutMs);
    forceTimer.unref?.();
  });
}

async function isRendererWorkbenchMounted(cdpPort, expectedOrigin) {
  const { chromium } = await import("playwright");
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  try {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (!page.url().startsWith(expectedOrigin)) continue;
        await page.waitForSelector("[data-app-shell-sidebar-trigger]", { timeout: 20_000 });
        const title = await page.title();
        return { ok: true, url: page.url(), title };
      }
    }
    return { ok: false, url: "", title: "" };
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function runDevDesktop(options = parseDevDesktopArgs()) {
  const worktreeEnv = resolveWorktreeDevEnvironment({ repoRoot });
  if (options.cleanProfile) {
    rmSync(worktreeEnv.rootDir, { recursive: true, force: true });
  }
  mkdirSync(worktreeEnv.userDataDir, { recursive: true });
  mkdirSync(worktreeEnv.opencraftHomeDir, { recursive: true });
  rmSync(worktreeEnv.loopbackStateFile, { force: true });

  runStep("Preparing DSH runtime", "node", ["scripts/packaging/prepare-dsh-runtime.mjs"]);
  runStep("Building preview bridge", "npm", ["run", "build:preview-bridge"]);
  runStep("Checking desktop tray icons", "node", ["build-tray.mjs"], desktopRoot);
  runStep("Checking native speech helper", "node", ["build-native-speech.mjs"], desktopRoot);
  runStep("Building OpenCraft daemon", "npm", ["run", "build", "--workspace", "@opencraft/opencraft-daemon"]);
  console.log("[dev:desktop] Bundling Electron Main + Preload...");
  await bundleDesktopHost();

  const requestedVitePort = options.vitePort ?? 0;
  const requestedCdpPort = options.cdpPort ?? 0;
  if (requestedCdpPort === 0) rmSync(join(worktreeEnv.userDataDir, "DevToolsActivePort"), { force: true });

  process.env.OPENCRAFT_BUILD_TARGET = "electron";
  const previousCwd = process.cwd();
  process.chdir(workbenchWebRoot);
  const viteServer = await createViteServer({
    root: workbenchWebRoot,
    configFile: join(workbenchWebRoot, "vite.config.ts"),
    mode: "development",
    plugins: [createElectronLoopbackProxyPlugin(worktreeEnv.loopbackStateFile)],
    server: {
      host: "127.0.0.1",
      port: requestedVitePort,
      // Port 0 lets Vite bind atomically; the printed URL below is the address
      // that actually got selected.
      strictPort: requestedVitePort !== 0,
    },
  });
  await viteServer.listen();
  process.chdir(previousCwd);
  const viteAddress = viteServer.httpServer?.address();
  if (!viteAddress || typeof viteAddress === "string") throw new Error("Vite did not expose a TCP address");
  const viteOrigin = `http://127.0.0.1:${viteAddress.port}`;

  let hostRebuildTimer = null;
  let hostRebuilding = false;
  let hostWatcher = null;
  try {
    hostWatcher = watch(join(desktopRoot, "src"), { recursive: true }, (_event, filename) => {
      if (!filename || (!filename.endsWith(".ts") && !filename.endsWith(".json"))) return;
      if (hostRebuildTimer) clearTimeout(hostRebuildTimer);
      hostRebuildTimer = setTimeout(async () => {
        if (hostRebuilding) return;
        hostRebuilding = true;
        try {
          await bundleDesktopHost();
          console.log(
            `[dev:desktop] Rebuilt dist-host after ${filename} changed (restart Electron to apply Main changes)`,
          );
        } catch (error) {
          console.error("[dev:desktop] Host rebuild failed:", error instanceof Error ? error.message : String(error));
        } finally {
          hostRebuilding = false;
        }
      }, 200);
    });
  } catch {
    // Recursive fs.watch is best-effort.
  }

  const electronBinary = resolveElectronBinary();

  const childEnv = {
    ...process.env,
    OPENCRAFT_HOME: worktreeEnv.opencraftHomeDir,
    OPENCRAFT_DEV_WORKTREE_LABEL: worktreeEnv.devLabel,
    OPENCRAFT_DEV_RENDERER_ORIGIN: viteOrigin,
    OPENCRAFT_DEV_LOOPBACK_STATE_FILE: worktreeEnv.loopbackStateFile,
  };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const electronChild = spawn(
    electronBinary,
    [
      desktopRoot,
      `--user-data-dir=${worktreeEnv.userDataDir}`,
      `--remote-debugging-port=${requestedCdpPort}`,
      ...options.electronArgs,
    ],
    {
      cwd: desktopRoot,
      stdio: "inherit",
      env: childEnv,
    },
  );

  let cdpPort = requestedCdpPort;
  if (cdpPort === 0) {
    try {
      cdpPort = await waitForDevToolsPort(worktreeEnv.userDataDir);
    } catch (error) {
      await terminateElectronAndWait(electronChild);
      await viteServer.close().catch(() => {});
      throw error;
    }
  }
  console.log(
    [
      "",
      `[dev:desktop] Worktree:        ${worktreeEnv.branch} (${worktreeEnv.slug})`,
      `[dev:desktop] Vite HMR URL:    ${viteOrigin}`,
      `[dev:desktop] Isolated Data:   ${worktreeEnv.rootDir}`,
      `[dev:desktop] CDP Port:        127.0.0.1:${cdpPort}`,
      "",
    ].join("\n"),
  );

  let shuttingDown = false;
  const shutdown = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (hostRebuildTimer) clearTimeout(hostRebuildTimer);
    hostWatcher?.close();
    // Always wait for Electron to fully exit BEFORE closing Vite so an in-flight
    // renderer loadURL never sees ERR_FAILED and pops an error dialog.
    await terminateElectronAndWait(electronChild);
    await terminateWorktreeDaemonAndWait(worktreeEnv.userDataDir);
    await viteServer.close().catch(() => {});
    process.exit(exitCode);
  };

  process.on("SIGINT", () => {
    void shutdown(0);
  });
  process.on("SIGTERM", () => {
    void shutdown(0);
  });

  if (options.smokeExitAfterReady) {
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      if (electronChild.exitCode !== null) {
        await shutdown(electronChild.exitCode || 1);
        return;
      }
      if (existsSync(worktreeEnv.loopbackStateFile)) {
        try {
          const healthRes = await fetch(`${viteOrigin}/__opencraft_health`);
          if (healthRes.ok) {
            const mounted = await isRendererWorkbenchMounted(cdpPort, viteOrigin);
            if (mounted.ok) {
              console.log(
                `[dev:desktop] Smoke ready verified: Workbench mounted at ${mounted.url} (${JSON.stringify(mounted.title)})`,
              );
              await shutdown(0);
              return;
            }
          }
        } catch {
          // Keep polling until deadline.
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    console.error("[dev:desktop] Timed out waiting for Electron Workbench mount");
    await shutdown(1);
    return;
  }

  electronChild.on("exit", (code) => {
    void shutdown(code ?? 0);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runDevDesktop();
}

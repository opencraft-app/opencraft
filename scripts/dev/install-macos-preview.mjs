#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../..");
const desktopReleaseRoot = join(repoRoot, "apps/desktop/release");
const previewAppName = "OpenCraft Preview.app";

export function parseInstallMacPreviewArgs(argv = process.argv.slice(2)) {
  let destDir = "/Applications";
  let relaunch = false;
  let skipBuild = false;
  let smoke = false;
  let arch = process.arch === "x64" ? "x64" : "arm64";

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--relaunch") relaunch = true;
    else if (arg === "--skip-build") skipBuild = true;
    else if (arg === "--smoke") smoke = true;
    else if (arg === "--arm64") arch = "arm64";
    else if (arg === "--x64") arch = "x64";
    else if (arg === "--dest" && argv[index + 1]) {
      destDir = resolve(argv[++index]);
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: npm run install:mac:preview -- [--relaunch] [--smoke] [--skip-build] [--dest /Applications] [--arm64|--x64]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { destDir, relaunch, skipBuild, smoke, arch };
}

function readGitMetadata(cwd) {
  try {
    const commit = execFileSync("git", ["rev-parse", "--short=10", "HEAD"], {
      cwd,
      encoding: "utf8",
    }).trim();
    const dirty =
      execFileSync("git", ["status", "--porcelain"], {
        cwd,
        encoding: "utf8",
      }).trim().length > 0;
    const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      encoding: "utf8",
    }).trim();
    return {
      revision: dirty ? `${commit}-dirty` : commit,
      branch,
      builtAt: new Date().toISOString(),
    };
  } catch {
    return { revision: "unknown", branch: "unknown", builtAt: new Date().toISOString() };
  }
}

function setPlistKey(plistPath, key, value) {
  const add = spawnSync("/usr/libexec/PlistBuddy", ["-c", `Add :${key} string ${value}`, plistPath], {
    stdio: "ignore",
  });
  if (add.status !== 0) {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :${key} ${value}`, plistPath], {
      stdio: "ignore",
    });
  }
}

async function runPackagedAppSmoke(appBundlePath) {
  const { _electron: electron } = await import("playwright");
  const userDataDir = mkdtempSync(join(tmpdir(), "opencraft-preview-smoke-"));
  const executablePath = join(appBundlePath, "Contents/MacOS/OpenCraft Preview");
  const app = await electron.launch({
    executablePath,
    args: [`--user-data-dir=${userDataDir}`],
  });
  try {
    const page = await app.firstWindow();
    await page.waitForSelector("[data-app-shell-sidebar-trigger]", { timeout: 25_000 });
    const bounds = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return win ? win.getBounds() : null;
    });
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      throw new Error(`Invalid main window bounds during smoke: ${JSON.stringify(bounds)}`);
    }
    console.log(`[install:mac:preview] Smoke passed (${bounds.width}x${bounds.height})`);
  } finally {
    await app.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

function findRunningPreviewPids(installedAppPath) {
  const binaryPrefix = join(installedAppPath, "Contents/MacOS/OpenCraft Preview");
  const result = spawnSync("pgrep", ["-f", binaryPrefix], { encoding: "utf8" });
  if (result.status !== 0 || !result.stdout) return [];
  return result.stdout
    .split(/\s+/u)
    .map((entry) => Number.parseInt(entry, 10))
    .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
}

export async function installMacosPreview(options = parseInstallMacPreviewArgs()) {
  if (process.platform !== "darwin") {
    throw new Error("install:mac:preview requires macOS");
  }

  const startedAt = Date.now();
  if (!options.skipBuild) {
    console.log(`[install:mac:preview] Building macOS (${options.arch}) OpenCraft Preview...`);
    const result = spawnSync("npm", ["run", `package:electron:mac:${options.arch}:preview`], {
      cwd: repoRoot,
      stdio: "inherit",
      env: {
        ...process.env,
        OPENCRAFT_ELECTRON_STOCK_DESKTOP: process.env.OPENCRAFT_ELECTRON_STOCK_DESKTOP ?? "1",
      },
    });
    if (result.status !== 0) {
      throw new Error(`Preview build failed with status ${result.status ?? 1}`);
    }
  }

  const builtAppDir = options.arch === "arm64" ? "mac-arm64" : "mac";
  const builtAppPath = join(desktopReleaseRoot, "preview", builtAppDir, previewAppName);
  if (!existsSync(builtAppPath)) {
    throw new Error(`Built app bundle not found at ${builtAppPath}`);
  }

  const metadata = readGitMetadata(repoRoot);
  const infoPlist = join(builtAppPath, "Contents/Info.plist");
  setPlistKey(infoPlist, "OpenCraftBuildRevision", metadata.revision);
  setPlistKey(infoPlist, "OpenCraftBuildBranch", metadata.branch);
  setPlistKey(infoPlist, "OpenCraftBuildTimestamp", metadata.builtAt);

  execFileSync("codesign", ["--force", "--deep", "--sign", "-", builtAppPath], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", builtAppPath], { stdio: "inherit" });

  if (options.smoke) {
    await runPackagedAppSmoke(builtAppPath);
  }

  const targetAppPath = join(options.destDir, previewAppName);
  const stagingAppPath = join(options.destDir, `.OpenCraft Preview.staging.${process.pid}.app`);
  const backupAppPath = join(tmpdir(), `OpenCraft Preview.backup.${process.pid}.app`);
  rmSync(stagingAppPath, { recursive: true, force: true });
  rmSync(backupAppPath, { recursive: true, force: true });

  try {
    execFileSync("ditto", [builtAppPath, stagingAppPath], { stdio: "inherit" });
    spawnSync("/usr/bin/xattr", ["-dr", "com.apple.quarantine", stagingAppPath], { stdio: "ignore" });
    if (existsSync(targetAppPath)) {
      renameSync(targetAppPath, backupAppPath);
    }
    renameSync(stagingAppPath, targetAppPath);
  } catch (error) {
    if (!existsSync(targetAppPath) && existsSync(backupAppPath)) {
      try {
        renameSync(backupAppPath, targetAppPath);
      } catch {
        /* Best-effort rollback. */
      }
    }
    throw error;
  } finally {
    rmSync(stagingAppPath, { recursive: true, force: true });
    rmSync(backupAppPath, { recursive: true, force: true });
    if (!options.skipBuild) {
      rmSync(desktopReleaseRoot, { recursive: true, force: true });
    }
  }

  execFileSync("codesign", ["--verify", "--deep", "--strict", targetAppPath], { stdio: "inherit" });
  const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(
    `[install:mac:preview] Installed ${targetAppPath} (${metadata.branch} @ ${metadata.revision}) in ${elapsedSeconds}s`,
  );

  const runningPids = findRunningPreviewPids(targetAppPath);
  if (options.relaunch) {
    if (runningPids.length > 0) {
      spawnSync("osascript", ["-e", 'tell application id "app.opencraft.desktop.preview" to quit'], {
        stdio: "ignore",
      });
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline && findRunningPreviewPids(targetAppPath).length > 0) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
      }
    }
    execFileSync("open", ["-a", targetAppPath], { stdio: "inherit" });
    console.log("[install:mac:preview] Relaunched OpenCraft Preview.app");
  } else if (runningPids.length > 0) {
    console.log(
      `[install:mac:preview] Existing OpenCraft Preview process detected (PID: ${runningPids.join(", ")}). Quit (Cmd+Q) and reopen, or pass --relaunch.`,
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await installMacosPreview();
}

#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const iosRoot = resolve(scriptDir, "..");
const repoRoot = resolve(iosRoot, "../..");

export function parseInstallIosDeviceArgs(argv = process.argv.slice(2)) {
  let device = process.env.OPENCRAFT_IOS_DEVICE?.trim() || null;
  let configuration = "Debug";
  let bundleId = process.env.OPENCRAFT_IOS_BUNDLE_ID?.trim() || "dev.opencraft.workbench";
  let teamId = process.env.APPLE_TEAM_ID?.trim() || null;
  let launch = true;
  let listOnly = false;

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--device" && argv[index + 1]) device = argv[++index].trim();
    else if (arg === "--release") configuration = "Release";
    else if (arg === "--debug") configuration = "Debug";
    else if (arg === "--bundle-id" && argv[index + 1]) bundleId = argv[++index].trim();
    else if (arg === "--team-id" && argv[index + 1]) teamId = argv[++index].trim();
    else if (arg === "--no-launch") launch = false;
    else if (arg === "--list-devices") listOnly = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: npm run install:ios:device -- [--device <name|udid>] [--team-id <TEAMID>] [--release] [--no-launch] [--list-devices]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { device, configuration, bundleId, teamId, launch, listOnly };
}

function discoverConnectedIosDevices() {
  const scratchDir = mkdtempSync(join(tmpdir(), "opencraft-devicectl-"));
  const jsonPath = join(scratchDir, "devices.json");
  try {
    execFileSync("xcrun", ["devicectl", "list", "devices", "--json-output", jsonPath], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    const payload = JSON.parse(readFileSync(jsonPath, "utf8"));
    const rawDevices = payload?.result?.devices ?? [];
    return rawDevices
      .filter((entry) => {
        const platform = entry?.hardwareProperties?.platform ?? "";
        const pairing = entry?.connectionProperties?.pairingState ?? "";
        const tunnelState = entry?.connectionProperties?.tunnelState ?? "";
        return (platform === "iOS" || platform === "iPadOS") && pairing === "paired" && tunnelState !== "unavailable";
      })
      .map((entry) => ({
        identifier: entry.identifier,
        udid: entry?.hardwareProperties?.udid ?? entry.identifier,
        name: entry?.deviceProperties?.name ?? "iOS Device",
        model: entry?.hardwareProperties?.marketingName ?? entry?.hardwareProperties?.productType ?? "iOS",
        osVersion: entry?.deviceProperties?.osVersionNumber ?? "",
      }));
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }
}

function detectAppleDevelopmentTeamId() {
  const out = spawnSync("security", ["find-identity", "-v", "-p", "codesigning"], {
    encoding: "utf8",
  });
  if (out.status !== 0 || !out.stdout) return null;
  const match = out.stdout.match(/"Apple Development: [^"]*\(([A-Z0-9]{10})\)"/u);
  return match ? match[1] : null;
}

export function installIosDevice(options = parseInstallIosDeviceArgs()) {
  if (process.platform !== "darwin") {
    throw new Error("install:ios:device requires macOS with Xcode");
  }

  const devices = discoverConnectedIosDevices();
  if (options.listOnly) {
    if (devices.length === 0) {
      console.log("[install:ios:device] No paired physical iOS/iPadOS devices detected.");
    } else {
      for (const dev of devices) {
        console.log(`- ${dev.name} (${dev.model}, iOS ${dev.osVersion}) udid=${dev.udid} id=${dev.identifier}`);
      }
    }
    return;
  }

  const selectedDevice = options.device
    ? devices.find(
        (dev) =>
          dev.identifier === options.device ||
          dev.udid === options.device ||
          dev.name.toLowerCase() === options.device.toLowerCase(),
      )
    : devices[0];

  if (!selectedDevice) {
    throw new Error(
      devices.length === 0
        ? "No connected & paired physical iPhone/iPad found. Connect via USB/Wi-Fi, trust this Mac, and retry."
        : `Device "${options.device}" not found. Connected: ${devices.map((d) => `${d.name} (${d.udid})`).join(", ")}`,
    );
  }

  const teamId = options.teamId || detectAppleDevelopmentTeamId();
  if (!teamId) {
    throw new Error(
      "Could not auto-detect Apple Development Team ID from Keychain. Pass --team-id <TEAMID> or set APPLE_TEAM_ID.",
    );
  }

  console.log(`[install:ios:device] Target: ${selectedDevice.name} (${selectedDevice.model}) | Team: ${teamId}`);

  const valdiStep = spawnSync("node", [join(iosRoot, "scripts/build-valdi-ios.mjs")], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  if (valdiStep.status !== 0) {
    throw new Error("Failed to prepare OpenCraftValdi.xcframework");
  }
  const verifyValdiStep = spawnSync("node", [join(iosRoot, "scripts/build-valdi-ios.mjs"), "--verify-only"], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  if (verifyValdiStep.status !== 0) {
    throw new Error("OpenCraftValdi.xcframework verification failed");
  }

  const webStep = spawnSync("node", [join(iosRoot, "scripts/stage-web-workbench.mjs")], {
    cwd: iosRoot,
    stdio: "inherit",
  });
  if (webStep.status !== 0) {
    throw new Error("Failed to stage mobile WebBundle");
  }

  const derivedData = process.env.OPENCRAFT_IOS_DEVICE_DERIVED_DATA
    ? resolve(process.env.OPENCRAFT_IOS_DEVICE_DERIVED_DATA)
    : join(iosRoot, "Build/Device");
  const valdiFlags = [
    "OTHER_CFLAGS=$(inherited) -DOPENCRAFT_ENABLE_VALDI_XCFRAMEWORK=1",
    "OTHER_LDFLAGS=$(inherited) -framework OpenCraftValdi",
  ];

  const xcodeArgs = [
    "-project",
    "OpenCraft.xcodeproj",
    "-scheme",
    "OpenCraft",
    "-configuration",
    options.configuration,
    "-destination",
    `id=${selectedDevice.udid}`,
    "-derivedDataPath",
    derivedData,
    "-allowProvisioningUpdates",
    "CODE_SIGN_STYLE=Automatic",
    `DEVELOPMENT_TEAM=${teamId}`,
    `PRODUCT_BUNDLE_IDENTIFIER=${options.bundleId}`,
    ...valdiFlags,
    "build",
  ];

  console.log(`[install:ios:device] Building ${options.configuration} app for ${selectedDevice.name}...`);
  const buildResult = spawnSync("xcodebuild", xcodeArgs, { cwd: iosRoot, stdio: "inherit" });
  if (buildResult.status !== 0) {
    throw new Error(`xcodebuild failed with status ${buildResult.status ?? 1}`);
  }

  const appPath = join(derivedData, `Build/Products/${options.configuration}-iphoneos/OpenCraft.app`);
  if (!existsSync(appPath)) {
    throw new Error(`Built device app bundle not found at ${appPath}`);
  }
  const embeddedBinary = join(appPath, "Frameworks/OpenCraftValdi.framework/OpenCraftValdi");
  const embeddedModule = join(appPath, "Frameworks/OpenCraftValdi.framework/opencraft_design_valdi.valdimodule");
  if (!existsSync(embeddedBinary) || !existsSync(embeddedModule)) {
    throw new Error(
      `Mandatory OpenCraftValdi.framework is missing from ${appPath}/Frameworks; refusing degraded install.`,
    );
  }

  console.log(`[install:ios:device] Installing ${appPath} onto ${selectedDevice.name}...`);
  execFileSync("xcrun", ["devicectl", "device", "install", "app", "--device", selectedDevice.identifier, appPath], {
    stdio: "inherit",
  });

  if (options.launch) {
    execFileSync(
      "xcrun",
      [
        "devicectl",
        "device",
        "process",
        "launch",
        "--terminate-existing",
        "--device",
        selectedDevice.identifier,
        options.bundleId,
      ],
      { stdio: "inherit" },
    );
    console.log(`[install:ios:device] Launched ${options.bundleId} on ${selectedDevice.name}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  installIosDevice();
}

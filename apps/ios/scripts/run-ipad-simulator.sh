#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

bash scripts/build-simulator.sh "$@"

derived_data="${OPENCRAFT_IOS_DERIVED_DATA:-$PWD/Build/Simulator}"
app_path="$derived_data/Build/Products/Debug-iphonesimulator/OpenCraft.app"
bundle_id="dev.opencraft.workbench"

target_udid="${OPENCRAFT_SIMULATOR_UDID:-}"
if [[ -z "$target_udid" ]]; then
  target_udid="$(xcrun simctl list devices available -j | node -e '
    const fs = require("node:fs");
    const data = JSON.parse(fs.readFileSync(0, "utf8"));
    const all = Object.entries(data.devices).flatMap(([runtime, list]) =>
      list.filter(d => d.isAvailable).map(d => ({ ...d, runtime }))
    );
    const bootedIpad = all.find(d => d.state === "Booted" && /iPad/i.test(d.name));
    if (bootedIpad) { process.stdout.write(bootedIpad.udid); process.exit(0); }
    const ipads = all.filter(d => /iPad/i.test(d.name)).sort((a, b) => b.runtime.localeCompare(a.runtime));
    if (ipads[0]) { process.stdout.write(ipads[0].udid); process.exit(0); }
    const booted = all.find(d => d.state === "Booted");
    if (booted) { process.stdout.write(booted.udid); process.exit(0); }
    process.exit(1);
  ')"
fi

echo "Booting iPad Simulator (${target_udid})…"
xcrun simctl boot "$target_udid" 2>/dev/null || true
open -a Simulator --args -CurrentDeviceUDID "$target_udid" || true
xcrun simctl bootstatus "$target_udid" -b

echo "Installing ${app_path}…"
xcrun simctl install "$target_udid" "$app_path"

if [[ -n "${OPENCRAFT_INITIAL_SOURCE_URL:-}" ]]; then
  SIMCTL_CHILD_OPENCRAFT_INITIAL_SOURCE_URL="$OPENCRAFT_INITIAL_SOURCE_URL" \
    xcrun simctl launch --terminate-running-process "$target_udid" "$bundle_id"
else
  xcrun simctl launch --terminate-running-process "$target_udid" "$bundle_id"
fi

echo "Launched $bundle_id on Simulator $target_udid"

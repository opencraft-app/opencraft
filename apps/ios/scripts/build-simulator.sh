#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
repo_root="$(cd ../.. && pwd)"

if [[ "$(uname -s)" != "Darwin" ]] || ! command -v xcodebuild >/dev/null 2>&1; then
  echo "Building the native iOS Simulator app requires macOS with Xcode." >&2
  exit 1
fi

node scripts/stage-web-workbench.mjs "$@"

derived_data="${OPENCRAFT_IOS_DERIVED_DATA:-$PWD/Build/Simulator}"
valdi_flags=()
if [[ -d "$PWD/Vendor/OpenCraftValdi.xcframework" ]]; then
  valdi_flags=(
    "ARCHS=arm64"
    "OTHER_CFLAGS=\$(inherited) -DOPENCRAFT_ENABLE_VALDI_XCFRAMEWORK=1"
    "OTHER_LDFLAGS=\$(inherited) -framework OpenCraftValdi"
  )
fi
xcodebuild \
  -project OpenCraft.xcodeproj \
  -scheme OpenCraft \
  -configuration Debug \
  -sdk iphonesimulator \
  -derivedDataPath "$derived_data" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  OPENCRAFT_SELF_HOSTED_SITE_ORIGIN="${EXPO_PUBLIC_SELF_HOSTED_SITE_ORIGIN:-}" \
  OPENCRAFT_SELF_HOSTED_AUTH_ORIGIN="${EXPO_PUBLIC_SELF_HOSTED_AUTH_ORIGIN:-}" \
  ${valdi_flags[@]+"${valdi_flags[@]}"} \
  build

app_path="$derived_data/Build/Products/Debug-iphonesimulator/OpenCraft.app"
if [[ -d "$PWD/Vendor/OpenCraftValdi.xcframework/ios-arm64-simulator/OpenCraftValdi.framework" ]]; then
  mkdir -p "$app_path/Frameworks"
  rm -rf "$app_path/Frameworks/OpenCraftValdi.framework"
  cp -R "$PWD/Vendor/OpenCraftValdi.xcframework/ios-arm64-simulator/OpenCraftValdi.framework" "$app_path/Frameworks/"
  find "$app_path/Frameworks/OpenCraftValdi.framework" -exec touch {} +
fi
test -d "$app_path/WebBundle/mobile-resources"
echo "Built Simulator app: $app_path"

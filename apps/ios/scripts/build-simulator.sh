#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
repo_root="$(cd ../.. && pwd)"

if [[ "$(uname -s)" != "Darwin" ]] || ! command -v xcodebuild >/dev/null 2>&1; then
  echo "Building the native iOS Simulator app requires macOS with Xcode." >&2
  exit 1
fi

node "$repo_root/apps/ios/scripts/build-valdi-ios.mjs"
node "$repo_root/apps/ios/scripts/build-valdi-ios.mjs" --verify-only
node scripts/stage-web-workbench.mjs "$@"

derived_data="${OPENCRAFT_IOS_DERIVED_DATA:-$PWD/Build/Simulator}"
valdi_flags=(
  "ARCHS=arm64"
  "OTHER_CFLAGS=\$(inherited) -DOPENCRAFT_ENABLE_VALDI_XCFRAMEWORK=1"
  "OTHER_LDFLAGS=\$(inherited) -framework OpenCraftValdi"
)
xcodebuild \
  -project OpenCraft.xcodeproj \
  -scheme OpenCraft \
  -configuration Debug \
  -sdk iphonesimulator \
  -derivedDataPath "$derived_data" \
  CODE_SIGNING_ALLOWED=YES \
  CODE_SIGN_IDENTITY="-" \
  OPENCRAFT_SELF_HOSTED_SITE_ORIGIN="${OPENCRAFT_SELF_HOSTED_SITE_ORIGIN:-${EXPO_PUBLIC_SELF_HOSTED_SITE_ORIGIN:-}}" \
  OPENCRAFT_SELF_HOSTED_AUTH_ORIGIN="${OPENCRAFT_SELF_HOSTED_AUTH_ORIGIN:-${EXPO_PUBLIC_SELF_HOSTED_AUTH_ORIGIN:-}}" \
  "${valdi_flags[@]}" \
  build

app_path="$derived_data/Build/Products/Debug-iphonesimulator/OpenCraft.app"
test -s "$app_path/Frameworks/OpenCraftValdi.framework/OpenCraftValdi"
test -s "$app_path/Frameworks/OpenCraftValdi.framework/opencraft_design_valdi.valdimodule"
find "$app_path/Frameworks/OpenCraftValdi.framework" -exec touch {} +
/usr/bin/codesign --force --sign - "$app_path/Frameworks/OpenCraftValdi.framework"
/usr/bin/codesign --force --sign - --preserve-metadata=entitlements "$app_path"
test -d "$app_path/WebBundle/mobile-resources"
echo "Built Simulator app: $app_path"

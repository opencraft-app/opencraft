#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
repo_root="$(cd ../.. && pwd)"

if [[ "$(uname -s)" != "Darwin" ]] || ! command -v xcodebuild >/dev/null 2>&1; then
  echo "An iOS IPA requires macOS with Xcode." >&2
  exit 1
fi

export NODE_ENV=production
export_method="${OPENCRAFT_IOS_EXPORT_METHOD:-development}"
marketing_version="$(node "$repo_root/scripts/release/product-version.mjs" check)"
build_number="${OPENCRAFT_IOS_BUILD_NUMBER:-1}"
bundle_id="dev.opencraft.workbench"
artifact_kind="internal"
signing_style="automatic"
archive_signing=(CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates)
provisioning_updates=(-allowProvisioningUpdates)

case "$export_method" in
  development|ad-hoc) ;;
  unsigned)
    artifact_kind="unsigned"
    ;;
  app-store-connect)
    if [[ "${OPENCRAFT_IOS_RELEASE:-0}" != "1" ]]; then
      echo "An App Store export requires OPENCRAFT_IOS_RELEASE=1." >&2
      exit 1
    fi
    if [[ ! "${APPLE_TEAM_ID:-}" =~ ^[A-Z0-9]{10}$ ]] || [[ ! "$build_number" =~ ^[1-9][0-9]{0,3}$ ]]; then
      echo "App Store exports require a valid APPLE_TEAM_ID and numeric OPENCRAFT_IOS_BUILD_NUMBER (1–9999)." >&2
      exit 1
    fi
    bundle_id="app.opencraft"
    artifact_kind="testflight"
    signing_style="manual"
    archive_signing=(
      CODE_SIGN_STYLE=Manual
      "CODE_SIGN_IDENTITY=Apple Distribution"
      "PROVISIONING_PROFILE_SPECIFIER=OpenCraft TestFlight CI"
    )
    provisioning_updates=()
    ;;
  *)
    echo "Unsupported OPENCRAFT_IOS_EXPORT_METHOD: $export_method" >&2
    exit 1
    ;;
esac

if [[ "$export_method" != "unsigned" && -z "${APPLE_TEAM_ID:-}" ]]; then
  echo "Set APPLE_TEAM_ID to the Apple Developer team used for signing." >&2
  exit 1
fi

product_name="${OPENCRAFT_NATIVE_ARTIFACT_NAME:-OpenCraft}"
case "$product_name" in
  *[!a-zA-Z0-9._-]*) echo "OPENCRAFT_NATIVE_ARTIFACT_NAME must be a filename prefix." >&2; exit 1 ;;
esac

node "$repo_root/apps/ios/scripts/build-valdi-ios.mjs"
node "$repo_root/apps/ios/scripts/build-valdi-ios.mjs" --verify-only
node scripts/stage-web-workbench.mjs

mkdir -p release
archive="$PWD/release/${product_name}-ios-${artifact_kind}.xcarchive"
artifact_dir="$(mktemp -d "$PWD/release/${product_name}-ios-export.XXXXXX")"
export_options="$(mktemp -t opencraft-ios-export.XXXXXX.plist)"
trap 'rm -f "$export_options"; rm -rf "$artifact_dir"' EXIT
artifact="release/${product_name}-ios-${artifact_kind}.ipa"

valdi_flags=(
  "OTHER_CFLAGS=\$(inherited) -DOPENCRAFT_ENABLE_VALDI_XCFRAMEWORK=1"
  "OTHER_LDFLAGS=\$(inherited) -framework OpenCraftValdi"
)

verify_archived_valdi_framework() {
  local app_bundle="$1"
  test -s "$app_bundle/Frameworks/OpenCraftValdi.framework/OpenCraftValdi"
  test -s "$app_bundle/Frameworks/OpenCraftValdi.framework/opencraft_design_valdi.valdimodule"
}

if [[ "$export_method" == "unsigned" ]]; then
  xcodebuild archive \
    -project OpenCraft.xcodeproj \
    -scheme OpenCraft \
    -configuration Release \
    -destination 'generic/platform=iOS' \
    -archivePath "$archive" \
    PRODUCT_BUNDLE_IDENTIFIER="$bundle_id" \
    MARKETING_VERSION="$marketing_version" \
    CURRENT_PROJECT_VERSION="$build_number" \
    OPENCRAFT_SELF_HOSTED_SITE_ORIGIN="${OPENCRAFT_SELF_HOSTED_SITE_ORIGIN:-${EXPO_PUBLIC_SELF_HOSTED_SITE_ORIGIN:-}}" \
    OPENCRAFT_SELF_HOSTED_AUTH_ORIGIN="${OPENCRAFT_SELF_HOSTED_AUTH_ORIGIN:-${EXPO_PUBLIC_SELF_HOSTED_AUTH_ORIGIN:-}}" \
    "${valdi_flags[@]}" \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=""
  application="$(find "$archive/Products/Applications" -maxdepth 1 -type d -name '*.app' -print -quit)"
  [[ -n "$application" ]] || { echo "The archive does not contain an application." >&2; exit 1; }
  verify_archived_valdi_framework "$application"
  mkdir "$artifact_dir/Payload"
  ditto "$application" "$artifact_dir/Payload/$(basename "$application")"
  (cd "$artifact_dir" && ditto -c -k --keepParent Payload unsigned.ipa)
  cp "$artifact_dir/unsigned.ipa" "$artifact"
  shasum -a 256 "$artifact" > "$artifact.sha256"
  echo "Built $artifact"
  exit 0
fi

xcodebuild archive \
  -project OpenCraft.xcodeproj \
  -scheme OpenCraft \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$archive" \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" \
  PRODUCT_BUNDLE_IDENTIFIER="$bundle_id" \
  MARKETING_VERSION="$marketing_version" \
  CURRENT_PROJECT_VERSION="$build_number" \
  OPENCRAFT_SELF_HOSTED_SITE_ORIGIN="${OPENCRAFT_SELF_HOSTED_SITE_ORIGIN:-${EXPO_PUBLIC_SELF_HOSTED_SITE_ORIGIN:-}}" \
  OPENCRAFT_SELF_HOSTED_AUTH_ORIGIN="${OPENCRAFT_SELF_HOSTED_AUTH_ORIGIN:-${EXPO_PUBLIC_SELF_HOSTED_AUTH_ORIGIN:-}}" \
  "${valdi_flags[@]}" \
  ${archive_signing[@]+"${archive_signing[@]}"}

archived_application="$(find "$archive/Products/Applications" -maxdepth 1 -type d -name '*.app' -print -quit)"
[[ -n "$archived_application" ]] || { echo "The archive does not contain an application." >&2; exit 1; }
verify_archived_valdi_framework "$archived_application"

cat > "$export_options" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>$export_method</string>
<key>teamID</key><string>$APPLE_TEAM_ID</string>
<key>signingStyle</key><string>$signing_style</string>
</dict></plist>
EOF

if [[ "$export_method" == "app-store-connect" ]]; then
  /usr/libexec/PlistBuddy -c 'Add :signingCertificate string Apple Distribution' \
    -c 'Add :provisioningProfiles dict' \
    -c 'Add :provisioningProfiles:app.opencraft string OpenCraft TestFlight CI' "$export_options"
fi

xcodebuild -exportArchive \
  -archivePath "$archive" \
  -exportOptionsPlist "$export_options" \
  -exportPath "$artifact_dir" \
  ${provisioning_updates[@]+"${provisioning_updates[@]}"}

ipa="$(find "$artifact_dir" -maxdepth 1 -name '*.ipa' -print -quit)"
[[ -n "$ipa" ]] || { echo "Xcode export succeeded but did not produce an IPA." >&2; exit 1; }
cp "$ipa" "$artifact"
shasum -a 256 "$artifact" > "$artifact.sha256"
echo "Built $artifact"

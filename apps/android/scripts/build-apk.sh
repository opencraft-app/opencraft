#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
repo_root="$(cd ../.. && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required to build the Android APK." >&2
  exit 1
fi
if ! command -v java >/dev/null 2>&1; then
  echo "A JDK is required to build the Android APK." >&2
  exit 1
fi

android_sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "$android_sdk" || ! -d "$android_sdk" ]]; then
  echo "Set ANDROID_HOME or ANDROID_SDK_ROOT to an installed Android SDK." >&2
  exit 1
fi

architectures="${OPENCRAFT_ANDROID_ARCHITECTURES:-arm64-v8a}"
if [[ ! "$architectures" =~ ^(arm64-v8a|armeabi-v7a|x86|x86_64)(,(arm64-v8a|armeabi-v7a|x86|x86_64))*$ ]]; then
  echo "OPENCRAFT_ANDROID_ARCHITECTURES must list Android ABIs separated by commas." >&2
  exit 1
fi

unset OPENCRAFT_ANDROID_RELEASE
node "$repo_root/packages/valdi-artifacts/src/build-valdi-android.mjs"
node "$repo_root/packages/valdi-artifacts/src/build-valdi-android.mjs" --verify-only
node scripts/stage-web-workbench.mjs "$@"

OPENCRAFT_ANDROID_ARCHITECTURES="$architectures" \
  node scripts/run-gradle.mjs :app:assembleRelease --no-daemon --max-workers=2

source_apk="app/build/outputs/apk/release/app-release.apk"
artifact="release/OpenCraft-android-internal.apk"
if [[ ! -f "$source_apk" ]]; then
  echo "Gradle succeeded but did not produce $source_apk." >&2
  exit 1
fi

apksigner="$(find "$android_sdk/build-tools" -mindepth 2 -maxdepth 2 -type f -name apksigner -print -quit 2>/dev/null || true)"
if [[ -z "$apksigner" ]]; then
  echo "Android SDK build-tools with apksigner are required to verify the APK." >&2
  exit 1
fi
"$apksigner" verify "$source_apk"

mkdir -p release
cp "$source_apk" "$artifact"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$artifact" > "$artifact.sha256"
else
  shasum -a 256 "$artifact" > "$artifact.sha256"
fi
echo "Built $artifact"

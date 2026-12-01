#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
repo_root="$(cd ../.. && pwd)"

for required in node java keytool openssl sha256sum md5sum base64; do
  command -v "$required" >/dev/null 2>&1 || { echo "$required is required." >&2; exit 1; }
done

android_sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "$android_sdk" || ! -d "$android_sdk" ]]; then
  echo "Set ANDROID_HOME or ANDROID_SDK_ROOT to an installed Android SDK." >&2
  exit 1
fi

: "${OPENCRAFT_ANDROID_RELEASE_KEYSTORE:?Set the production PKCS12 keystore path}"
: "${OPENCRAFT_ANDROID_RELEASE_PASSWORD_FILE:?Set the release keystore password file path}"
: "${OPENCRAFT_ANDROID_RELEASE_KEY_ALIAS:?Set the release key alias}"
[[ -f "$OPENCRAFT_ANDROID_RELEASE_KEYSTORE" && -f "$OPENCRAFT_ANDROID_RELEASE_PASSWORD_FILE" ]] || {
  echo "Release signing files are missing." >&2
  exit 1
}

export NODE_ENV=production OPENCRAFT_ANDROID_RELEASE=1
read -r expected_package expected_version_code expected_version_name < <(node scripts/resolve-android-config.mjs)

architectures="${OPENCRAFT_ANDROID_ARCHITECTURES:-arm64-v8a}"
if [[ ! "$architectures" =~ ^(arm64-v8a|armeabi-v7a|x86|x86_64)(,(arm64-v8a|armeabi-v7a|x86|x86_64))*$ ]]; then
  echo "OPENCRAFT_ANDROID_ARCHITECTURES must list Android ABIs separated by commas." >&2
  exit 1
fi

node "$repo_root/packages/valdi-artifacts/src/build-valdi-android.mjs"
node "$repo_root/packages/valdi-artifacts/src/build-valdi-android.mjs" --verify-only
node scripts/stage-web-workbench.mjs

OPENCRAFT_ANDROID_ARCHITECTURES="$architectures" \
  node scripts/run-gradle.mjs :app:assembleRelease --no-daemon --max-workers=2

source_apk="app/build/outputs/apk/release/app-release.apk"
product_name="${OPENCRAFT_NATIVE_ARTIFACT_NAME:-OpenCraft}"
case "$product_name" in
  *[!a-zA-Z0-9._-]*) echo "OPENCRAFT_NATIVE_ARTIFACT_NAME must be a filename prefix." >&2; exit 1 ;;
esac
release_prefix="release/$product_name-$expected_package"
artifact="$release_prefix-android-release.apk"
[[ -f "$source_apk" ]] || { echo "Gradle did not produce $source_apk." >&2; exit 1; }

apksigner="$(find "$android_sdk/build-tools" -mindepth 2 -maxdepth 2 -type f -name apksigner -print -quit 2>/dev/null || true)"
[[ -n "$apksigner" ]] || { echo "Android SDK build-tools with apksigner are required." >&2; exit 1; }
aapt="$(dirname "$apksigner")/aapt"
[[ -x "$aapt" ]] || { echo "Android SDK build-tools with aapt are required." >&2; exit 1; }
badging="$("$aapt" dump badging "$source_apk")"
package_line="${badging%%$'\n'*}"
[[ "$package_line" == "package: name='$expected_package' "* ]] || {
  echo "The APK does not have the production application ID." >&2
  exit 1
}
[[ "$package_line" == *" versionCode='$expected_version_code' versionName='$expected_version_name' "* ]] || {
  echo "The APK version does not match versionCode $expected_version_code and versionName $expected_version_name." >&2
  exit 1
}

certificate="$(mktemp)"
trap 'rm -f "$certificate"' EXIT
keytool -exportcert -alias "$OPENCRAFT_ANDROID_RELEASE_KEY_ALIAS" \
  -keystore "$OPENCRAFT_ANDROID_RELEASE_KEYSTORE" -storetype PKCS12 \
  -storepass:file "$OPENCRAFT_ANDROID_RELEASE_PASSWORD_FILE" \
  -file "$certificate" >/dev/null
expected_digest="$(sha256sum "$certificate" | cut -d' ' -f1)"
verification="$("$apksigner" verify --verbose --print-certs "$source_apk")"
grep -Fxq "Signer #1 certificate SHA-256 digest: $expected_digest" <<< "$verification" || {
  echo "The APK signature does not match the production keystore." >&2
  exit 1
}

mkdir -p release
cp "$source_apk" "$artifact"
sha256sum "$artifact" > "$artifact.sha256"
cp "$certificate" "$release_prefix-signing-cert.der"
openssl x509 -inform DER -in "$release_prefix-signing-cert.der" -pubkey -noout \
  > "$release_prefix-public-key.pem"
openssl pkey -pubin -in "$release_prefix-public-key.pem" -outform DER \
  > "$release_prefix-public-key.der"
base64 -w0 "$release_prefix-public-key.der" > "$release_prefix-public-key.base64.txt"
{
  echo "Android package: $expected_package"
  echo "Signing certificate MD5: $(md5sum "$certificate" | cut -d' ' -f1 | tr '[:lower:]' '[:upper:]')"
  echo "APK file MD5: $(md5sum "$artifact" | cut -d' ' -f1)"
  echo "Public key (Base64 DER SPKI): $(cat "$release_prefix-public-key.base64.txt")"
} > "$release_prefix-filing.txt"
echo "Built $artifact and $release_prefix-filing.txt"

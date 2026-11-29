import { mkdir, readFile, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import {
  computeInputFingerprint,
  isBuildStampCurrent,
  writeBuildStamp,
} from "../../scripts/packaging/build-input-stamp.mjs";

const run = promisify(execFile);
const scriptFile = fileURLToPath(import.meta.url);
const root = dirname(scriptFile);
const output = join(root, "build/native");
await mkdir(output, { recursive: true });

if (process.platform === "darwin") {
  const identityConfig = process.env.OPENCRAFT_DESKTOP_PRODUCT_IDENTITY_CONFIG
    ? resolve(process.env.OPENCRAFT_DESKTOP_PRODUCT_IDENTITY_CONFIG)
    : join(root, "src/product-identity.json");
  const identity = JSON.parse(await readFile(identityConfig, "utf8")).production;
  if (typeof identity?.speechHelperId !== "string" || !/^[A-Za-z][A-Za-z0-9.-]+$/u.test(identity.speechHelperId)) {
    throw new Error("Desktop product requires a valid speech helper ID");
  }
  const { stdout: sdkPathOut } = await run("xcrun", ["--sdk", "macosx", "--show-sdk-path"]);
  const sdkPath = sdkPathOut.trim();
  const binary = join(output, "opencraft-speech-helper");
  const stampPath = join(output, ".speech-helper.stamp.json");
  const fingerprint = await computeInputFingerprint({
    files: [
      scriptFile,
      identityConfig,
      join(root, "native/speech-helper.swift"),
      join(root, "native/Info.plist"),
      join(root, "native/entitlements.mac.plist"),
    ],
    extra: { sdkPath, speechHelperId: identity.speechHelperId },
  });

  if (await isBuildStampCurrent({ stampPath, fingerprint, requiredOutputs: [binary] })) {
    console.log("Native Speech helper up to date (cached input fingerprint)");
  } else {
    const infoPlist = join(output, "Info.plist");
    await writeFile(infoPlist, (await readFile(join(root, "native/Info.plist"), "utf8"))
      .replace("__OPENCRAFT_SPEECH_HELPER_ID__", identity.speechHelperId));
    const inputs = [];
    for (const arch of ["arm64", "x86_64"]) {
      const target = join(output, "speech-" + arch);
      inputs.push(target);
      await run("xcrun", ["swiftc", "-swift-version", "5", "-O", "-sdk", sdkPath, "-target", `${arch}-apple-macos12.0`,
        "-framework", "Speech", "-framework", "AVFoundation", "-framework", "CoreAudio", "-framework", "AudioToolbox",
        "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", infoPlist,
        join(root, "native/speech-helper.swift"), "-o", target]);
    }
    await run("xcrun", ["lipo", "-create", ...inputs, "-output", binary]);
    await run("codesign", ["--force", "--sign", "-", "--timestamp=none", "--options", "runtime", "--entitlements", join(root, "native/entitlements.mac.plist"), binary]);
    await writeBuildStamp({ stampPath, fingerprint });
    console.log("Native Speech helper built (arm64/x86_64); no recording or authorization requested");
  }
}

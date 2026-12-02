// Picks the Valdi native artifacts run (iOS XCFramework or Android Fat AAR)
// that CI should restore when no run ID is explicitly pinned.
import { pathToFileURL } from "node:url";
import { computeValdiInputFingerprint } from "../../packages/valdi-artifacts/src/fingerprint.mjs";
import {
  resolveValdiArtifactRun,
  VALDI_ANDROID_ARTIFACT_NAME,
  VALDI_ANDROID_WORKFLOW,
  VALDI_ARTIFACT_NAME,
  VALDI_IOS_ARTIFACT_NAME,
  VALDI_IOS_WORKFLOW,
  VALDI_WORKFLOW,
} from "../../packages/valdi-artifacts/src/resolve-run.mjs";
import { githubApi } from "./resolve-electron-artifact-run.mjs";

export {
  resolveValdiArtifactRun,
  VALDI_ANDROID_ARTIFACT_NAME,
  VALDI_ANDROID_WORKFLOW,
  VALDI_ARTIFACT_NAME,
  VALDI_IOS_ARTIFACT_NAME,
  VALDI_IOS_WORKFLOW,
  VALDI_WORKFLOW,
};

function parsePlatformArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--platform" && argv[i + 1]) return argv[i + 1];
    if (argv[i]?.startsWith("--platform=")) return argv[i].slice("--platform=".length);
  }
  return "ios";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const optional = argv.includes("--optional");
  const platform = parsePlatformArg(argv);
  const { GH_API_URL, GH_REPOSITORY, GH_TOKEN, DEFAULT_BRANCH, CURRENT_BRANCH } = process.env;
  const { manifest, inputFingerprint } = computeValdiInputFingerprint(undefined, platform);
  try {
    const id = await resolveValdiArtifactRun({
      repository: GH_REPOSITORY,
      defaultBranch: DEFAULT_BRANCH,
      currentBranch: CURRENT_BRANCH,
      localFingerprint: inputFingerprint,
      inputs: manifest.inputs,
      api: githubApi({ apiUrl: GH_API_URL, token: GH_TOKEN }),
      platform,
    });
    process.stdout.write(`${id}\n`);
  } catch (error) {
    if (optional) {
      process.stderr.write(`[valdi-${platform}] ${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(0);
    }
    throw error;
  }
}

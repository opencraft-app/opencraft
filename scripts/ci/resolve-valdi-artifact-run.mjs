// Picks the Valdi iOS native artifacts run that CI should restore when no run
// is pinned with OPENCRAFT_VALDI_ARTIFACT_RUN_ID.
//
// A run qualifies when it succeeded in this repository, ran on the default
// branch or on the branch being built, still has an unexpired
// `opencraft-valdi-ios-xcframework` artifact, and was built from the exact same
// Valdi input tree fingerprint (`valdi-manifest.json` + `design-system-valdi`).
import { pathToFileURL } from "node:url";
import {
  collectTreeValdiInputBlobs,
  computeValdiFingerprintFromBlobs,
  computeValdiInputFingerprint,
} from "../../apps/ios/scripts/valdi-artifact-fingerprint.mjs";
import { githubApi } from "./resolve-electron-artifact-run.mjs";

export const VALDI_WORKFLOW = "valdi-ios-native-artifacts.yml";
export const VALDI_ARTIFACT_NAME = "opencraft-valdi-ios-xcframework";
const PAGES = 3;

export async function resolveValdiArtifactRun({
  repository,
  defaultBranch,
  currentBranch,
  localFingerprint,
  inputs,
  api,
}) {
  const branches = new Set([defaultBranch, currentBranch].filter(Boolean));
  const rejected = [];

  for (let page = 1; page <= PAGES; page++) {
    const { workflow_runs: runs = [] } = await api(
      `/repos/${repository}/actions/workflows/${VALDI_WORKFLOW}/runs?status=success&per_page=50&page=${page}`,
    );
    for (const run of runs) {
      if (
        run.conclusion !== "success"
        || run.head_repository?.full_name !== repository
        || !branches.has(run.head_branch)
      ) {
        continue;
      }
      const { artifacts = [] } = await api(
        `/repos/${repository}/actions/runs/${run.id}/artifacts?name=${encodeURIComponent(VALDI_ARTIFACT_NAME)}`,
      );
      if (!artifacts.some((item) => item.name === VALDI_ARTIFACT_NAME && !item.expired)) {
        rejected.push(`${run.id}: no ${VALDI_ARTIFACT_NAME}`);
        continue;
      }

      const treeResponse = await api(
        `/repos/${repository}/git/trees/${run.head_sha}?recursive=1`,
        { optional: true },
      );
      if (!treeResponse || treeResponse.truncated || !Array.isArray(treeResponse.tree)) {
        rejected.push(`${run.id}: unavailable git tree`);
        continue;
      }

      const remoteBlobs = collectTreeValdiInputBlobs(treeResponse.tree, inputs);
      if (Object.keys(remoteBlobs).length === 0) {
        rejected.push(`${run.id}: missing valdi inputs`);
        continue;
      }
      const remoteFingerprint = computeValdiFingerprintFromBlobs(remoteBlobs);
      if (remoteFingerprint !== localFingerprint) {
        rejected.push(`${run.id}: fingerprint ${remoteFingerprint.slice(0, 12)} != ${localFingerprint.slice(0, 12)}`);
        continue;
      }
      return run.id;
    }
    if (runs.length < 50) break;
  }

  throw new Error(
    `No successful ${VALDI_WORKFLOW} run on ${[...branches].join(" or ")} has an unexpired ${VALDI_ARTIFACT_NAME} ` +
      `matching fingerprint ${localFingerprint}. Run "Valdi iOS native artifacts" on this branch, ` +
      `or pin OPENCRAFT_VALDI_ARTIFACT_RUN_ID.${rejected.length ? `\nChecked: ${rejected.slice(0, 10).join("; ")}` : ""}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const optional = process.argv.includes("--optional");
  const { GH_API_URL, GH_REPOSITORY, GH_TOKEN, DEFAULT_BRANCH, CURRENT_BRANCH } = process.env;
  const { manifest, inputFingerprint } = computeValdiInputFingerprint();
  try {
    const id = await resolveValdiArtifactRun({
      repository: GH_REPOSITORY,
      defaultBranch: DEFAULT_BRANCH,
      currentBranch: CURRENT_BRANCH,
      localFingerprint: inputFingerprint,
      inputs: manifest.inputs,
      api: githubApi({ apiUrl: GH_API_URL, token: GH_TOKEN }),
    });
    process.stdout.write(`${id}\n`);
  } catch (error) {
    if (optional) {
      process.stderr.write(`[valdi-ios] ${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(0);
    }
    throw error;
  }
}

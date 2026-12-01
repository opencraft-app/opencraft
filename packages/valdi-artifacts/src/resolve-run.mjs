import { collectTreeValdiInputBlobs, computeValdiFingerprintFromBlobs, getValdiPlatformSpec } from "./fingerprint.mjs";

export const VALDI_IOS_WORKFLOW = "valdi-ios-native-artifacts.yml";
export const VALDI_IOS_ARTIFACT_NAME = "opencraft-valdi-ios-xcframework";
export const VALDI_ANDROID_WORKFLOW = "valdi-android-native-artifacts.yml";
export const VALDI_ANDROID_ARTIFACT_NAME = "opencraft-valdi-android-aar";
export const VALDI_WORKFLOW = VALDI_IOS_WORKFLOW;
export const VALDI_ARTIFACT_NAME = VALDI_IOS_ARTIFACT_NAME;

const PAGES = 3;

export async function resolveValdiArtifactRun({
  repository,
  defaultBranch,
  currentBranch,
  localFingerprint,
  inputs,
  api,
  platform = "ios",
  workflow,
  artifactName,
}) {
  const spec = getValdiPlatformSpec(platform);
  const targetWorkflow = workflow ?? spec.workflow;
  const targetArtifact = artifactName ?? spec.artifactName;
  const branches = new Set([defaultBranch, currentBranch].filter(Boolean));
  const rejected = [];

  for (let page = 1; page <= PAGES; page += 1) {
    const { workflow_runs: runs = [] } = await api(
      `/repos/${repository}/actions/workflows/${targetWorkflow}/runs?status=success&per_page=50&page=${page}`,
    );
    for (const run of runs) {
      if (
        run.conclusion !== "success" ||
        run.head_repository?.full_name !== repository ||
        !branches.has(run.head_branch)
      ) {
        continue;
      }
      const { artifacts = [] } = await api(
        `/repos/${repository}/actions/runs/${run.id}/artifacts?name=${encodeURIComponent(targetArtifact)}`,
      );
      if (!artifacts.some((item) => item.name === targetArtifact && !item.expired)) {
        rejected.push(`${run.id}: no ${targetArtifact}`);
        continue;
      }

      const treeResponse = await api(`/repos/${repository}/git/trees/${run.head_sha}?recursive=1`, {
        optional: true,
      });
      if (!treeResponse || treeResponse.truncated || !Array.isArray(treeResponse.tree)) {
        rejected.push(`${run.id}: unavailable git tree`);
        continue;
      }

      const remoteBlobs = collectTreeValdiInputBlobs(treeResponse.tree, inputs);
      if (Object.keys(remoteBlobs).length === 0) {
        rejected.push(`${run.id}: missing valdi inputs`);
        continue;
      }
      const remoteFingerprint = computeValdiFingerprintFromBlobs(remoteBlobs, platform);
      if (remoteFingerprint !== localFingerprint) {
        rejected.push(`${run.id}: fingerprint ${remoteFingerprint.slice(0, 12)} != ${localFingerprint.slice(0, 12)}`);
        continue;
      }
      return run.id;
    }
    if (runs.length < 50) break;
  }

  const label = platform === "android" ? "Valdi Android native artifacts" : "Valdi iOS native artifacts";
  const envPin = platform === "android" ? "OPENCRAFT_VALDI_ANDROID_ARTIFACT_RUN_ID" : "OPENCRAFT_VALDI_ARTIFACT_RUN_ID";
  throw new Error(
    `No successful ${targetWorkflow} run on ${[...branches].join(" or ")} has an unexpired ${targetArtifact} ` +
      `matching fingerprint ${localFingerprint}. Run "${label}" on this branch, ` +
      `or pin ${envPin}.${rejected.length ? `\nChecked: ${rejected.slice(0, 10).join("; ")}` : ""}`,
  );
}

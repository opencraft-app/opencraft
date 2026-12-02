import type { ValdiPlatform } from "./fingerprint.mjs";

export declare const VALDI_IOS_WORKFLOW: string;
export declare const VALDI_IOS_ARTIFACT_NAME: string;
export declare const VALDI_ANDROID_WORKFLOW: string;
export declare const VALDI_ANDROID_ARTIFACT_NAME: string;
export declare const VALDI_WORKFLOW: string;
export declare const VALDI_ARTIFACT_NAME: string;

export interface ResolveValdiArtifactRunOptions {
  readonly repository: string;
  readonly defaultBranch?: string;
  readonly currentBranch?: string;
  readonly localFingerprint: string;
  readonly inputs: readonly string[];
  readonly api: (path: string, options?: { readonly optional?: boolean }) => Promise<unknown>;
  readonly platform?: ValdiPlatform;
  readonly workflow?: string;
  readonly artifactName?: string;
}

export declare function resolveValdiArtifactRun(options: ResolveValdiArtifactRunOptions): Promise<number>;

import type { PackagedAssetInput } from "./packaged-resources.mjs";

export interface PackagedChunkInput {
  readonly fileName: string;
  readonly code: string;
  readonly isEntry: boolean;
}

export interface PackagedModuleDefinition {
  readonly resourceId: string;
  readonly imports: ReadonlyArray<readonly [token: string, child: string]>;
}

export interface PackagedModuleManifest {
  readonly entry: string;
  readonly modules: Readonly<Record<string, PackagedModuleDefinition>>;
}

export interface PackagedModulesResult {
  readonly manifest: PackagedModuleManifest;
  readonly resources: Map<string, string>;
}

export declare function packageModules(
  chunks: readonly PackagedChunkInput[],
  assets: readonly PackagedAssetInput[],
): PackagedModulesResult;

export interface PackagedAssetInput {
  readonly fileName: string;
  readonly source: string | Uint8Array;
}

export interface PackageResourceGraphOptions {
  readonly used?: Set<string>;
  readonly allowUnused?: boolean;
  readonly allowModuleImports?: boolean;
}

export declare function packageResourceGraph(
  code: string,
  assets: readonly PackagedAssetInput[],
  options?: PackageResourceGraphOptions,
): string;

import { isAbsolute } from "node:path";

export interface SplitMaintenanceConfiguration {
  readonly appServerEndpoint?: string;
  readonly endpoint: string;
  readonly proxyPort?: number;
  readonly dataDirectory: string;
  readonly runtimeDirectory: string;
  readonly nativeCodexHomeDirectory: string;
  readonly executable: string;
  readonly authToken: string;
}

/**
 * Shared shape check for the offline account-maintenance modes. A port-0
 * account Core keeps 0 in its configuration selector, so the offline CLI must
 * accept the same sentinel rather than demanding a resolved port it cannot
 * know after the owner has exited.
 */
export function validSplitMaintenanceConfiguration(
  options: SplitMaintenanceConfiguration,
  receipts: readonly (string | undefined)[] = [],
): boolean {
  const appServerEndpoint = options.appServerEndpoint;
  return (
    typeof appServerEndpoint === "string" &&
    appServerEndpoint !== options.endpoint &&
    typeof options.proxyPort === "number" &&
    Number.isSafeInteger(options.proxyPort) &&
    options.proxyPort >= 0 &&
    options.proxyPort <= 65_535 &&
    [
      options.endpoint,
      appServerEndpoint,
      options.dataDirectory,
      options.runtimeDirectory,
      options.nativeCodexHomeDirectory,
      options.executable,
    ].every(isAbsolute) &&
    options.authToken.length >= 32 &&
    receipts.every((path) => path === undefined || isAbsolute(path))
  );
}

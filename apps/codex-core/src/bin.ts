#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { startCodexCore, type CodexCoreOptions } from "./main.js";
import { AccountCoreOwner, sealLegacyAccountMaintenance, sealFencedAccountMaintenance, sealExportedAccountMaintenance, inspectRetainedAccountExport } from "./account-owner.js";
import { isAbsolute, dirname, join } from "node:path";
import { createConfiguredCodexResponses } from "./configured-responses.js";
import { fileModelCredentials } from "@opencraft/local-agent-host/model-config";
import { loadReleaseSmokeModelRoutes, loadReleaseSmokeModelScope } from "@opencraft/account-pool-host/release-smoke-model";

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index < 0 ? undefined : process.argv[index + 1]?.trim();
  if (!value || value.startsWith("--")) throw new Error(`Missing required argument ${name}`);
  return value;
}

function optional(name: string): string | undefined { return process.argv.includes(name) ? argument(name) : undefined; }

async function main() {
  const explicitModelDirectory = optional("--model-storage-directory");
  const modelDirectory = explicitModelDirectory ?? process.env.OPENCRAFT_MODEL_STORAGE_DIRECTORY
    ?? join(dirname(argument("--data-directory")), "models");
  if (modelDirectory !== undefined && !isAbsolute(modelDirectory)) throw new Error("Model storage directory must be absolute");
  if (!explicitModelDirectory && process.argv.includes("--allow-insecure-local-model-network")) throw new Error("Local model network opt-in requires a model storage directory");
  const token = (await readFile(argument("--token-file"), "utf8")).trim();
  const accountsOnly = process.argv.includes("--accounts-only");
  const releaseSmokeScope = await loadReleaseSmokeModelScope();
  if (releaseSmokeScope && !accountsOnly) throw new Error("Release smoke model requires a split account proxy");
  const releaseSmokeModel = releaseSmokeScope ? await loadReleaseSmokeModelRoutes(releaseSmokeScope) : undefined;
  let shutdown: ((code: number) => Promise<void>) | undefined;
  const options: CodexCoreOptions = {
    endpoint: argument("--endpoint"), authToken: token,
    executable: argument("--codex-executable"), runtimeDirectory: argument("--runtime-directory"),
    dataDirectory: argument("--data-directory"), nativeCodexHomeDirectory: argument("--native-codex-home-directory"),
    appServerEndpoint: optional("--app-server-endpoint"),
    // Account plane only: no runtime owner behind this Core (it never forwards health to one).
    accountsOnly,
    releaseSmokeModel,
    configuredResponses: createConfiguredCodexResponses(modelDirectory, {
      allowInsecureLocalNetwork: process.argv.includes("--allow-insecure-local-model-network"),
    }),
    // The account Core owns provider keys; proxy-mode engines store them here without reading them back.
    modelCredentials: fileModelCredentials(modelDirectory),
    proxyPort: optional("--proxy-port") === undefined ? undefined : Number(argument("--proxy-port")),
    onFailure: error => { console.error(error.message); void shutdown?.(1); },
  };
  const inspectMaintenance = process.argv.includes("--inspect-account-maintenance");
  const legacyReceipt = optional("--seal-legacy-account-maintenance");
  const fencedReceipt = optional("--seal-fenced-account-maintenance");
  const exportedReceipt = optional("--seal-exported-account-maintenance");
  const inspectExport = optional("--inspect-account-retained-export");
  const inspectCompatibility = optional("--inspect-exported-account-maintenance");
  if (inspectMaintenance || legacyReceipt || fencedReceipt || exportedReceipt || inspectExport || inspectCompatibility) {
    if ([inspectMaintenance, !!legacyReceipt, !!fencedReceipt, !!exportedReceipt, !!inspectExport, !!inspectCompatibility].filter(Boolean).length !== 1 || !options.appServerEndpoint || options.appServerEndpoint === options.endpoint
      || !Number.isSafeInteger(options.proxyPort) || options.proxyPort! < 0 || options.proxyPort! > 65535
      || ![options.endpoint, options.appServerEndpoint, options.dataDirectory,
      options.runtimeDirectory, options.nativeCodexHomeDirectory, options.executable].every(isAbsolute)
      || options.authToken.length < 32 || [legacyReceipt, fencedReceipt, exportedReceipt, inspectExport, inspectCompatibility].some(path => path !== undefined && !isAbsolute(path))) throw new Error("Invalid split account maintenance configuration");
  }
  if (inspectMaintenance) {
    console.log(JSON.stringify(await new AccountCoreOwner(options).inspectMaintenance()));
    return;
  }
  if (legacyReceipt) {
    console.log(JSON.stringify(await sealLegacyAccountMaintenance(options, legacyReceipt)));
    return;
  }
  if (fencedReceipt) {
    console.log(JSON.stringify(await sealFencedAccountMaintenance(options, fencedReceipt)));
    return;
  }
  if (inspectExport) {
    console.log(JSON.stringify(await inspectRetainedAccountExport(inspectExport))); return;
  }
  if (exportedReceipt) {
    console.log(JSON.stringify(await sealExportedAccountMaintenance(options, exportedReceipt))); return;
  }
  if (inspectCompatibility) {
    console.log(JSON.stringify(await new AccountCoreOwner(options).inspectExportedMaintenance(inspectCompatibility))); return;
  }
  const core = await startCodexCore(options);
  shutdown = async (code: number) => { await core.close(); process.exit(code); };
  process.once("SIGTERM", () => void shutdown!(0));
  process.once("SIGINT", () => void shutdown!(0));
  process.stdout.write(`${JSON.stringify({ type: process.argv.includes("--app-server-endpoint") || options.accountsOnly ? "codex-accounts-listening" : "codex-core-ready", ...core.health })}\n`);
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

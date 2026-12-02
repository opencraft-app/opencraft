#!/usr/bin/env node

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as prettier from "prettier";
import { MOBILE_BRIDGE_SCHEMA } from "./mobile-bridge-schema.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const checkOnly = process.argv.includes("--check");

const header = "// GENERATED FILE - DO NOT EDIT. Run `npm run generate:mobile-bridge` to update.\n";

function renderTypeScript(s) {
  return `${header}export const MOBILE_BRIDGE_VERSION = ${s.version} as const;
export const MOBILE_BRIDGE_ORIGIN = ${JSON.stringify(s.origin)} as const;
export const MOBILE_BRIDGE_MAX_INBOUND_URL_BYTES = ${s.limits.maxInboundUrlBytes} as const;

export const MOBILE_BRIDGE_CONTRACT = {
  version: ${s.version} as const,
  origin: ${JSON.stringify(s.origin)} as const,
  contentSourceKey: ${JSON.stringify(s.contentSourceKey)} as const,
  maxMessageBytes: ${s.limits.maxMessageBytes} as const,
  maxInboundUrlBytes: ${s.limits.maxInboundUrlBytes} as const,
  maxExternalUrlBytes: ${s.limits.maxExternalUrlBytes} as const,
  maxContentSourceUrlBytes: ${s.limits.maxContentSourceUrlBytes} as const,
  maxShortTextLength: ${s.limits.maxShortTextLength} as const,
  maxOptionalTextLength: ${s.limits.maxOptionalTextLength} as const,
  maxLabelLength: ${s.limits.maxLabelLength} as const,
  maxActionItems: ${s.limits.maxActionItems} as const,
  patterns: {
    runtimeId: ${JSON.stringify(s.patterns.runtimeId)},
    requestId: ${JSON.stringify(s.patterns.requestId)},
    resourceId: ${JSON.stringify(s.patterns.resourceId)},
    apkFileName: ${JSON.stringify(s.patterns.apkFileName)},
    cssColor: ${JSON.stringify(s.patterns.cssColor)},
  },
  requestTypes: ${JSON.stringify(s.requestTypes)} as const,
  eventTypes: ${JSON.stringify(s.eventTypes)} as const,
  hapticStyles: ${JSON.stringify(s.enums.hapticStyles)} as const,
  surfaceStates: ${JSON.stringify(s.enums.surfaceStates)} as const,
  resolvedThemes: ${JSON.stringify(s.enums.resolvedThemes)} as const,
  themePreferences: ${JSON.stringify(s.enums.themePreferences)} as const,
  turnStatuses: ${JSON.stringify(s.enums.turnStatuses)} as const,
  notificationPermissions: ${JSON.stringify(s.enums.notificationPermissions)} as const,
  apkUpdatePhases: ${JSON.stringify(s.enums.apkUpdatePhases)} as const,
  apkUpdateErrorCodes: ${JSON.stringify(s.enums.apkUpdateErrorCodes)} as const,
  externalAllowedSchemes: ${JSON.stringify(s.enums.externalAllowedSchemes)} as const,
  inboundAllowedSchemes: ${JSON.stringify(s.enums.inboundAllowedSchemes)} as const,
  inboundLoopbackSchemes: ${JSON.stringify(s.enums.inboundLoopbackSchemes)} as const,
} as const;
`;
}

function swiftStringArray(items) {
  return `[${items.map((item) => JSON.stringify(item)).join(", ")}]`;
}

function renderSwift(s) {
  return `${header}import Foundation

public enum MobileBridgeGeneratedContract {
    public static let version: Int = ${s.version}
    public static let origin: String = ${JSON.stringify(s.origin)}
    public static let contentSourceKey: String = ${JSON.stringify(s.contentSourceKey)}
    public static let maxMessageBytes: Int = ${s.limits.maxMessageBytes}
    public static let maxInboundUrlBytes: Int = ${s.limits.maxInboundUrlBytes}
    public static let maxExternalUrlBytes: Int = ${s.limits.maxExternalUrlBytes}
    public static let maxContentSourceUrlBytes: Int = ${s.limits.maxContentSourceUrlBytes}
    public static let maxShortTextLength: Int = ${s.limits.maxShortTextLength}
    public static let maxOptionalTextLength: Int = ${s.limits.maxOptionalTextLength}
    public static let maxLabelLength: Int = ${s.limits.maxLabelLength}
    public static let maxActionItems: Int = ${s.limits.maxActionItems}

    public static let runtimeIdPattern: String = #${JSON.stringify(s.patterns.runtimeId)}#
    public static let requestIdPattern: String = #${JSON.stringify(s.patterns.requestId)}#
    public static let resourceIdPattern: String = #${JSON.stringify(s.patterns.resourceId)}#
    public static let apkFileNamePattern: String = #${JSON.stringify(s.patterns.apkFileName)}#
    public static let cssColorPattern: String = #${JSON.stringify(s.patterns.cssColor)}#

    public static let requestTypes: Set<String> = ${swiftStringArray(s.requestTypes)}
    public static let eventTypes: Set<String> = ${swiftStringArray(s.eventTypes)}
    public static let hapticStyles: Set<String> = ${swiftStringArray(s.enums.hapticStyles)}
    public static let surfaceStates: Set<String> = ${swiftStringArray(s.enums.surfaceStates)}
    public static let resolvedThemes: Set<String> = ${swiftStringArray(s.enums.resolvedThemes)}
    public static let themePreferences: Set<String> = ${swiftStringArray(s.enums.themePreferences)}
    public static let turnStatuses: Set<String> = ${swiftStringArray(s.enums.turnStatuses)}
    public static let notificationPermissions: Set<String> = ${swiftStringArray(s.enums.notificationPermissions)}
    public static let externalAllowedSchemes: Set<String> = ${swiftStringArray(s.enums.externalAllowedSchemes)}
    public static let inboundAllowedSchemes: Set<String> = ${swiftStringArray(s.enums.inboundAllowedSchemes)}
    public static let inboundLoopbackSchemes: Set<String> = ${swiftStringArray(s.enums.inboundLoopbackSchemes)}
}
`;
}

function ktStringSet(items) {
  return `setOf(${items.map((item) => JSON.stringify(item)).join(", ")})`;
}

function renderKotlin(s) {
  return `${header}package app.opencraft.host

object MobileBridgeGenerated {
    const val VERSION: Int = ${s.version}
    const val ORIGIN: String = ${JSON.stringify(s.origin)}
    const val CONTENT_SOURCE_KEY: String = ${JSON.stringify(s.contentSourceKey)}
    const val MAX_MESSAGE_BYTES: Int = ${s.limits.maxMessageBytes}
    const val MAX_INBOUND_URL_BYTES: Int = ${s.limits.maxInboundUrlBytes}
    const val MAX_EXTERNAL_URL_BYTES: Int = ${s.limits.maxExternalUrlBytes}
    const val MAX_CONTENT_SOURCE_URL_BYTES: Int = ${s.limits.maxContentSourceUrlBytes}
    const val MAX_SHORT_TEXT_LENGTH: Int = ${s.limits.maxShortTextLength}
    const val MAX_OPTIONAL_TEXT_LENGTH: Int = ${s.limits.maxOptionalTextLength}
    const val MAX_LABEL_LENGTH: Int = ${s.limits.maxLabelLength}
    const val MAX_ACTION_ITEMS: Int = ${s.limits.maxActionItems}

    val RUNTIME_ID_REGEX = Regex(${JSON.stringify(s.patterns.runtimeId)})
    val REQUEST_ID_REGEX = Regex(${JSON.stringify(s.patterns.requestId)})
    val RESOURCE_ID_REGEX = Regex(${JSON.stringify(s.patterns.resourceId)})
    val APK_FILE_NAME_REGEX = Regex(${JSON.stringify(s.patterns.apkFileName)}, RegexOption.IGNORE_CASE)
    val CSS_COLOR_REGEX = Regex(${JSON.stringify(s.patterns.cssColor)})

    val REQUEST_TYPES: Set<String> = ${ktStringSet(s.requestTypes)}
    val EVENT_TYPES: Set<String> = ${ktStringSet(s.eventTypes)}
    val HAPTIC_STYLES: Set<String> = ${ktStringSet(s.enums.hapticStyles)}
    val SURFACE_STATES: Set<String> = ${ktStringSet(s.enums.surfaceStates)}
    val RESOLVED_THEMES: Set<String> = ${ktStringSet(s.enums.resolvedThemes)}
    val THEME_PREFERENCES: Set<String> = ${ktStringSet(s.enums.themePreferences)}
    val TURN_STATUSES: Set<String> = ${ktStringSet(s.enums.turnStatuses)}
    val NOTIFICATION_PERMISSIONS: Set<String> = ${ktStringSet(s.enums.notificationPermissions)}
    val APK_UPDATE_PHASES: Set<String> = ${ktStringSet(s.enums.apkUpdatePhases)}
    val APK_UPDATE_ERROR_CODES: Set<String> = ${ktStringSet(s.enums.apkUpdateErrorCodes)}
    val EXTERNAL_ALLOWED_SCHEMES: Set<String> = ${ktStringSet(s.enums.externalAllowedSchemes)}
    val INBOUND_ALLOWED_SCHEMES: Set<String> = ${ktStringSet(s.enums.inboundAllowedSchemes)}
    val INBOUND_LOOPBACK_SCHEMES: Set<String> = ${ktStringSet(s.enums.inboundLoopbackSchemes)}
}
`;
}

const outputs = [
  {
    relPath: "packages/client-product/src/mobile-bridge.generated.ts",
    content: renderTypeScript(MOBILE_BRIDGE_SCHEMA),
  },
  {
    relPath: "apps/ios/OpenCraft/MobileBridgeGenerated.swift",
    content: renderSwift(MOBILE_BRIDGE_SCHEMA),
  },
  {
    relPath: "apps/android/app/src/main/java/app/opencraft/host/MobileBridgeGenerated.kt",
    content: renderKotlin(MOBILE_BRIDGE_SCHEMA),
  },
  {
    relPath: "packages/client-product/test-vectors/mobile-container-vectors.json",
    content: `${JSON.stringify(MOBILE_BRIDGE_SCHEMA.goldenVectors, null, 2)}\n`,
  },
];

const drifted = [];
for (const out of outputs) {
  const absPath = path.join(repoRoot, out.relPath);
  const formatted =
    out.relPath.endsWith(".ts") || out.relPath.endsWith(".json")
      ? await prettier.format(out.content, {
          ...((await prettier.resolveConfig(absPath)) ?? {}),
          filepath: absPath,
        })
      : out.content;
  if (checkOnly) {
    let current = null;
    try {
      current = readFileSync(absPath, "utf8");
    } catch {
      drifted.push(`${out.relPath} (missing)`);
      continue;
    }
    if (current !== formatted) {
      drifted.push(out.relPath);
    }
  } else {
    mkdirSync(path.dirname(absPath), { recursive: true });
    writeFileSync(absPath, formatted);
  }
}

if (checkOnly) {
  if (drifted.length > 0) {
    console.error(
      `Mobile bridge generated files are out of date:\n${drifted.map((item) => `  - ${item}`).join("\n")}\nRun \`npm run generate:mobile-bridge\` to regenerate.`,
    );
    process.exit(1);
  }
  console.log(`Mobile bridge contracts are in sync (${outputs.length} targets).`);
} else {
  console.log(`Generated mobile bridge contracts (${outputs.length} targets).`);
}

/** Capabilities of the trusted, packaged mobile container; never a product identity. */
import {
  MOBILE_BRIDGE_MAX_INBOUND_URL_BYTES,
  MOBILE_BRIDGE_ORIGIN,
  MOBILE_BRIDGE_VERSION,
} from "./mobile-bridge.generated";
import {
  classifyMobileInboundLink,
  resolveDirectMobileServerWebSocketUrl,
  type ClassifiedMobileInboundLink,
} from "./mobile-inbound-link";

export { classifyMobileInboundLink, type ClassifiedMobileInboundLink };

export const MOBILE_CONTAINER_VERSION = MOBILE_BRIDGE_VERSION;
export const MOBILE_CONTAINER_ORIGIN = MOBILE_BRIDGE_ORIGIN;
export interface MobileContainerCapabilities {
  readonly qrScanner?: boolean;
  readonly valdi?: boolean;
  readonly valdiNativeOverlay?: boolean;
  readonly valdiNativeShell?: boolean;
  readonly valdiPairingOverlay?: boolean;
  readonly valdiModelSheet?: boolean;
  readonly valdiNativeChat?: boolean;
  readonly valdiPureNativeShell?: boolean;
  readonly notifications?: boolean;
}
export interface MobileContainerAppUpdateInfo {
  readonly platform: "android" | "ios";
  readonly applicationId: string;
  readonly appVersion: string;
  readonly androidVersionCode: number | null;
  readonly inAppApkInstallSupported: boolean;
}
export type MobileNotificationPermission = "default" | "granted" | "denied";
export type MobileTurnCompletionStatus = "completed" | "failed" | "interrupted";
export interface MobileContainerIdentity {
  readonly version: typeof MOBILE_CONTAINER_VERSION;
  readonly runtimeId: string;
  readonly capabilities?: MobileContainerCapabilities;
  readonly appUpdate?: MobileContainerAppUpdateInfo;
}
export interface MobileContainerTransport {
  postMessage(raw: string): void;
}
export interface MobileActionSheetItem {
  readonly id: string;
  readonly label: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
}
export type MobileContainerRequest = MobileContainerIdentity &
  (
    | { readonly type: "ready" }
    | { readonly type: "source-settings" }
    | { readonly type: "scan-qr" }
    | { readonly type: "startup-error" }
    | { readonly type: "reload" }
    | { readonly type: "resource"; readonly requestId: string; readonly resourceId: string }
    | { readonly type: "navigation"; readonly canGoBack: boolean }
    | { readonly type: "external"; readonly url: string }
    | {
        readonly type: "appearance";
        readonly resolvedTheme: "light" | "dark";
        readonly edgeBackgroundColor: string;
        readonly uiDensity?: "touch" | "compact";
      }
    | { readonly type: "surface-state"; readonly surface: "welcome" | "workbench" }
    | { readonly type: "haptic"; readonly style: "selection" | "light" | "warning" }
    | {
        readonly type: "confirm-dialog";
        readonly requestId: string;
        readonly title: string;
        readonly message?: string;
        readonly confirmLabel: string;
        readonly cancelLabel: string;
        readonly destructive?: boolean;
      }
    | {
        readonly type: "action-sheet";
        readonly requestId: string;
        readonly title?: string;
        readonly message?: string;
        readonly cancelLabel: string;
        readonly actions: readonly MobileActionSheetItem[];
      }
    | { readonly type: "notification-permission"; readonly requestId: string; readonly prompt: boolean }
    | {
        readonly type: "notify";
        readonly notificationId: string;
        readonly title: string;
        readonly body: string;
        readonly hostId: string;
        readonly threadId: string;
        readonly turnId: string;
        readonly status: MobileTurnCompletionStatus;
      }
    | { readonly type: "dismiss-notifications" }
    | { readonly type: "model-picker-present"; readonly sessionId: string; readonly viewModel: Record<string, unknown> }
    | { readonly type: "model-picker-update"; readonly sessionId: string; readonly viewModel: Record<string, unknown> }
    | { readonly type: "model-picker-dismiss"; readonly sessionId: string }
    | {
        readonly type: "native-chat-present";
        readonly sessionId: string;
        readonly stageRect?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
        readonly viewModel: Record<string, unknown>;
      }
    | {
        readonly type: "native-chat-update";
        readonly sessionId: string;
        readonly stageRect?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
        readonly viewModel: Record<string, unknown>;
      }
    | { readonly type: "native-chat-dismiss"; readonly sessionId: string }
    | { readonly type: "switch-bundled-shell"; readonly mode: "pure-native" | "web" }
    | {
        readonly type: "pairing-banner-sync";
        readonly visible: boolean;
        readonly tone?: "info" | "success" | "warning" | "danger";
        readonly title?: string;
        readonly message?: string;
        readonly actionLabel?: string;
        readonly actionKind?: "dismiss" | "switch-computer";
        readonly dismissible?: boolean;
      }
    | {
        readonly type: "apk-update-download";
        readonly requestId: string;
        readonly url: string;
        readonly sha256: string;
        readonly size: number;
        readonly fileName: string;
      }
    | { readonly type: "apk-update-cancel"; readonly requestId: string }
    | {
        readonly type: "apk-update-install";
        readonly requestId: string;
        readonly fileName: string;
        readonly sha256: string;
        readonly size: number;
      }
  );
export type MobileContainerEvent = MobileContainerIdentity &
  (
    | { readonly type: "back" }
    | { readonly type: "visibility"; readonly active: boolean }
    | { readonly type: "pair"; readonly url: string }
    | { readonly type: "inbound-link"; readonly rawUrl: string }
    | { readonly type: "navigate-settings"; readonly section: string }
    | { readonly type: "theme-preference"; readonly preference: "light" | "dark" | "system" }
    | { readonly type: "confirm-dialog-result"; readonly requestId: string; readonly confirmed: boolean }
    | { readonly type: "action-sheet-result"; readonly requestId: string; readonly actionId: string | null }
    | {
        readonly type: "notification-permission-result";
        readonly requestId: string;
        readonly permission: MobileNotificationPermission;
      }
    | {
        readonly type: "notification-click";
        readonly notificationId: string;
        readonly hostId: string;
        readonly threadId: string;
        readonly turnId: string;
        readonly status: MobileTurnCompletionStatus;
      }
    | {
        readonly type: "model-picker-action";
        readonly sessionId: string;
        readonly action: string;
        readonly value?: string;
      }
    | { readonly type: "model-picker-dismissed"; readonly sessionId: string }
    | { readonly type: "pairing-banner-action"; readonly action: "dismiss" | "switch-computer" }
    | {
        readonly type: "native-chat-action";
        readonly sessionId: string;
        readonly action: string;
        readonly payloadJson: string;
      }
    | {
        readonly type: "apk-update-progress";
        readonly requestId: string;
        readonly bytesDownloaded: number;
        readonly totalBytes: number;
      }
    | {
        readonly type: "apk-update-result";
        readonly requestId: string;
        readonly phase: "downloaded" | "installing" | "cancelled" | "error";
        readonly errorCode?: "download-failed" | "checksum-mismatch" | "install-failed";
        readonly errorMessage?: string;
      }
  );
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const validRequestId = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9][0-9]{0,8}$/.test(value);
const validShortText = (value: unknown, max = 240): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;
const validOptionalText = (value: unknown, max = 600): value is string | undefined =>
  value === undefined || (typeof value === "string" && value.length <= max);
const validTurnStatus = (value: unknown): value is MobileTurnCompletionStatus =>
  value === "completed" || value === "failed" || value === "interrupted";

export function isMobileContainerCapabilities(value: unknown): value is MobileContainerCapabilities {
  return (
    record(value) &&
    (value.qrScanner === undefined || typeof value.qrScanner === "boolean") &&
    (value.valdi === undefined || typeof value.valdi === "boolean") &&
    (value.valdiNativeOverlay === undefined || typeof value.valdiNativeOverlay === "boolean") &&
    (value.valdiNativeShell === undefined || typeof value.valdiNativeShell === "boolean") &&
    (value.valdiPairingOverlay === undefined || typeof value.valdiPairingOverlay === "boolean") &&
    (value.valdiModelSheet === undefined || typeof value.valdiModelSheet === "boolean") &&
    (value.valdiNativeChat === undefined || typeof value.valdiNativeChat === "boolean") &&
    (value.valdiPureNativeShell === undefined || typeof value.valdiPureNativeShell === "boolean") &&
    (value.notifications === undefined || typeof value.notifications === "boolean")
  );
}
export function isMobileContainerAppUpdateInfo(value: unknown): value is MobileContainerAppUpdateInfo {
  return (
    record(value) &&
    (value.platform === "android" || value.platform === "ios") &&
    validShortText(value.applicationId, 120) &&
    validShortText(value.appVersion, 60) &&
    (value.androidVersionCode === null ||
      (typeof value.androidVersionCode === "number" &&
        Number.isSafeInteger(value.androidVersionCode) &&
        value.androidVersionCode > 0)) &&
    typeof value.inAppApkInstallSupported === "boolean"
  );
}
export function isMobileContainerIdentity(value: unknown): value is MobileContainerIdentity {
  return (
    record(value) &&
    value.version === MOBILE_CONTAINER_VERSION &&
    typeof value.runtimeId === "string" &&
    /^[a-zA-Z0-9-]{1,80}$/.test(value.runtimeId) &&
    (value.capabilities === undefined || isMobileContainerCapabilities(value.capabilities)) &&
    (value.appUpdate === undefined || isMobileContainerAppUpdateInfo(value.appUpdate))
  );
}
export function resolveMobileContainerTransport(target: unknown): MobileContainerTransport | null {
  if (!record(target)) return null;
  for (const key of ["opencraftMobileHost", "ReactNativeWebView"] as const) {
    const candidate = target[key];
    if (record(candidate) && typeof candidate.postMessage === "function") {
      return {
        postMessage: (raw: string) => (candidate.postMessage as (message: string) => void).call(candidate, raw),
      };
    }
  }
  return null;
}
export function externalMobileUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 8192) return null;
  try {
    const url = new URL(value);
    return ["https:", "http:", "mailto:", "tel:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      url.origin !== MOBILE_CONTAINER_ORIGIN
      ? url.href
      : null;
  } catch {
    return null;
  }
}
export function resolveMobileServerWebSocketUrl(
  raw: string,
  options?: { readonly allowInsecureLoopback?: boolean },
): string | null {
  return resolveDirectMobileServerWebSocketUrl(raw, options);
}
export function isAcceptedMobilePairingScanUrl(
  raw: string,
  options?: { readonly allowInsecureLoopback?: boolean },
): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MOBILE_BRIDGE_MAX_INBOUND_URL_BYTES) return false;
  const classified = classifyMobileInboundLink(trimmed, options);
  if (classified && classified.kind !== "self-hosted-source") {
    if (classified.kind === "cloud-relay-pair") {
      return /^[A-Za-z0-9_-]{8,128}$/u.test(classified.machineId) && /^[A-Za-z0-9-]{4,32}$/u.test(classified.code);
    }
    return true;
  }
  try {
    if (trimmed.split("/", 3).join("/").includes("@")) return false;
    const url = new URL(trimmed);
    if (!url.hostname || url.username || url.password || url.search) return false;
    const host = url.hostname.toLowerCase();
    if (host === "opencraft.invalid") return false;
    const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "[::1]";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && Boolean(options?.allowInsecureLoopback) && isLoopback)) {
      return false;
    }
    if ((url.pathname.replace(/\/+$/u, "") || "/") === "/claim") {
      const ticket = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.hash).get("ticket") ?? "";
      return /^[A-Za-z0-9_-]{16,1536}$/u.test(ticket);
    }
    return false;
  } catch {
    return false;
  }
}
export function mobileNavigationDisposition(
  url: string,
  isTopFrame: boolean,
  initial: boolean,
): "allow" | "external" | "reject" {
  if (!isTopFrame)
    return ["about:blank", "about:srcdoc"].includes(url) || url.startsWith("blob:") || url.startsWith("data:")
      ? "allow"
      : "reject";
  if (initial && ["about:blank", MOBILE_CONTAINER_ORIGIN + "/"].includes(url)) return "allow";
  return externalMobileUrl(url) ? "external" : "reject";
}
export function parseMobileContainerRequest(raw: string, runtimeId: string): MobileContainerRequest | null {
  if (raw.length > 4_194_304) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isMobileContainerIdentity(value) || value.runtimeId !== runtimeId || !record(value)) return null;
    if (
      value.type !== "native-chat-present" &&
      value.type !== "native-chat-update" &&
      raw.length > 65536
    ) {
      return null;
    }
    const capabilities = value.capabilities
      ? {
          ...(value.capabilities.valdi === undefined ? {} : { valdi: value.capabilities.valdi }),
          ...(value.capabilities.valdiNativeOverlay === undefined
            ? {}
            : { valdiNativeOverlay: value.capabilities.valdiNativeOverlay }),
          ...(value.capabilities.valdiNativeShell === undefined
            ? {}
            : { valdiNativeShell: value.capabilities.valdiNativeShell }),
          ...(value.capabilities.valdiPairingOverlay === undefined
            ? {}
            : { valdiPairingOverlay: value.capabilities.valdiPairingOverlay }),
          ...(value.capabilities.valdiModelSheet === undefined
            ? {}
            : { valdiModelSheet: value.capabilities.valdiModelSheet }),
          ...(value.capabilities.valdiNativeChat === undefined
            ? {}
            : { valdiNativeChat: value.capabilities.valdiNativeChat }),
          ...(value.capabilities.valdiPureNativeShell === undefined
            ? {}
            : { valdiPureNativeShell: value.capabilities.valdiPureNativeShell }),
          ...(value.capabilities.qrScanner === undefined ? {} : { qrScanner: value.capabilities.qrScanner }),
          ...(value.capabilities.notifications === undefined
            ? {}
            : { notifications: value.capabilities.notifications }),
        }
      : undefined;
    const base = {
      version: value.version,
      runtimeId: value.runtimeId,
      ...(capabilities && Object.keys(capabilities).length > 0 ? { capabilities } : {}),
    };
    if (value.type === "ready") return { ...base, type: "ready" };
    if (
      value.type === "source-settings" ||
      value.type === "scan-qr" ||
      value.type === "startup-error" ||
      value.type === "reload"
    ) {
      return { ...base, type: value.type };
    }
    if (
      value.type === "switch-bundled-shell" &&
      (value.mode === "pure-native" || value.mode === "web")
    ) {
      return { ...base, type: "switch-bundled-shell", mode: value.mode };
    }
    if (
      value.type === "resource" &&
      validRequestId(value.requestId) &&
      typeof value.resourceId === "string" &&
      /^[a-f0-9]{64}$/.test(value.resourceId)
    ) {
      return { ...base, type: "resource", requestId: value.requestId, resourceId: value.resourceId };
    }
    if (value.type === "navigation" && typeof value.canGoBack === "boolean")
      return { ...base, type: "navigation", canGoBack: value.canGoBack };
    if (value.type === "external" && typeof value.url === "string" && externalMobileUrl(value.url))
      return { ...base, type: "external", url: value.url };
    if (
      value.type === "appearance" &&
      (value.resolvedTheme === "light" || value.resolvedTheme === "dark") &&
      typeof value.edgeBackgroundColor === "string" &&
      /^(?:#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})|rgba?\([\d\s.,%]+\))$/u.test(
        value.edgeBackgroundColor,
      ) &&
      value.edgeBackgroundColor.length <= 100 &&
      (value.uiDensity === undefined || value.uiDensity === "touch" || value.uiDensity === "compact")
    ) {
      return {
        ...base,
        type: "appearance",
        resolvedTheme: value.resolvedTheme,
        edgeBackgroundColor: value.edgeBackgroundColor,
        ...(value.uiDensity === undefined ? {} : { uiDensity: value.uiDensity }),
      };
    }
    if (
      value.type === "haptic" &&
      (value.style === "selection" || value.style === "light" || value.style === "warning")
    ) {
      return { ...base, type: "haptic", style: value.style };
    }
    if (value.type === "surface-state" && (value.surface === "welcome" || value.surface === "workbench")) {
      return { ...base, type: "surface-state", surface: value.surface };
    }
    if (
      value.type === "confirm-dialog" &&
      validRequestId(value.requestId) &&
      validShortText(value.title) &&
      validOptionalText(value.message) &&
      validShortText(value.confirmLabel, 80) &&
      validShortText(value.cancelLabel, 80) &&
      (value.destructive === undefined || typeof value.destructive === "boolean")
    ) {
      return {
        ...base,
        type: "confirm-dialog",
        requestId: value.requestId,
        title: value.title,
        ...(value.message === undefined ? {} : { message: value.message }),
        confirmLabel: value.confirmLabel,
        cancelLabel: value.cancelLabel,
        ...(value.destructive === undefined ? {} : { destructive: value.destructive }),
      };
    }
    if (
      value.type === "action-sheet" &&
      validRequestId(value.requestId) &&
      validOptionalText(value.title, 240) &&
      validOptionalText(value.message) &&
      validShortText(value.cancelLabel, 80) &&
      Array.isArray(value.actions) &&
      value.actions.length >= 1 &&
      value.actions.length <= 16
    ) {
      const actions: MobileActionSheetItem[] = [];
      for (const item of value.actions) {
        if (
          !record(item) ||
          !validShortText(item.id, 80) ||
          !validShortText(item.label, 120) ||
          (item.destructive !== undefined && typeof item.destructive !== "boolean") ||
          (item.disabled !== undefined && typeof item.disabled !== "boolean")
        ) {
          return null;
        }
        actions.push({
          id: item.id,
          label: item.label,
          ...(item.destructive === undefined ? {} : { destructive: item.destructive }),
          ...(item.disabled === undefined ? {} : { disabled: item.disabled }),
        });
      }
      return {
        ...base,
        type: "action-sheet",
        requestId: value.requestId,
        ...(value.title === undefined ? {} : { title: value.title }),
        ...(value.message === undefined ? {} : { message: value.message }),
        cancelLabel: value.cancelLabel,
        actions,
      };
    }
    if (
      value.type === "notification-permission" &&
      validRequestId(value.requestId) &&
      typeof value.prompt === "boolean"
    ) {
      return { ...base, type: "notification-permission", requestId: value.requestId, prompt: value.prompt };
    }
    if (
      value.type === "notify" &&
      validShortText(value.notificationId, 180) &&
      validShortText(value.title, 240) &&
      typeof value.body === "string" &&
      value.body.length <= 600 &&
      validShortText(value.hostId, 180) &&
      validShortText(value.threadId, 180) &&
      validShortText(value.turnId, 180) &&
      validTurnStatus(value.status)
    ) {
      return {
        ...base,
        type: "notify",
        notificationId: value.notificationId,
        title: value.title,
        body: value.body,
        hostId: value.hostId,
        threadId: value.threadId,
        turnId: value.turnId,
        status: value.status,
      };
    }
    if (value.type === "dismiss-notifications") {
      return { ...base, type: "dismiss-notifications" };
    }
    if (
      (value.type === "model-picker-present" || value.type === "model-picker-update") &&
      validRequestId(value.sessionId) &&
      record(value.viewModel)
    ) {
      return { ...base, type: value.type, sessionId: value.sessionId, viewModel: value.viewModel };
    }
    if (value.type === "model-picker-dismiss" && validRequestId(value.sessionId)) {
      return { ...base, type: "model-picker-dismiss", sessionId: value.sessionId };
    }
    if (value.type === "pairing-banner-sync" && typeof value.visible === "boolean") {
      if (!value.visible) {
        return { ...base, type: "pairing-banner-sync", visible: false };
      }
      if (
        validShortText(value.title, 240) &&
        (value.tone === undefined ||
          value.tone === "info" ||
          value.tone === "success" ||
          value.tone === "warning" ||
          value.tone === "danger") &&
        validOptionalText(value.message, 600) &&
        validOptionalText(value.actionLabel, 80) &&
        (value.actionKind === undefined ||
          value.actionKind === "dismiss" ||
          value.actionKind === "switch-computer") &&
        (value.dismissible === undefined || typeof value.dismissible === "boolean")
      ) {
        return {
          ...base,
          type: "pairing-banner-sync",
          visible: true,
          ...(value.tone === undefined ? {} : { tone: value.tone }),
          title: value.title,
          ...(value.message === undefined ? {} : { message: value.message }),
          ...(value.actionLabel === undefined ? {} : { actionLabel: value.actionLabel }),
          ...(value.actionKind === undefined ? {} : { actionKind: value.actionKind }),
          ...(value.dismissible === undefined ? {} : { dismissible: value.dismissible }),
        };
      }
      return null;
    }
    if (
      (value.type === "native-chat-present" || value.type === "native-chat-update") &&
      validRequestId(value.sessionId) &&
      record(value.viewModel)
    ) {
      let stageRect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | undefined;
      if (value.stageRect !== undefined) {
        if (
          !record(value.stageRect) ||
          typeof value.stageRect.x !== "number" ||
          !Number.isFinite(value.stageRect.x) ||
          typeof value.stageRect.y !== "number" ||
          !Number.isFinite(value.stageRect.y) ||
          typeof value.stageRect.width !== "number" ||
          !Number.isFinite(value.stageRect.width) ||
          value.stageRect.width <= 0 ||
          typeof value.stageRect.height !== "number" ||
          !Number.isFinite(value.stageRect.height) ||
          value.stageRect.height <= 0
        ) {
          return null;
        }
        stageRect = {
          x: value.stageRect.x,
          y: value.stageRect.y,
          width: value.stageRect.width,
          height: value.stageRect.height,
        };
      }
      return {
        ...base,
        type: value.type,
        sessionId: value.sessionId,
        ...(stageRect === undefined ? {} : { stageRect }),
        viewModel: value.viewModel,
      };
    }
    if (value.type === "native-chat-dismiss" && validRequestId(value.sessionId)) {
      return { ...base, type: "native-chat-dismiss", sessionId: value.sessionId };
    }
    if (
      value.type === "switch-bundled-shell" &&
      (value.mode === "pure-native" || value.mode === "web")
    ) {
      return { ...base, type: "switch-bundled-shell", mode: value.mode };
    }
    if (
      value.type === "apk-update-download" &&
      validRequestId(value.requestId) &&
      typeof value.url === "string" &&
      value.url.startsWith("https://") &&
      externalMobileUrl(value.url) !== null &&
      typeof value.sha256 === "string" &&
      /^[a-f0-9]{64}$/u.test(value.sha256) &&
      typeof value.size === "number" &&
      Number.isSafeInteger(value.size) &&
      value.size > 0 &&
      typeof value.fileName === "string" &&
      /^[A-Za-z0-9._-]{1,120}\.apk$/iu.test(value.fileName)
    ) {
      return {
        ...base,
        type: "apk-update-download",
        requestId: value.requestId,
        url: value.url,
        sha256: value.sha256,
        size: value.size,
        fileName: value.fileName,
      };
    }
    if (value.type === "apk-update-cancel" && validRequestId(value.requestId)) {
      return { ...base, type: "apk-update-cancel", requestId: value.requestId };
    }
    if (
      value.type === "apk-update-install" &&
      validRequestId(value.requestId) &&
      typeof value.fileName === "string" &&
      /^[A-Za-z0-9._-]{1,120}\.apk$/iu.test(value.fileName) &&
      typeof value.sha256 === "string" &&
      /^[a-f0-9]{64}$/u.test(value.sha256) &&
      typeof value.size === "number" &&
      Number.isSafeInteger(value.size) &&
      value.size > 0
    ) {
      return {
        ...base,
        type: "apk-update-install",
        requestId: value.requestId,
        fileName: value.fileName,
        sha256: value.sha256,
        size: value.size,
      };
    }
  } catch {
    /* Unknown messages never reach native capabilities. */
  }
  return null;
}
export function isMobileContainerEvent(value: unknown, runtimeId: string): value is MobileContainerEvent {
  if (!isMobileContainerIdentity(value) || value.runtimeId !== runtimeId || !record(value)) return false;
  if (value.type === "back") return true;
  if (value.type === "visibility") return typeof value.active === "boolean";
  if (value.type === "pair") {
    return (
      typeof value.url === "string" &&
      isAcceptedMobilePairingScanUrl(value.url, { allowInsecureLoopback: true })
    );
  }
  if (value.type === "inbound-link") {
    return (
      typeof value.rawUrl === "string" &&
      value.rawUrl.length <= MOBILE_BRIDGE_MAX_INBOUND_URL_BYTES &&
      classifyMobileInboundLink(value.rawUrl, { allowInsecureLoopback: true }) !== null
    );
  }
  if (value.type === "navigate-settings") return validShortText(value.section, 80);
  if (value.type === "theme-preference") {
    return value.preference === "light" || value.preference === "dark" || value.preference === "system";
  }
  if (value.type === "confirm-dialog-result")
    return validRequestId(value.requestId) && typeof value.confirmed === "boolean";
  if (value.type === "action-sheet-result") {
    return validRequestId(value.requestId) && (value.actionId === null || validShortText(value.actionId, 80));
  }
  if (value.type === "notification-permission-result") {
    return (
      validRequestId(value.requestId) &&
      (value.permission === "default" || value.permission === "granted" || value.permission === "denied")
    );
  }
  if (value.type === "notification-click") {
    return (
      validShortText(value.notificationId, 180) &&
      validShortText(value.hostId, 180) &&
      validShortText(value.threadId, 180) &&
      validShortText(value.turnId, 180) &&
      validTurnStatus(value.status)
    );
  }
  if (value.type === "model-picker-action") {
    return (
      validRequestId(value.sessionId) &&
      validShortText(value.action, 60) &&
      (value.value === undefined || (typeof value.value === "string" && value.value.length <= 240))
    );
  }
  if (value.type === "model-picker-dismissed") {
    return validRequestId(value.sessionId);
  }
  if (value.type === "native-chat-action") {
    return (
      validRequestId(value.sessionId) &&
      typeof value.action === "string" &&
      /^[a-z0-9-]{1,80}$/.test(value.action) &&
      typeof value.payloadJson === "string" &&
      value.payloadJson.length <= 262_144
    );
  }
  if (value.type === "pairing-banner-action") {
    return value.action === "dismiss" || value.action === "switch-computer";
  }
  if (value.type === "apk-update-progress") {
    return (
      validRequestId(value.requestId) &&
      typeof value.bytesDownloaded === "number" &&
      Number.isSafeInteger(value.bytesDownloaded) &&
      value.bytesDownloaded >= 0 &&
      typeof value.totalBytes === "number" &&
      Number.isSafeInteger(value.totalBytes) &&
      value.totalBytes > 0
    );
  }
  if (value.type === "apk-update-result") {
    return (
      validRequestId(value.requestId) &&
      (value.phase === "downloaded" ||
        value.phase === "installing" ||
        value.phase === "cancelled" ||
        value.phase === "error") &&
      (value.errorCode === undefined ||
        value.errorCode === "download-failed" ||
        value.errorCode === "checksum-mismatch" ||
        value.errorCode === "install-failed") &&
      validOptionalText(value.errorMessage, 400)
    );
  }
  return false;
}

/**
 * Peer-Target Host Ports & CapabilitySlot Contract.
 *
 * Models Web/Electron, iOS/iPadOS, and Android as equal-peer render targets
 * consuming the same pure-TypeScript domain & presenter layer without
 * hardcoding WebView postMessage or DOM globals inside business logic.
 */

export type ValdiHostPlatform = "web" | "electron" | "ios" | "android";

export type ValdiEmbeddedCapabilityKind =
  | "mermaid-diagram"
  | "math-formula"
  | "diff-review"
  | "file-preview"
  | "terminal"
  | "remote-desktop"
  | "web-widget";

export interface ValdiEmbeddedCapabilityRequest {
  readonly slotId: string;
  readonly kind: ValdiEmbeddedCapabilityKind;
  readonly title?: string;
  readonly rawSource?: string;
  readonly resourcePath?: string;
  readonly language?: string | null;
}

export interface ValdiHostCapabilities {
  readonly platform: ValdiHostPlatform;
  /** True when Valdi surfaces render directly to native UIKit / Android Views (not Shadow DOM). */
  readonly nativeViewTree: boolean;
  /** True when the host supports full-stage 120Hz native Valdi Conversation & Shell surfaces. */
  readonly nativeStageHost: boolean;
  /** True when the host supports standalone pure-native mode without a background WebView. */
  readonly pureNativeWorkbench: boolean;
  /** True when the host provides a native bottom sheet for ModelPickerSurface. */
  readonly nativeModelSheet: boolean;
  /** True when the host can scan pairing/source QR codes via native camera. */
  readonly qrScanner: boolean;
  /** True when the host supports OS-level turn completion notifications. */
  readonly systemNotifications: boolean;
  /** True when inline named slots can mount rich Web DOM engines directly in-place. */
  readonly inlineDomCapabilitySlots: boolean;
  /** Supported heavy capability slots via either inline DOM or on-demand native preview sheets. */
  readonly supportedCapabilitySlots: readonly ValdiEmbeddedCapabilityKind[];
}

export interface ValdiConfirmOptions {
  readonly title: string;
  readonly message?: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly destructive?: boolean;
}

export interface ValdiActionSheetOption {
  readonly id: string;
  readonly label: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
}

export interface ValdiActionSheetRequest {
  readonly title?: string;
  readonly message?: string;
  readonly cancelLabel: string;
  readonly actions: readonly ValdiActionSheetOption[];
}

export interface ValdiNetworkSocket {
  send(frame: string): void;
  close(code?: number, reason?: string): void;
}

export interface ValdiNetworkSocketHandlers {
  onOpen(): void;
  onMessage(frame: string): void;
  onClose(reason?: string): void;
  onError(message: string): void;
}

export interface ValdiNetworkPort {
  connectWebSocket(url: string, handlers: ValdiNetworkSocketHandlers): ValdiNetworkSocket;
}

export interface ValdiStoragePort {
  readItem(key: string): string | null;
  writeItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ValdiSystemUiPort {
  triggerHaptic(style: "selection" | "light" | "medium" | "warning"): void;
  confirm(options: ValdiConfirmOptions): Promise<boolean>;
  presentActionSheet(request: ValdiActionSheetRequest): Promise<string | null>;
  openExternalUrl(url: string): void;
  copyToClipboard(text: string): void;
  openScanQr?(): void;
  openEmbeddedCapability?(request: ValdiEmbeddedCapabilityRequest): void;
}

export interface ValdiHostPorts {
  readonly capabilities: ValdiHostCapabilities;
  readonly storage: ValdiStoragePort;
  readonly systemUi: ValdiSystemUiPort;
  readonly network?: ValdiNetworkPort;
}

const ALL_CAPABILITY_SLOTS: readonly ValdiEmbeddedCapabilityKind[] = [
  "mermaid-diagram",
  "math-formula",
  "diff-review",
  "file-preview",
  "terminal",
  "remote-desktop",
  "web-widget",
];

const MOBILE_ON_DEMAND_SLOTS: readonly ValdiEmbeddedCapabilityKind[] = [
  "mermaid-diagram",
  "math-formula",
  "diff-review",
  "file-preview",
  "web-widget",
];

/**
 * Computes canonical peer-target capabilities for Web, Electron, iOS, and Android hosts.
 */
export function resolvePeerTargetCapabilities(input: {
  readonly platform: ValdiHostPlatform;
  readonly nativeStageHost?: boolean;
  readonly pureNativeWorkbench?: boolean;
  readonly nativeModelSheet?: boolean;
  readonly qrScanner?: boolean;
  readonly systemNotifications?: boolean;
}): ValdiHostCapabilities {
  const isDesktopWebOrElectron = input.platform === "web" || input.platform === "electron";
  if (isDesktopWebOrElectron) {
    return {
      platform: input.platform,
      nativeViewTree: false,
      nativeStageHost: false,
      pureNativeWorkbench: false,
      nativeModelSheet: false,
      qrScanner: Boolean(input.qrScanner),
      systemNotifications: input.systemNotifications ?? true,
      inlineDomCapabilitySlots: true,
      supportedCapabilitySlots: ALL_CAPABILITY_SLOTS,
    };
  }
  return {
    platform: input.platform,
    nativeViewTree: true,
    nativeStageHost: input.nativeStageHost ?? true,
    pureNativeWorkbench: input.pureNativeWorkbench ?? true,
    nativeModelSheet: input.nativeModelSheet ?? true,
    qrScanner: input.qrScanner ?? true,
    systemNotifications: input.systemNotifications ?? true,
    inlineDomCapabilitySlots: false,
    supportedCapabilitySlots: MOBILE_ON_DEMAND_SLOTS,
  };
}

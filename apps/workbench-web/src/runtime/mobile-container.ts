import {
  classifyMobileInboundLink,
  isMobileContainerIdentity,
  isMobileContainerEvent,
  externalMobileUrl,
  resolveMobileContainerTransport,
  type MobileContainerIdentity,
  type MobileContainerRequest,
} from "@opencraft/client-product/mobile-container";
import type { ApplicationNavigation } from "./workbench-navigation";
import type { WorkbenchLocation } from "@opencraft/workbench-runtime";

interface MobileWindow extends Window {
  readonly opencraftMobile?: MobileContainerIdentity;
  readonly opencraftMobileHost?: { postMessage(raw: string): void };
  readonly ReactNativeWebView?: { postMessage(raw: string): void };
  readonly __opencraftNativeShellPost?: (raw: string) => void;
}
interface MobilePairingChannel {
  pendingUrl: string | null;
  readonly listeners: Set<(url: string) => void>;
  readonly pendingRelayUrls: string[];
  readonly relayListeners: Set<(url: string) => void>;
}
const pairingChannels = new WeakMap<object, MobilePairingChannel>();
function pairingChannel(target: Window): MobilePairingChannel {
  let channel = pairingChannels.get(target);
  if (!channel) {
    channel = {
      pendingUrl: null,
      listeners: new Set(),
      pendingRelayUrls: [],
      relayListeners: new Set(),
    };
    pairingChannels.set(target, channel);
  }
  return channel;
}
export function mobileContainer(target: Window = window): MobileContainerIdentity | null {
  const host = target as MobileWindow;
  return isMobileContainerIdentity(host.opencraftMobile) && resolveMobileContainerTransport(host) !== null
    ? host.opencraftMobile!
    : null;
}
function sendHostMessage(
  target: Window,
  body: Record<string, unknown>,
  requiredCap?: keyof NonNullable<MobileContainerIdentity["capabilities"]>,
): boolean {
  const identity = mobileContainer(target);
  const transport = resolveMobileContainerTransport(target);
  if (!identity || !transport || (requiredCap && identity.capabilities?.[requiredCap] !== true)) return false;
  transport.postMessage(JSON.stringify({ ...identity, ...body }));
  return true;
}
function postNativeShell(target: Window, type: "toggle-sidebar" | "dismiss-drawer"): boolean {
  const identity = mobileContainer(target);
  const post = (target as MobileWindow).__opencraftNativeShellPost;
  if (!identity || identity.capabilities?.valdiNativeShell !== true || typeof post !== "function") return false;
  post(JSON.stringify({ runtimeId: identity.runtimeId, type }));
  return true;
}
export function mobileContainerSupportsValdi(target: Window = window): boolean {
  return mobileContainer(target)?.capabilities?.valdi === true;
}
export function mobileContainerSupportsValdiNativeOverlay(target: Window = window): boolean {
  return mobileContainer(target)?.capabilities?.valdiNativeOverlay === true;
}
export function hasPureNativeValdiShellCapability(target: Window = window): boolean {
  return mobileContainer(target)?.capabilities?.valdiPureNativeShell === true;
}
export function requestPureNativeValdiShell(target: Window = window): boolean {
  const identity = mobileContainer(target);
  const transport = resolveMobileContainerTransport(target);
  if (!identity || !transport || identity.capabilities?.valdiPureNativeShell !== true) return false;
  transport.postMessage(JSON.stringify({ ...identity, type: "switch-bundled-shell", mode: "pure-native" }));
  return true;
}
export function mobileContainerSupportsValdiNativeShell(target: Window = window): boolean {
  return (
    mobileContainer(target)?.capabilities?.valdiNativeShell === true &&
    typeof (target as MobileWindow).__opencraftNativeShellPost === "function"
  );
}
export function notifyNativeShellToggleSidebar(target: Window = window): boolean {
  return postNativeShell(target, "toggle-sidebar");
}
export function notifyNativeShellDismissDrawer(target: Window = window): boolean {
  return postNativeShell(target, "dismiss-drawer");
}
export function mobileContainerSupportsValdiPairingOverlay(target: Window = window): boolean {
  return mobileContainer(target)?.capabilities?.valdiPairingOverlay === true;
}
export function openMobileSourceSettings(target: Window = window): void {
  sendHostMessage(target, { type: "source-settings" });
}
export function canScanMobileQr(target: Window = window): boolean {
  return mobileContainer(target)?.capabilities?.qrScanner === true;
}
export function openMobileQrScanner(target: Window = window): boolean {
  return sendHostMessage(target, { type: "scan-qr" }, "qrScanner");
}
export function consumePendingMobilePairingUrl(target: Window = window): string | null {
  const channel = pairingChannel(target);
  const next = channel.pendingUrl;
  channel.pendingUrl = null;
  return next;
}
export function subscribeMobilePairing(listener: (url: string) => void, target: Window = window): () => void {
  const channel = pairingChannel(target);
  channel.listeners.add(listener);
  return () => {
    channel.listeners.delete(listener);
  };
}
export function consumePendingMobileRelayUrls(target: Window = window): readonly string[] {
  const channel = pairingChannel(target);
  if (channel.pendingRelayUrls.length === 0) return [];
  const next = [...channel.pendingRelayUrls];
  channel.pendingRelayUrls.length = 0;
  return next;
}
export function subscribeMobileRelayUrl(listener: (url: string) => void, target: Window = window): () => void {
  const channel = pairingChannel(target);
  channel.relayListeners.add(listener);
  return () => {
    channel.relayListeners.delete(listener);
  };
}
export function deliverMobileRelayUrl(rawUrl: string, target: Window = window): void {
  dispatchCloudRelayLink(target, rawUrl);
}
export function reloadMobileWorkbench(target: Window = window): boolean {
  return sendHostMessage(target, { type: "reload" });
}
export function reportMobileSurfaceState(
  surface: "welcome" | "workbench",
  target: Window = window,
): boolean {
  return sendHostMessage(target, { type: "surface-state", surface }, "valdi");
}

export interface MobileNativePairingBannerPayload {
  readonly visible: boolean;
  readonly tone?: "info" | "success" | "warning" | "danger";
  readonly title?: string;
  readonly message?: string;
  readonly actionLabel?: string;
  readonly actionKind?: "dismiss" | "switch-computer";
  readonly dismissible?: boolean;
}

export function syncMobileNativePairingBanner(
  payload: MobileNativePairingBannerPayload,
  target: Window = window,
): boolean {
  return sendHostMessage(target, { type: "pairing-banner-sync", ...payload }, "valdiPairingOverlay");
}

function dispatchDirectPairing(
  navigation: ApplicationNavigation<WorkbenchLocation | null>,
  target: Window,
  wsUrl: string,
): void {
  const channel = pairingChannel(target);
  navigation.openSettings?.("mobile-connection");
  if (channel.listeners.size > 0) {
    for (const listener of [...channel.listeners]) listener(wsUrl);
  } else {
    channel.pendingUrl = wsUrl;
  }
}

function dispatchCloudRelayLink(target: Window, rawUrl: string): void {
  const channel = pairingChannel(target);
  if (channel.relayListeners.size > 0) {
    for (const listener of [...channel.relayListeners]) listener(rawUrl);
  } else {
    channel.pendingRelayUrls.push(rawUrl);
  }
}

/** Application/navigation remain in this realm. Native owns only device events. */
export function bindMobileContainer(
  navigation: ApplicationNavigation<WorkbenchLocation | null>,
  target: Window = window,
): { readonly active: () => boolean; readonly dispose: () => void } {
  const identity = mobileContainer(target);
  const transport = resolveMobileContainerTransport(target);
  if (!identity || !transport) return { active: () => true, dispose() {} };
  let active = true;
  const send = (message: MobileContainerRequest) => transport.postMessage(JSON.stringify(message));
  const publishNavigation = () =>
    send({
      ...identity,
      type: "navigation",
      canGoBack: navigation.getSnapshot().canReturn || navigation.getSnapshot().canGoBack,
    });
  const receive = (event: Event) => {
    const value: unknown = (event as CustomEvent).detail;
    if (!isMobileContainerEvent(value, identity.runtimeId)) return;
    if (value.type === "back") {
      if (navigation.getSnapshot().canReturn) navigation.returnToParent();
      else navigation.back();
    } else if (value.type === "pair") {
      dispatchDirectPairing(navigation, target, value.url);
    } else if (value.type === "inbound-link") {
      const classified = classifyMobileInboundLink(value.rawUrl, { allowInsecureLoopback: true });
      if (!classified) return;
      if (classified.kind === "cloud-relay-pair" || classified.kind === "cloud-relay-share") {
        dispatchCloudRelayLink(target, classified.rawUrl);
      } else if (classified.kind === "appserver-ws") {
        dispatchDirectPairing(navigation, target, classified.wsUrl);
      } else if (classified.kind === "self-hosted-source") {
        openMobileSourceSettings(target);
      }
    } else if (value.type === "navigate-settings") {
      navigation.openSettings?.(value.section);
    } else if (value.type === "pairing-banner-action") {
      const action = value.action;
      void import("./cloud-relay-banner-state").then((mod) => {
        mod.dismissCloudRelayPairingState();
        if (action === "switch-computer") {
          mod.openCloudRelayStandalonePortal();
        }
      });
    } else if (value.type === "theme-preference") {
      void import("../appearance-theme").then(({ setThemePreference }) =>
        setThemePreference(value.preference),
      );
    } else if (value.type === "visibility") {
      active = value.active;
      // Existing foreground probes listen to visibility/online events; they
      // still consult the Application's presentation owner before catching up.
      target.document.dispatchEvent(new Event("visibilitychange"));
      if (active) target.dispatchEvent(new Event("online"));
    }
  };
  const click = (event: MouseEvent) => {
    const anchor = (event.target instanceof Element ? event.target : null)?.closest("a[href]");
    if (!(anchor instanceof HTMLAnchorElement) || event.defaultPrevented) return;
    const url = externalMobileUrl(anchor.href);
    if (!url) return;
    event.preventDefault();
    send({ ...identity, type: "external", url });
  };
  target.addEventListener("opencraft-mobile", receive);
  target.document.addEventListener("click", click);
  const unsubscribe = navigation.subscribe(publishNavigation);
  send({ ...identity, type: "ready" });
  publishNavigation();
  return {
    active: () => active,
    dispose() {
      unsubscribe();
      target.removeEventListener("opencraft-mobile", receive);
      target.document.removeEventListener("click", click);
    },
  };
}

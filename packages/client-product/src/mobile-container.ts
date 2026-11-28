/** Capabilities of the trusted, packaged mobile container; never a product identity. */
export const MOBILE_CONTAINER_VERSION = 1 as const;
export const MOBILE_CONTAINER_ORIGIN = "https://opencraft.invalid";
export interface MobileContainerCapabilities {
  readonly qrScanner?: boolean;
  readonly valdi?: boolean;
}
export interface MobileContainerIdentity {
  readonly version: typeof MOBILE_CONTAINER_VERSION;
  readonly runtimeId: string;
  readonly capabilities?: MobileContainerCapabilities;
}
export type MobileContainerRequest = MobileContainerIdentity & (
  | { readonly type: "ready" }
  | { readonly type: "source-settings" }
  | { readonly type: "scan-qr" }
  | { readonly type: "startup-error" }
  | { readonly type: "reload" }
  | { readonly type: "resource"; readonly requestId: string; readonly resourceId: string }
  | { readonly type: "navigation"; readonly canGoBack: boolean }
  | { readonly type: "external"; readonly url: string }
  | { readonly type: "appearance"; readonly resolvedTheme: "light" | "dark"; readonly edgeBackgroundColor: string }
);
export type MobileContainerEvent = MobileContainerIdentity & (
  | { readonly type: "back" }
  | { readonly type: "visibility"; readonly active: boolean }
  | { readonly type: "pair"; readonly url: string }
);
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
function validCapabilities(value: unknown): value is MobileContainerCapabilities | undefined {
  if (value === undefined) return true;
  if (!record(value)) return false;
  return (value.qrScanner === undefined || typeof value.qrScanner === "boolean")
    && (value.valdi === undefined || typeof value.valdi === "boolean");
}
export function isMobileContainerIdentity(value: unknown): value is MobileContainerIdentity {
  return record(value) && value.version === MOBILE_CONTAINER_VERSION
    && typeof value.runtimeId === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(value.runtimeId)
    && validCapabilities(value.capabilities);
}
export function externalMobileUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 8192) return null;
  try {
    const url = new URL(value);
    return ["https:", "http:", "mailto:", "tel:"].includes(url.protocol)
      && !url.username && !url.password && url.origin !== MOBILE_CONTAINER_ORIGIN ? url.href : null;
  } catch { return null; }
}
export function resolveMobileServerWebSocketUrl(
  raw: string,
  options?: { readonly allowInsecureLoopback?: boolean },
): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    let candidate = trimmed;
    if (candidate.toLowerCase().startsWith("opencraft:")) {
      const deepLink = new URL(candidate);
      if (deepLink.protocol !== "opencraft:" || deepLink.username || deepLink.password || deepLink.hash) return null;
      const hostAction = deepLink.hostname.toLowerCase();
      const pathAction = deepLink.pathname.replace(/^\/+/u, "").toLowerCase();
      const action = hostAction || pathAction;
      if ((action !== "pair" && action !== "connect") || (hostAction !== "" && pathAction !== "")) return null;
      const keys = [...deepLink.searchParams.keys()];
      const urls = deepLink.searchParams.getAll("url");
      if (keys.length !== 1 || keys[0] !== "url" || urls.length !== 1 || !urls[0]?.trim()) return null;
      candidate = urls[0].trim();
      if (candidate.toLowerCase().startsWith("opencraft:")) return null;
    }
    if (candidate.split("/", 3).join("/").includes("@")) return null;
    const endpoint = new URL(candidate);
    if (!endpoint.hostname || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return null;
    const host = endpoint.hostname.toLowerCase();
    if (host === "opencraft.invalid") return null;
    const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "[::1]";
    const allowLoopback = Boolean(options?.allowInsecureLoopback) && isLoopback;
    if (endpoint.protocol === "wss:") return endpoint.href;
    if (endpoint.protocol === "ws:") return allowLoopback ? endpoint.href : null;
    if (endpoint.protocol === "https:") {
      endpoint.protocol = "wss:";
      if (endpoint.pathname === "" || endpoint.pathname === "/") endpoint.pathname = "/appserver";
      return endpoint.href;
    }
    if (endpoint.protocol === "http:" && allowLoopback) {
      endpoint.protocol = "ws:";
      if (endpoint.pathname === "" || endpoint.pathname === "/") endpoint.pathname = "/appserver";
      return endpoint.href;
    }
    return null;
  } catch {
    return null;
  }
}
export function mobileNavigationDisposition(url: string, isTopFrame: boolean, initial: boolean): "allow" | "external" | "reject" {
  if (!isTopFrame) return ["about:blank", "about:srcdoc"].includes(url) || url.startsWith("blob:") || url.startsWith("data:") ? "allow" : "reject";
  if (initial && ["about:blank", MOBILE_CONTAINER_ORIGIN + "/"].includes(url)) return "allow";
  return externalMobileUrl(url) ? "external" : "reject";
}
export function parseMobileContainerRequest(raw: string, runtimeId: string): MobileContainerRequest | null {
  if (raw.length > 16384) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isMobileContainerIdentity(value) || value.runtimeId !== runtimeId || !record(value)) return null;
    if (value.type === "ready") return { version: value.version, runtimeId: value.runtimeId, type: "ready" };
    if (value.type === "source-settings" || value.type === "scan-qr" || value.type === "startup-error" || value.type === "reload") {
      return { version: value.version, runtimeId: value.runtimeId, type: value.type };
    }
    if (value.type === "resource" && typeof value.requestId === "string" && /^[1-9][0-9]{0,8}$/.test(value.requestId)
      && typeof value.resourceId === "string" && /^[a-f0-9]{64}$/.test(value.resourceId)) {
      return { version: value.version, runtimeId: value.runtimeId, type: "resource", requestId: value.requestId, resourceId: value.resourceId };
    }
    if (value.type === "navigation" && typeof value.canGoBack === "boolean") return { version: value.version, runtimeId: value.runtimeId, type: "navigation", canGoBack: value.canGoBack };
    if (value.type === "external" && typeof value.url === "string" && externalMobileUrl(value.url)) return { version: value.version, runtimeId: value.runtimeId, type: "external", url: value.url };
    if (value.type === "appearance" && (value.resolvedTheme === "light" || value.resolvedTheme === "dark") && typeof value.edgeBackgroundColor === "string"
      && /^(?:#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})|rgba?\([\d\s.,%]+\))$/u.test(value.edgeBackgroundColor) && value.edgeBackgroundColor.length <= 100) {
      return { version: value.version, runtimeId: value.runtimeId, type: "appearance", resolvedTheme: value.resolvedTheme, edgeBackgroundColor: value.edgeBackgroundColor };
    }
  } catch { /* Unknown messages never reach native capabilities. */ }
  return null;
}
export function isMobileContainerEvent(value: unknown, runtimeId: string): value is MobileContainerEvent {
  return isMobileContainerIdentity(value) && value.runtimeId === runtimeId && record(value)
    && (value.type === "back"
      || (value.type === "visibility" && typeof value.active === "boolean")
      || (value.type === "pair" && typeof value.url === "string" && resolveMobileServerWebSocketUrl(value.url, { allowInsecureLoopback: true }) !== null));
}

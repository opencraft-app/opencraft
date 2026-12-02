import { useSyncExternalStore } from "react";
import { mobileContainer } from "./mobile-container";
import { useUiPreferencesRuntime } from "./ui-preferences-runtime";

export function hasNativeValdiChatCapability(target?: Window): boolean {
  const win = target ?? (typeof window !== "undefined" ? window : undefined);
  if (!win) return false;
  return mobileContainer(win)?.capabilities?.valdiNativeChat === true;
}

export function resolveMobileNativeChatOverride(search: string): boolean | null {
  if (!search) return null;
  const raw = new URLSearchParams(search).get("nativeChat")?.trim().toLowerCase();
  if (raw === "1" || raw === "true" || raw === "on") return true;
  if (raw === "0" || raw === "false" || raw === "off") return false;
  return null;
}

export function clearMobileNativeChatUrlOverride(): void {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has("nativeChat")) return;
  params.delete("nativeChat");
  const nextQuery = params.toString();
  const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${window.location.hash}`;
  window.history.replaceState(window.history.state, "", nextUrl);
}

/**
 * Resolves whether full-page 120fps native Valdi Chat (`ValdiChatView` on iOS/Android)
 * should take over the conversation stage while keeping the Web runtime authoritative.
 */
export function useMobileNativeChatEnabled(): boolean {
  const preferences = useUiPreferencesRuntime();
  const snapshot = useSyncExternalStore(
    preferences.subscribe,
    preferences.getSnapshot,
    preferences.getSnapshot,
  );
  if (!hasNativeValdiChatCapability()) return false;
  if (typeof window !== "undefined") {
    const override = resolveMobileNativeChatOverride(window.location.search);
    if (override !== null) return override;
  }
  return snapshot.values["chat.mobileNativeChat"];
}

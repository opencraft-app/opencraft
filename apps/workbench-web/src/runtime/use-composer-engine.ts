import { useSyncExternalStore } from "react";
import { useUiPreferencesRuntime } from "./ui-preferences-runtime";

export type ComposerEngineChoice = "web" | "valdi";

export function resolveComposerEngineOverride(search: string): ComposerEngineChoice | null {
  if (!search) return null;
  const raw = new URLSearchParams(search).get("composer")?.trim().toLowerCase();
  if (raw === "valdi" || raw === "web") return raw;
  return null;
}

export function clearComposerEngineUrlOverride(): void {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has("composer")) return;
  params.delete("composer");
  const nextQuery = params.toString();
  const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${window.location.hash}`;
  window.history.replaceState(window.history.state, "", nextUrl);
}

/**
 * Resolves the active Composer UI engine (`"web"` ProseMirror vs `"valdi"` native-capable surface).
 * Both engines share the exact same `ComposerController`, `ComposerDocument`, and `SubmitIntent`.
 */
export function useComposerEngine(): ComposerEngineChoice {
  const preferences = useUiPreferencesRuntime();
  const snapshot = useSyncExternalStore(
    preferences.subscribe,
    preferences.getSnapshot,
    preferences.getSnapshot,
  );
  if (typeof window !== "undefined") {
    const override = resolveComposerEngineOverride(window.location.search);
    if (override !== null) return override;
  }
  return snapshot.values["chat.composerEngine"];
}

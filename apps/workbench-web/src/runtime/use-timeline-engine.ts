import { useSyncExternalStore } from "react";
import { useUiPreferencesRuntime } from "./ui-preferences-runtime";

export type TimelineEngineChoice = "web" | "valdi";

export function resolveTimelineEngineOverride(search: string): TimelineEngineChoice | null {
  if (!search) return null;
  const raw = new URLSearchParams(search).get("timeline")?.trim().toLowerCase();
  if (raw === "valdi" || raw === "web") return raw;
  return null;
}

export function clearTimelineEngineUrlOverride(): void {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has("timeline")) return;
  params.delete("timeline");
  const nextQuery = params.toString();
  const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${window.location.hash}`;
  window.history.replaceState(window.history.state, "", nextUrl);
}

/**
 * Resolves the active Chat Timeline UI engine (`"web"` DOM vs `"valdi"` atomic surfaces).
 * Both engines consume the exact same `TimelineSnapshot`, `ChatDocumentSnapshot`, and viewport restore state.
 */
export function useTimelineEngine(): TimelineEngineChoice {
  const preferences = useUiPreferencesRuntime();
  const snapshot = useSyncExternalStore(
    preferences.subscribe,
    preferences.getSnapshot,
    preferences.getSnapshot,
  );
  if (typeof window !== "undefined") {
    const override = resolveTimelineEngineOverride(window.location.search);
    if (override !== null) return override;
  }
  return snapshot.values["chat.timelineEngine"];
}

import { useCallback, useSyncExternalStore } from "react";

import { useUiPreferencesRuntime } from "../runtime/ui-preferences-runtime";
import {
  getSidebarMaximumWidth,
  sidebarWidthMetrics,
} from "./sidebar-resize-handle";

function boundedSidebarWidth(value: number, unified: boolean): number {
  return Math.max(
    sidebarWidthMetrics(unified).minimumWidth,
    Math.min(value, getSidebarMaximumWidth(Number.POSITIVE_INFINITY, unified)),
  );
}

export function usePersistedSidebarWidth(unified = false) {
  const preferences = useUiPreferencesRuntime();
  const snapshot = useSyncExternalStore(
    preferences.subscribe,
    preferences.getSnapshot,
    preferences.getSnapshot,
  );
  const width = boundedSidebarWidth(
    snapshot.values["shell.contextSidebarWidth"],
    unified,
  );

  const commit = useCallback((nextWidth: number, persist = true) => {
    if (!persist) return;
    const bounded = boundedSidebarWidth(nextWidth, unified);
    void preferences.set("shell.contextSidebarWidth", bounded).catch((error) => {
      console.error("Could not save sidebar width", error);
    });
  }, [preferences, unified]);

  return { width, commit } as const;
}

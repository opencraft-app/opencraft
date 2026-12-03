import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type {
  ChatActivitySurface,
  ChatInteractionSurface,
  ChatMessageSurface,
  ChatResourceSurface,
  ChatScrollToBottomSurface,
  ChatThinkingSurface,
  ChatTurnActionsSurface,
  ChatTurnSurface,
  ValdiSurface,
} from "./valdi";

export type TimelineEngineKind = "web" | "valdi";

const TimelineEngineContext = createContext<TimelineEngineKind>("web");

export function TimelineEngineProvider({
  value,
  children,
}: {
  readonly value: TimelineEngineKind;
  readonly children: ReactNode;
}) {
  return <TimelineEngineContext.Provider value={value}>{children}</TimelineEngineContext.Provider>;
}

export function useTimelineEngineContext(): TimelineEngineKind {
  return useContext(TimelineEngineContext);
}

export interface ValdiTimelineSurfaces {
  readonly ValdiSurface: typeof ValdiSurface;
  readonly ChatActivitySurface: typeof ChatActivitySurface;
  readonly ChatInteractionSurface: typeof ChatInteractionSurface;
  readonly ChatMessageSurface: typeof ChatMessageSurface;
  readonly ChatResourceSurface: typeof ChatResourceSurface;
  readonly ChatScrollToBottomSurface: typeof ChatScrollToBottomSurface;
  readonly ChatThinkingSurface: typeof ChatThinkingSurface;
  readonly ChatTurnActionsSurface: typeof ChatTurnActionsSurface;
  readonly ChatTurnSurface: typeof ChatTurnSurface;
}

let cachedValdiSurfaces: ValdiTimelineSurfaces | null = null;
let pendingValdiSurfaces: Promise<ValdiTimelineSurfaces> | null = null;
let registeredShadowRangeExtractor: ((range: Range) => string) | null = null;

export function registerValdiShadowRangeExtractor(extractor: (range: Range) => string): void {
  registeredShadowRangeExtractor = extractor;
}

export function extractRegisteredValdiShadowRangeText(range: Range): string {
  return registeredShadowRangeExtractor ? registeredShadowRangeExtractor(range) : range.toString().trim();
}

export function registerValdiRuntimeModule(surfaces: ValdiTimelineSurfaces): void {
  cachedValdiSurfaces = surfaces;
}

export function preloadValdiRuntimeModule(): Promise<ValdiTimelineSurfaces> {
  if (cachedValdiSurfaces) return Promise.resolve(cachedValdiSurfaces);
  if (!pendingValdiSurfaces) {
    pendingValdiSurfaces = import("./valdi-chat").then((mod) => {
      const surfaces: ValdiTimelineSurfaces = {
        ValdiSurface: mod.ValdiSurface,
        ChatActivitySurface: mod.ChatActivitySurface,
        ChatInteractionSurface: mod.ChatInteractionSurface,
        ChatMessageSurface: mod.ChatMessageSurface,
        ChatResourceSurface: mod.ChatResourceSurface,
        ChatScrollToBottomSurface: mod.ChatScrollToBottomSurface,
        ChatThinkingSurface: mod.ChatThinkingSurface,
        ChatTurnActionsSurface: mod.ChatTurnActionsSurface,
        ChatTurnSurface: mod.ChatTurnSurface,
      };
      cachedValdiSurfaces = surfaces;
      return surfaces;
    });
  }
  return pendingValdiSurfaces;
}

export function useValdiRuntimeModule(enabled = true): ValdiTimelineSurfaces | null {
  const [mod, setMod] = useState<ValdiTimelineSurfaces | null>(() => cachedValdiSurfaces);
  useEffect(() => {
    if (!enabled || cachedValdiSurfaces || mod) return;
    let cancelled = false;
    void preloadValdiRuntimeModule().then((loaded) => {
      if (!cancelled) setMod(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, mod]);
  return cachedValdiSurfaces ?? mod;
}

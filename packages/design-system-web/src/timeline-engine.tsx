import { createContext, useContext, type ReactNode } from "react";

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

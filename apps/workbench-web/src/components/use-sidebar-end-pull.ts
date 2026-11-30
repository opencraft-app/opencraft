import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

export function useSidebarEndPull(
  markerRef: RefObject<HTMLDivElement | null>, enabled: boolean, reveal: () => void,
  fill?: (additional: number) => void,
) {
  const action = useRef({ enabled, reveal, fill });
  useLayoutEffect(() => { action.current = { enabled, reveal, fill }; });
  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    let disposed = false;
    let detach: (() => void) | undefined;
    // Only a pageable Recent list needs scroll gestures and layout observation.
    void import("./sidebar-page-reveal").then(({ attachSidebarPageReveal }) => {
      if (!disposed) detach = attachSidebarPageReveal(marker, () => action.current);
    }).catch(error => {
      if (!disposed) console.error("Failed to initialize sidebar page reveal", error);
    });
    return () => {
      disposed = true;
      detach?.();
    };
  }, [markerRef]);
}

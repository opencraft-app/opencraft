import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

export function useSidebarEndPull(
  markerRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  reveal: () => void,
  fill?: (additional: number) => void,
) {
  const action = useRef({ enabled, reveal, fill });
  const active = useRef<{ detach: () => void; schedule: () => void } | undefined>(undefined);
  useLayoutEffect(() => {
    action.current = { enabled, reveal, fill };
  });
  const canFit = Boolean(fill);
  useLayoutEffect(() => {
    if (canFit) active.current?.schedule();
  }, [canFit]);
  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    let disposed = false;
    // Only a pageable Recent list needs scroll gestures and layout observation.
    void import("./sidebar-page-reveal")
      .then(({ attachSidebarPageReveal }) => {
        if (!disposed) active.current = attachSidebarPageReveal(marker, () => action.current);
      })
      .catch((error) => {
        if (!disposed) console.error("Failed to initialize sidebar page reveal", error);
      });
    return () => {
      disposed = true;
      active.current?.detach();
      active.current = undefined;
    };
  }, [markerRef]);
}

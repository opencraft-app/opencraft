import { portableClearTimeout, portableSetTimeout } from "@opencraft/appserver-protocol/portable-runtime";
import type { ThreadViewFrameScheduler } from "./view-store";

/** A suspended frame clock must not hold completion or authority indefinitely. */
export function createThreadViewFrameScheduler(
  requestFrame: (flush: () => void) => (() => void) | undefined,
  fallbackDelayMs: () => number = () => 32,
): ThreadViewFrameScheduler {
  return {
    schedule(flush) {
      let finished = false;
      let cancelFrame: (() => void) | undefined;
      const finish = () => {
        if (finished) return;
        finished = true;
        portableClearTimeout(timer);
        cancelFrame?.();
        flush();
      };
      const timer = portableSetTimeout(finish, fallbackDelayMs());
      cancelFrame = requestFrame(finish);
      return () => {
        finished = true;
        portableClearTimeout(timer);
        cancelFrame?.();
      };
    },
  };
}

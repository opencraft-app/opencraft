import { HISTORY_SEARCH_EXECUTION_TIMEOUT_MS, HISTORY_SEARCH_QUEUE_TIMEOUT_MS } from "@opencraft/appserver-protocol";

export class HistorySearchUnavailable extends Error {
  constructor(reason: "queue-timeout" | "execution-timeout") {
    super(reason === "queue-timeout" ? "History search timed out waiting for its turn." : "History search timed out.");
  }
}

/** Serialize expensive scans across clients. A caller deadline or disconnect
 * never frees the active slot while Native may still be scanning. */
export function createHistorySearchAdmission<T>(
  search: (params: T) => Promise<unknown>,
  { executionMs = HISTORY_SEARCH_EXECUTION_TIMEOUT_MS, queueMs = HISTORY_SEARCH_QUEUE_TIMEOUT_MS } = {},
) {
  const waiting = new Set<() => void>();
  let active = false;
  const startNext = () => {
    if (!active) waiting.values().next().value?.();
  };
  return (params: T, signal?: AbortSignal): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        waiting.delete(start);
      };
      const cancel = () => {
        cleanup();
        reject(signal?.reason);
      };
      const start = () => {
        cleanup();
        active = true;
        const deadline = setTimeout(() => reject(new HistorySearchUnavailable("execution-timeout")), executionMs);
        void Promise.resolve()
          .then(() => search(params))
          .then(resolve, reject)
          .finally(() => {
            clearTimeout(deadline);
            active = false;
            startNext();
          });
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new HistorySearchUnavailable("queue-timeout"));
      }, queueMs);
      signal?.addEventListener("abort", cancel, { once: true });
      waiting.add(start);
      startNext();
    });
}

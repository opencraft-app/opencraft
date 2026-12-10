export class HistorySearchUnavailable extends Error {
  constructor(readonly reason: "busy" | "timeout") {
    super(reason === "busy" ? "Another history search is running. Try again shortly." : "History search timed out.");
  }
}

/** Do not free a slot when a client times out or disconnects. Native may still
 * be scanning, and only its reply or the owner closing ends this operation. */
export function createHistorySearchAdmission<T>(search: (params: T) => Promise<unknown>, timeoutMs = 90_000) {
  let active = false;
  return async (params: T): Promise<unknown> => {
    if (active) throw new HistorySearchUnavailable("busy");
    active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const operation = Promise.resolve()
      .then(() => search(params))
      .finally(() => {
        active = false;
      });
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new HistorySearchUnavailable("timeout")), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}

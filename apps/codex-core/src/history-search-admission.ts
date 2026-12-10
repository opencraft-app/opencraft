const HISTORY_SEARCH_LIMIT = 30;
const QUERY_MAX_BYTES = 512;
const CURSOR_MAX_BYTES = 4 * 1024;

const historyError = (code: number, message: string) => Object.assign(Error(message), { code });

/** Keep the slot until Native replies, even when the caller has timed out or
 * disconnected. A timeout on the frontend is not evidence that I/O stopped. */
export function createHistorySearchAdmission(
  search: (params: Record<string, unknown>) => Promise<unknown>,
  { timeoutMs = 20_000, disabled = false }: { timeoutMs?: number; disabled?: boolean } = {},
) {
  let active = false;
  return async (params: Record<string, unknown>): Promise<unknown> => {
    if (disabled) throw historyError(-32601, "History content search is not enabled");
    if (active) throw historyError(-32073, "History content search is busy");
    const { searchTerm, cursor, limit } = params;
    if (
      typeof searchTerm !== "string" ||
      !searchTerm.trim() ||
      Buffer.byteLength(searchTerm) > QUERY_MAX_BYTES ||
      (cursor != null && (typeof cursor !== "string" || Buffer.byteLength(cursor) > CURSOR_MAX_BYTES)) ||
      (limit != null && (!Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > HISTORY_SEARCH_LIMIT))
    )
      throw historyError(-32602, "Invalid history content search");

    active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const operation = Promise.resolve()
      .then(() => search({ ...params, limit: limit ?? HISTORY_SEARCH_LIMIT }))
      .finally(() => {
        active = false;
      });
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(historyError(-32073, "History content search timed out")), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}

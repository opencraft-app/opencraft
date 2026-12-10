// Full-text searches can scan the complete site history. The browser deadline
// includes time waiting for one preceding search, execution and transport.
export const HISTORY_SEARCH_EXECUTION_TIMEOUT_MS = 600_000;
export const HISTORY_SEARCH_QUEUE_TIMEOUT_MS = HISTORY_SEARCH_EXECUTION_TIMEOUT_MS + 5_000;
export const HISTORY_SEARCH_REQUEST_TIMEOUT_MS =
  HISTORY_SEARCH_QUEUE_TIMEOUT_MS + HISTORY_SEARCH_EXECUTION_TIMEOUT_MS + 5_000;

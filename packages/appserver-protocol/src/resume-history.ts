import type { MessageSender } from "./message-sender";

/** Authorized history can be unavailable while its execution environment sleeps. */
export const WORKSPACE_HISTORY_ASLEEP = "WORKSPACE_HISTORY_ASLEEP";
export const HISTORY_PAGE_BYTE_BUDGET = 8 * 1024 * 1024;
export const HISTORY_ITEM_CHUNK_BYTES = 1024 * 1024;
export type ThreadHistoryItemsView = "full" | "notLoaded" | "presentation";
export type ThreadHistorySortDirection = "asc" | "desc";

/** A committed immutable image in the existing authenticated Host file plane. */
export interface HistoryImageResource {
  readonly version: 1;
  readonly path: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly mimeType: "image/png";
  readonly width: number;
  readonly height: number;
}

export interface ThreadTurnsPageRequest {
  /** Opt-in only; old consumers retain inline images. No change to history pagination. */
  imageResources?: boolean;
  limit: number | null;
  itemsView: ThreadHistoryItemsView;
  sortDirection: ThreadHistorySortDirection;
}

export interface ThreadHistoryCursors {
  itemsBackwardsCursor?: string | null;
  turnsBackwardsCursor?: string | null;
}

export interface AppServerThreadItem {
  /** Host-owned user-message provenance; absent on native/legacy items. */
  readonly sender?: MessageSender | null;
  /** Deferred read-only body; cursor is fenced by the native projection epoch. */
  readonly historyDetail?: {
    readonly cursor: string;
    /** Oversized canonical Item JSON, retrieved through bounded detail ranges. */
    readonly byteLength?: number;
    readonly sha256?: string;
    /** Client-local source admission, never sent to native. */
    readonly readGeneration?: number;
  };
  id: string;
  type?: string;
  [field: string]: unknown;
}

export interface AppServerTurn {
  id: string;
  items?: readonly AppServerThreadItem[];
  itemsView?: ThreadHistoryItemsView | "summary";
  [field: string]: unknown;
}

export interface AppServerThread {
  /** Read-only history index count; absent when the source cannot establish it. */
  historyTurnCount?: number;
  /** In thread/read, a Host advertising archiveStateInRead may supply this. */
  archived?: boolean;
  id: string;
  sessionId?: string;
  name?: string | null;
  cwd?: string;
  path?: string | null;
  historyMode?: "legacy" | "paginated" | string;
  status?: unknown;
  turns: readonly AppServerTurn[];
  [field: string]: unknown;
}

export interface ThreadTurnsListRequest {
  /** Stable public Turn identity for rebasing a deferred Item after cache recovery. */
  detailTurnId?: string;
  /** With detailItemId only. Offsets address UTF-8 JSON bytes, returned as base64. */
  detailItemRange?: { offset: number; maxBytes: number };
  /** From a retained history view, with thread-lifecycle.openArchivedHistory. */
  openArchivedHistory?: true;
  imageResources?: boolean;
  threadId: string;
  /** Only with read-history itemDetails; never forwarded to native. */
  detailItemId?: string;
  cursor: string | null;
  limit: number | null;
  itemsView: ThreadHistoryItemsView | "summary";
  sortDirection: ThreadHistorySortDirection;
}

export interface ThreadItemsListRequest {
  openArchivedHistory?: true;
  threadId: string;
  turnId: string;
  cursor: string | null;
  limit: number;
  sortDirection: ThreadHistorySortDirection;
}

export interface CursorPage<T> {
  data: T[];
  nextCursor: string | null;
}

export interface ThreadTurnsPage<TTurn> extends CursorPage<TTurn> {
  backwardsCursor?: string | null;
  itemsPaginationByTurnId?: Readonly<Record<string, unknown>>;
}

export interface ThreadItemPageEntry {
  /** Provider lifecycle clocks, separate from the nested protocol Item. */
  startedAtMs?: number | null;
  completedAtMs?: number | null;
  turnId?: string;
  item?: AppServerThreadItem;
  [field: string]: unknown;
}

/**
 * Optional tail-hydration extension for `thread/resume`.
 * The remaining resume fields stay owned by the generated AppServer schema.
 */
/** Provider-owned history position; valid across client connections only. */
export interface ThreadHistoryCheckpoint {
  epoch: string;
  nextSeq: number;
}
export interface ThreadHistoryRecovery {
  checkpoint: ThreadHistoryCheckpoint;
  mode: "unchanged" | "append" | "replace";
}
export interface ThreadResumeHistoryRequest {
  historyCheckpoint?: ThreadHistoryCheckpoint;
  excludeTurns: boolean;
  initialTurnsPage?: ThreadTurnsPageRequest;
}

/** Fields read from the latest `thread/resume` response by Desktop. */
export interface ThreadResumeHistoryResponse<TTurn> extends ThreadHistoryCursors {
  initialTurnsPage?: ThreadTurnsPage<TTurn> | null;
  historyRecovery?: ThreadHistoryRecovery;
  runtimeWorkspaceRoots: string[];
}

export interface ResumeHistoryCapabilities {
  useTailHydration: boolean;
  isDurableHost: boolean;
  supportsPaginatedHistory: boolean;
  supportsInitialTurnsPage?: boolean;
}

/** Prefer an explicitly advertised initial page regardless of Host placement. */
export function buildResumeHistoryRequest({
  useTailHydration,
  isDurableHost,
  supportsPaginatedHistory,
  supportsInitialTurnsPage = false,
}: ResumeHistoryCapabilities): ThreadResumeHistoryRequest {
  return {
    excludeTurns: useTailHydration,
    ...(useTailHydration && (supportsInitialTurnsPage || (!isDurableHost && !supportsPaginatedHistory))
      ? {
          initialTurnsPage: {
            limit: 5,
            itemsView: "full" as const,
            sortDirection: "desc" as const,
          },
        }
      : {}),
  };
}

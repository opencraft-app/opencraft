import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ConversationSearchResultItem,
  ConversationSearchSourceRowItem,
  ConversationSearchSurfaceProps,
} from "@opencraft/design-system-web/valdi";
import { useIntl } from "@opencraft/i18n/react";
import { useAppearanceTheme } from "../appearance-theme";
import {
  isUnsupportedSearch,
  mergeConversationSearchResults,
  type ConversationSearchRow,
  type ConversationSearchSource,
} from "../runtime/conversation-content-search";
import { requestMobileHaptic } from "../runtime/mobile-valdi-bridge";
import { useValdiTouchDensity } from "../runtime/valdi-touch-density";
import type { ConversationSearchTarget } from "./conversation-search";
import { ModalSurface } from "./modal/modal-surface";
import { useDismissSidebarAfterSelection } from "./shell-presentation";
import type { SidebarThread } from "./sidebar";
import { useConversationContentSearch } from "./use-conversation-content-search";
import "./conversation-search.scss";
import "./valdi-surfaces.scss";

const LazyValdiConversationSearch = lazy(async () => {
  const mod = await import("@opencraft/design-system-web/valdi-core");
  function SearchMount({ viewModel }: { readonly viewModel: ConversationSearchSurfaceProps }) {
    return (
      <mod.ValdiSurface
        component={mod.ConversationSearchSurface}
        viewModel={viewModel}
        className="valdi-conversation-search-surface"
        data-testid="valdi-conversation-search-surface"
      />
    );
  }
  return { default: SearchMount };
});

export function ConversationSearchDialogContent({
  threads,
  loading,
  incomplete,
  sources,
  onClose,
  onSelectView,
  onSelectThread,
}: {
  threads: readonly SidebarThread[];
  loading: boolean;
  incomplete: boolean;
  onClose(): void;
  sources: readonly ConversationSearchSource[];
  onSelectView?(viewId: string, resourceUri: string): void;
  onSelectThread(hostId: string, threadId: string, target?: ConversationSearchTarget): void;
}) {
  const intl = useIntl();
  const appearance = useAppearanceTheme();
  const touch = useValdiTouchDensity();
  const dismissSidebarAfterSelection = useDismissSidebarAfterSelection();
  const label = intl.formatMessage({ id: "sidebar.search", defaultMessage: "Search conversations" });
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [selectionError, setSelectionError] = useState(false);
  const selection = useRef<AbortController | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);

  const normalized = query.trim().toLocaleLowerCase(intl.locale);
  const content = useConversationContentSearch(query.trim(), sources);
  const results = useMemo(
    () =>
      mergeConversationSearchResults(
        threads.filter((thread) => thread.title.toLocaleLowerCase(intl.locale).includes(normalized)),
        content.rows.flatMap((row) => row.matches),
      ),
    [threads, normalized, intl.locale, content.rows],
  );
  const busy = loading || content.pending;
  const selectable = useMemo(() => results.filter((thread) => thread.interactionAvailable !== false), [results]);
  const selectableIndexes = useMemo(() => {
    let next = 0;
    return results.map((thread) => (thread.interactionAvailable === false ? -1 : next++));
  }, [results]);
  const selected = selectable[Math.min(active, Math.max(0, selectable.length - 1))];
  const selectedIndex = selected ? results.indexOf(selected) : -1;

  useEffect(() => () => selection.current?.abort(), [query, sources]);

  const select = useCallback(
    async (thread: ConversationSearchRow) => {
      selection.current?.abort();
      const abort = new AbortController();
      selection.current = abort;
      setSelectionError(false);
      setSelecting(true);
      try {
        if (thread.viewTarget) {
          if (!onSelectView) throw Error("View navigation unavailable");
          onSelectView(thread.viewTarget.viewId, thread.viewTarget.resourceUri);
          dismissSidebarAfterSelection?.();
          onClose();
          return;
        }
        let target: ConversationSearchTarget | undefined;
        if (thread.searchTerm) {
          const source = sources.find((value) => value.hostId === thread.connectionHostId);
          if (!source) throw new Error("Search source unavailable");
          const occurrence = await source.locate(thread.searchTerm, thread.id, abort.signal).catch((error) => {
            if (isUnsupportedSearch(error)) return null;
            throw error;
          });
          target = {
            turnId: occurrence?.turnId ?? null,
            itemId: occurrence?.itemId ?? null,
            turnCursor: occurrence?.turnCursor,
            requestId: crypto.randomUUID(),
          };
        }
        if (abort.signal.aborted) return;
        onSelectThread(thread.connectionHostId, thread.id, target);
        dismissSidebarAfterSelection?.();
        onClose();
      } catch {
        if (!abort.signal.aborted) setSelectionError(true);
      } finally {
        if (selection.current === abort) setSelecting(false);
      }
    },
    [sources, onSelectView, onSelectThread, dismissSidebarAfterSelection, onClose],
  );

  // Auto-focus Valdi search input and wire ArrowUp / ArrowDown / Enter keyboard navigation
  const stateRef = useRef({ selectable, selected, selecting, select });
  stateRef.current = { selectable, selected, selecting, select };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let raf = 0;
    let attempts = 0;
    const tryFocus = () => {
      const shadow = host.querySelector("[data-valdi-surface]")?.shadowRoot;
      const input = shadow?.getElementById("oc-conversation-search-input") as HTMLInputElement | null;
      if (input) {
        input.focus({ preventScroll: true });
        return;
      }
      if (attempts++ < 15) raf = requestAnimationFrame(tryFocus);
    };
    raf = requestAnimationFrame(tryFocus);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const cur = stateRef.current;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const len = cur.selectable.length;
        if (len === 0) return;
        setActive((prev) => (Math.min(prev, Math.max(0, len - 1)) + (event.key === "ArrowDown" ? 1 : -1) + len) % len);
      } else if (event.key === "Enter" && cur.selected && !cur.selecting) {
        event.preventDefault();
        void cur.select(cur.selected);
      }
    };
    host.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(raf);
      host.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  const handleQueryChange = useCallback((next: string) => {
    selection.current?.abort();
    setSelecting(false);
    setSelectionError(false);
    setQuery(next);
    setActive(0);
  }, []);

  const items = useMemo<readonly ConversationSearchResultItem[]>(
    () =>
      results.map((thread, index) => ({
        key: `${thread.connectionHostId}:${thread.id}`,
        index,
        selectableIndex: selectableIndexes[index] ?? -1,
        title: thread.title,
        snippet: thread.snippet ?? undefined,
        serverLabel: thread.serverOrigin.label,
        icon: thread.viewTarget ? "layers" : "chat",
        selected: index === selectedIndex,
        disabled: thread.interactionAvailable === false,
      })),
    [results, selectableIndexes, selectedIndex],
  );

  const sourceRows = useMemo<readonly ConversationSearchSourceRowItem[]>(() => {
    if (!normalized || content.rows.length === 0) return [];
    return content.rows.map((row) => ({
      key: row.source.key,
      text: `${row.source.label} · ${intl.formatMessage(
        row.phase === "loading"
          ? { id: "sidebar.search.bodyLoading", defaultMessage: "Searching messages…" }
          : row.phase === "error"
            ? { id: "sidebar.search.bodyError", defaultMessage: "Message search failed" }
            : row.phase === "unsupported"
              ? { id: "sidebar.search.bodyUnsupported", defaultMessage: "Title search only" }
              : row.phase === "unavailable"
                ? { id: "sidebar.search.bodyUnavailable", defaultMessage: "Not connected · messages not searched" }
                : row.cursor
                  ? { id: "sidebar.search.bodyMore", defaultMessage: "More message matches available" }
                  : { id: "sidebar.search.bodyComplete", defaultMessage: "Messages searched" },
      )}`,
      actionLabel:
        row.phase === "error"
          ? intl.formatMessage({ id: "sidebar.search.retry", defaultMessage: "Retry" })
          : row.phase === "ready" && row.cursor
            ? intl.formatMessage({ id: "sidebar.search.loadMore", defaultMessage: "Load more matches" })
            : undefined,
    }));
  }, [normalized, content.rows, intl]);

  const statusText = selectionError
    ? intl.formatMessage({
        id: "sidebar.search.locateError",
        defaultMessage: "Could not locate this message. Try again.",
      })
    : selecting
      ? intl.formatMessage({ id: "sidebar.search.locating", defaultMessage: "Opening matching message…" })
      : busy
        ? intl.formatMessage({ id: "sidebar.search.loading", defaultMessage: "Loading conversations…" })
        : results.length > 0
          ? intl.formatMessage(
              { id: "sidebar.search.resultCount", defaultMessage: "{count} results" },
              { count: results.length },
            )
          : incomplete
            ? intl.formatMessage({
                id: "sidebar.catalog.searchIncomplete",
                defaultMessage: "No matches yet · conversation list is incomplete",
              })
            : intl.formatMessage(
                content.rows.some(
                  (row) =>
                    row.phase === "error" ||
                    row.phase === "unavailable" ||
                    row.phase === "loading" ||
                    row.cursor !== null,
                )
                  ? { id: "sidebar.search.incomplete", defaultMessage: "No matches yet · message search is incomplete" }
                  : { id: "sidebar.search.empty", defaultMessage: "No matching conversations" },
              );

  const viewModel = useMemo<ConversationSearchSurfaceProps>(
    () => ({
      dark: appearance.resolvedTheme === "dark",
      touch,
      placeholder: label,
      clearLabel: intl.formatMessage({ id: "settings.remoteAccess.clearInput", defaultMessage: "Clear" }),
      closeLabel: intl.formatMessage({ id: "common.cancel", defaultMessage: "Cancel" }),
      query,
      sectionHeading: normalized ? label : intl.formatMessage({ id: "sidebar.flow.recent", defaultMessage: "Recent" }),
      scopeLabel: intl.formatMessage({
        id: "sidebar.search.scope",
        defaultMessage: "All servers · Titles and messages",
      }),
      statusText,
      busy: busy || selecting,
      items,
      sourceRows,
      onQueryChange: handleQueryChange,
      onHoverItem: (selIdx) => {
        if (selIdx >= 0) setActive(selIdx);
      },
      onSelectItem: (idx) => {
        const target = results[idx];
        if (target && !selecting) void select(target);
      },
      onSubmitSelected: () => {
        if (selected && !selecting) void select(selected);
      },
      onSourceAction: (sourceKey) => {
        const found = content.rows.find((r) => r.source.key === sourceKey);
        if (found) content.load(found);
      },
      onClose,
      onHaptic: (style) => {
        requestMobileHaptic(style === "warning" ? "warning" : style === "light" ? "light" : "selection");
      },
    }),
    [
      appearance.resolvedTheme,
      touch,
      label,
      intl,
      query,
      normalized,
      statusText,
      busy,
      selecting,
      items,
      sourceRows,
      handleQueryChange,
      results,
      select,
      selected,
      content,
      onClose,
    ],
  );

  return (
    <div ref={hostRef} className="valdi-conversation-search-host">
      <Suspense fallback={null}>
        <LazyValdiConversationSearch viewModel={viewModel} />
      </Suspense>
    </div>
  );
}

export function ConversationSearchDialogModal(
  props: Parameters<typeof ConversationSearchDialogContent>[0],
) {
  const intl = useIntl();
  return (
    <ModalSurface
      label={intl.formatMessage({ id: "sidebar.search", defaultMessage: "Search conversations" })}
      appearance="utility"
      size="wide"
      showCloseButton={false}
      className="conversation-search valdi-modal-host-surface valdi-conversation-search-modal"
      onDismiss={props.onClose}
    >
      <ConversationSearchDialogContent {...props} />
    </ModalSurface>
  );
}

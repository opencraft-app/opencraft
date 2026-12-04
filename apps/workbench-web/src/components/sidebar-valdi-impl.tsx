import { createPortal } from "react-dom";
import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  IconName,
  WorkbenchSidebarCatalogFeedback,
  WorkbenchSidebarEntryItem,
  WorkbenchSidebarFilterModeOption,
  WorkbenchSidebarListItem,
  WorkbenchSidebarMenuActionItem,
  WorkbenchSidebarProps,
  WorkbenchSidebarSectionItem,
  WorkbenchSidebarUsageModel,
} from "@opencraft/design-system-web/valdi";
import {
  AvatarImage,
  useIdentityAvatarUrl,
  type ThreadBadgeContribution,
  type ThreadListGroup,
  type ThreadListGroupingContribution,
  type ThreadListGroupingSnapshot,
  type ThreadListLabel,
} from "@opencraft/extension-react";
import { useIntl } from "@opencraft/i18n/react";
import { useStableEvent } from "@opencraft/react-runtime";
import type { SidebarEntity, SidebarEntityCreationCommand, SidebarLayoutStore } from "@opencraft/sidebar-layout";
import { conversationAppearanceKey, type ConversationIconName } from "@opencraft/ui-preferences";
import type { ServerRouteLocality, ThreadServerOrigin, WorkbenchThread } from "@opencraft/workbench-runtime";
import { ComposeIcon as SquarePen, PersonIcon } from "@opencraft/design-system-web/action-icons";
import { useAppearanceTheme } from "../appearance-theme";
import { requestMobileActionSheet, requestMobileHaptic } from "../runtime/mobile-valdi-bridge";
import type { HostThreadCatalogState } from "../runtime/thread-catalog-query";
import { useUiPreferencesRuntime } from "../runtime/ui-preferences-runtime";
import { useTouchLayout } from "../runtime/use-touch-layout";
import { useValdiTouchDensity } from "../runtime/valdi-touch-density";
import {
  projectWorkbenchSidebarModel,
  SIDEBAR_PINNED_PAGE_SIZE,
  SIDEBAR_PROJECT_PAGE_SIZE,
  SIDEBAR_RECENT_PAGE_SIZE,
  type SidebarProjectedThreadItem,
} from "../sidebar-workbench-model";
import {
  canHandleWorkbenchShortcut,
  matchesWorkbenchShortcut,
  shortcutAria,
  shortcutLabel,
} from "../workbench-shortcuts";
import { SidebarUsageSinkContext } from "./agent-usage";
import { useApplicationsSidebarBridge } from "./applications-sidebar";
import { useConversationAppearanceActions } from "./conversation-appearance";
import { ShellNavigationButton } from "./shell-navigation/navigation-button";
import { useSidebarScrollRegistration } from "./shared-sidebar-content";
import { useDismissSidebarAfterSelection, useShellPresentation } from "./shell-presentation";
import { SidebarEntityDndCoordinator } from "./sidebar-bots";
import type { SidebarPageAction } from "./sidebar-page-reveal";
import { SidebarThreadBadge } from "./sidebar-thread-menu";
import { SidebarThreadMenuStore } from "./sidebar-thread-menu-state";
import { useThreadAccessAction } from "./thread-access-action";
import {
  ThreadActionModals,
  useThreadActionOwner,
  type ThreadActionCallbacks,
  type ThreadActionCapabilities,
  type ThreadActionTarget,
} from "./thread-management";
import { SidebarCalendarDayProvider, useSidebarCalendarDay } from "./use-sidebar-calendar-day";
import { useSidebarEndPull } from "./use-sidebar-end-pull";
import { mapValdiSidebarIcon, useValdiSidebarDockModel } from "./use-valdi-sidebar-dock-model";
import { WorkbenchToolSinkContext, type WorkbenchToolActionItem } from "./workbench-tool-navigation";
import { useWorkbenchPresentationRoot } from "./workbench-presentation-root";
import "./valdi-surfaces.scss";

export type { NavigationAction as SidebarActionItem } from "./shell-navigation/navigation-action";
import type { NavigationAction as SidebarActionItem } from "./shell-navigation/navigation-action";

function RecentHistoryReveal(action: SidebarPageAction) {
  const marker = useRef<HTMLDivElement>(null);
  useSidebarEndPull(marker, action);
  return <div ref={marker} hidden />;
}

function ValdiTaskScrollReceipt() {
  const marker = useRef<HTMLDivElement>(null);
  const register = useSidebarScrollRegistration();
  useEffect(() => {
    const shadow = marker.current?.parentElement?.shadowRoot;
    if (!shadow || !register) return;
    let viewport: HTMLElement | null = null;
    let unregister: (() => void) | undefined;
    const syncViewport = () => {
      const next = shadow.querySelector<HTMLElement>(".oc-sidebar-task-scroll");
      if (next === viewport) return;
      unregister?.();
      viewport = next;
      unregister = next ? register(next) : undefined;
    };
    syncViewport();
    const changes = new MutationObserver(syncViewport);
    changes.observe(shadow, { childList: true, subtree: true });
    return () => {
      changes.disconnect();
      unregister?.();
    };
  }, [register]);
  return <div ref={marker} hidden />;
}

const LazyValdiWorkbenchSidebarMount = lazy(async () => {
  const mod = await import("@opencraft/design-system-web/valdi-core");
  function WorkbenchSidebarMount({
    viewModel,
    children,
  }: {
    readonly viewModel: WorkbenchSidebarProps;
    readonly children: ReactNode;
  }) {
    return (
      <mod.ValdiSurface
        component={mod.WorkbenchSidebarSurface}
        viewModel={viewModel}
        className="valdi-workbench-sidebar-surface"
        data-testid="valdi-workbench-sidebar-surface"
      >
        {viewModel.destinationMode === "context" && <ValdiTaskScrollReceipt />}
        {children}
      </mod.ValdiSurface>
    );
  }
  return { default: WorkbenchSidebarMount };
});

export interface SidebarThread extends WorkbenchThread {
  readonly schedule?: import("@opencraft/appserver-protocol").ConversationScheduleSummary;
  readonly goalActive?: boolean;
  readonly interactionAvailable?: boolean;
  readonly offlinePreviewable?: boolean;
  readonly connectionHostId: string;
  readonly connectionHostLabel: string;
  readonly serverOrigin: ThreadServerOrigin;
  readonly serverRouteLocality: ServerRouteLocality;
}

export interface SidebarCatalogItem {
  readonly presentation?: "section" | "entry";
  readonly id: string;
  readonly title: string;
  readonly icon?: string;
  readonly initiallyCollapsed?: boolean;
  readonly action?: ReactNode;
  readonly content: ReactNode;
}

interface SidebarProps {
  threads: readonly SidebarThread[];
  directoryThreads?: readonly SidebarThread[];
  pendingDraftRows?: readonly {
    key: string;
    title: string;
    serverId: string;
    active: boolean;
    onSelect: () => Promise<boolean>;
  }[];
  activeHostId: string;
  activeThreadId: string;
  pendingHostId?: string | null;
  pendingThreadId?: string | null;
  primaryActions?: readonly SidebarActionItem[];
  footerActions?: readonly SidebarActionItem[];
  footerAccessory?: ReactNode;
  managementNavigation?: ReactNode;
  catalogs?: readonly SidebarCatalogItem[];
  bots?: readonly SidebarEntity[];
  sidebarLayout: SidebarLayoutStore;
  botCreation?: SidebarEntityCreationCommand | null;
  /** Resolves after navigation commits; false means rejected or superseded. */
  onSelectThread(hostId: string, id: string): void | boolean | Promise<boolean>;
  onNewTask(): void;
  onOpenSettings(): void;
  showFooter?: boolean;
  showStart?: boolean;
  searchInDialog?: boolean;
  showNewChat?: boolean;
  showScheduled?: boolean;
  threadActions?: ThreadActionCallbacks;
  threadBadge?: ThreadBadgeContribution | null;
  threadListGrouping?: ThreadListGroupingContribution | null;
  threadCapabilities?(hostId: string, threadId?: string): ThreadActionCapabilities;
  pendingTitle?(hostId: string, threadId: string): string | null;
  threadCatalogs?: readonly HostThreadCatalogState[];
  onRetryThreadCatalog?(hostId: string): void;
  onLoadMoreThreadCatalog?(): void;
  threadCatalogDiscovery?: "loading" | "error" | null;
  onRetryThreadCatalogDiscovery?(): void;
}

function inferCatalogIcon(id: string, explicitIcon?: string): IconName {
  if (explicitIcon) return mapSidebarIcon(explicitIcon);
  const lower = id.toLocaleLowerCase();
  if (lower.includes("inbox") || lower.includes("people") || lower.includes("im.")) return "inbox";
  if (lower.includes("asset")) return "layers";
  if (lower.includes("schedule")) return "clock";
  if (lower.includes("bot") || lower.includes("agent")) return "bot";
  return "grid";
}

interface ProjectedDomCatalogEntry {
  readonly key: string;
  readonly catalogId: string;
  readonly index: number;
  readonly title: string;
  readonly icon: IconName;
  readonly active: boolean;
}

const defaultGrouping: ThreadListGroupingSnapshot = {
  revision: 0,
  mode: null,
  modes: [],
  hideRowBadge: false,
  notice: null,
};
const noThreadActions: ThreadActionCallbacks = {
  onRename: async () => {},
  onFork: async () => {},
  onArchive: async () => {},
  onDelete: async () => {},
};
const noSubscribe = () => () => {};
const getDefaultGrouping = () => defaultGrouping;
const EMPTY_TOOL_ITEMS: readonly WorkbenchToolActionItem[] = [];

const mapSidebarIcon = mapValdiSidebarIcon;

function mapAppearanceIcon(icon: ConversationIconName): IconName {
  switch (icon) {
    case "folder":
    case "briefcase":
      return "folder";
    case "code":
    case "terminal":
      return "terminal";
    case "pencil":
      return "edit";
    case "target":
      return "target";
    case "calendar":
      return "clock";
    case "lightning":
    case "star":
    case "palette":
      return "sparkle";
    case "brain":
    case "people":
      return "bot";
    case "tool":
      return "gear";
    case "chart":
      return "gauge";
    case "globe":
      return "link";
    default:
      return "chat";
  }
}

function ActiveThreadAccessBridge({
  target,
  callbacks,
  onChange,
}: {
  readonly target: ThreadActionTarget;
  readonly callbacks: ThreadActionCallbacks;
  readonly onChange: (state: { label: string; pending: boolean; invoke: () => void } | null) => void;
}) {
  const access = useThreadAccessAction(
    target.hostId,
    target.threadId,
    {
      read: () => callbacks.onReadAccess!(target),
      set: (mode, revision) => callbacks.onSetAccess!(target, mode, revision),
    },
    true,
  );
  const accessLabel = access?.label ?? null;
  const accessPending = access?.pending ?? false;
  const invokeRef = useRef(access?.invoke);
  invokeRef.current = access?.invoke;

  useLayoutEffect(() => {
    if (!accessLabel) {
      onChange(null);
      return;
    }
    onChange({
      label: accessLabel,
      pending: accessPending,
      invoke: () => invokeRef.current?.(),
    });
    return () => onChange(null);
  }, [accessLabel, accessPending, onChange]);

  return null;
}

/** Mobile floating New Chat portal preserved when mobile touch drawer owns bottom floating actions. */
function MobileFloatingNewChatButton({ onNewTask }: { onNewTask(): void }) {
  const intl = useIntl();
  const shell = useShellPresentation();
  const touch = useTouchLayout();
  if (!shell?.mobileSidebar || !touch || !shell.sidebarActionHost) return null;
  const label = intl.formatMessage({ id: "sidebar.newChat", defaultMessage: "New chat" });
  return createPortal(
    <ShellNavigationButton
      type="button"
      contentLayout="row"
      surface="floating"
      aria-label={label}
      className="sidebar-new-chat shell-sidebar-primary-action"
      title={`${label} (${shortcutLabel("newChat")})`}
      aria-keyshortcuts={shortcutAria("newChat")}
      onClick={() => {
        onNewTask();
        shell.dismissSidebarAfterSelection();
      }}
    >
      <SquarePen size={16} aria-hidden="true" />
      <span data-navigation-label="">{label}</span>
    </ShellNavigationButton>,
    shell.sidebarActionHost,
  );
}

function ThreadGroupAvatar({ group }: { readonly group: Pick<ThreadListGroup, "avatarUrl" | "identity"> }) {
  const resolved = useIdentityAvatarUrl(group.identity?.kind ?? "", group.identity?.name);
  return (
    <span className="sidebar-thread-group-avatar" aria-hidden="true">
      <AvatarImage src={group.avatarUrl ?? resolved} fallback={<PersonIcon size={14} />} />
    </span>
  );
}

function ValdiThreadBadge({
  row,
  contribution,
  store,
  onOpen,
}: {
  readonly row: SidebarProjectedThreadItem;
  readonly contribution: ThreadBadgeContribution;
  readonly store: SidebarThreadMenuStore;
  readonly onOpen: () => void;
}) {
  const { hostId, threadId, key: rowId, disabled } = row;
  const portalContainer = useWorkbenchPresentationRoot();
  useLayoutEffect(() => () => {
    store.update({ hostId, threadId, rowId, kind: "badge" }, false);
  }, [store, hostId, threadId, rowId, contribution, disabled]);

  return (
    <SidebarThreadBadge
      key={contribution.id}
      store={store}
      rowId={rowId}
      contribution={contribution}
      hostId={hostId}
      threadId={threadId}
      portalContainer={portalContainer}
      onOpenChange={(open) => {
        if (open) {
          if (disabled) return;
          onOpen();
        }
        store.update({ hostId, threadId, rowId, kind: "badge" }, open);
      }}
      onCloseAutoFocus={(event) => {
        if (store.getSnapshot() !== null) event.preventDefault();
      }}
    />
  );
}

function SidebarInner(props: SidebarProps) {
  const {
    threads,
    directoryThreads,
    activeHostId,
    activeThreadId,
    sidebarLayout,
    onSelectThread,
    onNewTask,
    onOpenSettings,
    pendingHostId = null,
    pendingThreadId = null,
    primaryActions = [],
    footerActions = [],
    footerAccessory,
    managementNavigation = null,
    catalogs = [],
    bots = [],
    showFooter = true,
    showStart = true,
    showNewChat = false,
    showScheduled = true,
    searchInDialog = false,
    threadActions,
    threadBadge = null,
    threadListGrouping = null,
    threadCapabilities,
    pendingTitle,
    pendingDraftRows = [],
    threadCatalogs = [],
    threadCatalogDiscovery = null,
    onRetryThreadCatalog,
    onLoadMoreThreadCatalog,
    onRetryThreadCatalogDiscovery,
  } = props;

  const intl = useIntl();
  const appearance = useAppearanceTheme();
  const valdiTouch = useValdiTouchDensity();
  const touchLayout = useTouchLayout();
  const shell = useShellPresentation();
  const applicationsBridge = useApplicationsSidebarBridge();
  const dismiss = useDismissSidebarAfterSelection();
  const preferences = useUiPreferencesRuntime();
  const preferenceState = useSyncExternalStore(preferences.subscribe, preferences.getSnapshot, preferences.getSnapshot);
  const serverFilter = preferenceState.values["sidebar.serverFilter"];
  const conversationAppearances = preferenceState.values["chat.conversationAppearances"];
  const appearanceActions = useConversationAppearanceActions();
  const nowMs = useSidebarCalendarDay();

  const grouping = useSyncExternalStore(
    threadListGrouping ? (listener) => threadListGrouping.subscribe(listener) : noSubscribe,
    threadListGrouping ? () => threadListGrouping.getSnapshot() : getDefaultGrouping,
    threadListGrouping ? () => threadListGrouping.getSnapshot() : getDefaultGrouping,
  );

  const [badgeMenus] = useState(() => new SidebarThreadMenuStore());
  const badgePlacement = threadBadge ? threadBadge.placement ?? "trailing" : undefined;
  const [query, setQuery] = useState("");
  const [pinnedLimit, setPinnedLimit] = useState(SIDEBAR_PINNED_PAGE_SIZE);
  const [projectLimits, setProjectLimits] = useState<Record<string, number>>({});
  const [recentPage, setRecentPage] = useState({ initial: SIDEBAR_RECENT_PAGE_SIZE, extra: 0 });
  const [scheduledLimit, setScheduledLimit] = useState(SIDEBAR_PINNED_PAGE_SIZE);
  const [mineLimit, setMineLimit] = useState(SIDEBAR_RECENT_PAGE_SIZE);
  const [expandedSubtrees, setExpandedSubtrees] = useState<ReadonlySet<string>>(() => new Set());
  const [sectionIntent, setSectionIntent] = useState<{ scope: string; key: string | null } | null>(null);
  const [activeMenuRowKey, setActiveMenuRowKey] = useState<string | null>(null);
  const [activeAccessAction, setActiveAccessAction] = useState<{
    label: string;
    pending: boolean;
    invoke: () => void;
  } | null>(null);
  const [usageModel, setUsageModel] = useState<WorkbenchSidebarUsageModel | null>(null);
  const [toolItems, setToolItems] = useState<readonly WorkbenchToolActionItem[]>(EMPTY_TOOL_ITEMS);
  const [domCatalogEntries, setDomCatalogEntries] = useState<readonly ProjectedDomCatalogEntry[]>([]);
  const [valdiOverlayOpen, setValdiOverlayOpen] = useState(false);
  const [dismissOverlaysToken, setDismissOverlaysToken] = useState(0);
  const sidebarHostRef = useRef<HTMLDivElement | null>(null);
  const entryCatalogProbeRef = useRef<HTMLDivElement | null>(null);

  const entryCatalogs = useMemo(() => catalogs.filter((c) => c.presentation === "entry"), [catalogs]);

  // Observe contributed presentation="entry" catalogs generically (Inbox, Assets, third-party entries)
  // without hardcoding plugin IDs, respecting async/scoped deferred views and aria-current="page".
  useLayoutEffect(() => {
    const host = entryCatalogProbeRef.current;
    if (!host || entryCatalogs.length === 0) {
      setDomCatalogEntries((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const syncEntries = () => {
      const next: ProjectedDomCatalogEntry[] = [];
      for (const catalog of entryCatalogs) {
        const slot = host.querySelector<HTMLElement>(`[data-entry-catalog-slot="${CSS.escape(catalog.id)}"]`);
        const buttons = slot ? Array.from(slot.querySelectorAll<HTMLButtonElement>("button")) : [];
        if (buttons.length === 0 && catalog.content === null) {
          // Synthetic headless test catalog fallback
          const activeRoute = applicationsBridge?.activeRoute;
          const active = activeRoute?.kind === "extension-view" && catalog.id.startsWith(activeRoute.viewId);
          next.push({
            key: `catalog:${catalog.id}`,
            catalogId: catalog.id,
            index: 0,
            title: catalog.title,
            icon: inferCatalogIcon(catalog.id, catalog.icon),
            active: Boolean(active),
          });
          continue;
        }
        buttons.forEach((btn, idx) => {
          const labelNode = btn.querySelector<HTMLElement>("[data-navigation-label]");
          const titleText =
            labelNode?.textContent?.trim() ||
            btn.getAttribute("aria-label")?.trim() ||
            btn.textContent?.trim() ||
            catalog.title;
          const active = btn.getAttribute("aria-current") === "page";
          next.push({
            key: idx === 0 ? `catalog:${catalog.id}` : `catalog:${catalog.id}:${idx}`,
            catalogId: catalog.id,
            index: idx,
            title: titleText,
            icon: inferCatalogIcon(catalog.id, catalog.icon),
            active,
          });
        });
      }
      setDomCatalogEntries((prev) => {
        if (
          prev.length === next.length &&
          prev.every(
            (p, i) =>
              p.key === next[i]!.key &&
              p.title === next[i]!.title &&
              p.icon === next[i]!.icon &&
              p.active === next[i]!.active,
          )
        ) {
          return prev;
        }
        return next;
      });
    };

    syncEntries();
    const observer = new MutationObserver(syncEntries);
    observer.observe(host, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-current", "aria-label"],
    });
    return () => observer.disconnect();
  }, [entryCatalogs, applicationsBridge?.activeRoute]);

  const selectionIntent = useRef<symbol | null>(null);
  const [selectionReceipt, setSelectionReceipt] = useState<{
    intent: symbol;
    hostId: string;
    threadId: string;
  } | null>(null);

  useLayoutEffect(
    () => () => {
      selectionIntent.current = null;
    },
    [dismiss],
  );

  useLayoutEffect(() => {
    if (!selectionReceipt || selectionIntent.current !== selectionReceipt.intent) return;
    if (pendingHostId !== null || pendingThreadId !== null) return;
    if (activeHostId !== selectionReceipt.hostId || activeThreadId !== selectionReceipt.threadId) return;
    selectionIntent.current = null;
    dismiss?.();
  }, [selectionReceipt, activeHostId, activeThreadId, pendingHostId, pendingThreadId, dismiss]);

  const selectThread = useCallback(
    (hostId: string, threadId: string) => {
      const intent = (selectionIntent.current = Symbol("sidebar-selection"));
      badgeMenus.close();
      setActiveMenuRowKey(null);
      void Promise.resolve(onSelectThread(hostId, threadId))
        .then((accepted) => {
          if (accepted !== false && selectionIntent.current === intent) {
            setSelectionReceipt({ intent, hostId, threadId });
          }
        })
        .catch((error) => console.error("Failed to select sidebar conversation", error));
    },
    [badgeMenus, onSelectThread],
  );

  const actionOwner = useThreadActionOwner(threadActions ?? noThreadActions);
  useEffect(() => {
    const target = actionOwner.modal?.target;
    if (
      target &&
      !threads.some((thread) => thread.connectionHostId === target.hostId && thread.id === target.threadId)
    ) {
      actionOwner.dismiss();
    }
  }, [threads, actionOwner]);

  const groupedThreads = grouping.mode ? directoryThreads ?? threads : threads;
  const references = useMemo(
    () =>
      groupedThreads
        .filter((thread) => thread.visibility !== "hidden")
        .map((thread) => ({
          hostId: thread.connectionHostId,
          threadId: thread.id,
          updatedAt: thread.updatedAt,
          pinned: thread.pinned,
          createdByViewer: thread.createdByViewer,
        })),
    [groupedThreads],
  );

  const groupingWatch = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    const next = threadListGrouping?.watch(references);
    const previous = groupingWatch.current;
    groupingWatch.current = next;
    previous?.();
  }, [threadListGrouping, references, grouping.revision]);
  useEffect(
    () => () => {
      groupingWatch.current?.();
      groupingWatch.current = undefined;
    },
    [],
  );

  const text = useCallback((id: string, defaultMessage: string) => intl.formatMessage({ id, defaultMessage }), [intl]);
  const formatThreadLabel = useCallback(
    (value: ThreadListLabel) => (typeof value === "string" ? value : intl.formatMessage(value)),
    [intl],
  );

  const rawActiveDraftKey = pendingDraftRows.find((row) => row.active)?.key;
  const initialSelectedThread = threads.find(
    (t) =>
      t.visibility !== "hidden" &&
      t.connectionHostId === (pendingHostId ?? activeHostId) &&
      t.id === (pendingThreadId ?? activeThreadId),
  );
  const [accessScope, setAccessScope] = useState<"recent" | "private">(() =>
    rawActiveDraftKey !== undefined ? "recent" : initialSelectedThread?.accessMode === "private" ? "private" : "recent",
  );

  const accordionScope = JSON.stringify([threadListGrouping?.id ?? null, grouping.mode, Boolean(query.trim())]);
  const openSectionOverride = sectionIntent?.scope === accordionScope ? sectionIntent.key : undefined;

  const projection = useMemo(
    () =>
      projectWorkbenchSidebarModel({
        threads: grouping.mode || query.trim() ? directoryThreads ?? threads : threads,
        pendingDraftRows,
        activeHostId,
        activeThreadId,
        pendingHostId,
        pendingThreadId,
        query,
        serverFilter,
        accessScope,
        showScheduled,
        scheduledCollapsedPreference: Boolean(preferenceState.values["sidebar.scheduledCollapsed"]),
        openSectionKey: openSectionOverride,
        expandedSubtreeParents: expandedSubtrees,
        limits: {
          pinned: pinnedLimit,
          recentInitial: recentPage.initial,
          recentExtra: recentPage.extra,
          scheduled: scheduledLimit,
          mine: mineLimit,
          projects: projectLimits,
        },
        nowMs,
        locale: intl.locale,
        untitledLabel: text("onboard.history.untitled", "Untitled conversation"),
        formatLabel: formatThreadLabel,
        pendingTitle,
        threadCapabilities,
        hasThreadActions: Boolean(threadActions),
        hasPinAction: Boolean(threadActions?.onSetPinned),
        threadListGrouping,
        groupingSnapshot: grouping,
        badgePlacement,
        threadCatalogs,
        threadCatalogDiscovery,
      }),
    [
      threads,
      directoryThreads,
      pendingDraftRows,
      activeHostId,
      activeThreadId,
      pendingHostId,
      pendingThreadId,
      query,
      serverFilter,
      accessScope,
      showScheduled,
      preferenceState.values,
      openSectionOverride,
      expandedSubtrees,
      pinnedLimit,
      recentPage,
      scheduledLimit,
      mineLimit,
      projectLimits,
      nowMs,
      intl.locale,
      text,
      formatThreadLabel,
      pendingTitle,
      threadCapabilities,
      threadActions,
      threadListGrouping,
      grouping,
      badgePlacement,
      threadCatalogs,
      threadCatalogDiscovery,
    ],
  );

  // Sync accessScope when selection or search changes
  const lastSelectionRef = useRef(projection.selectionIdentity);
  const lastSelectedScopeRef = useRef(projection.selectedScope);
  const lastRawDraftRef = useRef(projection.rawActiveDraftKey);
  useLayoutEffect(() => {
    const draftChanged = lastRawDraftRef.current !== projection.rawActiveDraftKey;
    lastRawDraftRef.current = projection.rawActiveDraftKey;
    const selectionChanged = lastSelectionRef.current !== projection.selectionIdentity;
    lastSelectionRef.current = projection.selectionIdentity;
    const scopeChanged = projection.selectedScope !== null && lastSelectedScopeRef.current !== projection.selectedScope;
    if (selectionChanged || projection.selectedScope !== null) {
      lastSelectedScopeRef.current = projection.selectedScope;
    }
    if ((selectionChanged || scopeChanged) && projection.selectedScope !== null) {
      setAccessScope(projection.selectedScope);
    } else if (draftChanged && projection.rawActiveDraftKey !== undefined) {
      setAccessScope("recent");
    }
  }, [projection.rawActiveDraftKey, projection.selectionIdentity, projection.selectedScope]);

  const searching = Boolean(query.trim());
  const wasSearchingRef = useRef(searching);
  useLayoutEffect(() => {
    const prev = wasSearchingRef.current;
    wasSearchingRef.current = searching;
    if (!searching) {
      if (!prev) return;
      if (projection.rawActiveDraftKey !== undefined) setAccessScope("recent");
      else if (projection.selectedInMine) setAccessScope("private");
      else if (projection.matchingById.has(projection.selectionIdentity)) setAccessScope("recent");
      return;
    }
    if (accessScope === "recent" && projection.sharedMatchCount === 0 && projection.privateCount > 0) {
      setAccessScope("private");
    } else if (accessScope === "private" && projection.privateCount === 0 && projection.sharedMatchCount > 0) {
      setAccessScope("recent");
    }
  }, [
    searching,
    accessScope,
    projection.sharedMatchCount,
    projection.privateCount,
    projection.rawActiveDraftKey,
    projection.selectedInMine,
    projection.matchingById,
    projection.selectionIdentity,
  ]);

  // Reveal active draft section automatically
  const lastActiveDraftRef = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const prev = lastActiveDraftRef.current;
    lastActiveDraftRef.current = projection.activeDraftKey;
    if (projection.activeDraftKey === prev) return;
    if (projection.activeDraftKey !== undefined) {
      setSectionIntent({ scope: accordionScope, key: "flow:recent" });
    } else if (projection.effectiveOpenSectionKey === "flow:recent" && projection.initialSectionKey !== null) {
      setSectionIntent({ scope: accordionScope, key: projection.initialSectionKey });
    }
  }, [projection.activeDraftKey, projection.effectiveOpenSectionKey, projection.initialSectionKey, accordionScope]);

  // An overlay belongs to the current visible row and grouping.
  useLayoutEffect(() => {
    setActiveMenuRowKey(null);
    badgeMenus.close();
  }, [
    activeHostId, activeThreadId, pendingHostId, pendingThreadId,
    grouping.mode, grouping.hideRowBadge, shell?.sidebarOpen, shell?.sidebarFloating, badgeMenus,
  ]);

  // O(1) Keyboard Conversation Switching (Cmd+[ / Cmd+])
  const onConversationShortcut = useStableEvent((event: KeyboardEvent) => {
    if (!canHandleWorkbenchShortcut(event)) return;
    const direction = matchesWorkbenchShortcut(event, "conversationPrevious", navigator.platform)
      ? -1
      : matchesWorkbenchShortcut(event, "conversationNext", navigator.platform)
        ? 1
        : 0;
    if (direction === 0) return;
    const targets = projection.orderedNavigableTargets;
    if (targets.length === 0) return;
    const currentIndex = targets.findIndex((t) => t.conversationKey === projection.selectedConversationKey);
    const nextTarget =
      currentIndex === -1 ? (direction === 1 ? targets[0] : targets.at(-1)) : targets[currentIndex + direction];
    event.preventDefault();
    if (!nextTarget) return;
    if (nextTarget.kind === "draft" && nextTarget.draftKey) {
      const draftRow = pendingDraftRows.find((r) => r.key === nextTarget.draftKey);
      if (draftRow) {
        selectionIntent.current = null;
        setActiveMenuRowKey(null);
        void draftRow.onSelect();
        dismiss?.();
      }
    } else if (nextTarget.hostId !== undefined && nextTarget.threadId !== undefined) {
      selectThread(nextTarget.hostId, nextTarget.threadId);
    }
  });

  useEffect(() => {
    window.addEventListener("keydown", onConversationShortcut);
    return () => window.removeEventListener("keydown", onConversationShortcut);
  }, [onConversationShortcut]);

  const dismissAfter = useCallback(
    (action: () => void) => {
      selectionIntent.current = null;
      setActiveMenuRowKey(null);
      action();
      dismiss?.();
    },
    [dismiss],
  );

  // Locate active menu row item
  const activeMenuRow = useMemo<SidebarProjectedThreadItem | null>(() => {
    if (!activeMenuRowKey) return null;
    for (const sec of projection.sections) {
      for (const item of sec.items) {
        if (item.kind === "thread" && item.key === activeMenuRowKey) return item;
      }
    }
    return null;
  }, [activeMenuRowKey, projection.sections]);

  useEffect(() => {
    if (activeMenuRowKey && !activeMenuRow) {
      setActiveMenuRowKey(null);
    }
  }, [activeMenuRowKey, activeMenuRow]);

  const activeMenuTarget = useMemo<ThreadActionTarget | null>(
    () =>
      activeMenuRow
        ? {
            hostId: activeMenuRow.hostId,
            threadId: activeMenuRow.threadId,
            title: activeMenuRow.title,
            pinned: activeMenuRow.pinned,
          }
        : null,
    [activeMenuRow],
  );

  const buildMenuActionsForRow = useCallback(
    (
      row: SidebarProjectedThreadItem,
      accessOverride?: { label: string; pending: boolean; invoke: () => void } | null,
    ): readonly WorkbenchSidebarMenuActionItem[] => {
      const target: ThreadActionTarget = {
        hostId: row.hostId,
        threadId: row.threadId,
        title: row.title,
        pinned: row.pinned,
      };
      const rowBusy = actionOwner.activity(target).busy || Boolean(accessOverride?.pending);
      const caps = row.capabilities;
      const items: WorkbenchSidebarMenuActionItem[] = [];

      if (appearanceActions) {
        items.push({
          id: "appearance",
          section: "identity",
          icon: "sparkle",
          title: text("chat.appearance.change", "Change icon"),
          disabled: rowBusy,
        });
      }
      if (accessOverride) {
        items.push({
          id: "access",
          section: "identity",
          icon: "lock",
          title: accessOverride.label,
          disabled: rowBusy,
        });
      }
      if (caps.reference && actionOwner.callbacks.onCopyReference) {
        items.push({
          id: "reference",
          section: "identity",
          icon: "link",
          title: text("conversation.reference.copy", "Copy conversation reference"),
          disabled: rowBusy,
        });
      }
      if (caps.pin && actionOwner.callbacks.onSetPinned) {
        items.push({
          id: "pin",
          section: "organize",
          icon: "pin",
          title: row.pinned ? text("sidebar.thread.unpin", "Unpin") : text("sidebar.thread.pin", "Pin"),
          disabled: rowBusy,
        });
      }
      if (caps.rename) {
        items.push({
          id: "rename",
          section: "organize",
          icon: "edit",
          title: text("sidebar.thread.rename", "Rename"),
          disabled: rowBusy,
        });
      }
      if (caps.fork) {
        items.push({
          id: "fork",
          section: "organize",
          icon: "fork",
          title: text("sidebar.thread.fork", "Create branch"),
          disabled: rowBusy,
        });
      }
      if (caps.archive) {
        items.push({
          id: "archive",
          section: "lifecycle",
          icon: "archive",
          title: text("sidebar.thread.archive", "Archive"),
          disabled: rowBusy,
        });
      }
      if (caps.delete) {
        items.push({
          id: "delete",
          section: "lifecycle",
          icon: "trash",
          title: text("sidebar.thread.delete", "Delete"),
          destructive: true,
          disabled: rowBusy,
        });
      }
      return items;
    },
    [actionOwner, appearanceActions, text],
  );

  const executeRowAction = useCallback(
    (row: SidebarProjectedThreadItem, actionId: string) => {
      const target: ThreadActionTarget = {
        hostId: row.hostId,
        threadId: row.threadId,
        title: row.title,
        pinned: row.pinned,
      };
      setActiveMenuRowKey(null);
      switch (actionId) {
        case "appearance":
          appearanceActions?.open(target);
          break;
        case "access":
          activeAccessAction?.invoke();
          break;
        case "reference":
          if (actionOwner.callbacks.onCopyReference) {
            void actionOwner.run(target, () => actionOwner.callbacks.onCopyReference!(target), "copy");
          }
          break;
        case "pin":
          if (actionOwner.callbacks.onSetPinned) {
            void actionOwner.run(target, () => actionOwner.callbacks.onSetPinned!(target, !row.pinned), "pin");
          }
          break;
        case "rename":
          actionOwner.beginRename(target);
          break;
        case "fork":
          void actionOwner.run(target, () => actionOwner.callbacks.onFork(target), "fork");
          break;
        case "archive":
          void actionOwner.run(target, () => actionOwner.callbacks.onArchive(target), "archive");
          break;
        case "delete":
          actionOwner.beginDelete(target);
          break;
      }
    },
    [actionOwner, activeAccessAction, appearanceActions],
  );

  const handleOpenRowMenu = useCallback(
    (rowKey: string) => {
      let found: SidebarProjectedThreadItem | null = null;
      for (const sec of projection.sections) {
        for (const item of sec.items) {
          if (item.kind === "thread" && item.key === rowKey) {
            found = item;
            break;
          }
        }
        if (found) break;
      }
      if (!found) return;

      badgeMenus.close();

      // Delegate to native iOS UIAlertController when hosted inside Valdi iOS container
      if (valdiTouch) {
        const actions = buildMenuActionsForRow(found, null);
        const nativePromise = requestMobileActionSheet({
          title: found.title,
          cancelLabel: text("common.cancel", "Cancel"),
          actions: actions
            .filter((a) => !a.disabled)
            .map((a) => ({
              id: a.id,
              label: a.title,
              destructive: a.destructive,
            })),
        });
        if (nativePromise) {
          const captured = found;
          void nativePromise.then((chosenId) => {
            if (chosenId) executeRowAction(captured, chosenId);
          });
          return;
        }
      }

      setActiveMenuRowKey((prev) => (prev === rowKey ? null : rowKey));
    },
    [projection.sections, badgeMenus, valdiTouch, buildMenuActionsForRow, text, executeRowAction],
  );

  const activeMenuActions = useMemo(
    () => (activeMenuRow ? buildMenuActionsForRow(activeMenuRow, activeAccessAction) : []),
    [activeMenuRow, activeAccessAction, buildMenuActionsForRow],
  );

  // Top primary navigation entries (Primary Actions + Inbox Entry + Workbench Tools + Bots)
  const entryActionsMap = useMemo(() => {
    const map = new Map<string, () => void>();
    const list: WorkbenchSidebarEntryItem[] = [];

    for (const action of primaryActions) {
      const id = `primary:${action.id}`;
      map.set(id, () => dismissAfter(action.onInvoke));
      list.push({
        id,
        title: action.title,
        icon: mapSidebarIcon(action.icon),
        active: Boolean(action.active),
        badge: action.badge,
      });
    }

    for (const entry of domCatalogEntries) {
      map.set(entry.key, () => {
        const host = entryCatalogProbeRef.current;
        const slot = host?.querySelector<HTMLElement>(`[data-entry-catalog-slot="${CSS.escape(entry.catalogId)}"]`);
        const btn = slot?.querySelectorAll<HTMLButtonElement>("button")[entry.index];
        if (btn) {
          selectionIntent.current = null;
          setActiveMenuRowKey(null);
          btn.click();
          dismiss?.();
          return;
        }
        if (entry.catalogId.endsWith(".catalog")) {
          const viewId = entry.catalogId.slice(0, -".catalog".length);
          dismissAfter(() => applicationsBridge?.openView(viewId));
        }
      });
      list.push({
        id: entry.key,
        title: entry.title,
        icon: entry.icon,
        active: entry.active,
      });
    }

    for (const tool of toolItems) {
      const id = `tool:${tool.id}`;
      map.set(id, () => dismissAfter(tool.onInvoke));
      list.push({
        id,
        title: tool.title,
        icon: mapSidebarIcon(tool.icon ?? tool.id),
        active: tool.active,
      });
    }

    for (const bot of bots) {
      const id = `bot:${bot.key}`;
      map.set(id, () => dismissAfter(bot.invoke));
      list.push({
        id,
        title: bot.title,
        subtitle: bot.subtitle,
        icon: "bot",
      });
    }

    if (showFooter) {
      for (const action of footerActions) {
        const id = `footer:${action.id}`;
        map.set(id, () => dismissAfter(action.onInvoke));
        list.push({
          id,
          title: action.title,
          icon: mapSidebarIcon(action.icon),
          active: Boolean(action.active),
        });
      }
    }

    return { list, map };
  }, [
    primaryActions,
    domCatalogEntries,
    toolItems,
    bots,
    showFooter,
    footerActions,
    applicationsBridge,
    dismiss,
    dismissAfter,
  ]);

  // Applications mode items
  const valdiApplicationItems = useMemo(() => {
    const items = applicationsBridge?.items ?? [];
    return items.map((item): WorkbenchSidebarEntryItem => ({
      id: item.id,
      title: item.title,
      icon: mapSidebarIcon(item.icon),
      active: item.active,
    }));
  }, [applicationsBridge]);

  const handleSelectApplication = useCallback(
    (id: string) => {
      const found = applicationsBridge?.items.find((item) => item.id === id);
      found?.onInvoke();
    },
    [applicationsBridge],
  );

  // Map projected sections into Valdi view-model items
  const recentSection = projection.sections.find((section) => section.kind === "recent" && !section.collapsed);
  const recentPagination = recentSection?.items.find((item) => item.kind === "pagination");
  const hasMoreCatalog = Boolean(onLoadMoreThreadCatalog) && threadCatalogs.some(catalog => catalog.partial && catalog.phase === "ready");
  const revealRecent = useCallback(() => {
    if (!recentPagination?.canShowMore) {
      if (hasMoreCatalog) {
        onLoadMoreThreadCatalog?.();
        setRecentPage(page => ({ ...page, extra: page.extra + SIDEBAR_RECENT_PAGE_SIZE }));
      }
      return;
    }
    // Wheel intent and the menu can request the same committed page.
    startTransition(() =>
      setRecentPage((page) =>
        page.extra === recentPage.extra ? { ...page, extra: page.extra + SIDEBAR_RECENT_PAGE_SIZE } : page,
      ),
    );
  }, [recentPage.extra, recentPagination, hasMoreCatalog, onLoadMoreThreadCatalog]);
  const fitRecent = recentPagination?.canShowMore && !recentPage.extra
    ? (additional: number) => {
        const initial = Math.min(recentPagination.total, recentPage.initial + additional);
        setRecentPage((page) => page.extra || page.initial === initial ? page : { ...page, initial });
      }
    : undefined;
  const appearanceScope = appearanceActions?.scope ?? "";
  const valdiSections = useMemo<readonly WorkbenchSidebarSectionItem[]>(() => {
    const showMoreText = text("sidebar.catalog.showMore", "Show more");
    const showLessText = text("sidebar.catalog.less", "Show less");

    const sections = projection.sections.map((sec): WorkbenchSidebarSectionItem => {
      const sectionTitle =
        sec.kind === "attention"
          ? text("sidebar.flow.attention", "Needs your attention")
          : sec.kind === "pinned"
            ? text("sidebar.flow.pinned", "Pinned")
            : sec.kind === "scheduled"
              ? text("schedules.catalog.title", "Scheduled tasks")
              : sec.kind === "recent"
                ? text("sidebar.flow.recent", "Recent")
                : sec.kind === "mine"
                  ? text("sidebar.access.mine", "Private")
                  : (sec.label ?? sec.id);

      const sectionIcon: IconName =
        sec.kind === "attention"
          ? "warning"
          : sec.kind === "pinned"
            ? "pin"
            : sec.kind === "project"
              ? "folder"
              : sec.kind === "scheduled"
                ? "clock"
                : sec.kind === "mine"
                  ? "lock"
                  : "list";

      const sectionItems = sec.kind === "recent" ? sec.items.filter((item) => item.kind !== "pagination") : sec.items;
      const items = sectionItems.map((item): WorkbenchSidebarListItem => {
        if (item.kind === "subheading") {
          return {
            kind: "subheading",
            key: item.key,
            label:
              item.subheadingKind === "running"
                ? text("sidebar.activity.inProgress", "In progress")
                : (item.dateLabel ?? ""),
          };
        }
        if (item.kind === "draft") {
          return {
            kind: "draft",
            key: item.key,
            domId: item.domId,
            draftKey: item.draftKey,
            title: item.title,
            active: item.active,
          };
        }
        if (item.kind === "child-overflow") {
          return {
            kind: "child-overflow",
            key: item.key,
            parentIdentity: item.parentIdentity,
            label: intl.formatMessage(
              { id: "sidebar.children.more", defaultMessage: "More sub-agents ({count})" },
              { count: item.hiddenCount },
            ),
            expanded: item.expanded,
          };
        }
        if (item.kind === "pagination") {
          return {
            kind: "pagination",
            key: item.key,
            sectionId: item.sectionId,
            projectKey: item.projectKey,
            showMoreLabel: item.canShowMore ? showMoreText : undefined,
            showLessLabel: item.canShowLess ? showLessText : undefined,
          };
        }

        const customApp = appearanceScope
          ? conversationAppearances[conversationAppearanceKey(appearanceScope, item.hostId, item.threadId)]
          : undefined;
        const rowActivity = actionOwner.activity({ hostId: item.hostId, threadId: item.threadId });
        const hasActions = item.offlinePreviewable
          ? Boolean(item.capabilities.reference && actionOwner.callbacks.onCopyReference)
          : Boolean(appearanceActions) ||
            Boolean(actionOwner.callbacks.onReadAccess && actionOwner.callbacks.onSetAccess) ||
            Boolean(item.capabilities.reference && actionOwner.callbacks.onCopyReference) ||
            Boolean(item.capabilities.pin && actionOwner.callbacks.onSetPinned) ||
            item.capabilities.rename ||
            item.capabilities.fork ||
            item.capabilities.archive ||
            item.capabilities.delete;

        const stateLabel = item.twoLine
          ? item.status === "running"
            ? text("sidebar.status.running", "Running")
            : item.status === "review"
              ? text("sidebar.status.review", "Ready for review")
              : item.status === "error"
                ? text("sidebar.status.error", "Conversation error")
                : text("sidebar.status.unread", "New reply")
          : undefined;

        const placement = item.badgePlacement;
        const replaceMetadata = placement === "title" || placement === "metadata";
        const subtitle =
          [replaceMetadata ? "" : item.subtitle, item.offlinePreviewable ? text("sidebar.thread.offlineReadonly", "Offline · Read-only") : ""]
            .filter(Boolean)
            .join(" · ") || undefined;

        return {
          kind: "thread",
          key: item.key,
          domId: item.domId,
          conversationKey: item.conversationKey,
          hostId: item.hostId,
          threadId: item.threadId,
          title: item.title,
          subtitle,
          leadingIcon: customApp ? mapAppearanceIcon(customApp.icon) : undefined,
          leadingColor: customApp?.color.startsWith("#") ? customApp.color : undefined,
          depth: item.depth,
          indicator: item.indicator,
          badgeSlot: placement ? { name: `thread:${item.key}`, placement } : undefined,
          stateLabel: placement === "title" ? undefined : stateLabel,
          selected: item.selected,
          disabled: item.disabled,
          pinned: item.pinned,
          privateScope: item.accessMode === "private",
          hasSchedule: item.hasSchedule,
          hasActions,
          forking: rowActivity.forking,
        };
      });

      return {
        key: sec.key,
        id: sec.id,
        title: sectionTitle,
        icon: sectionIcon,
        avatarSlot: sec.groupAvatar ? `avatar:${sec.key}` : undefined,
        flat: sec.flat,
        collapsed: sec.collapsed,
        runningCount: sec.summary?.running ?? 0,
        attentionCount: sec.summary?.attention ?? 0,
        unreadCount: sec.summary?.unread ?? 0,
        items,
      };
    });
    if (hasMoreCatalog || recentPagination?.canShowMore) sections.push({ key: "catalog-more", id: "catalog-more", title: "", icon: "list", flat: true, collapsed: false,
      items: [{ kind: "pagination", key: "catalog-more", sectionId: "catalog", showMoreLabel: showMoreText }] });
    return sections;
  }, [projection.sections, text, intl, appearanceScope, conversationAppearances, actionOwner, appearanceActions, hasMoreCatalog, recentPagination]);

  // Catalog feedback items
  const valdiFeedbacks = useMemo<readonly WorkbenchSidebarCatalogFeedback[]>(() => {
    const retryText = text("sidebar.catalog.retry", "Retry");
    return projection.catalogFeedbacks.map((fb): WorkbenchSidebarCatalogFeedback => {
      if (fb.kind === "discovery") {
        return {
          key: fb.key,
          message: text("sidebar.catalog.discoveryError", "Couldn't load remote connections"),
          retryLabel: onRetryThreadCatalogDiscovery ? retryText : undefined,
          isDiscovery: true,
        };
      }
      return {
        key: fb.key,
        hostId: fb.hostId,
        message: intl.formatMessage(
          fb.kind === "cached"
            ? {
                id: "sidebar.catalog.cached",
                defaultMessage: "Showing saved {server} conversations; refresh failed",
              }
            : {
                id: "sidebar.catalog.error",
                defaultMessage: "Couldn't load {server} conversations",
              },
          { server: fb.serverLabel ?? "" },
        ),
        retryLabel: onRetryThreadCatalog ? retryText : undefined,
      };
    });
  }, [projection.catalogFeedbacks, text, intl, onRetryThreadCatalog, onRetryThreadCatalogDiscovery]);

  // Filter popover options
  const allServersLabel = text("sidebar.allServers", "All servers");
  const valdiServerOptions = useMemo(
    () => [{ id: "", label: allServersLabel }, ...projection.serverOptions],
    [allServersLabel, projection.serverOptions],
  );
  const valdiGroupingModes = useMemo<readonly WorkbenchSidebarFilterModeOption[] | undefined>(() => {
    if (!threadListGrouping || grouping.modes.length === 0) return undefined;
    return [
      { id: "__default__", label: text("sidebar.displayMode.default", "Task flow") },
      ...grouping.modes.map((m) => ({ id: m.id, label: formatThreadLabel(m.label) })),
    ];
  }, [threadListGrouping, grouping.modes, text, formatThreadLabel]);

  const activeFilterChip = useMemo(() => {
    const parts: string[] = [];
    if (accessScope === "private") {
      parts.push(
        projection.privateCount > 0
          ? `${text("sidebar.access.mine", "Private")} ${projection.privateCount}`
          : text("sidebar.access.mine", "Private"),
      );
    }
    if (serverFilter.serverId) {
      parts.push(serverFilter.label || serverFilter.serverId);
    }
    if (grouping.filter?.enabled) {
      parts.push(formatThreadLabel(grouping.filter.label));
    }
    return parts.length > 0 ? parts.join(" · ") : undefined;
  }, [accessScope, projection.privateCount, text, serverFilter, grouping.filter, formatThreadLabel]);

  const clearActiveFilter = useCallback(() => {
    if (accessScope === "private") setAccessScope("recent");
    if (serverFilter.serverId) {
      void preferences.set("sidebar.serverFilter", { serverId: "", label: "" });
    }
    if (grouping.filter?.enabled && threadListGrouping?.setFilterEnabled) {
      threadListGrouping.setFilterEnabled(false);
    }
  }, [accessScope, serverFilter.serverId, preferences, grouping.filter, threadListGrouping]);

  // Plan 2 Unified Bottom Dock + Companion Settings & Account Orbs (shared 1:1 across all modes/routes)
  const { dock: valdiDock, updateBridgeNode } = useValdiSidebarDockModel({
    showFallbackFooter: showFooter,
    onFallbackOpenSettings: () => dismissAfter(onOpenSettings),
  });

  const anySidebarOverlayOpen = valdiOverlayOpen || Boolean(usageModel?.open) || activeMenuRowKey !== null;
  const usageToggleRef = useRef(usageModel?.onToggleOpen);
  usageToggleRef.current = usageModel?.onToggleOpen;
  const usageOpenRef = useRef(Boolean(usageModel?.open));
  usageOpenRef.current = Boolean(usageModel?.open);

  const closeValdiOverlays = useStableEvent(() => {
    if (!anySidebarOverlayOpen) return;
    if (usageOpenRef.current) usageToggleRef.current?.();
    setActiveMenuRowKey(null);
    setValdiOverlayOpen(false);
    setDismissOverlaysToken((c) => c + 1);
  });
  const onValdiOverlayOpenChange = useCallback((open: boolean) => {
    if (open) badgeMenus.close();
    setValdiOverlayOpen(open);
  }, [badgeMenus]);

  useEffect(() => {
    if (!anySidebarOverlayOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const host = sidebarHostRef.current;
      const path = typeof event.composedPath === "function" ? event.composedPath() : [];
      if (host && (host.contains(event.target as Node | null) || path.includes(host))) return;
      closeValdiOverlays();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.stopPropagation();
      closeValdiOverlays();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [anySidebarOverlayOpen, closeValdiOverlays]);

  const enrichedUsage = useMemo<WorkbenchSidebarUsageModel | null>(() => {
    if (!usageModel) return null;
    return {
      ...usageModel,
      onToggleOpen: () => {
        if (!usageModel.open) badgeMenus.close();
        usageModel.onToggleOpen();
      },
      ...(applicationsBridge?.openSettings ? {
        viewAllLabel: text("settings.tokenUsage", "Token usage"),
        onViewAll: () => {
          dismissAfter(() => applicationsBridge.openSettings?.("opencraft.token-usage.page"));
        },
      } : {}),
    };
  }, [usageModel, applicationsBridge, text, dismissAfter, badgeMenus]);

  const mobileFloatingNewChat = Boolean(shell?.mobileSidebar && touchLayout && showNewChat);
  const showInlineNewTask = Boolean((showNewChat && !mobileFloatingNewChat) || showStart);

  const viewModel = useMemo<WorkbenchSidebarProps>(
    () => ({
      dark: appearance.resolvedTheme === "dark",
      touch: valdiTouch,
      mobileDrawer: Boolean(shell?.mobileSidebar),
      destinationMode: applicationsBridge?.selected
        ? "applications"
        : applicationsBridge?.settingsActive
          ? "settings"
          : "context",
      applicationsTitle: applicationsBridge?.title,
      applicationsReturnLabel: applicationsBridge?.applicationsReturnLabel,
      returnToChatLabel: applicationsBridge?.returnLabel,
      dismissOverlaysToken,
      onOverlayOpenChange: onValdiOverlayOpenChange,
      applicationsEmptyText: applicationsBridge?.emptyText,
      applicationItems: valdiApplicationItems,
      onSelectApplication: handleSelectApplication,
      settingsTitle: applicationsBridge?.settingsTitle,
      settingsGroups: applicationsBridge?.settingsGroups,
      onSelectSetting: applicationsBridge?.onInvokeSetting,
      onReturnToContext: applicationsBridge?.onReturnToChat,

      showNewTask: showInlineNewTask,
      newTaskTitle: showStart && !showNewChat ? text("sidebar.start", "Start") : text("sidebar.newChat", "New chat"),
      newTaskShortcut: shortcutLabel("newChat"),
      topEntries: entryActionsMap.list,
      onNewTask: () => dismissAfter(onNewTask),
      onSelectEntry: (id: string) => entryActionsMap.map.get(id)?.(),

      tasksHeading: text("sidebar.tasks", "Tasks"),
      busyCatalog: projection.busyCatalog,
      showInlineSearch: !searchInDialog,
      searchPlaceholder: text("sidebar.search", "Search conversations"),
      clearSearchLabel: text("settings.remoteAccess.clearInput", "Clear"),
      searchQuery: query,
      onSearchChange: setQuery,

      filtersLabel: text("sidebar.filters", "Filters"),
      activeFilterChip,
      filterActive: accessScope === "private" || serverFilter.serverId !== "" || Boolean(grouping.filter?.enabled),
      scopeLabel: text("sidebar.access.categories", "Conversation categories"),
      recentScopeLabel: text("sidebar.flow.recent", "Recent"),
      privateScopeLabel:
        projection.privateCount > 0
          ? `${text("sidebar.access.mine", "Private")} (${projection.privateCount})`
          : text("sidebar.access.mine", "Private"),
      accessScope,
      onChangeAccessScope: (next) => {
        setActiveMenuRowKey(null);
        setAccessScope(next);
      },
      groupingModeHeading: text("sidebar.displayMode", "Display mode"),
      groupingModes: valdiGroupingModes,
      activeGroupingMode: grouping.mode ?? "__default__",
      onSelectGroupingMode: valdiGroupingModes
        ? (id: string) => {
            threadListGrouping?.setMode(id === "__default__" ? null : id);
          }
        : undefined,
      participationFilterLabel: grouping.filter ? formatThreadLabel(grouping.filter.label) : undefined,
      participationFilterEnabled: grouping.filter?.enabled,
      onToggleParticipationFilter:
        grouping.filter && threadListGrouping?.setFilterEnabled
          ? () => threadListGrouping.setFilterEnabled!(!grouping.filter?.enabled)
          : undefined,
      serverFilterHeading: text("sidebar.serverFilter", "Filter by server"),
      serverOptions: valdiServerOptions,
      selectedServerId: serverFilter.serverId,
      onSelectServerFilter: (serverId: string) => {
        const found = projection.serverOptions.find((s) => s.id === serverId);
        void preferences.set("sidebar.serverFilter", {
          serverId,
          label: found?.label ?? "",
        });
      },
      onClearActiveFilter: activeFilterChip ? clearActiveFilter : undefined,

      recentHistoryMoreLabel: recentPagination?.canShowMore ? text("sidebar.catalog.showMore", "Show more") : undefined,
      recentHistoryLessLabel: recentPagination?.canShowLess ? text("sidebar.catalog.less", "Show less") : undefined,
      groupingNotice: projection.groupingNotice ?? undefined,
      sections: valdiSections,
      emptyText:
        projection.emptyState === "private"
          ? text("sidebar.access.empty", "No private conversations yet")
          : projection.emptyState === "tasks"
            ? text("sidebar.empty", "No tasks yet")
            : undefined,
      catalogFeedbacks: valdiFeedbacks,

      activeMenuRowKey,
      activeMenuRowTitle: activeMenuRow?.title,
      activeMenuActions,
      cancelLabel: text("common.cancel", "Cancel"),
      onOpenRowMenu: handleOpenRowMenu,
      onDismissRowMenu: () => setActiveMenuRowKey(null),
      onInvokeRowAction: (actionId: string) => {
        if (activeMenuRow) executeRowAction(activeMenuRow, actionId);
      },

      onToggleSection: (sectionKey: string) => {
        const next = projection.effectiveOpenSectionKey === sectionKey ? null : sectionKey;
        setSectionIntent({ scope: accordionScope, key: next });
        if (sectionKey === "flow:scheduled" || projection.effectiveOpenSectionKey === "flow:scheduled") {
          void preferences.set("sidebar.scheduledCollapsed", next !== "flow:scheduled");
        }
        if (sectionKey.startsWith("group:")) {
          const groupId = sectionKey.slice("group:".length);
          threadListGrouping?.toggleGroup(groupId);
        }
      },
      onSelectThread: selectThread,
      onSelectDraft: (draftKey: string) => {
        const draftRow = pendingDraftRows.find((r) => r.key === draftKey);
        if (draftRow) {
          dismissAfter(() => {
            void draftRow.onSelect();
          });
        }
      },
      onToggleSubtree: (parentIdentity: string) => {
        setExpandedSubtrees((prev) => {
          const next = new Set(prev);
          if (next.has(parentIdentity)) next.delete(parentIdentity);
          else next.add(parentIdentity);
          return next;
        });
      },
      onShowMore: (sectionId: string, projectKey?: string) => {
        if (sectionId === "catalog") {
          if (recentSection) revealRecent();
          else onLoadMoreThreadCatalog?.();
        }
        else if (sectionId === "custom" && projectKey) setProjectLimits(cur => ({ ...cur, [projectKey]: (cur[projectKey] ?? SIDEBAR_RECENT_PAGE_SIZE) + SIDEBAR_RECENT_PAGE_SIZE }));
        else if (sectionId === "pinned") setPinnedLimit((v) => v + SIDEBAR_PINNED_PAGE_SIZE);
        else if (sectionId === "scheduled") setScheduledLimit((v) => v + SIDEBAR_PINNED_PAGE_SIZE);
        else if (sectionId === "mine") setMineLimit((v) => v + SIDEBAR_RECENT_PAGE_SIZE);
        else if (sectionId === "project" && projectKey) {
          setProjectLimits((cur) => ({
            ...cur,
            [projectKey]: (cur[projectKey] ?? SIDEBAR_PROJECT_PAGE_SIZE) + SIDEBAR_PROJECT_PAGE_SIZE,
          }));
        } else if (sectionId === "recent") revealRecent();
      },
      onShowLess: (sectionId: string, projectKey?: string) => {
        if (sectionId === "custom" && projectKey) setProjectLimits(cur => ({ ...cur, [projectKey]: SIDEBAR_RECENT_PAGE_SIZE }));
        else if (sectionId === "pinned") setPinnedLimit(SIDEBAR_PINNED_PAGE_SIZE);
        else if (sectionId === "scheduled") setScheduledLimit(SIDEBAR_PINNED_PAGE_SIZE);
        else if (sectionId === "mine") setMineLimit(SIDEBAR_RECENT_PAGE_SIZE);
        else if (sectionId === "project" && projectKey) {
          setProjectLimits((cur) => ({ ...cur, [projectKey]: SIDEBAR_PROJECT_PAGE_SIZE }));
        } else if (sectionId === "recent") setRecentPage((page) => page.extra ? { ...page, extra: 0 } : page);
      },
      onRetryCatalog: (hostId?: string, isDiscovery?: boolean) => {
        if (isDiscovery) onRetryThreadCatalogDiscovery?.();
        else if (hostId) onRetryThreadCatalog?.(hostId);
      },

      usage: enrichedUsage,
      dock: valdiDock,
      onHaptic: (style: string) => {
        requestMobileHaptic(style === "warning" ? "warning" : style === "light" ? "light" : "selection");
      },
    }),
    [
      appearance.resolvedTheme,
      valdiTouch,
      shell?.mobileSidebar,
      applicationsBridge,
      valdiApplicationItems,
      handleSelectApplication,
      showInlineNewTask,
      showStart,
      showNewChat,
      text,
      entryActionsMap,
      dismissAfter,
      onNewTask,
      projection.busyCatalog,
      projection.privateCount,
      projection.groupingNotice,
      projection.emptyState,
      projection.serverOptions,
      projection.effectiveOpenSectionKey,
      searchInDialog,
      query,
      activeFilterChip,
      accessScope,
      serverFilter.serverId,
      grouping.filter,
      grouping.mode,
      valdiGroupingModes,
      threadListGrouping,
      formatThreadLabel,
      valdiServerOptions,
      preferences,
      clearActiveFilter,
      valdiSections,
      recentPagination,
      revealRecent,
      valdiFeedbacks,
      activeMenuRowKey,
      activeMenuRow,
      activeMenuActions,
      handleOpenRowMenu,
      executeRowAction,
      accordionScope,
      selectThread,
      pendingDraftRows,
      onRetryThreadCatalogDiscovery,
      onRetryThreadCatalog,
      onLoadMoreThreadCatalog,
      enrichedUsage,
      valdiDock,
      dismissOverlaysToken,
      onValdiOverlayOpenChange,
    ],
  );

  return (
    <SidebarEntityDndCoordinator items={bots} layout={sidebarLayout}>
      <div ref={sidebarHostRef} className="valdi-workbench-sidebar-host" data-valdi-unified-sidebar="true">
        {/* Hidden generic bridge for contributed presentation="entry" catalogs (Inbox, Assets, etc.) */}
        {entryCatalogs.length > 0 ? (
          <div ref={entryCatalogProbeRef} hidden aria-hidden="true">
            {entryCatalogs.map((catalog) => (
              <div key={catalog.id} data-entry-catalog-slot={catalog.id}>
                {catalog.content}
              </div>
            ))}
          </div>
        ) : null}

        {/* Headless bridges for contributed tools, agent usage, web updates, and active row access */}
        <WorkbenchToolSinkContext.Provider value={setToolItems}>
          {managementNavigation}
        </WorkbenchToolSinkContext.Provider>
        <SidebarUsageSinkContext.Provider value={setUsageModel}>{footerAccessory}</SidebarUsageSinkContext.Provider>
        {updateBridgeNode}
        {activeMenuTarget && actionOwner.callbacks.onReadAccess && actionOwner.callbacks.onSetAccess ? (
          <ActiveThreadAccessBridge
            key={`${activeMenuTarget.hostId}:${activeMenuTarget.threadId}`}
            target={activeMenuTarget}
            callbacks={actionOwner.callbacks}
            onChange={setActiveAccessAction}
          />
        ) : null}
        {showNewChat ? <MobileFloatingNewChatButton onNewTask={onNewTask} /> : null}

        {/* Single Unified Valdi Sidebar Root */}
        <Suspense fallback={null}>
          <LazyValdiWorkbenchSidebarMount viewModel={viewModel}>
            {viewModel.destinationMode === "context" && recentSection &&
              (recentPagination || hasMoreCatalog || recentPage.initial > SIDEBAR_RECENT_PAGE_SIZE) && (
                <RecentHistoryReveal page={recentPage} enabled={Boolean(recentPagination?.canShowMore || hasMoreCatalog)} reveal={revealRecent} fill={fitRecent} />
              )}
            {viewModel.destinationMode === "context" && projection.sections.flatMap((section) => [
              section.groupAvatar ? (
                <div key={section.key} slot={`avatar:${section.key}`} className="valdi-sidebar-group-avatar">
                  <ThreadGroupAvatar group={section.groupAvatar} />
                </div>
              ) : null,
              ...section.items.map((row) =>
                row.kind === "thread" && row.badgePlacement && threadBadge ? (
                  <div
                    key={row.key}
                    slot={`thread:${row.key}`}
                    className="valdi-sidebar-thread-badge"
                    data-placement={row.badgePlacement}
                  >
                    <ValdiThreadBadge row={row} contribution={threadBadge} store={badgeMenus} onOpen={closeValdiOverlays} />
                  </div>
                ) : null,
              ),
            ])}
          </LazyValdiWorkbenchSidebarMount>
        </Suspense>

        <ThreadActionModals owner={actionOwner} />
      </div>
    </SidebarEntityDndCoordinator>
  );
}

export default function SidebarValdiImpl(props: SidebarProps) {
  return (
    <SidebarCalendarDayProvider>
      <SidebarInner {...props} />
    </SidebarCalendarDayProvider>
  );
}

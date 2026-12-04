import type {
  ThreadBadgeContribution,
  ThreadListGroup,
  ThreadListGroupingContribution,
  ThreadListGroupingSnapshot,
  ThreadListLabel,
} from "@opencraft/extension-react";
import type { WorkbenchThread } from "@opencraft/workbench-runtime";
import type { SidebarThread } from "./components/sidebar";
import type { ThreadActionCapabilities } from "./components/thread-management";
import type { HostThreadCatalogState } from "./runtime/thread-catalog-query";
import {
  groupThreadsByNativeProject,
  groupThreadsByTaskFlow,
  sidebarActivityDateLabel,
  sidebarActivityIndicator,
  sidebarRecentHeadings,
  sidebarThreadMetadata,
  summarizeSidebarActivity,
  type SidebarActivitySummary,
} from "./sidebar-activity";
import { sidebarThreadIdentity, sidebarThreadTree, type SidebarThreadTreeNode } from "./sidebar-thread-tree";

export const SIDEBAR_PINNED_PAGE_SIZE = 6;
export const SIDEBAR_RECENT_PAGE_SIZE = 10;
export const SIDEBAR_PROJECT_PAGE_SIZE = 6;
export const SIDEBAR_VISIBLE_CHILD_LIMIT = 3;

export interface SidebarDraftRowInput {
  readonly key: string;
  readonly title: string;
  readonly serverId: string;
  readonly active: boolean;
  readonly onSelect: () => Promise<boolean>;
}

export interface SidebarPaginationLimits {
  readonly pinned: number;
  readonly recentInitial: number;
  readonly recentExtra: number;
  readonly scheduled: number;
  readonly mine: number;
  readonly projects: Readonly<Record<string, number>>;
}

export interface SidebarProjectedSubheadingItem {
  readonly kind: "subheading";
  readonly key: string;
  readonly subheadingKind: "running" | "date";
  readonly dateLabel?: string;
}

export interface SidebarProjectedDraftItem {
  readonly kind: "draft";
  readonly key: string;
  readonly domId: string;
  readonly draftKey: string;
  readonly conversationKey: string;
  readonly title: string;
  readonly active: boolean;
}

export interface SidebarProjectedThreadItem {
  readonly kind: "thread";
  readonly key: string;
  readonly domId: string;
  readonly conversationKey: string;
  readonly hostId: string;
  readonly threadId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly badgePlacement?: ThreadBadgeContribution["placement"];
  readonly tooltip: string;
  readonly depth: number;
  readonly status: WorkbenchThread["status"];
  readonly indicator: "goal" | "running" | "attention" | "unread" | "none";
  readonly unread: boolean;
  readonly goalActive: boolean;
  readonly pending: boolean;
  readonly active: boolean;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly offlinePreviewable: boolean;
  readonly pinned: boolean;
  readonly accessMode: "shared" | "private";
  readonly twoLine: boolean;
  readonly hasSchedule: boolean;
  readonly schedulePaused: boolean;
  readonly scheduleNeedsReview: boolean;
  readonly capabilities: ThreadActionCapabilities;
}

export interface SidebarProjectedChildOverflowItem {
  readonly kind: "child-overflow";
  readonly key: string;
  readonly parentIdentity: string;
  readonly hiddenCount: number;
  readonly expanded: boolean;
}

export interface SidebarProjectedPaginationItem {
  readonly kind: "pagination";
  readonly key: string;
  readonly sectionId: "pinned" | "recent" | "scheduled" | "mine" | "project" | "custom";
  readonly projectKey?: string;
  readonly total: number;
  readonly visibleCount: number;
  readonly pageSize: number;
  readonly initialCount: number;
  readonly canShowMore: boolean;
  readonly canShowLess: boolean;
}

export type SidebarProjectedItem =
  | SidebarProjectedSubheadingItem
  | SidebarProjectedDraftItem
  | SidebarProjectedThreadItem
  | SidebarProjectedChildOverflowItem
  | SidebarProjectedPaginationItem;

export interface SidebarProjectedSection {
  readonly key: string;
  readonly id: string;
  readonly kind: "attention" | "pinned" | "project" | "recent" | "scheduled" | "mine" | "custom";
  readonly customGroupId?: string;
  readonly groupAvatar?: Pick<ThreadListGroup, "avatarUrl" | "identity">;
  readonly label?: string;
  readonly flat: boolean;
  readonly collapsed: boolean;
  readonly summary: SidebarActivitySummary | null;
  readonly items: readonly SidebarProjectedItem[];
}

export interface SidebarNavigableTarget {
  readonly conversationKey: string;
  readonly kind: "draft" | "thread";
  readonly draftKey?: string;
  readonly hostId?: string;
  readonly threadId?: string;
}

export interface SidebarCatalogFeedbackItem {
  readonly key: string;
  readonly kind: "cached" | "error" | "discovery";
  readonly hostId?: string;
  readonly serverLabel?: string;
}

export interface WorkbenchSidebarProjectionInput {
  readonly threads: readonly SidebarThread[];
  readonly pendingDraftRows?: readonly SidebarDraftRowInput[];
  readonly activeHostId: string;
  readonly activeThreadId: string;
  readonly pendingHostId?: string | null;
  readonly pendingThreadId?: string | null;
  readonly query: string;
  readonly serverFilter: { readonly serverId: string; readonly label: string };
  readonly accessScope: "recent" | "private";
  readonly showScheduled: boolean;
  readonly scheduledCollapsedPreference: boolean;
  readonly openSectionKey?: string | null;
  readonly expandedSubtreeParents: ReadonlySet<string>;
  readonly limits: SidebarPaginationLimits;
  readonly nowMs: number;
  readonly locale?: string;
  readonly untitledLabel: string;
  readonly formatLabel?: (label: ThreadListLabel) => string;
  readonly pendingTitle?: (hostId: string, threadId: string) => string | null;
  readonly threadCapabilities?: (hostId: string, threadId?: string) => ThreadActionCapabilities;
  readonly hasThreadActions: boolean;
  readonly hasPinAction: boolean;
  readonly threadListGrouping?: ThreadListGroupingContribution | null;
  readonly groupingSnapshot: ThreadListGroupingSnapshot;
  readonly badgePlacement?: ThreadBadgeContribution["placement"];
  readonly threadCatalogs?: readonly HostThreadCatalogState[];
  readonly threadCatalogDiscovery?: "loading" | "error" | null;
}

export interface WorkbenchSidebarProjection {
  readonly selectionIdentity: string;
  readonly selectedConversationKey: string;
  readonly selectedScope: "recent" | "private" | null;
  readonly selectedInMine: boolean;
  readonly rawActiveDraftKey: string | undefined;
  readonly activeDraftKey: string | undefined;
  readonly initialSectionKey: string | null;
  readonly effectiveOpenSectionKey: string | null;
  readonly serverOptions: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly privateCount: number;
  readonly sharedMatchCount: number;
  readonly recentSummary: SidebarActivitySummary;
  readonly hasRecentSummary: boolean;
  readonly groupingNotice: string | null;
  readonly busyCatalog: boolean;
  readonly emptyState: "none" | "tasks" | "private";
  readonly catalogFeedbacks: readonly SidebarCatalogFeedbackItem[];
  readonly sections: readonly SidebarProjectedSection[];
  readonly orderedNavigableTargets: readonly SidebarNavigableTarget[];
  readonly matchingById: ReadonlyMap<string, SidebarThread>;
}

function sanitizeDomToken(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function isSidebarThreadUnread(
  thread: SidebarThread,
  grouping: ThreadListGroupingContribution | null | undefined,
): boolean {
  return (
    Boolean(thread.unread) &&
    (grouping?.isParticipant?.({
      hostId: thread.connectionHostId,
      threadId: thread.id,
      updatedAt: thread.updatedAt,
      pinned: thread.pinned,
      createdByViewer: thread.createdByViewer,
    }) ??
      true)
  );
}

/**
 * Pure headless projection for the unified Valdi Workbench Sidebar.
 * Owns filtering, task-flow deduplication, parent-child agent trees, date headings,
 * activity summaries, pagination, and O(1) keyboard traversal order.
 */
export function projectWorkbenchSidebarModel(input: WorkbenchSidebarProjectionInput): WorkbenchSidebarProjection {
  const {
    threads,
    pendingDraftRows = [],
    activeHostId,
    activeThreadId,
    pendingHostId = null,
    pendingThreadId = null,
    query,
    serverFilter,
    accessScope,
    showScheduled,
    scheduledCollapsedPreference,
    openSectionKey,
    expandedSubtreeParents,
    limits,
    nowMs,
    locale,
    untitledLabel,
    formatLabel = (v) => (typeof v === "string" ? v : v.defaultMessage),
    pendingTitle,
    threadCapabilities,
    hasThreadActions,
    hasPinAction,
    threadListGrouping = null,
    groupingSnapshot,
    threadCatalogs = [],
    threadCatalogDiscovery = null,
  } = input;

  const serverNames = new Map<string, string>();
  for (const thread of threads) {
    serverNames.set(thread.serverOrigin.serverId, thread.serverOrigin.label);
  }
  if (serverFilter.serverId && !serverNames.has(serverFilter.serverId)) {
    serverNames.set(serverFilter.serverId, serverFilter.label);
  }
  const serverOptions = [...serverNames.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([id, label]) => ({ id, label }));

  const isCachedNavigationAnchor = (thread: SidebarThread) =>
    thread.interactionAvailable === false &&
    ((thread.connectionHostId === activeHostId && thread.id === activeThreadId) ||
      (thread.connectionHostId === pendingHostId && thread.id === pendingThreadId));
  const references = threads
    .filter((thread) => thread.visibility !== "hidden")
    .map((thread) => ({
      hostId: thread.connectionHostId,
      threadId: thread.id,
      updatedAt: thread.updatedAt,
      pinned: thread.pinned,
      createdByViewer: thread.createdByViewer,
      ...(thread.interactionAvailable === false ? { creatorMetadataAvailable: false } : {}),
    }));

  const allowedReferences = threadListGrouping?.filterThreads?.(references) ?? references;
  const allowedSet = new Set(allowedReferences.map((ref) => JSON.stringify([ref.hostId, ref.threadId])));
  const needle = query.trim().toLocaleLowerCase();

  const matchingDraftRows = pendingDraftRows.filter(
    (row) =>
      (!serverFilter.serverId || row.serverId === serverFilter.serverId) &&
      (!needle || row.title.toLocaleLowerCase().includes(needle)),
  );
  const rawActiveDraftKey = pendingDraftRows.find((row) => row.active)?.key;
  const activeDraftKey = matchingDraftRows.find((row) => row.active)?.key;

  const matching = threads.filter(
    (thread) =>
      thread.visibility !== "hidden" &&
      (thread.accessMode === "private" || isCachedNavigationAnchor(thread) || allowedSet.has(sidebarThreadIdentity(thread))) &&
      (!serverFilter.serverId || thread.serverOrigin.serverId === serverFilter.serverId) &&
      (!needle || thread.title.toLocaleLowerCase().includes(needle)),
  );
  const matchingById = new Map(matching.map((thread) => [sidebarThreadIdentity(thread), thread]));

  const sharedMatching = matching.filter((thread) => thread.accessMode !== "private");
  const sharedTree = sidebarThreadTree(sharedMatching);
  const mineTree = sidebarThreadTree(matching.filter((thread) => thread.accessMode === "private"));
  const nodes = new Map([...sharedTree.nodes, ...mineTree.nodes]);
  const rootByIdentity = new Map([...sharedTree.rootByIdentity, ...mineTree.rootByIdentity]);

  const roots = sharedTree.roots.map((node) => node.thread);
  const rootIds = new Set(roots.map(sidebarThreadIdentity));
  const matchingReferences = references.filter((ref) => rootIds.has(JSON.stringify([ref.hostId, ref.threadId])));

  const taskFlow = {
    ...groupThreadsByTaskFlow(roots),
    scheduled: showScheduled
      ? sharedMatching
          .filter((thread) => thread.schedule && thread.schedule.status !== "deleted")
          .sort((a, b) => b.updatedAt - a.updatedAt)
      : [],
    mine: mineTree.roots.map((node) => node.thread),
  };

  const selectionIdentity =
    pendingHostId !== null && pendingThreadId !== null
      ? sidebarThreadIdentity({ connectionHostId: pendingHostId, id: pendingThreadId })
      : sidebarThreadIdentity({ connectionHostId: activeHostId, id: activeThreadId });

  const selectedConversationKey = activeDraftKey !== undefined ? `draft:${activeDraftKey}` : selectionIdentity;

  const groupedSections =
    groupingSnapshot.mode && threadListGrouping ? threadListGrouping.project(matchingReferences) : null;
  const nativeProjects = groupThreadsByNativeProject(taskFlow.recent);
  const recentWithoutProjects = taskFlow.recent.filter((thread) => !thread.nativeProject);

  const flowKey = (key: string) => `flow:${key}`;
  const groupKey = (key: string) => `group:${key}`;
  const selectedRoot = rootByIdentity.get(selectionIdentity) ?? selectionIdentity;
  const containsSelected = (rows: readonly SidebarThread[]) =>
    rows.some((thread) => sidebarThreadIdentity(thread) === selectedRoot);

  const selectedInMine = containsSelected(taskFlow.mine);
  const selectedThread = threads.find(
    (thread) => thread.visibility !== "hidden" && sidebarThreadIdentity(thread) === selectionIdentity,
  );
  const pageWithCachedSelection = (rows: readonly SidebarThread[], limit?: number): readonly SidebarThread[] => {
    if (limit === undefined) return rows;
    const page = rows.slice(0, limit);
    // Keep the selected cached conversation's root in the display window,
    // including when the selected conversation is a nested child.
    if (limit < 1 || !selectedThread || !isCachedNavigationAnchor(selectedThread)) return page;
    const root = rows.find((thread) => sidebarThreadIdentity(thread) === selectedRoot);
    return root && !page.includes(root) ? [...page.slice(0, limit - 1), root] : page;
  };
  const selectedScope: "private" | "recent" | null = selectedThread
    ? selectedThread.accessMode === "private"
      ? "private"
      : "recent"
    : null;

  const sharedMatchCount = sharedMatching.length + matchingDraftRows.length;
  const hasSharedSiblings =
    Boolean(groupedSections) ||
    taskFlow.scheduled.length > 0 ||
    taskFlow.attention.length > 0 ||
    taskFlow.pinned.length > 0 ||
    nativeProjects.length > 0;
  const flatRecent = !hasSharedSiblings;

  let initialSectionKey: string | null;
  if (activeDraftKey !== undefined) {
    initialSectionKey = flowKey("recent");
  } else if (
    !scheduledCollapsedPreference &&
    taskFlow.scheduled.some((thread) => sidebarThreadIdentity(thread) === selectionIdentity)
  ) {
    initialSectionKey = flowKey("scheduled");
  } else if (groupedSections) {
    const group =
      groupedSections.find(
        (g) => !g.collapsed && g.threads.some((ref) => JSON.stringify([ref.hostId, ref.threadId]) === selectedRoot),
      ) ?? groupedSections.find((g) => !g.collapsed);
    initialSectionKey = group ? groupKey(group.id) : null;
  } else {
    const selectedFlow = (["attention", "pinned"] as const).find((key) => containsSelected(taskFlow[key]));
    const selectedProject = nativeProjects.find((group) => containsSelected(group.threads));
    const fallback = recentWithoutProjects.length
      ? "recent"
      : nativeProjects[0]
        ? `native-project:${nativeProjects[0].key}`
        : taskFlow.pinned.length
          ? "pinned"
          : taskFlow.attention.length
            ? "attention"
            : "recent";
    initialSectionKey = flowKey(selectedFlow ?? (selectedProject ? `native-project:${selectedProject.key}` : fallback));
  }

  const effectiveOpenSectionKey = openSectionKey === undefined ? initialSectionKey : openSectionKey;
  const isFlowCollapsed = (key: string) => flowKey(key) !== effectiveOpenSectionKey;

  const selectedPath = new Set<string>();
  {
    let cur = selectionIdentity;
    while (!selectedPath.has(cur)) {
      const node = nodes.get(cur);
      if (!node) break;
      selectedPath.add(cur);
      if (!node.thread.parentThreadId) break;
      cur = sidebarThreadIdentity({
        connectionHostId: node.thread.connectionHostId,
        id: node.thread.parentThreadId,
      });
    }
  }

  const recentLimit = limits.recentInitial + limits.recentExtra;
  const recentSummary = summarizeSidebarActivity(
    recentWithoutProjects.flatMap((thread) => {
      const node = nodes.get(sidebarThreadIdentity(thread));
      return node ? [node] : [];
    }),
    (thread) => isSidebarThreadUnread(thread, threadListGrouping),
  );
  const hasRecentSummary = recentSummary.unread + recentSummary.attention + recentSummary.running > 0;

  const applicableCatalogs = threadCatalogs.filter(
    (catalog) =>
      !serverFilter.serverId ||
      catalog.hostId === serverFilter.serverId ||
      threads.some(
        (thread) =>
          thread.connectionHostId === catalog.hostId && thread.serverOrigin.serverId === serverFilter.serverId,
      ),
  );
  const busyCatalog =
    threadCatalogDiscovery === "loading" || applicableCatalogs.some((catalog) => catalog.phase === "loading");
  const catalogErrors = applicableCatalogs.filter(
    (catalog) => catalog.phase === "error" || (catalog.phase === "ready" && catalog.cachedAt !== undefined),
  );
  const catalogFeedbacks: SidebarCatalogFeedbackItem[] = [
    ...catalogErrors.map((catalog): SidebarCatalogFeedbackItem => ({
      key: `catalog:${catalog.hostId}`,
      kind: catalog.cachedAt !== undefined ? "cached" : "error",
      hostId: catalog.hostId,
      serverLabel: catalog.label,
    })),
    ...(threadCatalogDiscovery === "error" ? [{ key: "catalog:discovery", kind: "discovery" as const }] : []),
  ];

  const orderedNavigableTargets: SidebarNavigableTarget[] = [];
  const seenNavigable = new Set<string>();
  const recordNavigable = (target: SidebarNavigableTarget, disabled = false) => {
    if (disabled || seenNavigable.has(target.conversationKey)) return;
    seenNavigable.add(target.conversationKey);
    orderedNavigableTargets.push(target);
  };

  const badgePlacement = groupingSnapshot.mode && groupingSnapshot.hideRowBadge ? undefined : input.badgePlacement;

  const buildThreadItem = (
    thread: SidebarThread,
    sectionPrefix: string,
    depth: number,
    attention: boolean,
    projectGrouped: boolean,
    includeSchedule: boolean,
    recordOrder: boolean,
  ): SidebarProjectedThreadItem => {
    const convKey = sidebarThreadIdentity(thread);
    const pending = pendingHostId === thread.connectionHostId && pendingThreadId === thread.id;
    const active = activeHostId === thread.connectionHostId && activeThreadId === thread.id;
    const selected = pendingHostId !== null && pendingThreadId !== null ? pending : active;
    const resolvedTitle = pendingTitle?.(thread.connectionHostId, thread.id) ?? thread.title;
    const title = resolvedTitle || untitledLabel;
    const interactionUnavailable = thread.interactionAvailable === false;
    const offlinePreviewable = interactionUnavailable && Boolean(thread.offlinePreviewable);
    const disabled = interactionUnavailable && !offlinePreviewable;
    const rawCapabilities = threadCapabilities?.(thread.connectionHostId, thread.id) ?? {
      rename: hasThreadActions,
      archive: hasThreadActions,
      fork: hasThreadActions,
      delete: hasThreadActions,
      pin: hasPinAction,
    };
    const capabilities: ThreadActionCapabilities = offlinePreviewable
      ? {
          ...rawCapabilities,
          rename: false,
          archive: false,
          fork: false,
          delete: false,
          pin: false,
        }
      : rawCapabilities;
    const unread = isSidebarThreadUnread(thread, threadListGrouping);
    const metadata = sidebarThreadMetadata(thread);
    const subtitle = projectGrouped ? "" : metadata;
    const indicator = pending
      ? "running"
      : sidebarActivityIndicator({ status: thread.status, unread, goalActive: thread.goalActive });
    const schedule = includeSchedule ? thread.schedule : undefined;
    const domId = sanitizeDomToken(`${sectionPrefix}_${thread.connectionHostId}_${thread.id}`);

    if (recordOrder) {
      recordNavigable(
        {
          conversationKey: convKey,
          kind: "thread",
          hostId: thread.connectionHostId,
          threadId: thread.id,
        },
        disabled,
      );
    }

    return {
      kind: "thread",
      key: `${sectionPrefix}:${convKey}`,
      domId,
      conversationKey: convKey,
      hostId: thread.connectionHostId,
      threadId: thread.id,
      title,
      subtitle,
      badgePlacement: interactionUnavailable ? undefined : badgePlacement,
      tooltip: [title, metadata, thread.connectionHostLabel].filter(Boolean).join(" · "),
      depth,
      status: thread.status,
      indicator,
      unread,
      goalActive: Boolean(thread.goalActive),
      pending,
      active,
      selected,
      disabled,
      offlinePreviewable,
      pinned: Boolean(thread.pinned),
      accessMode: thread.accessMode === "private" ? "private" : "shared",
      twoLine: attention,
      hasSchedule: Boolean(schedule && schedule.status !== "deleted"),
      schedulePaused: schedule?.status === "paused",
      scheduleNeedsReview: Boolean(schedule?.needsReview),
      capabilities,
    };
  };

  const appendTreeNodes = (
    out: SidebarProjectedItem[],
    node: SidebarThreadTreeNode<SidebarThread>,
    sectionPrefix: string,
    depth: number,
    attention: boolean,
    projectGrouped: boolean,
    recordOrder: boolean,
  ): void => {
    out.push(buildThreadItem(node.thread, sectionPrefix, depth, attention, projectGrouped, showScheduled, recordOrder));
    if (node.children.length === 0) return;

    const parentKey = sidebarThreadIdentity(node.thread);
    const visibleChildren = node.children.slice(0, SIDEBAR_VISIBLE_CHILD_LIMIT);
    const earlierChildren = node.children.slice(SIDEBAR_VISIBLE_CHILD_LIMIT);
    const autoExpand = earlierChildren.some((child) => selectedPath.has(sidebarThreadIdentity(child.thread)));
    const expanded = Boolean(needle) || expandedSubtreeParents.has(parentKey) || autoExpand;

    if (needle || earlierChildren.length === 0) {
      for (const child of needle ? node.children : visibleChildren) {
        appendTreeNodes(
          out,
          child,
          sectionPrefix,
          depth + 1,
          attention,
          projectGrouped && child.thread.nativeProject?.id === node.thread.nativeProject?.id,
          recordOrder,
        );
      }
      return;
    }

    for (const child of visibleChildren) {
      appendTreeNodes(
        out,
        child,
        sectionPrefix,
        depth + 1,
        attention,
        projectGrouped && child.thread.nativeProject?.id === node.thread.nativeProject?.id,
        recordOrder,
      );
    }

    out.push({
      kind: "child-overflow",
      key: `${sectionPrefix}:overflow:${parentKey}`,
      parentIdentity: parentKey,
      hiddenCount: earlierChildren.length,
      expanded,
    });

    if (expanded) {
      for (const child of earlierChildren) {
        appendTreeNodes(
          out,
          child,
          sectionPrefix,
          depth + 1,
          attention,
          projectGrouped && child.thread.nativeProject?.id === node.thread.nativeProject?.id,
          recordOrder,
        );
      }
    }
  };

  const buildFlowItems = (
    sectionPrefix: string,
    flowId: "attention" | "pinned" | "recent" | "scheduled" | "mine" | "project",
    rows: readonly SidebarThread[],
    collapsed: boolean,
    limit?: number,
    initialCount?: number,
    pageSize?: number,
    projectKey?: string,
  ): readonly SidebarProjectedItem[] => {
    if (collapsed) return [];
    const out: SidebarProjectedItem[] = [];
    const draftRows = flowId === "recent" ? matchingDraftRows : [];
    const visibleRows = pageWithCachedSelection(rows, limit);
    const headings = flowId === "recent" ? sidebarRecentHeadings(visibleRows) : null;

    if (draftRows.length > 0) {
      out.push({
        kind: "subheading",
        key: `${sectionPrefix}:subheading:draft-running`,
        subheadingKind: "running",
      });
      for (const draft of draftRows) {
        const convKey = `draft:${draft.key}`;
        recordNavigable({
          conversationKey: convKey,
          kind: "draft",
          draftKey: draft.key,
        });
        out.push({
          kind: "draft",
          key: `${sectionPrefix}:${convKey}`,
          domId: sanitizeDomToken(`${sectionPrefix}_draft_${draft.key}`),
          draftKey: draft.key,
          conversationKey: convKey,
          title: draft.title || untitledLabel,
          active: draft.active,
        });
      }
    }

    for (const thread of visibleRows) {
      const heading = headings?.get(thread);
      if (heading === "running" && draftRows.length === 0) {
        out.push({
          kind: "subheading",
          key: `${sectionPrefix}:subheading:running`,
          subheadingKind: "running",
        });
      } else if (heading === "date") {
        const label = sidebarActivityDateLabel(thread.updatedAt * 1_000, nowMs, locale);
        out.push({
          kind: "subheading",
          key: `${sectionPrefix}:subheading:date:${label}:${sidebarThreadIdentity(thread)}`,
          subheadingKind: "date",
          dateLabel: label,
        });
      }

      if (flowId === "scheduled") {
        out.push(buildThreadItem(thread, sectionPrefix, 0, false, false, true, true));
      } else {
        const node = nodes.get(sidebarThreadIdentity(thread));
        if (node) {
          appendTreeNodes(out, node, sectionPrefix, 0, flowId === "attention", flowId === "project", true);
        }
      }
    }

    if (limit !== undefined && pageSize !== undefined) {
      const baseInitial = initialCount ?? pageSize;
      if (rows.length > baseInitial) {
        out.push({
          kind: "pagination",
          key: `${sectionPrefix}:pagination`,
          sectionId: flowId === "attention" ? "recent" : flowId,
          projectKey,
          total: rows.length,
          visibleCount: Math.min(limit, rows.length),
          pageSize,
          initialCount: baseInitial,
          canShowMore: limit < rows.length,
          canShowLess: limit > baseInitial,
        });
      }
    }

    return out;
  };

  const sections: SidebarProjectedSection[] = [];

  if (accessScope === "private") {
    sections.push({
      key: flowKey("mine"),
      id: "mine",
      kind: "mine",
      flat: true,
      collapsed: false,
      summary: null,
      items: buildFlowItems(
        "mine",
        "mine",
        taskFlow.mine,
        false,
        limits.mine,
        SIDEBAR_RECENT_PAGE_SIZE,
        SIDEBAR_RECENT_PAGE_SIZE,
      ),
    });
  } else {
    if (taskFlow.scheduled.length > 0) {
      const collapsed = isFlowCollapsed("scheduled");
      sections.push({
        key: flowKey("scheduled"),
        id: "scheduled",
        kind: "scheduled",
        flat: false,
        collapsed,
        summary: null,
        items: buildFlowItems(
          "scheduled",
          "scheduled",
          taskFlow.scheduled,
          collapsed,
          limits.scheduled,
          SIDEBAR_PINNED_PAGE_SIZE,
          SIDEBAR_PINNED_PAGE_SIZE,
        ),
      });
    }

    if (groupedSections) {
      for (const group of groupedSections) {
        const gKey = groupKey(group.id);
        const collapsed = gKey !== effectiveOpenSectionKey;
        const groupThreads = group.threads.flatMap((ref) => {
          const thread = matchingById.get(JSON.stringify([ref.hostId, ref.threadId]));
          return thread ? [thread] : [];
        });
        const items: SidebarProjectedItem[] = [];
        const limit = limits.projects[gKey] ?? SIDEBAR_RECENT_PAGE_SIZE;
        if (!collapsed) {
          for (const thread of pageWithCachedSelection(groupThreads, limit)) {
            const node = nodes.get(sidebarThreadIdentity(thread));
            if (node) appendTreeNodes(items, node, `custom_${group.id}`, 0, false, false, true);
          }
        }
        if (!collapsed && groupThreads.length > SIDEBAR_RECENT_PAGE_SIZE) {
          items.push({ kind: "pagination", key: `${gKey}:pagination`, sectionId: "custom", projectKey: gKey,
            total: groupThreads.length, visibleCount: Math.min(limit, groupThreads.length), pageSize: SIDEBAR_RECENT_PAGE_SIZE,
            initialCount: SIDEBAR_RECENT_PAGE_SIZE, canShowMore: limit < groupThreads.length, canShowLess: limit > SIDEBAR_RECENT_PAGE_SIZE });
        }
        sections.push({
          key: gKey,
          id: group.id,
          kind: "custom",
          customGroupId: group.id,
          groupAvatar: { avatarUrl: group.avatarUrl, identity: group.identity },
          label: formatLabel(group.label),
          flat: false,
          collapsed,
          summary: summarizeSidebarActivity(
            groupThreads.flatMap((t) => {
              const n = nodes.get(sidebarThreadIdentity(t));
              return n ? [n] : [];
            }),
            (t) => isSidebarThreadUnread(t, threadListGrouping),
          ),
          items,
        });
      }
    } else {
      if (taskFlow.attention.length > 0) {
        const collapsed = isFlowCollapsed("attention");
        sections.push({
          key: flowKey("attention"),
          id: "attention",
          kind: "attention",
          flat: false,
          collapsed,
          summary: summarizeSidebarActivity(
            taskFlow.attention.flatMap((t) => {
              const n = nodes.get(sidebarThreadIdentity(t));
              return n ? [n] : [];
            }),
            (t) => isSidebarThreadUnread(t, threadListGrouping),
          ),
          items: buildFlowItems("attention", "attention", taskFlow.attention, collapsed),
        });
      }

      if (taskFlow.pinned.length > 0) {
        const collapsed = isFlowCollapsed("pinned");
        sections.push({
          key: flowKey("pinned"),
          id: "pinned",
          kind: "pinned",
          flat: false,
          collapsed,
          summary: summarizeSidebarActivity(
            taskFlow.pinned.flatMap((t) => {
              const n = nodes.get(sidebarThreadIdentity(t));
              return n ? [n] : [];
            }),
            (t) => isSidebarThreadUnread(t, threadListGrouping),
          ),
          items: buildFlowItems(
            "pinned",
            "pinned",
            taskFlow.pinned,
            collapsed,
            limits.pinned,
            SIDEBAR_PINNED_PAGE_SIZE,
            SIDEBAR_PINNED_PAGE_SIZE,
          ),
        });
      }

      for (const project of nativeProjects) {
        const sectionId = `native-project:${project.key}`;
        const collapsed = isFlowCollapsed(sectionId);
        const projectLimit = limits.projects[project.key] ?? SIDEBAR_PROJECT_PAGE_SIZE;
        sections.push({
          key: flowKey(sectionId),
          id: sectionId,
          kind: "project",
          label: project.label,
          flat: false,
          collapsed,
          summary: summarizeSidebarActivity(
            project.threads.flatMap((t) => {
              const n = nodes.get(sidebarThreadIdentity(t));
              return n ? [n] : [];
            }),
            (t) => isSidebarThreadUnread(t, threadListGrouping),
          ),
          items: buildFlowItems(
            `project_${project.key}`,
            "project",
            project.threads,
            collapsed,
            projectLimit,
            SIDEBAR_PROJECT_PAGE_SIZE,
            SIDEBAR_PROJECT_PAGE_SIZE,
            project.key,
          ),
        });
      }
    }

    if (
      (!groupedSections || matchingDraftRows.length > 0) &&
      (recentWithoutProjects.length > 0 || matchingDraftRows.length > 0)
    ) {
      const collapsed = flatRecent ? false : isFlowCollapsed("recent");
      sections.push({
        key: flowKey("recent"),
        id: "recent",
        kind: "recent",
        flat: flatRecent,
        collapsed,
        summary: recentSummary,
        items: buildFlowItems(
          "recent",
          "recent",
          groupedSections ? [] : recentWithoutProjects,
          collapsed,
          recentLimit,
          limits.recentInitial,
          SIDEBAR_RECENT_PAGE_SIZE,
        ),
      });
    }
  }

  const emptyState: "none" | "tasks" | "private" =
    accessScope === "private"
      ? taskFlow.mine.length === 0
        ? "private"
        : "none"
      : sharedMatchCount === 0 && !busyCatalog && catalogFeedbacks.length === 0
        ? "tasks"
        : "none";

  return {
    selectionIdentity,
    selectedConversationKey,
    selectedScope,
    selectedInMine,
    rawActiveDraftKey,
    activeDraftKey,
    initialSectionKey,
    effectiveOpenSectionKey,
    serverOptions,
    privateCount: taskFlow.mine.length,
    sharedMatchCount,
    recentSummary,
    hasRecentSummary,
    groupingNotice: groupingSnapshot.notice ? formatLabel(groupingSnapshot.notice) : null,
    busyCatalog,
    emptyState,
    catalogFeedbacks,
    sections,
    orderedNavigableTargets,
    matchingById,
  };
}

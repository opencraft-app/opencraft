import assert from "node:assert/strict";
import test from "node:test";
import { legacyDirectServerProjectionFromHost } from "@opencraft/workbench-runtime";
import type { SidebarThread } from "../../apps/workbench-web/src/components/sidebar";
import {
  projectWorkbenchSidebarModel,
  SIDEBAR_PINNED_PAGE_SIZE,
  SIDEBAR_RECENT_PAGE_SIZE,
  type SidebarPaginationLimits,
} from "../../apps/workbench-web/src/sidebar-workbench-model";

const defaultLimits: SidebarPaginationLimits = {
  pinned: SIDEBAR_PINNED_PAGE_SIZE,
  recentInitial: SIDEBAR_RECENT_PAGE_SIZE,
  recentExtra: 0,
  scheduled: SIDEBAR_PINNED_PAGE_SIZE,
  mine: SIDEBAR_RECENT_PAGE_SIZE,
  projects: {},
};

function makeThread(overrides: Partial<SidebarThread> & { id: string; title: string }): SidebarThread {
  const hostId = overrides.connectionHostId ?? "local";
  return {
    project: "",
    status: "ready",
    updatedAt: 1_763_400_000,
    connectionHostId: hostId,
    connectionHostLabel: "Local",
    ...legacyDirectServerProjectionFromHost({ hostId, hostKind: "local", label: "Local" }),
    ...overrides,
  };
}

test("projectWorkbenchSidebarModel deduplicates attention, pinned, project, and recent sections with date headings", () => {
  const nowMs = new Date("2026-11-18T10:00:00Z").getTime();
  const todaySec = Math.floor(new Date("2026-11-18T08:00:00Z").getTime() / 1000);
  const yesterdaySec = Math.floor(new Date("2026-11-17T08:00:00Z").getTime() / 1000);

  const threads: SidebarThread[] = [
    makeThread({ id: "t-attn", title: "Needs approval", status: "review", updatedAt: todaySec }),
    makeThread({ id: "t-pin", title: "Pinned architecture", pinned: true, unread: true, updatedAt: yesterdaySec }),
    makeThread({
      id: "t-proj",
      title: "Project task",
      updatedAt: todaySec - 60,
      nativeProject: { id: "p1", name: "opencraft", position: 0, source: "codex" },
    }),
    makeThread({ id: "t-run", title: "Running build", status: "running", updatedAt: yesterdaySec }),
    makeThread({ id: "t-today", title: "Today chat", updatedAt: todaySec - 120 }),
    makeThread({ id: "t-yday", title: "Yesterday chat", updatedAt: yesterdaySec - 120 }),
    makeThread({ id: "t-priv", title: "Private note", accessMode: "private", updatedAt: todaySec }),
  ];

  const model = projectWorkbenchSidebarModel({
    threads,
    activeHostId: "local",
    activeThreadId: "t-today",
    query: "",
    serverFilter: { serverId: "", label: "" },
    accessScope: "recent",
    showScheduled: true,
    scheduledCollapsedPreference: true,
    expandedSubtreeParents: new Set(),
    limits: defaultLimits,
    nowMs,
    locale: "en-US",
    untitledLabel: "Untitled",
    hasThreadActions: true,
    hasPinAction: true,
    groupingSnapshot: { revision: 0, mode: null, modes: [], hideRowBadge: false, notice: null },
  });

  assert.equal(model.privateCount, 1);
  assert.equal(model.initialSectionKey, "flow:recent");
  assert.deepEqual(
    model.sections.map((s) => s.kind),
    ["attention", "pinned", "project", "recent"],
  );

  const recentSection = model.sections.find((s) => s.kind === "recent")!;
  assert.equal(recentSection.collapsed, false);
  const subheadings = recentSection.items.filter((item) => item.kind === "subheading");
  assert.equal(subheadings[0]?.subheadingKind, "running");
  assert.equal(subheadings[1]?.subheadingKind, "date");
  assert.equal(subheadings[2]?.subheadingKind, "date");

  // Only expanded section rows enter orderedNavigableTargets for Cmd+[ / Cmd+]
  assert.deepEqual(
    model.orderedNavigableTargets.map((t) => t.threadId),
    ["t-run", "t-today", "t-yday"],
  );
});

test("projectWorkbenchSidebarModel folds >3 sub-agents by default and auto-expands when a deeper child is selected", () => {
  const baseSec = 1_763_400_000;
  const threads: SidebarThread[] = [
    makeThread({ id: "parent", title: "Main orchestrator", updatedAt: baseSec + 10 }),
    makeThread({ id: "c1", title: "Child 1", parentThreadId: "parent", updatedAt: baseSec + 5 }),
    makeThread({ id: "c2", title: "Child 2", parentThreadId: "parent", updatedAt: baseSec + 4 }),
    makeThread({ id: "c3", title: "Child 3", parentThreadId: "parent", updatedAt: baseSec + 3 }),
    makeThread({ id: "c4", title: "Child 4", parentThreadId: "parent", updatedAt: baseSec + 2 }),
    makeThread({ id: "c5", title: "Child 5", parentThreadId: "parent", updatedAt: baseSec + 1 }),
  ];

  const folded = projectWorkbenchSidebarModel({
    threads,
    activeHostId: "local",
    activeThreadId: "parent",
    query: "",
    serverFilter: { serverId: "", label: "" },
    accessScope: "recent",
    showScheduled: false,
    scheduledCollapsedPreference: true,
    expandedSubtreeParents: new Set(),
    limits: defaultLimits,
    nowMs: baseSec * 1000,
    locale: "en-US",
    untitledLabel: "Untitled",
    hasThreadActions: true,
    hasPinAction: false,
    groupingSnapshot: { revision: 0, mode: null, modes: [], hideRowBadge: false, notice: null },
  });

  const foldedItems = folded.sections[0]!.items;
  const overflow = foldedItems.find((i) => i.kind === "child-overflow");
  assert.ok(overflow && overflow.kind === "child-overflow");
  assert.equal(overflow.hiddenCount, 2);
  assert.equal(overflow.expanded, false);
  assert.deepEqual(
    folded.orderedNavigableTargets.map((t) => t.threadId),
    ["parent", "c1", "c2", "c3"],
  );

  // Selecting c5 automatically reveals the earlier sub-agents
  const autoExpanded = projectWorkbenchSidebarModel({
    threads,
    activeHostId: "local",
    activeThreadId: "c5",
    query: "",
    serverFilter: { serverId: "", label: "" },
    accessScope: "recent",
    showScheduled: false,
    scheduledCollapsedPreference: true,
    expandedSubtreeParents: new Set(),
    limits: defaultLimits,
    nowMs: baseSec * 1000,
    locale: "en-US",
    untitledLabel: "Untitled",
    hasThreadActions: true,
    hasPinAction: false,
    groupingSnapshot: { revision: 0, mode: null, modes: [], hideRowBadge: false, notice: null },
  });

  assert.deepEqual(
    autoExpanded.orderedNavigableTargets.map((t) => t.threadId),
    ["parent", "c1", "c2", "c3", "c4", "c5"],
  );
});

test("the sidebar projects badge placement and group avatars from plugin contributions", () => {
  const avatar = { avatarUrl: "https://example.test/photo.png", identity: { kind: "fixture", name: "Ada" } };
  const snapshot = {
    revision: 1,
    mode: null,
    modes: [{ id: "author", label: "Author" }],
    hideRowBadge: true,
    notice: null,
  };
  const input = {
    threads: [makeThread({ id: "t-a", title: "Conversation A" })],
    activeHostId: "local",
    activeThreadId: "t-a",
    showScheduled: false,
    scheduledCollapsedPreference: true,
    hasThreadActions: false,
    hasPinAction: false,
    query: "",
    serverFilter: { serverId: "", label: "" },
    accessScope: "recent" as const,
    expandedSubtreeParents: new Set<string>(),
    limits: defaultLimits,
    nowMs: 1_763_400_000_000,
    untitledLabel: "Untitled",
    threadListGrouping: {
      id: "authors",
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      watch: () => () => {},
      project: (threads: readonly import("@opencraft/extension-react").ThreadListReference[]) => [
        { id: "ada", label: "Ada", ...avatar, collapsed: false, threads },
      ],
      setMode: () => {},
      toggleGroup: () => {},
    },
  };
  const rowPlacement = (model: ReturnType<typeof projectWorkbenchSidebarModel>) =>
    model.sections[0]?.items.find((row) => row.kind === "thread")?.badgePlacement;

  for (const placement of ["leading", "trailing", "metadata", "title"] as const) {
    assert.equal(rowPlacement(projectWorkbenchSidebarModel({
      ...input, badgePlacement: placement, groupingSnapshot: snapshot,
    })), placement, "hideRowBadge applies only while a grouping mode is active");
  }
  const grouped = projectWorkbenchSidebarModel({
    ...input, badgePlacement: "leading", groupingSnapshot: { ...snapshot, mode: "author" },
  });
  assert.equal(rowPlacement(grouped), undefined);
  assert.deepEqual(grouped.sections[0]?.groupAvatar, avatar);
  const large = {
    ...input,
    threads: Array.from({ length: 500 }, (_, index) => makeThread({ id: `large-${index}`, title: `Task ${index}` })),
    activeThreadId: "",
    groupingSnapshot: { ...snapshot, mode: "author" },
  };
  const first = projectWorkbenchSidebarModel(large).sections[0]!;
  assert.equal(first.items.filter(row => row.kind === "thread").length, 10);
  assert.equal(first.items.find(row => row.kind === "pagination")?.canShowMore, true);
  const next = projectWorkbenchSidebarModel({ ...large, limits: { ...defaultLimits, projects: { "group:ada": 20 } } }).sections[0]!;
  assert.equal(next.items.filter(row => row.kind === "thread").length, 20);
  assert.equal(next.items.find(row => row.kind === "pagination")?.canShowLess, true);
  assert.equal(rowPlacement(projectWorkbenchSidebarModel({
    ...input, badgePlacement: "trailing", groupingSnapshot: { ...snapshot, mode: "author", hideRowBadge: false },
  })), "trailing");
  assert.equal(rowPlacement(projectWorkbenchSidebarModel({
    ...input, groupingSnapshot: { ...snapshot, hideRowBadge: false },
  })), undefined);
});

import assert from "node:assert/strict";
import test from "node:test";
import { legacyDirectServerProjectionFromHost } from "@opencraft/workbench-runtime";
import type { SidebarThread } from "../../apps/workbench-web/src/components/sidebar";
import {
  createSidebarRowLookups,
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

test("projectWorkbenchSidebarModel reuses host row answers until the lookup function changes", () => {
  const threads = Array.from({ length: 12 }, (_, i) =>
    makeThread({ id: `t${i}`, title: `Conversation ${i}`, updatedAt: 1_763_400_000 - i }),
  );
  const titleCalls: string[] = [];
  const capabilityCalls: string[] = [];
  const pendingTitle = (_host: string, id: string) => (titleCalls.push(id), id === "t0" ? "Renamed in flight" : null);
  const threadCapabilities = (_host: string, id?: string) => (
    capabilityCalls.push(id ?? ""),
    { rename: true, archive: true, fork: true, delete: true, pin: true }
  );
  const rowLookups = createSidebarRowLookups();
  const project = (query: string, lookups: typeof pendingTitle = pendingTitle) =>
    projectWorkbenchSidebarModel({
      threads,
      activeHostId: "local",
      activeThreadId: "t1",
      query,
      serverFilter: { serverId: "", label: "" },
      accessScope: "recent",
      showScheduled: false,
      scheduledCollapsedPreference: true,
      expandedSubtreeParents: new Set(),
      limits: defaultLimits,
      nowMs: 1_763_400_000_000,
      untitledLabel: "Untitled",
      pendingTitle: lookups,
      threadCapabilities,
      rowLookups,
      hasThreadActions: true,
      hasPinAction: true,
      groupingSnapshot: { revision: 0, mode: null, modes: [], hideRowBadge: false, notice: null },
    });
  const titles = (model: ReturnType<typeof project>) =>
    model.sections.flatMap((section) => section.items.flatMap((item) => (item.kind === "thread" ? [item.title] : [])));

  assert.equal(titles(project(""))[0], "Renamed in flight");
  const firstTitleCalls = titleCalls.length;
  const firstCapabilityCalls = capabilityCalls.length;
  assert.ok(firstTitleCalls > 0 && firstCapabilityCalls > 0);

  // Searching narrows and re-projects rows; only rows never shown before
  // (t10 and t11 were beyond the first page) are asked about.
  assert.deepEqual(titles(project("conversation 1")), ["Conversation 1", "Conversation 10", "Conversation 11"]);
  assert.deepEqual(titleCalls.slice(firstTitleCalls), ["t10", "t11"]);
  assert.deepEqual(capabilityCalls.slice(firstCapabilityCalls), ["t10", "t11"]);
  const afterSearch = titleCalls.length;
  assert.deepEqual(titles(project("")).slice(0, 2), ["Renamed in flight", "Conversation 1"]);
  assert.equal(titleCalls.length, afterSearch, "clearing the search asks the host nothing");

  // A new lookup function is how a caller says its answers changed.
  const nextTitle = (_host: string, id: string) => (titleCalls.push(id), id === "t0" ? "Committed title" : null);
  assert.equal(titles(project("", nextTitle))[0], "Committed title");
  assert.ok(titleCalls.length > afterSearch);
});

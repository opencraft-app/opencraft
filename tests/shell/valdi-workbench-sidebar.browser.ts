import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "vite";
import { chromium, type Browser, type Locator } from "playwright";

const output = resolve(process.env.OPENCRAFT_SMOKE_OUTPUT ?? ".local/valdi-workbench-sidebar");

const fixtureSource = `
import React, { useState, useEffect, useMemo } from "react";
import { createClientRuntime } from "/apps/workbench-web/src/runtime/client-runtime.ts";
import { bindInteractionDensity } from "/apps/workbench-web/src/runtime/interaction-density.ts";
import { useUiPreferencesRuntime } from "/apps/workbench-web/src/runtime/ui-preferences-runtime.tsx";
import { createIntlTestRoot } from "/tests/fixtures/intl-root.tsx";
import { AppShell } from "/apps/workbench-web/src/components/app-shell.tsx";
import { AppShellHeader } from "/apps/workbench-web/src/components/app-shell-header.tsx";
import { ApplicationsSidebarFrame } from "/apps/workbench-web/src/components/applications-sidebar.tsx";
import { SettingsSidebarNavigation } from "/apps/workbench-web/src/components/settings-sidebar-navigation.tsx";
import { Sidebar } from "/apps/workbench-web/src/components/sidebar.tsx";
import { WorkbenchToolNavigation } from "/apps/workbench-web/src/components/workbench-tool-navigation.tsx";
import { AgentUsageView } from "/apps/workbench-web/src/components/agent-usage.tsx";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ExtensionContributionStore } from "@opencraft/extension-runtime";
import { IdentityAvatarContext } from "@opencraft/extension-react";
import { createThreadParticipantsBadge } from "/plugins/thread-participants/src/participants-badge.tsx";
import { WorkbenchPresentationRootProvider } from "/apps/workbench-web/src/components/workbench-presentation-root.tsx";
import { frame } from "@opencraft/design-system/tokens";
import { SidebarLayoutStore } from "@opencraft/sidebar-layout";
import { legacyDirectServerProjectionFromHost } from "@opencraft/workbench-runtime";
import { initializeAppearanceTheme, setThemePreference } from "/apps/workbench-web/src/appearance-theme.ts";
import "/apps/workbench-web/src/styles/app.scss";

const client = createClientRuntime(document);
client.start();
initializeAppearanceTheme();

const queryClient = new QueryClient();
const layout = await SidebarLayoutStore.open({ load: async () => null, save: async (_, v) => v });
const contributions = new ExtensionContributionStore();
const owner = { extensionId: "opencraft.assets", activationId: "1", generation: 1 };
contributions.prepare(owner, {
  commands: [],
  settingsSchemas: [],
  sidebarCatalogs: [],
  workbenchSurfaces: [],
  themes: [],
  bots: [],
  views: [
    { id: "opencraft.assets.view", title: "Assets", viewType: "assets" },
    { id: "opencraft.assets.demo-view", title: "Demo App", viewType: "demo" },
  ],
  settingsPages: [
    {
      id: "opencraft.assets.page",
      title: "Assets",
      icon: "layers",
      viewId: "opencraft.assets.view",
      management: {
        familyId: "opencraft.assets.family",
        scope: "host",
        entryPoint: "workbench",
      },
    },
  ],
  navigation: [
    {
      id: "opencraft.assets.demo",
      title: "Demo App",
      icon: "sparkles",
      surface: "applications",
      target: { kind: "view", viewId: "opencraft.assets.demo-view" },
    },
  ],
})();
const renderers = {
  subscribe: () => () => {},
  getSnapshot: () => 0,
  resolve: () => () => null,
};

const nowSec = Math.floor(new Date("2026-11-29T12:00:00+08:00").getTime() / 1000);
const initialThreads = [
  {
    id: "t-run",
    title: "Refactor Valdi Sidebar",
    project: "opencraft",
    status: "running",
    updatedAt: nowSec - 30,
    connectionHostId: "local",
    connectionHostLabel: "Local",
    ...legacyDirectServerProjectionFromHost({ hostId: "local", hostKind: "local", label: "Local" }),
  },
  {
    id: "t-child",
    title: "Verify contract boundaries",
    parentThreadId: "t-run",
    project: "opencraft",
    status: "ready",
    updatedAt: nowSec - 45,
    connectionHostId: "local",
    connectionHostLabel: "Local",
    ...legacyDirectServerProjectionFromHost({ hostId: "local", hostKind: "local", label: "Local" }),
  },
  {
    id: "t-pinned",
    title: "Liquid Glass Design System",
    project: "opencraft",
    status: "ready",
    pinned: true,
    unread: true,
    updatedAt: nowSec - 600,
    connectionHostId: "local",
    connectionHostLabel: "Local",
    ...legacyDirectServerProjectionFromHost({ hostId: "local", hostKind: "local", label: "Local" }),
  },
  {
    id: "t-plain",
    title: "Verify release candidate",
    project: "opencraft",
    status: "ready",
    updatedAt: nowSec - 75,
    connectionHostId: "local",
    connectionHostLabel: "Local",
    ...legacyDirectServerProjectionFromHost({ hostId: "local", hostKind: "local", label: "Local" }),
  },
  {
    id: "t-priv",
    title: "Private credentials note",
    project: "opencraft",
    status: "ready",
    accessMode: "private",
    updatedAt: nowSec - 120,
    connectionHostId: "local",
    connectionHostLabel: "Local",
    ...legacyDirectServerProjectionFromHost({ hostId: "local", hostKind: "local", label: "Local" }),
  },
];

const photo = (color) => "data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="' +
  color + '"/><circle cx="10" cy="7" r="4" fill="white"/><circle cx="10" cy="20" r="8" fill="white"/></svg>'
);
const explicitPhoto = photo("seagreen");
const resolvedPhoto = photo("steelblue");
const identity = {
  id: "fixture.identity",
  resolve: (_kind, name) => name === "Ada" ? resolvedPhoto : name === "Ben" ? explicitPhoto : null,
};
const readyParticipants = {
  phase: "ready",
  data: { threadId: "t-run", revision: 1, creator: "Ada", participants: ["Ada"] },
};
const noParticipants = { phase: "ready", data: null };
const sharedParticipants = {
  phase: "ready",
  data: { threadId: "history-0", revision: 2, creator: "Ada", participants: ["Ben", "Ada"] },
};
const participantsBadge = createThreadParticipantsBadge("fixture.badge", {
  getSnapshot: (_host, threadId) => threadId === "t-run" ? readyParticipants :
    threadId === "history-0" ? sharedParticipants : noParticipants,
  subscribe: () => () => {},
  watch: () => () => {},
});
const root = document.getElementById("root");
let finishFork = () => {};

function Fixture() {
  const preferences = useUiPreferencesRuntime();
  const [longHistory, setLongHistory] = useState(false);
  useEffect(() => bindInteractionDensity(document, preferences), [preferences]);
  const [selected, setSelected] = useState("t-run");
  const [activity, setActivity] = useState("running");
  const [threadSelections, setThreadSelections] = useState(0);
  const [destination, setDestination] = useState("context");
  const [routeSettingsSlug, setRouteSettingsSlug] = useState(null);
  const [newTaskCount, setNewTaskCount] = useState(0);
  const [openedView, setOpenedView] = useState("");
  const [pinnedIds, setPinnedIds] = useState(["t-pinned"]);
  const [accountAvatarUrl, setAccountAvatarUrl] = useState(null);
  const [placement, setPlacement] = useState("title");
  const [grouping, setGrouping] = useState({ revision: 0, mode: null, hideRowBadge: true, notice: null });
  const threadBadge = useMemo(() => ({ ...participantsBadge, placement }), [placement]);
  const threadListGrouping = useMemo(() => {
    const snapshot = { ...grouping, modes: [{ id: "author", label: "By author" }] };
    return {
      id: "fixture.groups",
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      watch: () => () => {},
      project: (threads) => [
        { id: "explicit", label: "Direct photo", avatarUrl: explicitPhoto, identity: {kind: "fixture", name: "Ada"}, collapsed: false, threads },
        { id: "resolved", label: "Resolved photo", avatarUrl: null, identity: {kind: "fixture", name: "Ada"}, collapsed: true, threads: [] },
        { id: "missing", label: "Missing photo", avatarUrl: null, collapsed: true, threads: [] },
        { id: "broken", label: "Broken photo", avatarUrl: "data:image/png,broken", collapsed: true, threads: [] },
      ],
      setMode: (mode) => setGrouping((current) => ({ ...current, mode, revision: current.revision + 1 })),
      toggleGroup: () => {},
    };
  }, [grouping]);

  window.fixture = {
    density: (touch) => preferences.set("interface.touchFriendly", touch ? "on" : "off"),
    theme: setThemePreference,
    setPlacement,
    setLongHistory,
    setActivity,
    setAccountAvatarUrl,
    finishFork: () => finishFork(),
    group: (mode, hideRowBadge) => setGrouping((current) => ({ ...current, mode, hideRowBadge, revision: current.revision + 1 })),
    photos: { explicitPhoto, resolvedPhoto },
    state: () => ({ selected, threadSelections, destination, routeSettingsSlug, newTaskCount, openedView, pinnedIds }),
  };

  const history = longHistory ? Array.from({ length: 48 }, (_, index) => ({
    ...initialThreads[3],
    id: "history-" + index,
    title: "History " + index,
    updatedAt: nowSec - (Math.floor(index / 6) + 1) * 86400 - index,
  })) : [];
  const threads = [...initialThreads, ...history].map((t) => ({
    ...t,
    pinned: pinnedIds.includes(t.id),
    status: t.id === "t-run" && activity !== "running" ? "ready" : t.status,
    goalActive: t.id === "t-run" && activity === "goal",
  }));
  const route = routeSettingsSlug !== null ? { kind: "settings", slug: routeSettingsSlug } : { kind: "conversation" };
  const routeSettingsOpen = routeSettingsSlug !== null;
  const settingsNavigation = (
    <SettingsSidebarNavigation
      section={routeSettingsOpen ? routeSettingsSlug : destination === "settings" ? "" : null}
      choosingSection={!routeSettingsOpen && destination === "settings"}
      managementOpen={false}
      extensionContributions={contributions}
      profiles={[]}
      machines={[]}
      activeHostId="local"
      onSectionChange={(sec) => {
        setRouteSettingsSlug(sec);
        setDestination("context");
        setOpenedView("settings-section:" + sec);
      }}
      onBack={() => {
        setRouteSettingsSlug(null);
        setDestination("context");
      }}
    />
  );

  const host = {
    platform: "web",
    activeHostId: "local",
    profiles: [],
    ensureRuntimeReady: async () => {},
    openView: (id) => {
      setOpenedView(id);
      setRouteSettingsSlug(null);
      setDestination("context");
    },
    openSettings: (id) => {
      setRouteSettingsSlug(id);
      setDestination("context");
      setOpenedView("settings:" + id);
    },
    registerNavigationGuard: () => () => {},
    pushViewResource: () => {},
    replaceViewResource: () => {},
    prepareImageUpload: async (b) => b,
  };

  const navigation = {
    applicationsInSidebar: true,
    settingsInSidebar: true,
    settingsActive: routeSettingsOpen || destination === "settings",
    actions: [
      {
        id: "shell.home",
        title: "Home",
        icon: "home",
        active: !routeSettingsOpen && destination === "context",
        onInvoke: () => {
          setRouteSettingsSlug(null);
          setDestination("context");
        },
      },
      {
        id: "shell.applications",
        title: "Applications",
        icon: "grid",
        active: destination === "applications",
        onInvoke: () => setDestination("applications"),
      },
      {
        id: "shell.search",
        title: "Search",
        icon: "search",
        active: false,
        onInvoke: () => setOpenedView("search"),
      },
    ],
    account: {
      snapshot: {
        revision: 1,
        phase: "authenticated",
        name: "Local user",
        avatarUrl: accountAvatarUrl,
        planLabel: "Pro Plan",
        usageRemainingPercent: 62,
        error: null,
      },
      onOpen: () => setOpenedView("account"),
      onRefresh: async () => {},
      onSignOut: async () => setOpenedView("signed-out"),
    },
    onOpenSettings: () => {
      setDestination("settings");
      setOpenedView("settings");
    },
  };

  return (
    <QueryClientProvider client={queryClient}>
      <AppShell
        navigation={navigation}
        layoutScope="Chat"
        mainContentLayout="default"
        header={
          <AppShellHeader
            title="Valdi Sidebar Verification"
            project={null}
            sidebarOpen={true}
            rightPanelOpen={false}
            rightPanelFullWidth={false}
            onToggleSidebar={() => {}}
            onToggleRightPanel={() => {}}
            onHome={() => setDestination("context")}
            canGoBack={false}
            canGoForward={false}
            onBack={() => {}}
            onForward={() => {}}
            navigationActions={["sidebar-toggle"]}
          />
        }
        floatingSidebarHeader={() => null}
        leftPanel={
          <ApplicationsSidebarFrame
            selected={destination === "applications"}
            settingsContent={!routeSettingsOpen && destination === "settings" ? settingsNavigation : null}
            onReturnToChat={() => {
              setRouteSettingsSlug(null);
              setDestination("context");
            }}
            contributions={contributions}
            renderers={renderers}
            host={host}
            route={route}
          >
            {routeSettingsOpen ? (
              settingsNavigation
            ) : (
              <Sidebar
                threads={threads}
                activeHostId="local"
                activeThreadId={selected}
                sidebarLayout={layout}
                threadBadge={threadBadge}
                threadListGrouping={threadListGrouping}
                showNewChat={true}
                showStart={false}
                showFooter={false}
                searchInDialog={true}
                catalogs={[
                  {
                    id: "opencraft.im.people.catalog",
                    title: "Inbox",
                    presentation: "entry",
                    content: null,
                  },
                ]}
                managementNavigation={
                  <WorkbenchToolNavigation
                    section={null}
                    extensionContributions={contributions}
                    onSectionChange={(sec) => setOpenedView("tool:" + sec)}
                  />
                }
                footerAccessory={
                  <AgentUsageView
                    hostId="local"
                    threadId={selected}
                    busy={false}
                    connected={true}
                    request={async () => ({
                      readAt: new Date().toISOString(),
                      providers: [
                        {
                          id: "codex",
                          status: "ok",
                          plan: "Plus",
                          account: "dev@opencraft.ai",
                          observedAt: new Date().toISOString(),
                          windows: [
                            {
                              kind: "window",
                              scope: "personal",
                              durationMinutes: 300,
                              usedPercent: 38,
                              resetsAt: new Date(Date.now() + 3600_000).toISOString(),
                            },
                          ],
                        },
                      ],
                      conversation: {
                        providerId: "codex",
                        context: { usedTokens: 24000, limitTokens: 128000 },
                        total: { totalTokens: 48000, inputTokens: 40000, outputTokens: 8000 },
                      },
                    })}
                  />
                }
                threadActions={{
                  onRename: async () => {},
                  onFork: () => new Promise((resolve) => { finishFork = resolve; }),
                  onArchive: async () => {},
                  onDelete: async () => {},
                  onSetPinned: async (target, pinned) => {
                    setPinnedIds((cur) =>
                      pinned ? [...cur, target.threadId] : cur.filter((id) => id !== target.threadId),
                    );
                  },
                }}
                onSelectThread={(_, id) => {
                  setSelected(id);
                  setThreadSelections((count) => count + 1);
                }}
                onNewTask={() => setNewTaskCount((c) => c + 1)}
                onOpenSettings={() => setDestination("settings")}
              />
            )}
          </ApplicationsSidebarFrame>
        }
        rightPanel={null}
        rightPanelOpen={false}
        rightPanelFullWidth={false}
        sidebarOpen={true}
        sidebarWidth={frame.sidebarUnifiedDefaultWidth}
        windowChrome={{ kind: "browser", platform: "mac", safeArea: { left: 0, right: 0 } }}
        onSidebarCollapse={() => {}}
        onSidebarExpand={() => {}}
        onSidebarResizeEnd={() => {}}
        onRightPanelOpenChange={() => {}}
      >
        <div style={{ padding: 24 }}><input aria-label="Draft" defaultValue="Keep this draft" /></div>
      </AppShell>
    </QueryClientProvider>
  );
}

createIntlTestRoot(root, undefined, "zh-CN").render(
  <WorkbenchPresentationRootProvider target={root}>
    <IdentityAvatarContext.Provider value={identity}><Fixture /></IdentityAvatarContext.Provider>
  </WorkbenchPresentationRootProvider>
);
`;

const server = await createServer({
  root: process.cwd(),
  configFile: false,
  logLevel: "error",
  publicDir: "apps/workbench-web/public",
  cacheDir: "node_modules/.vite-valdi-workbench-sidebar",
  esbuild: { jsx: "automatic", target: "esnext" },
  resolve: { dedupe: ["react", "react-dom", "react-intl", "@tanstack/react-query"] },
  optimizeDeps: {
    entries: [
      "apps/workbench-web/src/components/sidebar.tsx",
      "apps/workbench-web/src/components/applications-sidebar.tsx",
      "apps/workbench-web/src/components/settings-page.tsx",
    ],
    include: [
      "react",
      "react-dom/client",
      "react-intl",
      "@tanstack/react-query",
      "@dnd-kit/core",
      "@dnd-kit/sortable",
      "@dnd-kit/utilities",
    ],
  },
  server: { host: "127.0.0.1", port: 0, hmr: false },
  plugins: [
    {
      name: "valdi-sidebar-fixture",
      resolveId: (id) => (id === "/fixture.tsx" ? id : null),
      load: (id) => (id === "/fixture.tsx" ? fixtureSource : null),
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          if (!req.headers.accept?.includes("text/html")) return next();
          res.setHeader("content-type", "text/html");
          res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/fixture.tsx"></script>');
        });
      },
    },
  ],
});

let browser: Browser | undefined;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  browser = await chromium.launch({
    executablePath: process.env.OPENCRAFT_CHROMIUM_EXECUTABLE,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, timezoneId: "Asia/Shanghai" });
  await page.clock.setFixedTime(new Date("2026-11-29T13:00:00+08:00"));
  const errors: string[] = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error("PAGEERROR:", e.stack || e.message);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error("CONSOLE ERROR:", msg.text());
  });
  await page.addInitScript(() => {
    (window as any).__name = (value: unknown) => value;
  });
  await page.goto(server.resolvedUrls!.local[0]!);
  await page.waitForFunction(() => Boolean((window as any).fixture), undefined, { timeout: 30_000 });
  await page.locator('[data-testid="valdi-workbench-sidebar-surface"]').waitFor();

  const shadowClick = async (id: string) => {
    await page.evaluate((targetId) => {
      const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
      const el = host?.shadowRoot?.getElementById(targetId) as HTMLElement | null;
      if (!el) throw new Error("Missing Valdi element: " + targetId);
      el.click();
    }, id);
  };

  const shadowRect = async (id: string) =>
    page.evaluate((targetId) => {
      const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
      const el = host?.shadowRoot?.getElementById(targetId) as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, bottom: r.bottom };
    }, id);

  // 1. Verify single Valdi root in visible sidebar column (no 5-island fragmentation!)
  const visibleSurfaceCount = await page.evaluate(() => {
    return [...document.querySelectorAll(".shell-sidebar__column [data-valdi-surface]")].filter(
      (el) => el.getBoundingClientRect().height > 0,
    ).length;
  });
  assert.equal(visibleSurfaceCount, 1, "Expected exactly 1 visible Valdi surface root in sidebar column");

  // 2. Verify all 4 density x theme matrices
  for (const touch of [false, true]) {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate(
        async ({ touch, theme }) => {
          await (window as any).fixture.density(touch);
          (window as any).fixture.theme(theme);
        },
        { touch, theme },
      );
      await page.waitForTimeout(120);
      const newTaskRect = await shadowRect("oc-sidebar-new-task");
      assert.ok(newTaskRect && newTaskRect.height >= (touch ? 42 : 33), "New task button height check");
      await page.screenshot({ path: resolve(output, `${touch ? "touch" : "desktop"}-${theme}.png`) });
    }
  }

  // Reset to desktop light for interactive flow verification
  await page.evaluate(async () => {
    await (window as any).fixture.density(false);
    (window as any).fixture.theme("light");
  });
  await page.waitForTimeout(100);

  // The Recent stream fits whole rows, then appends one page per deliberate request.
  await page.setViewportSize({ width: 1280, height: 1060 });
  await page.evaluate(() => (window as any).fixture.setLongHistory(true));
  const historyRows = page.locator('[id^="oc-sidebar-row-recent_local_history-"]');
  await historyRows.first().waitFor();
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div')?.shadowRoot;
    const viewport = root?.querySelector<HTMLElement>(".oc-sidebar-task-scroll");
    const content = root?.querySelector<HTMLElement>(".oc-sidebar-task-content");
    return viewport && content && viewport.scrollHeight <= viewport.clientHeight + 1 &&
      viewport.getBoundingClientRect().bottom - content.getBoundingClientRect().bottom < 48 &&
      (root?.querySelectorAll('[id^="oc-sidebar-row-recent_local_history-"]').length ?? 0) > 8;
  }, undefined, { timeout: 5000 });
  await page.screenshot({ path: resolve(output, "desktop-recent-capacity.png") });
  const viewport = page.locator(".oc-sidebar-task-scroll");
  const afterLayout = () => page.evaluate(() =>
    new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const ids = () => historyRows.evaluateAll((rows) => rows.map((row) => row.id));
  const initialIds = await ids();
  await page.locator("#oc-sidebar-more-catalog").waitFor({ state: "visible" });
  await page.setViewportSize({ width: 1280, height: 1180 });
  await historyRows.nth(initialIds.length).waitFor();
  await afterLayout();
  const fittedIds = await ids();
  assert.deepEqual(fittedIds.slice(0, initialIds.length), initialIds, "Growing the viewport appends whole rows");

  await page.setViewportSize({ width: 1280, height: 620 });
  await afterLayout();
  assert.deepEqual(await ids(), fittedIds, "Shrinking keeps the fitted history");
  const scrollToEnd = () => viewport.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await scrollToEnd();
  await afterLayout();
  assert.deepEqual(await ids(), fittedIds, "Programmatic scrolling doesn't append a page");
  const oldBottom = await viewport.evaluate((element) => element.scrollTop);
  const scrollBox = await viewport.boundingBox();
  assert.ok(scrollBox);
  await page.mouse.move(scrollBox.x + 50, scrollBox.y + scrollBox.height - 20);
  await page.mouse.wheel(0, 120);
  await historyRows.nth(fittedIds.length + 9).waitFor();
  await afterLayout();
  const firstPage = await ids();
  assert.equal(firstPage.length, fittedIds.length + 10);
  assert.deepEqual(firstPage.slice(0, fittedIds.length), fittedIds);
  assert.ok(Math.abs(await viewport.evaluate((element) => element.scrollTop) - oldBottom) <= 2,
    "Appending keeps the reader at the old bottom");

  await shadowClick("oc-sidebar-filter-trigger");
  await page.locator("#oc-sidebar-recent-more").waitFor();
  await page.screenshot({ path: resolve(output, "desktop-recent-history-menu.png") });
  await page.locator("#oc-sidebar-recent-more").click();
  await historyRows.nth(fittedIds.length + 19).waitFor();
  await afterLayout();
  const secondPage = await ids();
  assert.equal(secondPage.length, fittedIds.length + 20);
  assert.deepEqual(secondPage.slice(0, firstPage.length), firstPage);
  await scrollToEnd();
  await historyRows.last().focus();
  await page.keyboard.press("End");
  await historyRows.nth(Math.min(48, fittedIds.length + 30) - 1).waitFor();
  await afterLayout();
  assert.equal(await historyRows.count(), Math.min(48, fittedIds.length + 30), "End reveals one more page");
  const collapseHistory = async () => {
    await shadowClick("oc-sidebar-filter-trigger");
    await page.locator("#oc-sidebar-recent-less").click();
    await historyRows.nth(fittedIds.length).waitFor({ state: "detached" });
    assert.deepEqual(await ids(), fittedIds, "Collapse restores the height-fitted page");
  };
  await collapseHistory();
  await page.locator("#oc-sidebar-more-catalog").click();
  await historyRows.nth(fittedIds.length + 9).waitFor();
  await afterLayout();
  assert.deepEqual(await ids(), firstPage, "The visible footer appends exactly one page");
  await collapseHistory();
  for (let i = 0; i < 2; i++) {
    await scrollToEnd();
    await afterLayout();
    await page.mouse.move(scrollBox.x + 50, scrollBox.y + scrollBox.height - 20);
    await page.mouse.wheel(0, 120);
    await historyRows.nth(fittedIds.length + 9).waitFor({ timeout: 5000 });
    assert.equal(await historyRows.count(), fittedIds.length + 10, "The next scroll can page again after collapse");
    await collapseHistory();
  }

  // Deliver both requests in the same browser task so neither sees a committed page.
  for (const wheelFirst of [true, false]) {
    await viewport.evaluate((element) => { element.scrollTop = 0; });
    await afterLayout();
    await shadowClick("oc-sidebar-filter-trigger");
    await page.locator("#oc-sidebar-recent-more").evaluate((button: HTMLElement, first) => {
      const root = button.getRootNode() as ShadowRoot;
      const scroll = root.querySelector<HTMLElement>(".oc-sidebar-task-scroll")!;
      const wheel = () => {
        const end = scroll.scrollHeight - scroll.clientHeight;
        if (end <= 0) throw new Error("The Recent fixture must overflow");
        scroll.scrollTop = end;
        scroll.dispatchEvent(new WheelEvent("wheel", { bubbles: true, composed: true, deltaY: 120 }));
      };
      if (first) {
        wheel();
        button.click();
      } else {
        button.click();
        wheel();
      }
    }, wheelFirst);
    await historyRows.nth(fittedIds.length + 9).waitFor();
    await afterLayout();
    assert.deepEqual(await ids(), firstPage, `Competing ${wheelFirst ? "wheel-first" : "menu-first"} requests append one page`);
    if (wheelFirst) await collapseHistory();
  }

  await shadowClick("oc-sidebar-filter-trigger");
  await page.locator("#oc-sidebar-group-mode-author").click();
  await page.locator("#oc-sidebar-section-explicit").waitFor();
  await historyRows.first().waitFor({ state: "detached" });
  await shadowClick("oc-sidebar-filter-trigger");
  await page.locator("#oc-sidebar-group-mode-__default__").click();
  await historyRows.nth(firstPage.length - 1).waitFor();
  assert.deepEqual(await ids(), firstPage, "Switching the sidebar filter retains the Recent page");

  await shadowClick("oc-sidebar-filter-trigger");
  const scopes = page.locator("#oc-sidebar-scope-segment");
  await scopes.getByRole("radio", { name: /^私密/ }).click();
  await page.locator("#oc-sidebar-row-mine_local_t-priv").waitFor();
  await historyRows.first().waitFor({ state: "detached" });
  await scopes.getByRole("radio", { name: "最近", exact: true }).click();
  await historyRows.nth(firstPage.length - 1).waitFor();
  assert.deepEqual(await ids(), firstPage, "Returning from Private retains the Recent page");
  await page.keyboard.press("Escape");
  await page.locator("#oc-sidebar-filter-popover").waitFor({ state: "hidden" });
  await collapseHistory();

  await page.evaluate(() => (window as any).fixture.setLongHistory(false));
  await historyRows.first().waitFor({ state: "detached" });
  await page.setViewportSize({ width: 1280, height: 820 });

  const badge = page.locator(`.valdi-sidebar-thread-badge[slot$='"t-run"]']`);
  const trigger = badge.locator(".thread-participants__badge");
  const avatar = trigger.locator(".thread-participants__avatar");
  const popup = page.locator(".thread-participants__popover");
  const title = page.locator("#oc-sidebar-row-recent_local_t-run").getByText("Refactor Valdi Sidebar", { exact: true });

  const visibleBox = async (locator: Locator) => {
    await locator.waitFor({ state: "visible" });
    const box = await locator.boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0, "Expected a visible bounding box");
    return box;
  };

  await page.evaluate(() => (window as any).fixture.setLongHistory(true));
  await page.screenshot({ path: resolve(output, "desktop-history-alignment.png") });
  const sidebar = page.getByTestId("valdi-workbench-sidebar-surface");
  const origin = (await visibleBox(sidebar)).x;
  const taskHeading = sidebar.getByText("任务", { exact: true });
  const dateHeading = sidebar.getByText("昨天", { exact: true });
  const usageLabel = sidebar.getByText("Agent 额度", { exact: true }).first();
  const historyTitle = sidebar.getByText("History 0", { exact: true });
  for (const label of [taskHeading, dateHeading, historyTitle, usageLabel]) {
    const caption = await label.textContent();
    const { x } = await visibleBox(label);
    assert.ok(Math.abs(x - origin - 16) < 1, `"${caption}" starts 16 px into the sidebar (got ${x - origin})`);
  }
  const sharedBadge = page.locator(`.valdi-sidebar-thread-badge[slot$='"history-0"]']`);
  const sharedPhotos = sharedBadge.locator("img");
  await sharedPhotos.nth(1).waitFor({ state: "visible" });
  assert.deepEqual(await sharedPhotos.evaluateAll((photos) => photos.map((photo) => photo.getAttribute("src"))), [
    await page.evaluate(() => (window as any).fixture.photos.explicitPhoto),
    await page.evaluate(() => (window as any).fixture.photos.resolvedPhoto),
  ]);
  await page.evaluate(() => (window as any).fixture.setLongHistory(false));
  await historyTitle.waitFor({ state: "detached" });

  // A photo must actually load and occupy its slot on the same line as the title.
  await avatar.locator("img").waitFor({ state: "visible" });
  const fallback = page.locator(`.valdi-sidebar-thread-badge[slot$='"t-plain"]']`);
  await visibleBox(fallback.locator(".thread-participants__avatar svg"));
  for (const value of ["title", "leading", "trailing", "metadata", undefined]) {
    const placement = value ?? "trailing";
    await page.evaluate((next) => (window as any).fixture.setPlacement(next), value);
    await page.locator(`.valdi-sidebar-thread-badge[data-placement="${placement}"]`).first().waitFor();
    const label = await title.elementHandle();
    assert.ok(label, "The conversation title remains visible");
    await page.waitForFunction(({ placement, label }) => {
      const rowBadge = document.querySelector(`.valdi-sidebar-thread-badge[data-placement="${placement}"][slot$='"t-run"]'] img`);
      if (!rowBadge) return false;
      const image = rowBadge.getBoundingClientRect();
      if (image.width <= 0 || image.height <= 0) return false;
      const text = label.getBoundingClientRect();
      if (placement === "metadata") return image.top >= text.bottom;
      const aligned = placement === "leading"
        ? image.top < text.bottom && image.bottom > text.top
        : Math.abs((image.top + image.bottom) / 2 - (text.top + text.bottom) / 2) <= 1;
      return aligned && (placement === "leading" ? image.right <= text.left : text.right <= image.left);
    }, { placement, label }, { timeout: 5_000 }).catch((error) => {
      throw new Error(`Avatar for placement "${placement}" is invisible, misaligned or overlaps the title`, { cause: error });
    });
    await label.dispose();
  }

  const activity = page.locator(".oc-sidebar-row")
    .filter({ has: page.locator("#oc-sidebar-row-recent_local_t-run") })
    .locator(".oc-sidebar-row-status");
  const runningPicture = await visibleBox(avatar);
  const runningIndicator = await visibleBox(activity);
  assert.ok(runningPicture.x + runningPicture.width <= runningIndicator.x, "The avatar is between the title and status");
  await page.evaluate(() => (window as any).fixture.setActivity("ready"));
  await activity.waitFor({ state: "hidden" });
  const idlePicture = await visibleBox(avatar);
  assert.equal(idlePicture.x, runningPicture.x, "Status changes leave the trailing avatar in place");

  // The pulsing Goal glyph yields its paint to the More action on hover.
  await page.evaluate(() => (window as any).fixture.setActivity("goal"));
  await activity.waitFor({ state: "visible" });
  const more = page.locator("#oc-sidebar-row-more-recent_local_t-run");
  await more.hover();
  await activity.waitFor({ state: "hidden" });
  await more.click();
  await page.locator("#oc-sidebar-row-context-menu").waitFor();
  await page.locator("#oc-sidebar-menu-action-fork").click();
  await page.mouse.move(800, 400);
  const forkProgress = more.locator(".oc-spin-ring");
  await forkProgress.waitFor({ state: "visible" });
  const progressOpacity = await more.evaluate(async (button) => {
    await Promise.allSettled(button.getAnimations().map((animation) => animation.finished));
    return getComputedStyle(button).opacity;
  });
  assert.equal(progressOpacity, "1", "Fork progress remains visible away from the row");
  await page.evaluate(() => (window as any).fixture.finishFork());
  await forkProgress.waitFor({ state: "detached" });
  await page.evaluate(() => {
    (window as any).fixture.setActivity("running");
    (window as any).fixture.setPlacement("title");
  });
  const draft = page.getByRole("textbox", { name: "Draft" });
  await draft.focus();
  await trigger.hover();
  assert.equal(await popup.isVisible(), false, "Passing over the badge does not open a popover immediately");
  await popup.waitFor({ state: "visible" });
  assert.equal(await draft.evaluate((input) => document.activeElement === input), true, "Hover preserves editor focus");
  await page.screenshot({ path: resolve(output, "desktop-participants-hover.png") });
  await popup.hover();
  assert.equal(await popup.isVisible(), true);
  await page.mouse.move(800, 400);
  await popup.waitFor({ state: "hidden" });
  await trigger.click();
  await popup.waitFor({ state: "visible" });
  await page.mouse.move(800, 400);
  assert.equal(await popup.isVisible(), true, "Click pins the popover");
  await fallback.locator("button").click();
  await popup.getByText("Ada", { exact: true }).waitFor({ state: "hidden" });
  await popup.waitFor({ state: "visible" });
  assert.equal(await popup.count(), 1, "Only the second badge's popover remains open");
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  await trigger.focus();
  await trigger.press("Enter");
  await popup.waitFor({ state: "visible" });
  await page.locator("#oc-sidebar-row-recent_local_t-run").click({
    button: "right",
    position: { x: 12, y: 12 },
  });
  await popup.waitFor({ state: "hidden" });
  await page.locator("#oc-sidebar-row-context-menu").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await draft.inputValue(), "Keep this draft");
  assert.equal((await page.evaluate(() => (window as any).fixture.state())).threadSelections, 0);

  // Fallbacks for missing and failed group photos must remain visible.
  await page.evaluate(() => (window as any).fixture.group("author", true));
  await badge.waitFor({ state: "detached" });
  const direct = page.locator('.valdi-sidebar-group-avatar[slot="avatar:group:explicit"] img');
  const resolved = page.locator('.valdi-sidebar-group-avatar[slot="avatar:group:resolved"] img');
  const photos = await page.evaluate(() => (window as any).fixture.photos);
  for (const [id, photo, expected] of [["explicit", direct, photos.explicitPhoto], ["resolved", resolved, photos.resolvedPhoto]] as const) {
    const image = await visibleBox(photo);
    const label = await visibleBox(page.locator(`#oc-sidebar-section-${id}`).getByText("photo", { exact: false }));
    assert.equal(await photo.getAttribute("src"), expected);
    assert.ok(image.x + image.width <= label.x, "Group avatar sits before the group heading");
    assert.ok(image.y < label.y + label.height && image.y + image.height > label.y, "Group avatar aligns with its heading");
  }
  for (const id of ["missing", "broken"]) {
    await visibleBox(page.locator(`.valdi-sidebar-group-avatar[slot="avatar:group:${id}"] svg`));
  }
  await page.screenshot({ path: resolve(output, "desktop-group-avatars.png") });
  await page.evaluate(() => (window as any).fixture.group("author", false));
  await visibleBox(avatar);
  await page.evaluate(() => (window as any).fixture.group(null, true));
  await visibleBox(avatar);

  const touch = await browser.newContext({ viewport: { width: 1100, height: 790 }, hasTouch: true });
  await touch.addInitScript(() => {
    (window as any).__name = (value: unknown) => value;
  });
  const touchPage = await touch.newPage();
  touchPage.on("pageerror", (error) => errors.push(error.message));
  await touchPage.goto(server.resolvedUrls!.local[0]!);
  await touchPage.waitForFunction(() => Boolean((window as any).fixture), undefined, { timeout: 30_000 });
  await touchPage.evaluate(() => (window as any).fixture.density(true));
  const touchTrigger = touchPage.locator(`.valdi-sidebar-thread-badge[slot$='"t-run"]'] button`);
  const touchPopup = touchPage.locator(".thread-participants__popover");
  await visibleBox(touchTrigger.locator(".thread-participants__avatar img"));
  await touchTrigger.dispatchEvent("pointerover", { pointerType: "touch", bubbles: true });
  await touchPage.waitForTimeout(650);
  assert.equal(await touchPopup.isVisible(), false, "Touch does not schedule a hover preview");
  await touchTrigger.tap();
  await touchPopup.waitFor({ state: "visible" });
  assert.equal((await touchPage.evaluate(() => (window as any).fixture.state())).threadSelections, 0);
  await touchPage.screenshot({ path: resolve(output, "touch-participants-tap.png") });
  await touchPage.keyboard.press("Escape");
  await touchPopup.waitFor({ state: "hidden" });
  const touchMore = touchPage.locator("#oc-sidebar-row-more-recent_local_t-run");
  const touchCue = await touchMore.evaluate((button) => ({
    width: button.getBoundingClientRect().width,
    height: button.getBoundingClientRect().height,
    iconOpacity: getComputedStyle(button.firstElementChild!).opacity,
  }));
  assert.deepEqual(touchCue, { width: 44, height: 44, iconOpacity: "1" });
  await touchMore.tap();
  const touchActions = touchPage.locator("#oc-sidebar-row-action-sheet");
  await touchActions.waitFor({ state: "visible" });
  await touchPage.locator("#oc-sidebar-row-action-sheet-cancel").tap();
  await touchActions.waitFor({ state: "hidden" });
  await touchTrigger.tap();
  await touchPopup.waitFor({ state: "visible" });
  await touchPage.evaluate(() => (window as any).fixture.group("author", true));
  await touchPopup.waitFor({ state: "hidden" });
  await touchTrigger.waitFor({ state: "detached" });
  await visibleBox(touchPage.locator('.valdi-sidebar-group-avatar[slot="avatar:group:resolved"] img'));
  await touchPage.setViewportSize({ width: 390, height: 740 });
  await touchPage.locator('[data-chrome-action-id="sidebar-toggle"]:visible').first().tap();
  const drawer = touchPage.locator(".app-shell-floating-overlay-root[data-mobile-sidebar]");
  const touchViewport = drawer.locator(".oc-sidebar-task-scroll");
  const touchBox = await visibleBox(touchViewport);
  const footerBox = await visibleBox(drawer.locator(".shell-sidebar__footer"));
  assert.ok(touchBox.y + touchBox.height <= footerBox.y + 1, "The mobile scrollport clears the floating footer");
  await touchPage.evaluate(() => {
    (window as any).fixture.group(null, true);
    (window as any).fixture.setLongHistory(true);
  });
  const touchHistory = drawer.locator('[id^="oc-sidebar-row-recent_local_history-"]');
  await touchHistory.first().waitFor();
  const touchInitial = await touchHistory.count();
  await touchViewport.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  const cdp = await touch.newCDPSession(touchPage);
  const x = touchBox.x + 50;
  const y = touchBox.y + touchBox.height - 28;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - 60 }] });
  await touchHistory.nth(touchInitial + 9).waitFor();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: touchBox.y + 30 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert.equal(await touchHistory.count(), touchInitial + 10, "A held touch in the mobile drawer appends one page");
  await touchPage.screenshot({ path: resolve(output, "touch-drawer-recent-history.png") });
  await cdp.detach();
  const readingPosition = await touchViewport.evaluate(async (element) => {
    element.scrollTop = 240;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return element.scrollTop;
  });
  assert.ok(readingPosition > 0, "The reader has scrolled within the drawer");
  await touchPage.keyboard.press("Escape");
  await touchViewport.waitFor({ state: "detached" });
  await touchPage.locator('[data-chrome-action-id="sidebar-toggle"]:visible').first().tap();
  await touchViewport.waitFor();
  await touchViewport.evaluate(() =>
    new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert.equal(await touchViewport.evaluate((element) => element.scrollTop), readingPosition,
    "Reopening the drawer restores the Recent scroll position");
  assert.equal(await touchHistory.count(), touchInitial + 10, "Reopening keeps the loaded page");
  await touch.close();

  // The second line remains a row target after aligning the avatar with the title.
  await page.evaluate(() => (window as any).fixture.setPlacement("trailing"));
  const subtitle = page.locator(".oc-sidebar-row")
    .filter({ has: page.locator("#oc-sidebar-row-recent_local_t-run") })
    .getByText("opencraft", { exact: true });
  await subtitle.click();
  await page.waitForFunction(() => (window as any).fixture.state().threadSelections === 1);
  await page.evaluate(() => (window as any).fixture.setPlacement("title"));

  // 3. Test New Chat & Inbox & Assets top entries
  await shadowClick("oc-sidebar-new-task");
  assert.equal((await page.evaluate(() => (window as any).fixture.state())).newTaskCount, 1);

  await shadowClick("oc-sidebar-entry-catalog:opencraft.im.people.catalog");
  assert.equal((await page.evaluate(() => (window as any).fixture.state())).openedView, "opencraft.im.people");

  await shadowClick("oc-sidebar-entry-tool:opencraft.assets.page");
  assert.equal((await page.evaluate(() => (window as any).fixture.state())).openedView, "tool:opencraft.assets.page");

  // 4. Test Progressive Filter Popover -> Private scope -> Active chip clear
  await shadowClick("oc-sidebar-filter-trigger");
  await page.waitForTimeout(80);
  assert.ok(await shadowRect("oc-sidebar-filter-popover"), "Filter popover should open");
  await page.evaluate(() => {
    const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
    const opts = host?.shadowRoot?.querySelectorAll("#oc-sidebar-scope-segment .oc-segment-option");
    (opts?.[1] as HTMLElement | undefined)?.click();
  });
  await page.waitForTimeout(80);
  // Dismiss filter popover via Escape
  await page.evaluate(() => {
    const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
    const pop = host?.shadowRoot?.getElementById("oc-sidebar-filter-popover");
    pop?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await page.waitForTimeout(80);
  assert.ok(await shadowRect("oc-sidebar-row-mine_local_t-priv"), "Private thread row should render");
  assert.ok(await shadowRect("oc-sidebar-active-filter-chip"), "Active filter chip should render");
  await shadowClick("oc-sidebar-active-filter-chip");
  await page.waitForTimeout(80);
  assert.ok(await shadowRect("oc-sidebar-row-recent_local_t-run"), "Cleared filter returns to recent tasks");

  // 5. Test Right-Click Context Menu on task row (zero clipping!)
  await page.evaluate(() => {
    const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
    const row = host?.shadowRoot?.getElementById("oc-sidebar-row-recent_local_t-run");
    const r = row!.getBoundingClientRect();
    row!.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: r.left + 40,
        clientY: r.top + 12,
      }),
    );
  });
  await page.waitForTimeout(100);
  const ctxMenuRect = await shadowRect("oc-sidebar-row-context-menu");
  assert.ok(ctxMenuRect && ctxMenuRect.height > 80 && ctxMenuRect.bottom <= 820, "Context menu unclipped");
  await page.screenshot({ path: resolve(output, "desktop-context-menu.png") });
  await shadowClick("oc-sidebar-menu-action-pin");
  await page.waitForTimeout(80);
  assert.ok((await page.evaluate(() => (window as any).fixture.state())).pinnedIds.includes("t-run"));

  // 6. Test Unclipped Agent Limits Glass Card
  await shadowClick("oc-token-usage-disclosure");
  await page.waitForTimeout(150);
  const refreshRect = await shadowRect("oc-usage-refresh");
  assert.ok(refreshRect && refreshRect.top >= 0 && refreshRect.bottom <= 820, "Agent usage card unclipped");
  await page.screenshot({ path: resolve(output, "desktop-agent-usage-open.png") });
  await shadowClick("oc-token-usage-disclosure");
  await page.waitForTimeout(80);

  // 7. Test Plan 2 Spring Dock -> Applications mode -> Settings mode -> /settings/chat route -> Return to Home
  const captureDockMetrics = async () => ({
    home: await shadowRect("oc-sidebar-dock-shell.home"),
    apps: await shadowRect("oc-sidebar-dock-shell.applications"),
    search: await shadowRect("oc-sidebar-dock-shell.search"),
    settings: await shadowRect("oc-sidebar-dock-settings"),
    account: await shadowRect("oc-sidebar-dock-account"),
  });

  const baseDock = await captureDockMetrics();
  assert.ok(baseDock.home && baseDock.settings && baseDock.account, "Dock buttons present in context mode");

  // 7a. Account orb and popover render photo avatar and fall back to initial on image load error
  const shadowAccountState = async (id: string) =>
    page.evaluate((targetId) => {
      const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
      const el = host?.shadowRoot?.getElementById(targetId);
      if (!el) return null;
      const imgs = [...el.querySelectorAll("img")].map((img) => ({
        src: img.getAttribute("src") ?? "",
        complete: img.complete,
        naturalWidth: img.naturalWidth,
      }));
      return { text: (el.textContent ?? "").trim(), imgs };
    }, id);

  await page.evaluate(() => (window as any).fixture.setAccountAvatarUrl((window as any).fixture.photos.explicitPhoto));
  await page.waitForFunction(() => {
    const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
    const img = host?.shadowRoot?.getElementById("oc-sidebar-dock-account")?.querySelector("img");
    return Boolean(img && img.complete && img.naturalWidth > 0);
  });
  await shadowClick("oc-sidebar-dock-account");
  await page.waitForFunction(() => {
    const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
    const img = host?.shadowRoot?.getElementById("oc-sidebar-account-identity")?.querySelector("img");
    return Boolean(img && img.complete && img.naturalWidth > 0);
  });
  const loadedPopover = await shadowAccountState("oc-sidebar-account-identity");
  assert.equal(loadedPopover?.imgs.length, 1, "Account popover renders avatar photo");

  await page.evaluate(() => (window as any).fixture.setAccountAvatarUrl("data:image/png,broken"));
  await page.waitForFunction(() => {
    const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
    const dock = host?.shadowRoot?.getElementById("oc-sidebar-dock-account");
    const pop = host?.shadowRoot?.getElementById("oc-sidebar-account-identity");
    return Boolean(
      dock && !dock.querySelector("img") && (dock.textContent ?? "").trim() === "L" &&
      pop && !pop.querySelector("img") && (pop.textContent ?? "").includes("L"),
    );
  });
  await shadowClick("oc-sidebar-dock-account");
  await page.evaluate(() => (window as any).fixture.setAccountAvatarUrl(null));
  await page.waitForTimeout(80);

  await shadowClick("oc-sidebar-dock-shell.applications");
  await page.waitForTimeout(120);
  assert.equal((await page.evaluate(() => (window as any).fixture.state())).destination, "applications");
  assert.ok(
    await shadowRect("oc-sidebar-app-miniapp:opencraft.assets.demo"),
    "Applications mode renders mini-apps in same Valdi root",
  );
  const appsDock = await captureDockMetrics();
  assert.equal(appsDock.home?.width, baseDock.home.width);
  assert.equal(appsDock.settings?.width, baseDock.settings.width);
  assert.equal(appsDock.settings?.x, baseDock.settings.x);
  await page.screenshot({ path: resolve(output, "desktop-applications-mode.png") });

  // Click Settings gear -> sidebarDestination === "settings" (no icon jump!)
  await shadowClick("oc-sidebar-dock-settings");
  await page.waitForFunction(() => {
    const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
    return Boolean(host?.shadowRoot?.querySelector('[id^="oc-sidebar-setting-"]'));
  });
  await page.waitForTimeout(120);
  const settingsChooserDock = await captureDockMetrics();
  assert.equal(settingsChooserDock.home?.width, baseDock.home.width, "Home button width invariant in Settings mode");
  assert.equal(settingsChooserDock.settings?.width, baseDock.settings.width, "Settings gear width invariant");
  assert.equal(settingsChooserDock.settings?.x, baseDock.settings.x, "Settings gear X invariant");

  // Click first Settings item (Chat -> /settings/chat route where children=settingsNavigation!)
  const resolvedFirstSettingId = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
    return host?.shadowRoot?.querySelector('[id^="oc-sidebar-setting-"]')?.id ?? "";
  });
  await shadowClick(resolvedFirstSettingId);
  await page.waitForFunction(() => Boolean((window as any).fixture.state().routeSettingsSlug));
  await page.waitForFunction(() => {
    const host = document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div');
    return Boolean(host?.shadowRoot?.getElementById("oc-sidebar-dock-settings"));
  });
  await page.waitForTimeout(120);
  const routeSettingsDock = await captureDockMetrics();
  assert.ok(routeSettingsDock.settings && routeSettingsDock.home, "Bottom Dock never disappears on /settings/* route");
  assert.equal(routeSettingsDock.home?.width, baseDock.home.width, "Home button width invariant on /settings/*");
  assert.equal(
    routeSettingsDock.settings?.width,
    baseDock.settings.width,
    "Settings gear width invariant on /settings/*",
  );
  assert.equal(routeSettingsDock.settings?.x, baseDock.settings.x, "Settings gear X invariant on /settings/*");
  await page.screenshot({ path: resolve(output, "desktop-settings-route-mode.png") });

  await shadowClick("oc-sidebar-dock-shell.home");
  await page.waitForTimeout(120);
  assert.equal((await page.evaluate(() => (window as any).fixture.state())).destination, "context");
  assert.equal((await page.evaluate(() => (window as any).fixture.state())).routeSettingsSlug, null);

  assert.deepEqual(errors, []);
  await writeFile(resolve(output, "result.json"), JSON.stringify({ passed: true, matrices: 4 }, null, 2));
  console.log(JSON.stringify({ passed: true, visibleSurfaceCount, output }));
} finally {
  await browser?.close();
  await server.close();
}

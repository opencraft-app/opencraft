import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "vite";
import { chromium } from "playwright";

const output = resolve(process.env.OPENCRAFT_SMOKE_OUTPUT ?? ".local/valdi-workbench-sidebar");

const fixtureSource = `
import React, { useState, useEffect } from "react";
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
import { PlatformViewRendererRegistry } from "@opencraft/extension-react";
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

function Fixture() {
  const preferences = useUiPreferencesRuntime();
  useEffect(() => bindInteractionDensity(document, preferences), [preferences]);
  const [selected, setSelected] = useState("t-run");
  const [destination, setDestination] = useState("context");
  const [routeSettingsSlug, setRouteSettingsSlug] = useState(null);
  const [newTaskCount, setNewTaskCount] = useState(0);
  const [openedView, setOpenedView] = useState("");
  const [pinnedIds, setPinnedIds] = useState(["t-pinned"]);

  window.fixture = {
    density: (touch) => preferences.set("interface.touchFriendly", touch ? "on" : "off"),
    theme: setThemePreference,
    state: () => ({ selected, destination, routeSettingsSlug, newTaskCount, openedView, pinnedIds }),
  };

  const threads = initialThreads.map((t) => ({ ...t, pinned: pinnedIds.includes(t.id) }));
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
        avatarUrl: null,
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
                  onFork: async () => {},
                  onArchive: async () => {},
                  onDelete: async () => {},
                  onSetPinned: async (target, pinned) => {
                    setPinnedIds((cur) =>
                      pinned ? [...cur, target.threadId] : cur.filter((id) => id !== target.threadId),
                    );
                  },
                }}
                onSelectThread={(_, id) => setSelected(id)}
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
        <div style={{ padding: 24 }}>Main Workspace</div>
      </AppShell>
    </QueryClientProvider>
  );
}

createIntlTestRoot(document.getElementById("root"), undefined, "zh-CN").render(<Fixture />);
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
          res.end('<div id="root"></div><script type="module" src="/fixture.tsx"></script>');
        });
      },
    },
  ],
});

await mkdir(output, { recursive: true });
await server.listen();
const browser = await chromium.launch({
  executablePath: process.env.OPENCRAFT_CHROMIUM_EXECUTABLE,
  args: ["--no-sandbox"],
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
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
  await page.waitForFunction(() => Boolean((window as any).fixture), undefined, { timeout: 6000 });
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
  await browser.close();
  await server.close();
}

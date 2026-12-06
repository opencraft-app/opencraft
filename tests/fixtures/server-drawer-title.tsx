import { useRef, useState } from "react";
import { createIntlTestRoot } from "./intl-root";
import { AppShell } from "../../apps/workbench-web/src/components/app-shell";
import { AppShellHeader } from "../../apps/workbench-web/src/components/app-shell-header";
import { ApplicationBrand } from "../../apps/workbench-web/src/components/application-brand";
import { ServerSpacesContent } from "../../apps/workbench-web/src/components/server-spaces-sidebar";
import type { ServerSpacesController } from "../../apps/workbench-web/src/runtime/use-server-spaces";
import { initializeAppearanceTheme } from "../../apps/workbench-web/src/appearance-theme";
import "../../apps/workbench-web/src/styles/app.scss";

initializeAppearanceTheme();

// Real Shell, real AppShellHeader projection and real Server drawer content.
// Only the Server directory transport is synthetic: geometry belongs to Shell.
const noop = () => {};
const controller = {
  hostId: "fixture",
  ownerKey: "fixture-scope",
  directory: {
    actorId: "human://fixture",
    spaces: [{ id: "join-smoke", name: "Join Smoke", role: "member", memberCount: 2, openContact: false }],
    assignments: [],
  },
  selected: "join-smoke",
  select: async () => true,
  command: async () => ({}),
  members: async () => [],
  refresh: async () => {},
  loading: false,
  error: null,
  unavailable: false,
} as unknown as ServerSpacesController;

declare global {
  interface Window {
    drawerBrandClicks: number;
  }
}

function Fixture() {
  const [open, setOpen] = useState(true);
  // A phone opens the drawer over the page, not over an already open floating
  // conversation sidebar; the query keeps both entry states reproducible.
  const [sidebarOpen, setSidebarOpen] = useState(
    () => new URLSearchParams(location.search).get("sidebar") !== "closed",
  );
  const clicks = useRef(0);
  window.drawerBrandClicks = clicks.current;
  return (
    <AppShell
      layoutScope="server-drawer-title"
      mainContentLayout="default"
      windowChrome={{ kind: "browser", platform: "linux", safeArea: { left: 0, right: 0 } }}
      sidebarOpen={sidebarOpen}
      sidebarWidth={240}
      onSidebarCollapse={() => setSidebarOpen(false)}
      onSidebarExpand={() => setSidebarOpen(true)}
      onSidebarResizeEnd={noop}
      rightPanel={null}
      rightPanelOpen={false}
      rightPanelFullWidth={false}
      onRightPanelOpenChange={noop}
      floatingSidebarHeader={() => null}
      leftPanel={<div style={{ padding: 12 }}>Conversations</div>}
      navigation={{ actions: [], onOpenSettings: noop, account: { snapshot: { phase: "anonymous" }, onOpen: noop } }}
      header={
        <AppShellHeader
          navigationBrand={
            <ApplicationBrand
              branding={{ id: "fixture.join", name: "JoinLighthouse", markUrl: "/opencraft-icon.svg" }}
              onHome={() => {
                clicks.current++;
                window.drawerBrandClicks = clicks.current;
              }}
            />
          }
          title="Workbench"
          project={null}
          sidebarOpen={sidebarOpen}
          rightPanelOpen={false}
          rightPanelFullWidth={false}
          showRightPanelAction={false}
          onToggleSidebar={() => setSidebarOpen((value) => !value)}
          onToggleRightPanel={noop}
          onHome={noop}
          canGoBack={false}
          canGoForward={false}
          onBack={noop}
          onForward={noop}
          navigationActions={["sidebar-toggle"]}
        />
      }
      serverDrawer={{
        open,
        onOpenChange: (next) => setOpen(next),
        label: "Servers",
        closeLabel: "Close Servers",
        openLabel: "Open Servers",
        content: (
          <ServerSpacesContent controller={controller} open={open} onClose={() => setOpen(false)} onSelected={noop} />
        ),
      }}
    >
      <main style={{ padding: 16 }}>Workbench page</main>
    </AppShell>
  );
}

createIntlTestRoot(document.getElementById("root")!).render(<Fixture />);

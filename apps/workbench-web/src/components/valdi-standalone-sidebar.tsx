import { useEffect, useMemo, useRef, useState } from "react";
import {
  ValdiSurface,
  WorkbenchSidebarSurface,
  type WorkbenchSidebarEntryItem,
  type WorkbenchSidebarProps,
} from "@opencraft/design-system-web/valdi";
import { useAppearanceTheme } from "../appearance-theme";
import { requestMobileHaptic } from "../runtime/mobile-valdi-bridge";
import { useValdiTouchDensity } from "../runtime/valdi-touch-density";
import type { ApplicationsSidebarBridgeValue } from "./applications-sidebar";
import { useShellPresentation } from "./shell-presentation";
import { mapValdiSidebarIcon, useValdiSidebarDockModel } from "./use-valdi-sidebar-dock-model";
import "./valdi-surfaces.scss";

export default function ValdiStandaloneModeSidebar({ bridge }: { readonly bridge: ApplicationsSidebarBridgeValue }) {
  const appearance = useAppearanceTheme();
  const touch = useValdiTouchDensity();
  const shell = useShellPresentation();
  const { dock, updateBridgeNode } = useValdiSidebarDockModel();
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [dismissOverlaysToken, setDismissOverlaysToken] = useState(0);
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!overlayOpen) return;
    const close = () => {
      setOverlayOpen(false);
      setDismissOverlaysToken((c) => c + 1);
    };
    const onPointerDown = (event: PointerEvent) => {
      const host = hostRef.current;
      const path = typeof event.composedPath === "function" ? event.composedPath() : [];
      if (host && (host.contains(event.target as Node | null) || path.includes(host))) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.stopPropagation();
      close();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [overlayOpen]);

  const valdiApplicationItems = useMemo(
    () =>
      bridge.items.map((item): WorkbenchSidebarEntryItem => ({
        id: item.id,
        title: item.title,
        icon: mapValdiSidebarIcon(item.icon),
        active: item.active,
      })),
    [bridge.items],
  );

  const viewModel = useMemo<WorkbenchSidebarProps>(
    () => ({
      dark: appearance.resolvedTheme === "dark",
      touch,
      mobileDrawer: Boolean(shell?.mobileSidebar),
      destinationMode: bridge.selected ? "applications" : bridge.settingsActive ? "settings" : "empty",
      applicationsTitle: bridge.title,
      applicationsReturnLabel: bridge.applicationsReturnLabel,
      returnToChatLabel: bridge.returnLabel,
      dismissOverlaysToken,
      onOverlayOpenChange: setOverlayOpen,
      applicationsEmptyText: bridge.emptyText,
      applicationItems: valdiApplicationItems,
      onSelectApplication: (id) => {
        bridge.items.find((i) => i.id === id)?.onInvoke();
      },
      settingsTitle: bridge.settingsTitle,
      settingsGroups: bridge.settingsGroups,
      onSelectSetting: bridge.onInvokeSetting,
      onReturnToContext: bridge.onReturnToChat,

      newTaskTitle: "",
      topEntries: [],
      onNewTask: bridge.onReturnToChat,
      onSelectEntry: () => {},
      tasksHeading: "",
      searchPlaceholder: "",
      clearSearchLabel: "",
      searchQuery: "",
      onSearchChange: () => {},
      filtersLabel: "",
      scopeLabel: "",
      recentScopeLabel: "",
      privateScopeLabel: "",
      accessScope: "recent",
      onChangeAccessScope: () => {},
      serverFilterHeading: "",
      serverOptions: [],
      selectedServerId: "",
      onSelectServerFilter: () => {},
      sections: [],
      catalogFeedbacks: [],
      cancelLabel: "",
      onOpenRowMenu: () => {},
      onDismissRowMenu: () => {},
      onInvokeRowAction: () => {},
      onToggleSection: () => {},
      onSelectThread: () => {},
      onSelectDraft: () => {},
      onToggleSubtree: () => {},
      onShowMore: () => {},
      onShowLess: () => {},
      onRetryCatalog: () => {},
      dock,
      onHaptic: (style: string) => {
        requestMobileHaptic(style === "warning" ? "warning" : style === "light" ? "light" : "selection");
      },
    }),
    [appearance.resolvedTheme, touch, shell?.mobileSidebar, bridge, valdiApplicationItems, dock, dismissOverlaysToken],
  );

  return (
    <div ref={hostRef} className="valdi-workbench-sidebar-host" data-valdi-unified-sidebar="true">
      {updateBridgeNode}
      <ValdiSurface
        component={WorkbenchSidebarSurface}
        viewModel={viewModel}
        className="valdi-workbench-sidebar-surface"
        data-testid="valdi-workbench-sidebar-surface"
      />
    </div>
  );
}

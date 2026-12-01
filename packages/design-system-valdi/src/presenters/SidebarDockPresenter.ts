export type SidebarDestinationTab = "context" | "applications" | "settings";

export interface SidebarDockSelectionState {
  readonly destinationMode: "context" | "applications" | "settings";
  readonly dockActiveId: "shell.home" | "shell.applications" | null;
  readonly dockSettingsActive: boolean;
}

export type SidebarSettingsTriggerEffect =
  | { readonly kind: "open-home"; readonly nextTab: SidebarDestinationTab }
  | { readonly kind: "set-tab"; readonly nextTab: SidebarDestinationTab }
  | { readonly kind: "open-settings"; readonly nextTab: SidebarDestinationTab };

/**
 * Resolves sidebar content mode and mutually-exclusive bottom dock highlights.
 * Mirrors Web `hostless-workbench.tsx` so `[🏠]`, `[⊞]` (Applications), and `[⚙️]` (Settings)
 * can never be highlighted simultaneously.
 */
export function resolveSidebarDockState(
  sidebarTab: SidebarDestinationTab,
  settingsRouteActive: boolean,
): SidebarDockSelectionState {
  const applicationsSelected = sidebarTab === "applications";
  const dockSettingsActive = sidebarTab === "settings" || (settingsRouteActive && !applicationsSelected);
  const destinationMode: SidebarDockSelectionState["destinationMode"] = applicationsSelected
    ? "applications"
    : dockSettingsActive
      ? "settings"
      : "context";
  const dockActiveId: SidebarDockSelectionState["dockActiveId"] = applicationsSelected
    ? "shell.applications"
    : !dockSettingsActive && sidebarTab === "context"
      ? "shell.home"
      : null;

  return {
    destinationMode,
    dockActiveId,
    dockSettingsActive,
  };
}

export function toggleApplicationsSidebarTab(currentTab: SidebarDestinationTab): SidebarDestinationTab {
  return currentTab === "applications" ? "context" : "applications";
}

export function reduceSidebarSettingsTrigger(
  sidebarTab: SidebarDestinationTab,
  settingsRouteActive: boolean,
): SidebarSettingsTriggerEffect {
  const { dockSettingsActive } = resolveSidebarDockState(sidebarTab, settingsRouteActive);
  if (dockSettingsActive) {
    return { kind: "open-home", nextTab: "context" };
  }
  if (settingsRouteActive) {
    return { kind: "set-tab", nextTab: "context" };
  }
  return { kind: "open-settings", nextTab: "context" };
}

import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { NavigationList, NavigationItem, NavigationEmpty } from "@opencraft/design-system-web/navigation";
import { useIntl } from "@opencraft/i18n/react";
import type { ExtensionContributionStore } from "@opencraft/extension-runtime";
import type { PlatformViewHost, PlatformViewRendererRegistry } from "@opencraft/extension-react";
import type { ApplicationRoute } from "../runtime/workbench-navigation";
import { projectMiniApps } from "../runtime/mini-apps";
import { useInternalDeveloperMode } from "../internal-developer-mode";
import { SidebarReturnToApp } from "./sidebar-return-to-app";
import { ShellPresentationContext, useShellPresentation } from "./shell-presentation";
import { type NavigationAction, NavigationIcon } from "./shell-navigation/navigation-action";
import "./applications-sidebar.scss";

export interface ApplicationsSidebarBridgeItem {
  readonly id: string;
  readonly title: string;
  readonly icon?: string;
  readonly active: boolean;
  readonly onInvoke: () => void;
}

export interface ApplicationsSidebarBridgeValue {
  readonly selected: boolean;
  readonly title: string;
  readonly returnLabel: string;
  readonly emptyText: string;
  readonly items: readonly ApplicationsSidebarBridgeItem[];
  readonly activeRoute: ApplicationRoute;
  readonly openView: (viewId: string, resourceUri?: string | null) => void;
  readonly openSettings?: (pageId: string) => void;
  readonly onReturnToChat: () => void;
}

export const ApplicationsSidebarBridgeContext = createContext<ApplicationsSidebarBridgeValue | null>(null);
export const useApplicationsSidebarBridge = () => useContext(ApplicationsSidebarBridgeContext);

function useProjectedApplicationItems({
  contributions,
  renderers,
  host,
  route,
  actions = [],
}: {
  readonly contributions: ExtensionContributionStore;
  readonly renderers: PlatformViewRendererRegistry;
  readonly host: PlatformViewHost;
  readonly route: ApplicationRoute;
  readonly actions?: readonly NavigationAction[];
}) {
  const intl = useIntl();
  const internal = useInternalDeveloperMode();
  const shell = useShellPresentation();
  const snapshot = useSyncExternalStore(contributions.subscribe, contributions.getSnapshot, contributions.getSnapshot);
  useSyncExternalStore(renderers.subscribe, renderers.getSnapshot, renderers.getSnapshot);

  return useMemo<readonly ApplicationsSidebarBridgeItem[]>(() => {
    const apps = projectMiniApps(snapshot, host.platform, internal, (type) => renderers.resolve(type) !== null);
    return [
      ...apps.map((app): ApplicationsSidebarBridgeItem => {
        const label = app.titleMessage ? intl.formatMessage(app.titleMessage) : app.title;
        const target = app.target;
        const active =
          target.kind === "view"
            ? route.kind === "extension-view" && route.viewId === target.viewId
            : route.kind === "settings" && route.slug === target.pageId;
        return {
          id: `miniapp:${app.id}`,
          title: label,
          icon: app.icon,
          active,
          onInvoke: () => {
            shell?.dismissSidebarAfterSelection();
            if (target.kind === "settings") host.openSettings?.(target.pageId);
            else host.openView(target.viewId);
          },
        };
      }),
      ...actions.map(
        (action): ApplicationsSidebarBridgeItem => ({
          id: `action:${action.id}`,
          title: action.title,
          icon: action.icon,
          active: Boolean(action.active),
          onInvoke: () => {
            shell?.dismissSidebarAfterSelection();
            action.onInvoke();
          },
        }),
      ),
    ];
  }, [snapshot, host, internal, renderers, intl, route, actions, shell]);
}

/** A list projection of the same installed applications used by the desktop. */
export function ApplicationsSidebar(props: {
  readonly contributions: ExtensionContributionStore;
  readonly renderers: PlatformViewRendererRegistry;
  readonly host: PlatformViewHost;
  readonly route: ApplicationRoute;
  readonly actions?: readonly NavigationAction[];
}) {
  const intl = useIntl();
  const items = useProjectedApplicationItems(props);
  const title = intl.formatMessage({ id: "navigation.applications", defaultMessage: "Applications" });
  return (
    <div className="applications-sidebar">
      <NavigationList inset="sidebar" label={title} className="applications-sidebar__list">
        {items.map((item) => (
          <NavigationItem
            key={item.id}
            type="button"
            aria-label={item.title}
            aria-current={item.active ? "page" : undefined}
            onClick={item.onInvoke}
          >
            <NavigationIcon name={item.icon} selected={item.active} />
            <span data-navigation-label="">{item.title}</span>
          </NavigationItem>
        ))}
      </NavigationList>
      {items.length === 0 ? (
        <NavigationEmpty className="applications-sidebar__empty">
          {intl.formatMessage({ id: "overhome.empty", defaultMessage: "Your apps will appear here." })}
        </NavigationEmpty>
      ) : null}
    </div>
  );
}

/** Applications and route context occupy the same sidebar slot exclusively. */
export function ApplicationsSidebarFrame({
  children,
  selected,
  settingsContent,
  onReturnToChat,
  ...props
}: Parameters<typeof ApplicationsSidebar>[0] & {
  readonly children?: ReactNode;
  readonly selected: boolean;
  readonly settingsContent?: ReactNode;
  readonly onReturnToChat: () => void;
}) {
  const intl = useIntl();
  const shell = useShellPresentation();
  const items = useProjectedApplicationItems(props);
  const bridge = useMemo<ApplicationsSidebarBridgeValue>(
    () => ({
      selected,
      title: intl.formatMessage({ id: "navigation.applications", defaultMessage: "Applications" }),
      returnLabel: intl.formatMessage({ id: "settings.back", defaultMessage: "Back to app" }),
      emptyText: intl.formatMessage({ id: "overhome.empty", defaultMessage: "Your apps will appear here." }),
      items,
      activeRoute: props.route,
      openView: props.host.openView,
      openSettings: props.host.openSettings,
      onReturnToChat,
    }),
    [selected, intl, items, props.route, props.host.openView, props.host.openSettings, onReturnToChat],
  );

  // When children (<Sidebar />) is mounted and we are not showing Settings categories,
  // <Sidebar /> renders both "context" and "applications" inside a single Valdi root!
  if (!settingsContent && children) {
    return (
      <div
        className="applications-sidebar-frame"
        data-sidebar-destination={selected ? "applications" : "context"}
        data-valdi-unified-sidebar="true"
      >
        {selected ? <SidebarReturnToApp onReturn={onReturnToChat} /> : null}
        <div className="applications-sidebar-frame__context">
          <ApplicationsSidebarBridgeContext.Provider value={bridge}>
            <ShellPresentationContext.Provider value={selected && shell ? { ...shell, sidebarActionHost: null } : shell}>
              {children}
            </ShellPresentationContext.Provider>
          </ApplicationsSidebarBridgeContext.Provider>
        </div>
      </div>
    );
  }

  return (
    <div
      className="applications-sidebar-frame"
      data-sidebar-destination={selected ? "applications" : settingsContent ? "settings" : "context"}
    >
      <div className="applications-sidebar-frame__catalog" hidden={!selected}>
        <ApplicationsSidebar {...props} />
        {selected ? <SidebarReturnToApp onReturn={onReturnToChat} /> : null}
      </div>
      {settingsContent ? <div className="applications-sidebar-frame__context">{settingsContent}</div> : null}
    </div>
  );
}

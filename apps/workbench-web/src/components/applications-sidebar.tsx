import {
  createContext,
  isValidElement,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  IconName,
  WorkbenchSidebarEntryItem,
  WorkbenchSidebarSettingsGroup,
} from "@opencraft/design-system-web/valdi";
import { NavigationList, NavigationItem, NavigationEmpty } from "@opencraft/design-system-web/navigation";
import { useIntl } from "@opencraft/i18n/react";
import type { ExtensionContributionStore } from "@opencraft/extension-runtime";
import type { PlatformViewHost, PlatformViewRendererRegistry } from "@opencraft/extension-react";
import { useInternalDeveloperMode } from "../internal-developer-mode";
import { projectMiniApps } from "../runtime/mini-apps";
import type { ApplicationRoute } from "../runtime/workbench-navigation";
import { SettingsSidebarNavigation } from "./settings-sidebar-navigation";
import { SidebarReturnToApp } from "./sidebar-return-to-app";
import { ShellPresentationContext, useShellNavigationBridge, useShellPresentation } from "./shell-presentation";
import { type NavigationAction, NavigationIcon } from "./shell-navigation/navigation-action";
import "./applications-sidebar.scss";
import "./valdi-surfaces.scss";

const LazyValdiStandaloneModeSidebar = lazy(() => import("./valdi-standalone-sidebar"));

export interface ApplicationsSidebarBridgeItem {
  readonly id: string;
  readonly title: string;
  readonly icon?: string;
  readonly active: boolean;
  readonly onInvoke: () => void;
}

export interface ApplicationsSidebarBridgeValue {
  readonly selected: boolean;
  readonly settingsActive: boolean;
  readonly title: string;
  readonly settingsTitle: string;
  readonly applicationsReturnLabel: string;
  readonly returnLabel: string;
  readonly emptyText: string;
  readonly items: readonly ApplicationsSidebarBridgeItem[];
  readonly settingsGroups: readonly WorkbenchSidebarSettingsGroup[];
  readonly onInvokeSetting: (id: string) => void;
  readonly activeRoute: ApplicationRoute;
  readonly openView: (viewId: string, resourceUri?: string | null) => void;
  readonly openSettings?: (pageId: string) => void;
  readonly onReturnToChat: () => void;
}

export const ApplicationsSidebarBridgeContext = createContext<ApplicationsSidebarBridgeValue | null>(null);
export const useApplicationsSidebarBridge = () => useContext(ApplicationsSidebarBridgeContext);

function inferWorkbenchSettingIcon(wbIcon: string): IconName {
  switch (wbIcon) {
    case "chat":
    case "message-circle":
      return "chat";
    case "appearance":
      return "appearance";
    case "keyboard":
    case "shortcuts":
      return "keyboard";
    case "microphone":
    case "audio":
      return "mic";
    case "sliders":
      return "slider";
    case "archive":
      return "archive";
    case "database":
      return "database";
    case "activity":
    case "gauge":
    case "token-usage":
      return "gauge";
    case "puzzle":
    case "extensions":
    case "plugins":
      return "puzzle";
    case "server":
    case "cpu":
    case "hard-drive":
      return "server";
    case "laptop":
    case "desktop":
    case "monitor":
      return "laptop";
    case "sparkles":
    case "star":
      return "sparkle";
    default:
      return "gear";
  }
}

function inferSettingsItemIcon(button: HTMLButtonElement, title: string): IconName {
  const wbIcon = button.querySelector<HTMLElement>("[data-workbench-icon]")?.getAttribute("data-workbench-icon");
  if (wbIcon && wbIcon !== "unknown") return inferWorkbenchSettingIcon(wbIcon);
  const lower = title.toLocaleLowerCase();
  if (lower.includes("chat") || lower.includes("聊天") || lower.includes("对话")) return "chat";
  if (lower.includes("appearance") || lower.includes("外观")) return "sunMax";
  if (lower.includes("plugin") || lower.includes("插件") || lower.includes("extension")) return "puzzle";
  if (lower.includes("shortcut") || lower.includes("快捷键") || lower.includes("keyboard")) return "keyboard";
  if (lower.includes("archiv") || lower.includes("归档")) return "archive";
  if (lower.includes("token") || lower.includes("用量") || lower.includes("usage")) return "gauge";
  if (lower.includes("voice") || lower.includes("语音") || lower.includes("speech")) return "mic";
  if (lower.includes("machine") || lower.includes("机器") || lower.includes("server") || lower.includes("服务器"))
    return "server";
  if (lower.includes("ssh") || lower.includes("key") || lower.includes("密钥")) return "key";
  if (lower.includes("remote") || lower.includes("远程")) return "link";
  if (lower.includes("update") || lower.includes("更新")) return "refresh";
  if (lower.includes("model") || lower.includes("模型") || lower.includes("lab") || lower.includes("valdi"))
    return "sparkle";
  if (lower.includes("sqlite") || lower.includes("database")) return "layers";
  return "gear";
}

function useProjectedSettingsDom(probeNode: HTMLDivElement | null, enabled: boolean) {
  const [groups, setGroups] = useState<readonly WorkbenchSidebarSettingsGroup[]>([]);

  useLayoutEffect(() => {
    if (!enabled || !probeNode) {
      setGroups((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const sync = () => {
      const nextGroups: Array<{ id: string; title?: string; items: WorkbenchSidebarEntryItem[] }> = [];
      let currentGroup: { id: string; title?: string; items: WorkbenchSidebarEntryItem[] } = {
        id: "group-0",
        items: [],
      };
      let buttonIndex = 0;

      const walker = document.createTreeWalker(probeNode, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode() as Element | null;
      while (node) {
        if (
          node.classList.contains("settings-page__navigation-heading") ||
          node.classList.contains("management-navigation__dialog-title")
        ) {
          const headingText = node.textContent?.trim();
          if (headingText) {
            if (currentGroup.items.length > 0 || currentGroup.title) {
              nextGroups.push(currentGroup);
            }
            currentGroup = {
              id: `group-${nextGroups.length + 1}-${headingText}`,
              title: headingText,
              items: [],
            };
          }
        } else if (node instanceof HTMLButtonElement && !node.classList.contains("settings-page__back")) {
          const idx = buttonIndex++;
          const labelSpan = node.querySelector<HTMLElement>("[data-navigation-label]");
          const badgeNode = node.querySelector<HTMLElement>(".settings-machines-count, .ui-navigation-count");
          const badge = badgeNode?.textContent?.trim() || undefined;
          let title = labelSpan?.textContent?.trim() ?? "";
          if (!title) {
            const clone = node.cloneNode(true) as HTMLElement;
            clone.querySelectorAll(".settings-machines-count, .ui-navigation-count").forEach((el) => el.remove());
            title = clone.textContent?.trim() ?? "";
          }
          if (title) {
            const stableId = `${currentGroup.title ?? "root"}:${title}:${idx}`;
            const lookupKey = `${currentGroup.title ?? "root"}:${title}`;
            node.dataset.valdiProjectedSettingKey = lookupKey;
            currentGroup.items.push({
              id: lookupKey || stableId,
              title,
              icon: inferSettingsItemIcon(node, title),
              active: node.getAttribute("aria-current") === "page",
              badge,
            });
          }
        }
        node = walker.nextNode() as Element | null;
      }

      if (currentGroup.items.length > 0) {
        nextGroups.push(currentGroup);
      }

      setGroups((prev) => {
        const prevSig = JSON.stringify(prev);
        const nextSig = JSON.stringify(nextGroups);
        return prevSig === nextSig ? prev : nextGroups;
      });
    };

    sync();
    const observer = new MutationObserver(sync);
    observer.observe(probeNode, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-current", "aria-label"],
    });
    return () => observer.disconnect();
  }, [enabled, probeNode]);

  const invokeSetting = useCallback(
    (id: string) => {
      const btn = probeNode?.querySelector<HTMLButtonElement>(
        `button[data-valdi-projected-setting-key="${CSS.escape(id)}"]`,
      );
      btn?.click();
    },
    [probeNode],
  );

  return { groups, invokeSetting };
}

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
      ...actions.map((action): ApplicationsSidebarBridgeItem => ({
        id: `action:${action.id}`,
        title: action.title,
        icon: action.icon,
        active: Boolean(action.active),
        onInvoke: () => {
          shell?.dismissSidebarAfterSelection();
          action.onInvoke();
        },
      })),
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

/** Applications, Settings categories, and route context share one unified Valdi sidebar root. */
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
  const navBridge = useShellNavigationBridge();
  const items = useProjectedApplicationItems(props);
  const [settingsProbeNode, setSettingsProbeNode] = useState<HTMLDivElement | null>(null);
  const settingsProbeRef = useCallback((node: HTMLDivElement | null) => {
    setSettingsProbeNode(node);
  }, []);

  const isRouteSettingsChild =
    props.route.kind === "settings" &&
    !selected &&
    !settingsContent &&
    isValidElement(children) &&
    children.type === SettingsSidebarNavigation;

  const activeSettingsSource = settingsContent ?? (isRouteSettingsChild ? children : null);
  const settingsActive = !selected && Boolean(activeSettingsSource);

  const { groups: settingsGroups, invokeSetting } = useProjectedSettingsDom(
    settingsProbeNode,
    Boolean(activeSettingsSource),
  );

  const bridge = useMemo<ApplicationsSidebarBridgeValue>(
    () => ({
      selected,
      settingsActive,
      title: intl.formatMessage({ id: "navigation.applications", defaultMessage: "Applications" }),
      settingsTitle: intl.formatMessage({ id: "settings.title", defaultMessage: "Settings" }),
      applicationsReturnLabel: intl.formatMessage({ id: "navigation.home", defaultMessage: "Home" }),
      returnLabel: intl.formatMessage({ id: "settings.back", defaultMessage: "Back to app" }),
      emptyText: intl.formatMessage({ id: "overhome.empty", defaultMessage: "Your apps will appear here." }),
      items,
      settingsGroups,
      onInvokeSetting: invokeSetting,
      activeRoute: props.route,
      openView: props.host.openView,
      openSettings: props.host.openSettings,
      onReturnToChat,
    }),
    [
      selected,
      settingsActive,
      intl,
      items,
      settingsGroups,
      invokeSetting,
      props.route,
      props.host.openView,
      props.host.openSettings,
      onReturnToChat,
    ],
  );

  const hasSidebarChild = Boolean(children) && !isRouteSettingsChild;
  const shouldMountStandalone = !hasSidebarChild && (selected || settingsActive || Boolean(navBridge?.dockConfig));
  const claimBridge = navBridge?.setUnifiedValdiClaimed;

  useLayoutEffect(() => {
    if (!shouldMountStandalone || !claimBridge) return;
    claimBridge(true);
    return () => claimBridge(false);
  }, [shouldMountStandalone, claimBridge]);

  return (
    <div
      className="applications-sidebar-frame"
      data-sidebar-destination={selected ? "applications" : settingsActive ? "settings" : "context"}
    >
      {activeSettingsSource ? (
        <div ref={settingsProbeRef} hidden aria-hidden="true">
          {activeSettingsSource}
        </div>
      ) : null}

      {selected || settingsActive ? <SidebarReturnToApp onReturn={onReturnToChat} /> : null}

      <div className="applications-sidebar-frame__context">
        <ApplicationsSidebarBridgeContext.Provider value={bridge}>
          <ShellPresentationContext.Provider
            value={selected || settingsActive ? (shell ? { ...shell, sidebarActionHost: null } : shell) : shell}
          >
            {hasSidebarChild ? (
              children
            ) : shouldMountStandalone ? (
              <Suspense fallback={<div className="valdi-workbench-sidebar-host" data-valdi-unified-sidebar="true" />}>
                <LazyValdiStandaloneModeSidebar bridge={bridge} />
              </Suspense>
            ) : null}
          </ShellPresentationContext.Provider>
        </ApplicationsSidebarBridgeContext.Provider>
      </div>
    </div>
  );
}

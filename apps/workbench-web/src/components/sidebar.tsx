import { lazy, memo, Suspense, useLayoutEffect, type ReactNode } from "react";
import type { ThreadBadgeContribution, ThreadListGroupingContribution } from "@opencraft/extension-react";
import type { SidebarEntity, SidebarEntityCreationCommand, SidebarLayoutStore } from "@opencraft/sidebar-layout";
import type { ServerRouteLocality, ThreadServerOrigin, WorkbenchThread } from "@opencraft/workbench-runtime";
import type { HostThreadCatalogState } from "../runtime/thread-catalog-query";
import { useShellNavigationBridge } from "./shell-presentation";
import type { NavigationAction as SidebarActionItem } from "./shell-navigation/navigation-action";
import type { ThreadActionCallbacks, ThreadActionCapabilities } from "./thread-management";
import "./valdi-surfaces.scss";

export type { NavigationAction as SidebarActionItem } from "./shell-navigation/navigation-action";

const LazySidebarValdiImpl = lazy(() => import("./sidebar-valdi-impl"));

export interface SidebarThread extends WorkbenchThread {
  readonly schedule?: import("@opencraft/appserver-protocol").ConversationScheduleSummary;
  readonly goalActive?: boolean;
  readonly interactionAvailable?: boolean;
  readonly offlinePreviewable?: boolean;
  readonly connectionHostId: string;
  readonly connectionHostLabel: string;
  readonly serverOrigin: ThreadServerOrigin;
  readonly serverRouteLocality: ServerRouteLocality;
}

export interface SidebarCatalogItem {
  readonly presentation?: "section" | "entry";
  readonly id: string;
  readonly title: string;
  readonly icon?: string;
  readonly initiallyCollapsed?: boolean;
  readonly action?: ReactNode;
  readonly content: ReactNode;
}

export interface SidebarProps {
  threads: readonly SidebarThread[];
  directoryThreads?: readonly SidebarThread[];
  pendingDraftRows?: readonly {
    key: string;
    title: string;
    serverId: string;
    active: boolean;
    onSelect: () => Promise<boolean>;
  }[];
  activeHostId: string;
  activeThreadId: string;
  pendingHostId?: string | null;
  pendingThreadId?: string | null;
  primaryActions?: readonly SidebarActionItem[];
  footerActions?: readonly SidebarActionItem[];
  footerAccessory?: ReactNode;
  managementNavigation?: ReactNode;
  catalogs?: readonly SidebarCatalogItem[];
  bots?: readonly SidebarEntity[];
  sidebarLayout: SidebarLayoutStore;
  botCreation?: SidebarEntityCreationCommand | null;
  onSelectThread(hostId: string, id: string): void | boolean | Promise<boolean>;
  onNewTask(): void;
  onOpenSettings(): void;
  showFooter?: boolean;
  showStart?: boolean;
  searchInDialog?: boolean;
  showNewChat?: boolean;
  showScheduled?: boolean;
  threadActions?: ThreadActionCallbacks;
  threadBadge?: ThreadBadgeContribution | null;
  threadListGrouping?: ThreadListGroupingContribution | null;
  threadCapabilities?(hostId: string, threadId?: string): ThreadActionCapabilities;
  pendingTitle?(hostId: string, threadId: string): string | null;
  threadCatalogs?: readonly HostThreadCatalogState[];
  onRetryThreadCatalog?(hostId: string): void;
  onLoadMoreThreadCatalog?(): void;
  threadCatalogDiscovery?: "loading" | "error" | null;
  onRetryThreadCatalogDiscovery?(): void;
}

export const Sidebar = memo(function Sidebar(props: SidebarProps) {
  const claimBridge = useShellNavigationBridge()?.setUnifiedValdiClaimed;
  useLayoutEffect(() => {
    if (!claimBridge) return;
    claimBridge(true);
    return () => claimBridge(false);
  }, [claimBridge]);

  return (
    <Suspense fallback={<div className="valdi-workbench-sidebar-host" data-valdi-unified-sidebar="true" />}>
      <LazySidebarValdiImpl {...props} />
    </Suspense>
  );
});

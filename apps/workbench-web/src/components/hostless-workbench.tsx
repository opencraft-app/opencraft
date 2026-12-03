import { AppShellStandardPage } from "./app-shell-standard-page";
import { SettingsSidebarNavigation } from "./settings-sidebar-navigation";
import { DEFAULT_APPLICATION_BRANDING } from "@opencraft/extension-contract";
import { ApplicationBrand } from "./application-brand";
import { browserServerContext } from "../runtime/server-context";
import { routeStackPresentation } from "./route-stack-motion";
import { RouteViewStack } from "./route-view-stack";
import { ConversationSearch } from './conversation-search';
import { channelSearchSource } from '../runtime/channel-search-contribution';
import { useTurnNotifications } from "../runtime/turn-notifications-context";
import { projectMiniApps, OVERHOME_VIEW_ID } from "../runtime/mini-apps";
import { ApplicationRouteMotion, useApplicationDesktopBackdrop } from "./application-desktop-motion";
import { ScheduledTaskCatalogContext, type ScheduledTaskCatalog } from "../runtime/scheduled-task-catalog-context";
import { useIntl } from "@opencraft/i18n/react";
import {
  mobileContainer,
  mobileContainerSupportsValdiNativeOverlay,
  reloadMobileWorkbench,
  reportMobileSurfaceState,
} from "../runtime/mobile-container";
import { groupWorkInMachines } from "../runtime/work-in-presentation";
import { QueryClientProvider } from "@tanstack/react-query";
import type { PlatformViewHost } from "@opencraft/extension-react";
import {
  useCallback,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

import {
  setAppearanceThemeId,
  setThemePreference,
  useAppearanceTheme,
} from "../appearance-theme";
import {
  HostlessServicesProvider,
  type HostlessWebWorkbenchApplicationSupervisor,
} from "../runtime/appserver-runtime-context";
import { useExtensionWorkbenchProjection } from "../runtime/extension-workbench-projection";
import { getWindowChromePolicy, useWindowChrome } from "../window-chrome";
import { AppShell } from "./app-shell";
import { InternalDeveloperModeGate } from "./internal-developer-mode-gate";
import { useInternalDeveloperMode } from "../internal-developer-mode";
import { isWorkbenchToolPage } from "../runtime/workbench-tool-pages";
import { WorkbenchToolNavigation } from "./workbench-tool-navigation";
import {
  ManagementSettingsContent,
  ModalHost,
  showAnnouncementLab,
  type ModalRequest,
  useAnnouncementModalRequests,
} from "./modal";
import {
  AppShellHeader,
  AppShellNavigationControls,
} from "./app-shell-header";
import {
  AppShellRouteRegionsProvider,
  appShellPlatformViewRegions,
  useAppShellViewRegions,
  useAppShellRouteHeader,
} from "./app-shell-route-regions";
import { Sidebar } from "./sidebar";
import { ApplicationsSidebarFrame } from "./applications-sidebar";
import { useResponsiveSidebarDock } from "./use-responsive-sidebar-dock";
import { usePersistedSidebarWidth } from "./use-persisted-sidebar-width";

const WelcomeChoices = lazy(async () => {
  const module = await import("./desktop-welcome");
  return { default: module.WelcomeChoices };
});

const RemoteWorkbenchWelcome = lazy(async () => {
  const module = await import("./remote-workbench-welcome");
  return { default: module.RemoteWorkbenchWelcome };
});

const MobileWorkbenchWelcome = lazy(async () => {
  const module = await import("./mobile-workbench-welcome");
  return { default: module.MobileWorkbenchWelcome };
});

const SettingsContent = lazy(async () => {
  const module = await import("./settings-page");
  return { default: module.SettingsContent };
});

const EMPTY_SCHEDULE_CATALOG: ScheduledTaskCatalog = {
  scheduleCatalogs: [], threads: [], discovery: null, retryDiscovery: async () => {}, openConversation: async () => false,
};

/** Zero-Host projection; standalone Web offers explicit setup without creating a Host. */
export function HostlessWorkbench({
  supervisor,
}: {
  readonly supervisor: HostlessWebWorkbenchApplicationSupervisor;
}) {
  const intl = useIntl();
  const [searchOpen,setSearchOpen]=useState(false);
  const nativeSearch=useSyncExternalStore(supervisor.channelSearch.subscribe,supervisor.channelSearch.getSnapshot).contribution;
  const searchSources=useMemo(()=>nativeSearch?[channelSearchSource(nativeSearch,intl.formatMessage({id:'im.search.source',defaultMessage:'Group messages'}))]:[],[nativeSearch,intl]);
  const internalDeveloperMode = useInternalDeveloperMode();
  const [sidebarDestination, setSidebarDestination] = useState<"context" | "applications" | "settings">("context");
  const applicationsSelected = sidebarDestination === "applications";
  const [accountOpen, setAccountOpen] = useState(false);
  const appearance = useAppearanceTheme();
  const turnNotifications = useTurnNotifications();
  const windowChrome = useWindowChrome();
  const chromePolicy = getWindowChromePolicy(windowChrome);
  const { sidebarOpen, setSidebarOpen } = useResponsiveSidebarDock();
  const { width: sidebarWidth, commit: commitSidebarWidth } = usePersistedSidebarWidth();
  const navigation = supervisor.navigation;
  const navigationSnapshot = useSyncExternalStore(navigation.subscribe, navigation.getSnapshot, navigation.getSnapshot);
  const applicationRoute = navigationSnapshot.applicationRoute;
  const desktopBackdrop = useApplicationDesktopBackdrop(applicationRoute);
  const routeHeader = useAppShellRouteHeader(JSON.stringify(applicationRoute));
  const settingsSection = applicationRoute.kind === "settings" ? applicationRoute.slug : null;
  const settingsOpen = settingsSection !== null;
  const settingsContributionSnapshot = useSyncExternalStore(
    supervisor.extensions.contributions.subscribe,
    supervisor.extensions.contributions.getSnapshot,
    supervisor.extensions.contributions.getSnapshot,
  );
  const selectedSettingsContribution = settingsContributionSnapshot.settingsPages.find(
    ({ contribution }) => contribution.id === settingsSection,
  )?.contribution ?? null;
  const managementSettingsOpen = settingsOpen
    && selectedSettingsContribution?.management !== undefined;
  const standaloneManagementOpen = managementSettingsOpen
    && settingsSection !== null
    && isWorkbenchToolPage(selectedSettingsContribution);
  const routeSettingsOpen = settingsOpen && !managementSettingsOpen;
  const profileSnapshot = useSyncExternalStore(
    supervisor.hostProfiles.subscribe,
    supervisor.hostProfiles.getSnapshot,
    supervisor.hostProfiles.getSnapshot,
  );
  const environmentSnapshot = useSyncExternalStore(supervisor.environmentDirectory.subscribe, supervisor.environmentDirectory.getSnapshot, supervisor.environmentDirectory.getSnapshot);
  const machines = useMemo(() => groupWorkInMachines(profileSnapshot.profiles, environmentSnapshot.entries), [profileSnapshot.profiles, environmentSnapshot.entries]);
  useEffect(() => {
    if (profileSnapshot.profiles.some((profile) => profile.enabled && profile.hideFromNewChat !== true) && !reloadMobileWorkbench()) window.location.reload();
  }, [profileSnapshot]);

  useLayoutEffect(() => {
    document.documentElement.style.setProperty(
      "--opencraft-sidebar-preferred-width",
      `${sidebarWidth}px`,
    );
    return () => {
      document.documentElement.style.removeProperty(
        "--opencraft-sidebar-preferred-width",
      );
    };
  }, [sidebarWidth]);

  const openSettings = useCallback((...args: Parameters<typeof navigation.openSettings>) => { setSidebarDestination("context"); navigation.openSettings(...args); }, [navigation]);
  const openConversationSidebar = useCallback(() => { setSidebarDestination("context"); navigation.openChat(); }, [navigation]);
  useEffect(() => { if (routeSettingsOpen) setSidebarDestination("context"); }, [routeSettingsOpen]);
  const closeApplicationRoute = navigation.openChat;
  const openExtensionView = navigation.openExtensionView;
  const replaceExtensionViewResource = navigation.replaceExtensionViewResource;
  const pushExtensionViewResource = navigation.pushExtensionViewResource;
  const extensionHost = useMemo<PlatformViewHost>(() => ({
    platform: (globalThis as typeof globalThis & { opencraftDesktop?: { readonly kind?: string } })
      .opencraftDesktop?.kind === "electron" ? "electron" : "web",
    activeHostId: "",
    profiles: profileSnapshot.profiles,
    ensureRuntimeReady: async (hostId) => { await supervisor.agentRuntimes.ensureReady(hostId); },
    authentication: supervisor.authenticationFlows,
    provisionHost: supervisor.provisionHost,
    removeHost: supervisor.removeHost,
    openView: openExtensionView,
    openSettings: (section: string) => { setAccountOpen(false); navigation.openSettings(section); },
    registerNavigationGuard: navigation.registerNavigationGuard,
    pushViewResource: pushExtensionViewResource,
    replaceViewResource: replaceExtensionViewResource,
    prepareImageUpload: async (blob) => (await supervisor.images.compress(blob)).blob,
  }), [applicationRoute, profileSnapshot.profiles, supervisor]);
  const extensionViewRegions = useAppShellViewRegions(supervisor.composerActionRenderers, "all", extensionHost);
  const extensionProjection = useExtensionWorkbenchProjection({
    regions: extensionViewRegions,
    contributions: supervisor.extensions.contributions,
    renderers: supervisor.platformViewRenderers,
    accounts: supervisor.platformAccounts,
    host: extensionHost,
    applicationRoute,
    internalDeveloperMode,
    openSettings: navigation.openSettings,
    openView: openExtensionView,
  });
  useEffect(() => {
    if (applicationRoute.kind === "extension-view" && extensionProjection.activeView === null) {
      closeApplicationRoute();
    }
  }, [applicationRoute.kind, extensionProjection.activeView]);
  useEffect(() => {
    if (extensionProjection.account?.snapshot.phase === "anonymous" && extensionProjection.account.provider.signInViewId) setAccountOpen(false);
  }, [extensionProjection.account?.snapshot.phase, extensionProjection.account?.provider]);
  const authenticationPresentation = useAuthenticationPresentation(supervisor.authenticationFlows, extensionProjection.account, JSON.stringify(applicationRoute));
  const sharedSidebarOpen = sidebarOpen;
  const selectSettingsSection = (section: string, mode?: "push" | "replace") => openSettings(section, mode);
  const collapseSidebar = useCallback(() => setSidebarOpen(false), [setSidebarOpen]);
  const expandSidebar = useCallback(() => setSidebarOpen(true), [setSidebarOpen]);
  const { canGoBack, canGoForward } = navigationSnapshot;
  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => !open);
  }, [setSidebarOpen]);
  const canReturn = navigationSnapshot.canReturn === true && !routeHeader.suppressReturn;
  const navigateBack = canReturn ? navigation.returnToParent : navigation.back;
  const navigateForward = navigation.forward;
  const applicationDesktopOpen = applicationRoute.kind === "extension-view" && applicationRoute.viewId === OVERHOME_VIEW_ID;
  const headerNavigationActions = chromePolicy.leadingNavigationActions.map(action =>
    applicationDesktopOpen && action === "sidebar-toggle" ? "home" as const : action);
  const viewTitleMessage = extensionProjection.activeView?.titleMessage;
  const viewTitle = viewTitleMessage ? intl.formatMessage(viewTitleMessage) : extensionProjection.activeView?.title;
  const branding = useSyncExternalStore(supervisor.applicationBranding.subscribe, supervisor.applicationBranding.getSnapshot).contribution ?? DEFAULT_APPLICATION_BRANDING;
  const header = (
    <AppShellHeader
      navigationBrand={browserServerContext() ? <ApplicationBrand branding={branding} onHome={openConversationSidebar} /> : undefined}
      title={
        applicationRoute.kind === "extension-view"
          ? (viewTitle ?? null)
          : null
      }
      project={null}
      sidebarOpen={sharedSidebarOpen}
      rightPanelOpen={false}
      rightPanelFullWidth={false}
      showRightPanelAction={false}
      onToggleSidebar={toggleSidebar}
      onToggleRightPanel={() => undefined}
      onHome={openConversationSidebar}
      canGoBack={canReturn || canGoBack}
            canReturn={canReturn}
      canGoForward={canGoForward}
      onBack={navigateBack}

      onForward={navigateForward}
      navigationActions={headerNavigationActions}
      routeHeaderActive={routeHeader.active}
      routeHeaderHostRef={routeHeader.hostRef}
    />
  );
  const settingsNavigation = (
    <SettingsSidebarNavigation
      section={settingsSection}
      choosingSection={sidebarDestination === "settings"}
      managementOpen={managementSettingsOpen}
      onSectionChange={selectSettingsSection}
      extensionContributions={supervisor.extensions.contributions}
      profiles={profileSnapshot.profiles}
      machines={machines}
      activeHostId=""
      onBack={openConversationSidebar}
    />
  );
  const miniAppSettingsOpen = projectMiniApps(settingsContributionSnapshot, extensionHost.platform, internalDeveloperMode,
    type => supervisor.platformViewRenderers.resolve(type) !== null).some(app => app.target.kind === "settings"
      && applicationRoute.kind === "settings" && app.target.pageId === applicationRoute.slug);
  const leftPanel = miniAppSettingsOpen ? null : routeSettingsOpen ? settingsNavigation : (
    <Sidebar
      activeHostId=""
      activeThreadId=""
      managementNavigation={applicationRoute.kind === "conversation" || standaloneManagementOpen ? (
        <WorkbenchToolNavigation
          section={standaloneManagementOpen ? settingsSection : null}
          extensionContributions={supervisor.extensions.contributions}
          onSectionChange={selectSettingsSection}
        />
      ) : null}
      showFooter={false}
      catalogs={extensionProjection.catalogs}
      bots={extensionProjection.bots}
      sidebarLayout={supervisor.sidebarLayout}
      onNewTask={closeApplicationRoute}
      onOpenSettings={() => openSettings()}
      onSelectThread={() => undefined}
      threads={[]}
    />
  );
  const settingsContent = settingsOpen ? (
    <Suspense
      fallback={
        <div className="settings-page-loading" role="status">
          Loading settings…
        </div>
      }
    >
      <SettingsContent
        section={settingsSection ?? "appearance"}
        observeMachineConnections={false}
        onSectionChange={selectSettingsSection}
        activeHostId=""
        extensionContributions={supervisor.extensions.contributions}
        extensionRuntime={supervisor.extensions}
        extensionManager={supervisor.extensionManager}
        onProvisionHost={supervisor.provisionHost}
        hostProfiles={supervisor.hostProfiles}
        onOpenView={openExtensionView}
        onPushViewResource={pushExtensionViewResource}
        onReplaceViewResource={replaceExtensionViewResource}
        onRemove={supervisor.removeHost}
        onThemeChange={setAppearanceThemeId}
        onThemePreferenceChange={setThemePreference}
        onOpenAnnouncementLab={() => {
          void showAnnouncementLab(supervisor.extensions.announcements);
        }}
        platformViewRenderers={supervisor.platformViewRenderers}
        regions={appShellPlatformViewRegions}
        profiles={profileSnapshot.profiles}
        machines={machines}
        themeId={appearance.themeId}
        themePreference={appearance.preference}
        themes={appearance.availableThemes}
      />
    </Suspense>
  ) : null;
  const modalRequests: ModalRequest[] = [];
  const announcementModalRequests = useAnnouncementModalRequests(supervisor.extensions.announcements);
  if (managementSettingsOpen && !standaloneManagementOpen) {
    modalRequests.push({
      id: "management-settings",
      label: "Hermes settings",
      size: "workspace",
      className: "management-settings-dialog",
      dismissOnOutsidePress: false,
      content: (
        <ManagementSettingsContent navigation={settingsNavigation}>
          {settingsContent}
        </ManagementSettingsContent>
      ),
      onDismiss: () => {
        closeApplicationRoute();
      },
    });
  }
  if (accountOpen && extensionProjection.account !== null) {
    modalRequests.push({
      id: "account",
      label: "Account Settings",
      appearance: "utility",
      returnFocus: () => [...document.querySelectorAll<HTMLButtonElement>('.shell-navigation__entrance[data-surface="account"]')].find(button => button.getClientRects().length > 0) ?? null,
      size: "wide",
      dismissOnOutsidePress: false,
      content: extensionProjection.account.content,
      onDismiss: () => setAccountOpen(false),
    });
  }
  if (authenticationPresentation.modal) modalRequests.push(authenticationPresentation.modal);
  modalRequests.push(...announcementModalRequests);

  const isMobileWelcomeSurface = Boolean(
    mobileContainer()
    && !routeSettingsOpen
    && !standaloneManagementOpen
    && applicationRoute.kind !== "extension-view"
    && !extensionProjection.emptyWorkbenchNode,
  );
  const isStandaloneRemoteWelcome = Boolean(
    !mobileContainer()
    && typeof document !== "undefined"
    && document.getElementById("opencraft-deployment-config") !== null
    && !routeSettingsOpen
    && !standaloneManagementOpen
    && applicationRoute.kind !== "extension-view"
    && !extensionProjection.emptyWorkbenchNode,
  );
  useEffect(() => {
    reportMobileSurfaceState(isMobileWelcomeSurface ? "welcome" : "workbench");
  }, [isMobileWelcomeSurface]);
  const nativeValdiOwnsWelcome = isMobileWelcomeSurface && mobileContainerSupportsValdiNativeOverlay();

  if (isStandaloneRemoteWelcome) {
    return (
      <QueryClientProvider client={supervisor.queryClient}>
        <ScheduledTaskCatalogContext.Provider value={EMPTY_SCHEDULE_CATALOG}>
          <InternalDeveloperModeGate />
          <main className="remote-welcome-standalone-stage">
            <Suspense fallback={null}>
              <RemoteWorkbenchWelcome hostProfiles={supervisor.hostProfiles} />
            </Suspense>
          </main>
          <ModalHost requests={modalRequests} />
        </ScheduledTaskCatalogContext.Provider>
      </QueryClientProvider>
    );
  }

  return (
    <HostlessServicesProvider supervisor={supervisor} profiles={profileSnapshot.profiles}>
      <QueryClientProvider client={supervisor.queryClient}>
        <ScheduledTaskCatalogContext.Provider value={EMPTY_SCHEDULE_CATALOG}>
      <InternalDeveloperModeGate />
      <AppShellRouteRegionsProvider
        controller={routeHeader.controller}
        target={routeHeader.target}
      >
      <AppShell
        routeStack={routeStackPresentation(navigationSnapshot, JSON.stringify([extensionProjection.account?.provider.id ?? null, extensionProjection.account?.snapshot.readStateScope ?? extensionProjection.account?.snapshot.identity?.id ?? null]), extensionProjection.routeFamilies)}
          navigationReturn={canReturn ? { key: navigationSnapshot.navigationPath?.at(-1)?.historyKey ?? navigationSnapshot.url, invoke: navigation.returnToParent } : undefined}
        surface={desktopBackdrop ? "application-desktop" : "default"}
        navigation={{
          applicationsInSidebar: true,
            settingsInSidebar: true,
          settingsActive: sidebarDestination === "settings" || (routeSettingsOpen && !applicationsSelected),
          updatesActive: routeSettingsOpen && !applicationsSelected && applicationRoute.kind === 'settings' && applicationRoute.slug === 'updates',
          actions: [
            { id: "shell.home", title: intl.formatMessage({ id: "navigation.home", defaultMessage: "Home" }), icon: "home", active: applicationRoute.kind === "conversation" && sidebarDestination === "context", onInvoke: openConversationSidebar },
            { id: "shell.applications", title: intl.formatMessage({ id: "navigation.applications", defaultMessage: "Applications" }),
              icon: "grid", active: applicationsSelected,
              onInvoke: () => setSidebarDestination("applications") },
            ...(nativeSearch?[{id:'shell.search',title:intl.formatMessage({id:'sidebar.search',defaultMessage:'Search conversations'}),icon:'search' as const,onInvoke:()=>setSearchOpen(true)}]:[]),
            ...extensionProjection.footerActions,
          ],
          account: extensionProjection.account === null ? null : {
            snapshot: extensionProjection.account.snapshot,
            signIn: authenticationPresentation.signIn,
            onOpen: () => extensionProjection.account?.snapshot.phase === "anonymous" && extensionProjection.account.provider.signInViewId ? authenticationPresentation.open() : setAccountOpen(true),
            onRefresh: extensionProjection.account.provider.refresh,
            onSignOut: extensionProjection.account.provider.signOut ? async () => {
                await turnNotifications?.beforeSignOut();
                await extensionProjection.account?.provider.signOut?.();
              } : undefined,
          },
          onOpenSettings: () => setSidebarDestination(routeSettingsOpen ? "context" : "settings"),
          onOpenUpdates: () => openSettings('updates'),
        }}
        layoutScope="hostless"
        mainContentLayout={
          applicationRoute.kind === "conversation"
          || (managementSettingsOpen && !standaloneManagementOpen)
            ? "thread-edge-scroll"
            : "default"
        }
        header={header}
        floatingSidebarHeader={(onDock) => (
          <AppShellNavigationControls
            brand={browserServerContext() ? <ApplicationBrand branding={branding} onHome={openConversationSidebar} /> : undefined}
            hostRole="transient"
            sidebarOpen={false}
            canGoBack={canReturn || canGoBack}
            canReturn={canReturn}
            canGoForward={canGoForward}
            onToggleSidebar={onDock}
            onHome={openConversationSidebar}
            onBack={navigateBack}

            onForward={navigateForward}
            actions={headerNavigationActions}
          />
        )}
        leftPanel={<ApplicationsSidebarFrame settingsContent={sidebarDestination === "settings" ? settingsNavigation : null} onReturnToChat={openConversationSidebar} selected={applicationsSelected} actions={extensionProjection.primaryActions} contributions={supervisor.extensions.contributions}
          renderers={supervisor.platformViewRenderers} host={extensionHost} route={applicationRoute}>
          {routeSettingsOpen || applicationRoute.kind === "conversation" || managementSettingsOpen || extensionProjection.activeView?.keepConversationSidebar ? leftPanel : null}
        </ApplicationsSidebarFrame>}
        rightPanel={null}
        rightPanelOpen={false}
        rightPanelFullWidth={false}
        sidebarOpen={sharedSidebarOpen}
        sidebarSuppressed={applicationDesktopOpen}
        sidebarWidth={sidebarWidth}
        windowChrome={windowChrome}
        onSidebarCollapse={collapseSidebar}
        onSidebarExpand={expandSidebar}
        onSidebarResizeEnd={commitSidebarWidth}
        onRightPanelOpenChange={() => undefined}
      >
        <AppShellStandardPage
          className={
            routeSettingsOpen
              ? "hostless-workbench__main settings-page__main"
              : "hostless-workbench__main"
          }
        >
            <ApplicationRouteMotion route={applicationRoute} includeConversation>
            {routeSettingsOpen ? (
              <section className="settings-page" aria-label="Settings">
                {settingsContent}
              </section>
            ) : standaloneManagementOpen ? (
              <section className="workbench-tool-route" aria-label="Account management">
                {settingsContent}
              </section>
            ) : applicationRoute.kind === "extension-view" ? (
              <RouteViewStack key={JSON.stringify([extensionProjection.account?.provider.id ?? null, extensionProjection.account?.snapshot.readStateScope ?? extensionProjection.account?.snapshot.identity?.id ?? null])} navigation={navigationSnapshot} routeFamilies={extensionProjection.routeFamilies}>
                {extensionProjection.activeViewNode}
              </RouteViewStack>
            ) : (
              <div className={extensionProjection.emptyWorkbenchNode ? "hostless-workbench__empty-stage" : "web-first-use-stage"}>
                {extensionProjection.emptyWorkbenchNode ?? (
                  <Suspense fallback={null}>
                    {mobileContainer() ? (
                      nativeValdiOwnsWelcome ? null : (
                        <MobileWorkbenchWelcome
                          onConnect={() => openSettings("mobile-connection")}
                          onExplore={() => openSettings("appearance")}
                        />
                      )
                    ) : typeof document !== "undefined" && document.getElementById("opencraft-deployment-config") !== null ? (
                      <RemoteWorkbenchWelcome hostProfiles={supervisor.hostProfiles} />
                    ) : (
                      <section className="web-first-use-view">
                        <WelcomeChoices
                          localStartCommand="npm run dev:local"
                          onOpenUiKit={() => openSettings("valdi-ui-kit")}
                          onConnectServer={async (origin, signal) => {
                            if (!signal.aborted) window.location.assign(origin);
                          }}
                        />
                      </section>
                    )}
                  </Suspense>
                )}
              </div>
            )}
            </ApplicationRouteMotion>
        </AppShellStandardPage>
        <ConversationSearch enabled={!!nativeSearch} open={searchOpen} onOpenChange={setSearchOpen} threads={[]} loading={false} sources={searchSources} onSelectThread={()=>{}} onSelectView={openExtensionView}/>
      </AppShell>
      </AppShellRouteRegionsProvider>
      <ModalHost requests={modalRequests} />
      </ScheduledTaskCatalogContext.Provider>
      </QueryClientProvider>
    </HostlessServicesProvider>
  );
}
import { useAuthenticationPresentation } from "../runtime/use-authentication-presentation";

import { useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import type {
  IconName,
  SidebarDockTabItem,
  WorkbenchSidebarAccountModel,
  WorkbenchSidebarDockModel,
} from "@opencraft/design-system-web/valdi";
import { useIntl } from "@opencraft/i18n/react";
import {
  isAnonymousShellAccount,
  shellAccountEntranceLabel,
  type ShellAccount,
} from "./shell-navigation/navigation-content";
import { shellNavigationLabels } from "./shell-navigation/navigation-labels";
import { useShellNavigationBridge } from "./shell-presentation";
import { currentPlatform, hasManagedWebUpdates, useManagedWebUpdateNotice } from "./web-updates-settings";
import { getClientUpdateRuntime, hasClientAppUpdates, useClientUpdateNotice } from "../runtime/client-update-store";
import { useUiPreferencesRuntime } from "../runtime/ui-preferences-runtime";

export function mapValdiSidebarIcon(name: string | undefined): IconName {
  switch (name) {
    case "home":
      return "home";
    case "applications":
    case "grid":
      return "grid";
    case "search":
      return "search";
    case "inbox":
    case "mail":
      return "inbox";
    case "chat":
    case "message-circle":
      return "chat";
    case "appearance":
      return "sunMax";
    case "keyboard":
    case "shortcuts":
      return "keyboard";
    case "microphone":
    case "audio":
    case "sliders":
      return "mic";
    case "archive":
      return "archive";
    case "activity":
    case "gauge":
    case "token-usage":
      return "gauge";
    case "bot":
    case "brain":
    case "people":
    case "users":
      return "bot";
    case "assets":
    case "layers":
    case "package":
    case "cube":
    case "database":
      return "layers";
    case "cloud":
    case "browser":
    case "globe":
    case "plug":
      return "link";
    case "puzzle":
    case "extensions":
    case "plugins":
    case "unknown":
      return "puzzle";
    case "schedules":
    case "clock":
    case "calendar":
      return "clock";
    case "tasks":
    case "columns":
    case "list":
      return "list";
    case "sparkles":
    case "star":
      return "sparkle";
    case "terminal":
    case "code":
    case "file":
      return "terminal";
    case "desktop":
    case "monitor":
    case "laptop":
    case "smartphone":
      return "laptop";
    case "server":
    case "cpu":
    case "hard-drive":
      return "server";
    case "folder":
      return "folder";
    case "settings":
    case "gear":
      return "gear";
    case "updates":
    case "refresh":
    case "download":
      return "refresh";
    case "user":
    case "user-round":
    case "user-round-cog":
      return "user";
    case "start":
    case "write":
    case "compose":
      return "compose";
    default:
      return "layers";
  }
}

function ManagedWebUpdateBridge({
  onChange,
}: {
  readonly onChange: (state: {
    visible: boolean;
    updateAvailable: boolean;
    readyToInstall?: boolean;
    latestVersion: string | null;
  }) => void;
}) {
  const notice = useManagedWebUpdateNotice();
  useLayoutEffect(() => {
    onChange({
      visible: notice.visible,
      updateAvailable: notice.updateAvailable,
      latestVersion: notice.latestVersion ?? null,
    });
    return () => onChange({ visible: false, updateAvailable: false, latestVersion: null });
  }, [notice.visible, notice.updateAvailable, notice.latestVersion, onChange]);
  return null;
}

function ClientUpdateBridge({
  onChange,
}: {
  readonly onChange: (state: {
    visible: boolean;
    updateAvailable: boolean;
    readyToInstall?: boolean;
    latestVersion: string | null;
  }) => void;
}) {
  const preferences = useUiPreferencesRuntime();
  useLayoutEffect(() => {
    getClientUpdateRuntime().attachPreferences(preferences);
  }, [preferences]);
  const notice = useClientUpdateNotice();
  useLayoutEffect(() => {
    onChange({
      visible: notice.visible,
      updateAvailable: notice.updateAvailable,
      readyToInstall: notice.readyToInstall,
      latestVersion: notice.latestVersion ?? null,
    });
    return () => onChange({ visible: false, updateAvailable: false, readyToInstall: false, latestVersion: null });
  }, [notice.visible, notice.updateAvailable, notice.readyToInstall, notice.latestVersion, onChange]);
  return null;
}

/**
 * Shared Plan 2 bottom Dock + Settings + Account Valdi model used identically across
 * Conversation context, Applications view, and Settings routes so icons never jump or vanish.
 */
export function useValdiSidebarDockModel({
  showFallbackFooter = false,
  onFallbackOpenSettings,
}: {
  readonly showFallbackFooter?: boolean;
  readonly onFallbackOpenSettings?: () => void;
} = {}): {
  readonly dock: WorkbenchSidebarDockModel | null;
  readonly updateBridgeNode: ReactNode;
} {
  const intl = useIntl();
  const shellNavBridge = useShellNavigationBridge();
  const [signingOut, setSigningOut] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<{
    visible: boolean;
    updateAvailable: boolean;
    readyToInstall?: boolean;
    latestVersion: string | null;
  }>({ visible: false, updateAvailable: false, latestVersion: null });

  const claimBridge = shellNavBridge?.setUnifiedValdiClaimed;
  useLayoutEffect(() => {
    if (!claimBridge) return;
    claimBridge(true);
    return () => claimBridge(false);
  }, [claimBridge]);

  const dock = useMemo<WorkbenchSidebarDockModel | null>(() => {
    const text = (id: string, defaultMessage: string) => intl.formatMessage({ id, defaultMessage });
    const dockCfg = shellNavBridge?.dockConfig;
    const footerCfg = shellNavBridge?.footerConfig;
    const invoke = shellNavBridge?.invokeSidebarAction;

    if (!dockCfg || !footerCfg || !invoke) {
      if (!showFallbackFooter || !onFallbackOpenSettings) return null;
      return {
        label: text("navigation.applications", "Applications"),
        items: [],
        activeId: null,
        settingsLabel: text("settings.title", "Settings"),
        onSelectItem: () => {},
        onOpenSettings: onFallbackOpenSettings,
      };
    }

    const items: SidebarDockTabItem[] = dockCfg.actions.map((action) => ({
      id: action.id,
      title: shellNavigationLabels(action, intl).full,
      icon: mapValdiSidebarIcon(action.icon),
      badge: action.badge,
    }));
    const activeId = dockCfg.actions.find((a) => a.active)?.id ?? null;

    const rawAccount: ShellAccount | null = footerCfg.account;
    let accountModel: WorkbenchSidebarAccountModel | null = null;
    if (rawAccount) {
      const anonymous = isAnonymousShellAccount(rawAccount);
      const entranceLabel = shellAccountEntranceLabel(rawAccount, intl);
      if (entranceLabel !== null) {
        const signInOptions =
          anonymous && rawAccount.signIn
            ? rawAccount.signIn.options.map((opt) => ({
                id: opt.id,
                label: opt.label,
                description: opt.description,
              }))
            : undefined;
        accountModel = {
          anonymous,
          label: entranceLabel,
          planLabel: rawAccount.snapshot.planLabel ?? undefined,
          avatarUrl: rawAccount.snapshot.avatarUrl ?? undefined,
          avatarInitial: rawAccount.snapshot.name?.trim()[0]?.toUpperCase() || "U",
          usageText:
            rawAccount.snapshot.usageRemainingPercent !== null
              ? intl.formatMessage(
                  { id: "account.remaining", defaultMessage: "{remaining, number, percent} left" },
                  { remaining: rawAccount.snapshot.usageRemainingPercent / 100 },
                )
              : undefined,
          directOpenOnTap: anonymous && (!rawAccount.signIn || rawAccount.signIn.options.length === 0),
          signInPending: rawAccount.signIn?.pending,
          signInError: rawAccount.signIn?.error ?? undefined,
          signInOptions,
          accountActionLabel: text("account.title", "Account"),
          settingsActionLabel: text("settings.title", "Settings"),
          signOutActionLabel: rawAccount.onSignOut
            ? signingOut
              ? text("account.signingOut", "Signing out…")
              : text("account.signOut", "Sign out")
            : undefined,
          signingOut,
          onOpenAccount: () => invoke(rawAccount.onOpen),
          onSelectSignInOption: (id: string) => rawAccount.signIn?.select(id),
          onSignOut: rawAccount.onSignOut
            ? () => {
                setSigningOut(true);
                void rawAccount.onSignOut!()
                  .then(() => invoke(() => undefined))
                  .catch(() => undefined)
                  .finally(() => setSigningOut(false));
              }
            : undefined,
        };
      }
    }

    const updateNoticeTitle = updateNotice.visible
      ? updateNotice.readyToInstall
        ? intl.formatMessage(
            {
              id: "clientUpdates.noticeReady",
              defaultMessage: "Update v{version} ready, click to install",
            },
            { version: updateNotice.latestVersion ?? "" },
          )
        : updateNotice.updateAvailable
          ? intl.formatMessage(
              {
                id: "webUpdates.noticeAvailable",
                defaultMessage: "Update available (v{version}), click to download",
              },
              { version: updateNotice.latestVersion ?? "" },
            )
          : text("webUpdates.noticeRefresh", "New version ready, click to refresh")
      : undefined;

    return {
      label: text("navigation.applications", "Applications"),
      items,
      activeId,
      settingsLabel: text("settings.title", "Settings"),
      settingsActive: Boolean(footerCfg.settingsActive),
      updateNoticeTitle,
      updateAvailable: updateNotice.updateAvailable,
      account: accountModel,
      onSelectItem: (id: string) => {
        const found = dockCfg.actions.find((a) => a.id === id);
        if (found) invoke(found.onInvoke);
      },
      onOpenSettings: () => invoke(footerCfg.onOpenSettings),
      onOpenUpdates: updateNotice.visible
        ? () => {
            if (footerCfg.onOpenUpdates) invoke(footerCfg.onOpenUpdates);
            else invoke(footerCfg.onOpenSettings);
          }
        : undefined,
    };
  }, [shellNavBridge, showFallbackFooter, onFallbackOpenSettings, intl, signingOut, updateNotice]);

  const canObserveManagedUpdates =
    Boolean(shellNavBridge?.footerConfig) && currentPlatform() === "web" && hasManagedWebUpdates();
  const canObserveClientUpdates =
    Boolean(shellNavBridge?.footerConfig) && !canObserveManagedUpdates && hasClientAppUpdates();

  return {
    dock,
    updateBridgeNode: canObserveManagedUpdates ? (
      <ManagedWebUpdateBridge onChange={setUpdateNotice} />
    ) : canObserveClientUpdates ? (
      <ClientUpdateBridge onChange={setUpdateNotice} />
    ) : null,
  };
}

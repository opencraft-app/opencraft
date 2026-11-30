import "../styles/client-updates-settings.scss";
import { useEffect, useState } from "react";
import { FormattedMessage, useIntl } from "@opencraft/i18n/react";
import { NavigationItem } from "@opencraft/design-system-web/navigation";
import { RefreshIcon } from "@opencraft/design-system-web/action-icons";
import {
  SettingsActions,
  SettingsButton,
  SettingsChoiceSelect,
  SettingsGroup,
  SettingsNotice,
  SettingsPageHeader,
  SettingsRow,
  SettingsSection,
} from "@opencraft/extension-react";
import type { ClientUpdateErrorCode, ReleaseChannelName } from "@opencraft/app-host-protocol/client-updates";
import { SettingsIdentifier } from "./settings-identifier";
import { useWorkbenchPresentationRoot } from "./workbench-presentation-root";
import { useUiPreferencesRuntime } from "../runtime/ui-preferences-runtime";
import {
  getClientUpdateRuntime,
  hasClientAppUpdates,
  useClientUpdateNotice,
  useClientUpdateState,
} from "../runtime/client-update-store";

function formatMegabytes(bytes: number, locale: string): string {
  const mb = bytes / (1024 * 1024);
  const formatter = new Intl.NumberFormat(locale, {
    minimumFractionDigits: mb >= 100 ? 0 : 1,
    maximumFractionDigits: mb >= 100 ? 0 : 1,
  });
  return `${formatter.format(mb)} MB`;
}

export function ClientUpdatesNavigation({
  selected,
  onOpen,
}: {
  readonly selected: boolean;
  readonly onOpen: () => void;
}) {
  const preferences = useUiPreferencesRuntime();
  useEffect(() => {
    getClientUpdateRuntime().attachPreferences(preferences);
  }, [preferences]);
  const notice = useClientUpdateNotice();
  if (!hasClientAppUpdates()) return null;
  return (
    <NavigationItem type="button" aria-current={selected ? "page" : undefined} onClick={onOpen}>
      <RefreshIcon size={16} />
      <span data-navigation-label="">
        <FormattedMessage id="clientUpdates.title" defaultMessage="Software updates" />
      </span>
      {notice.visible ? <span className="client-updates-settings__nav-dot" aria-hidden="true" /> : null}
    </NavigationItem>
  );
}

export function ClientUpdatesSettings() {
  const intl = useIntl();
  const presentationRoot = useWorkbenchPresentationRoot();
  const preferences = useUiPreferencesRuntime();
  const runtime = getClientUpdateRuntime();
  const state = useClientUpdateState();
  const [pendingAction, setPendingAction] = useState<string | null>(null);

  useEffect(() => {
    runtime.attachPreferences(preferences);
  }, [preferences, runtime]);

  if (!state) {
    return <div className="client-updates-settings" />;
  }

  const runAction = async (key: string, fn: () => Promise<void>) => {
    if (pendingAction !== null) return;
    setPendingAction(key);
    try {
      await fn();
    } finally {
      setPendingAction(null);
    }
  };

  const isDesktop = state.platform !== "android";
  const busyChecking = state.phase === "checking" || pendingAction === "check";
  const busyDownloading = state.phase === "downloading" || state.phase === "verifying";
  const busyInstalling = state.phase === "installing" || pendingAction === "install";
  const latestRelease = state.available;
  const activeArtifact = latestRelease?.downloadArtifact ?? latestRelease?.browserArtifact ?? null;

  const errorMessages: Record<ClientUpdateErrorCode, string> = {
    network: intl.formatMessage({
      id: "clientUpdates.error.network",
      defaultMessage: "Could not reach the release server. Check your network connection and try again.",
    }),
    "invalid-manifest": intl.formatMessage({
      id: "clientUpdates.error.manifest",
      defaultMessage: "Received an invalid release manifest. Please try again later.",
    }),
    "checksum-mismatch": intl.formatMessage({
      id: "clientUpdates.error.checksum",
      defaultMessage: "Downloaded package failed integrity verification and was discarded. Please retry.",
    }),
    "download-failed": intl.formatMessage({
      id: "clientUpdates.error.download",
      defaultMessage: "Download interrupted. Check your connection or download directly in your browser.",
    }),
    "install-failed": intl.formatMessage({
      id: "clientUpdates.error.install",
      defaultMessage: "Could not apply the update automatically. Download the installer in your browser to update.",
    }),
  };

  const channelOptions: readonly { value: ReleaseChannelName; label: string }[] = [
    {
      value: "stable",
      label: intl.formatMessage({ id: "clientUpdates.channel.stable", defaultMessage: "Stable" }),
    },
    {
      value: "beta",
      label: intl.formatMessage({ id: "clientUpdates.channel.beta", defaultMessage: "Beta" }),
    },
  ];

  const progressPercent =
    state.progress && state.progress.totalBytes > 0
      ? Math.max(0, Math.min(100, Math.round((state.progress.bytesDownloaded / state.progress.totalBytes) * 100)))
      : 0;

  return (
    <div className="client-updates-settings">
      <SettingsPageHeader
        title={intl.formatMessage({ id: "clientUpdates.title", defaultMessage: "Software updates" })}
        description={
          isDesktop
            ? intl.formatMessage({
                id: "clientUpdates.desktopDescription",
                defaultMessage:
                  "Receive notifications when a new OpenCraft release is published, then download and restart on your schedule.",
              })
            : intl.formatMessage({
                id: "clientUpdates.androidDescription",
                defaultMessage:
                  "Receive notifications when a new OpenCraft Android package is published, then download and install when ready.",
              })
        }
      />

      {state.lastInstallFailedVersion ? (
        <SettingsNotice tone="error">
          <FormattedMessage
            id="clientUpdates.previousInstallFailed"
            defaultMessage="Automatic installation of v{version} did not complete. Use the browser installer link below to update manually."
            values={{ version: state.lastInstallFailedVersion }}
          />
        </SettingsNotice>
      ) : null}

      {state.phase === "error" && state.errorCode ? (
        <SettingsNotice tone="error">{errorMessages[state.errorCode]}</SettingsNotice>
      ) : null}

      <SettingsSection
        title={intl.formatMessage({ id: "clientUpdates.versionSection", defaultMessage: "Application version" })}
        action={
          <SettingsButton
            type="button"
            aria-busy={busyChecking}
            disabled={busyChecking || busyDownloading || busyInstalling}
            onClick={() => void runAction("check", () => runtime.invoke({ type: "check", manual: true }))}
          >
            <FormattedMessage id="clientUpdates.check" defaultMessage="Check updates" />
          </SettingsButton>
        }
      >
        <SettingsGroup>
          <SettingsRow label={<FormattedMessage id="clientUpdates.installed" defaultMessage="Installed version" />}>
            <SettingsIdentifier value={`v${state.currentVersion}`} />
          </SettingsRow>

          <SettingsRow
            label={<FormattedMessage id="clientUpdates.channelLabel" defaultMessage="Release channel" />}
            description={
              <FormattedMessage
                id="clientUpdates.channelDescription"
                defaultMessage="Choose Stable for verified releases or Beta to preview upcoming builds."
              />
            }
            controlWidth="compact"
          >
            <SettingsChoiceSelect
              label={intl.formatMessage({ id: "clientUpdates.channelLabel", defaultMessage: "Release channel" })}
              value={state.channel}
              options={channelOptions}
              disabled={busyChecking || busyDownloading || busyInstalling}
              portalContainer={presentationRoot}
              onValueChange={(nextChannel) =>
                void runAction("channel", () => runtime.invoke({ type: "set-channel", channel: nextChannel }))
              }
            />
          </SettingsRow>

          <SettingsRow
            label={<FormattedMessage id="clientUpdates.latest" defaultMessage="Latest version" />}
            description={
              activeArtifact
                ? formatMegabytes(activeArtifact.size, intl.locale)
                : state.mode === "disabled"
                  ? intl.formatMessage({
                      id: "clientUpdates.devModeHint",
                      defaultMessage: "Automatic update checks are disabled in development builds.",
                    })
                  : undefined
            }
          >
            {latestRelease ? (
              <SettingsIdentifier value={`v${latestRelease.version}`} />
            ) : busyChecking ? (
              <FormattedMessage id="clientUpdates.checking" defaultMessage="Checking…" />
            ) : state.aheadOfChannelVersion ? (
              <SettingsIdentifier value={`v${state.aheadOfChannelVersion}`} />
            ) : state.checkedAt ? (
              <FormattedMessage id="clientUpdates.upToDate" defaultMessage="Up to date" />
            ) : (
              <FormattedMessage id="clientUpdates.notChecked" defaultMessage="Not checked yet" />
            )}
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>

      {!latestRelease && state.aheadOfChannelVersion ? (
        <SettingsNotice tone="neutral">
          <FormattedMessage
            id="clientUpdates.aheadOfChannelNotice"
            defaultMessage="Installed v{current} is newer than the current Stable release (v{channelVersion}). Downgrading is disabled to protect local database compatibility; OpenCraft will automatically upgrade onto Stable when the next Stable version ships."
            values={{ current: state.currentVersion, channelVersion: state.aheadOfChannelVersion }}
          />
        </SettingsNotice>
      ) : null}

      {latestRelease ? (
        <SettingsSection
          title={intl.formatMessage(
            { id: "clientUpdates.availableSection", defaultMessage: "OpenCraft v{version}" },
            { version: latestRelease.version },
          )}
          description={
            state.phase === "ready"
              ? isDesktop
                ? intl.formatMessage({
                    id: "clientUpdates.readyDesktopHint",
                    defaultMessage: "Verified and ready. Restart OpenCraft when your active tasks finish.",
                  })
                : intl.formatMessage({
                    id: "clientUpdates.readyAndroidHint",
                    defaultMessage: "Package verified and ready to install.",
                  })
              : state.mode === "manual-download"
                ? intl.formatMessage({
                    id: "clientUpdates.manualInstallHint",
                    defaultMessage: "This installation requires downloading and installing the package manually.",
                  })
                : undefined
          }
        >
          <SettingsGroup>
            {busyDownloading && state.progress ? (
              <SettingsRow
                label={
                  state.phase === "verifying" ? (
                    <FormattedMessage id="clientUpdates.verifying" defaultMessage="Verifying SHA-256 checksum…" />
                  ) : (
                    <FormattedMessage id="clientUpdates.downloading" defaultMessage="Downloading update…" />
                  )
                }
                layout="stacked"
                controlWidth="wide"
              >
                <div className="client-updates-settings__progress">
                  <div
                    className="client-updates-settings__progress-track"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progressPercent}
                    aria-label={intl.formatMessage({
                      id: "clientUpdates.downloading",
                      defaultMessage: "Downloading update…",
                    })}
                  >
                    <div className="client-updates-settings__progress-fill" style={{ width: `${progressPercent}%` }} />
                  </div>
                  <div className="client-updates-settings__progress-meta">
                    <span>{`${progressPercent}%`}</span>
                    <span>
                      {`${formatMegabytes(state.progress.bytesDownloaded, intl.locale)} / ${formatMegabytes(state.progress.totalBytes, intl.locale)}`}
                    </span>
                  </div>
                </div>
              </SettingsRow>
            ) : null}

            {latestRelease.notes ? (
              <SettingsRow
                label={<FormattedMessage id="clientUpdates.releaseNotes" defaultMessage="Release notes" />}
                layout="stacked"
                controlWidth="wide"
              >
                <pre className="client-updates-settings__notes">{latestRelease.notes}</pre>
              </SettingsRow>
            ) : null}
          </SettingsGroup>

          <SettingsActions>
            {busyDownloading ? (
              <SettingsButton
                type="button"
                onClick={() => void runAction("cancel", () => runtime.invoke({ type: "cancel-download" }))}
              >
                <FormattedMessage id="clientUpdates.cancelDownload" defaultMessage="Cancel download" />
              </SettingsButton>
            ) : state.phase === "ready" ? (
              <SettingsButton
                type="button"
                variant="primary"
                aria-busy={busyInstalling}
                disabled={busyInstalling}
                onClick={() => void runAction("install", () => runtime.invoke({ type: "install" }))}
              >
                {isDesktop ? (
                  <FormattedMessage id="clientUpdates.restartAndUpdate" defaultMessage="Restart to update" />
                ) : (
                  <FormattedMessage id="clientUpdates.installApk" defaultMessage="Install update" />
                )}
              </SettingsButton>
            ) : state.mode === "in-place" && latestRelease.downloadArtifact ? (
              <SettingsButton
                type="button"
                variant="primary"
                disabled={busyChecking || busyInstalling}
                onClick={() => void runAction("download", () => runtime.invoke({ type: "download" }))}
              >
                <FormattedMessage
                  id="clientUpdates.downloadVersion"
                  defaultMessage="Download v{version}"
                  values={{ version: latestRelease.version }}
                />
              </SettingsButton>
            ) : (
              <SettingsButton
                type="button"
                variant="primary"
                onClick={() => void runAction("browser", () => runtime.invoke({ type: "open-browser-download" }))}
              >
                <FormattedMessage
                  id="clientUpdates.downloadInstaller"
                  defaultMessage="Download v{version} installer"
                  values={{ version: latestRelease.version }}
                />
              </SettingsButton>
            )}

            {state.mode === "in-place" ? (
              <SettingsButton
                type="button"
                disabled={busyInstalling}
                onClick={() => void runAction("browser", () => runtime.invoke({ type: "open-browser-download" }))}
              >
                <FormattedMessage id="clientUpdates.downloadInBrowser" defaultMessage="Download in browser" />
              </SettingsButton>
            ) : null}

            {state.phase !== "ready" && !busyDownloading && state.dismissedVersion !== latestRelease.version ? (
              <SettingsButton
                type="button"
                onClick={() =>
                  void runAction("dismiss", () => runtime.invoke({ type: "dismiss", version: latestRelease.version }))
                }
              >
                <FormattedMessage id="clientUpdates.skipVersion" defaultMessage="Dismiss badge for this version" />
              </SettingsButton>
            ) : null}
          </SettingsActions>
        </SettingsSection>
      ) : null}
    </div>
  );
}

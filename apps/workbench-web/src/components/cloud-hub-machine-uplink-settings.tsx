import { useCallback, useEffect, useRef, useState } from "react";
import { defineMessages } from "@opencraft/i18n";
import { useIntl } from "@opencraft/i18n/react";
import { parseHubEnrollUrl, type HubEnrollLinkPayload } from "@opencraft/relay-protocol";
import {
  SettingsActions,
  SettingsButton,
  SettingsGroup,
  SettingsListItem,
  SettingsNotice,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  SettingsTextInput,
} from "@opencraft/extension-react";
import { CloudIcon as Cloud, FolderIcon as Folder } from "@opencraft/design-system-web/action-icons";
import type { PersonalMachinesDirectory, RuntimeMachineIdentity } from "@opencraft/appserver-protocol";
import type { PersonalMachinesController } from "../runtime/personal-machine-environment-source";
import type { OperationNotice } from "./notice-history";
import { getDesktopRelayBridge, remoteAccessMessages } from "./remote-access-settings";

export type HubMachinePermissionCeiling = "read-only" | "accept-edits" | "full-access";

export interface CloudHubMachineStatusEntry {
  readonly id: string;
  readonly hubId: string;
  readonly origin: string;
  readonly enabled: boolean;
  readonly connected: boolean;
  readonly activeStreams: number;
  readonly allowedRoots: readonly string[];
  readonly permissionCeiling: HubMachinePermissionCeiling;
  readonly isolatedWorkspaceRoot: string;
  readonly enrolledAt: number;
}

interface HubMachinesListResponse {
  readonly machineIdentity?: RuntimeMachineIdentity;
  readonly entries?: readonly CloudHubMachineStatusEntry[];
}

interface DesktopProjectsBridge {
  pickDirectory(): Promise<{ canceled?: boolean; filePaths?: readonly string[] } | string | null>;
}

function getDesktopProjectsBridge(): DesktopProjectsBridge | null {
  return (
    (globalThis as typeof globalThis & { opencraftDesktop?: { projects?: DesktopProjectsBridge } }).opencraftDesktop
      ?.projects ?? null
  );
}

export const cloudHubMachineMessages = defineMessages({
  sectionTitle: {
    id: "settings.cloudHubMachine.sectionTitle",
    defaultMessage: "Connect this computer to Cloud Hub",
  },
  sectionDescription: {
    id: "settings.cloudHubMachine.sectionDescription",
    defaultMessage:
      "Share this computer's compute with your personal or team Cloud Hub. Tasks on authorized folders stay visible and gray out when offline; local private conversations are never uploaded to team spaces.",
  },
  quickJoinCurrentTitle: {
    id: "settings.cloudHubMachine.quickJoinTitle",
    defaultMessage: "Current Cloud Hub ({origin})",
  },
  quickJoinCurrentAction: {
    id: "settings.cloudHubMachine.quickJoinAction",
    defaultMessage: "Connect this computer",
  },
  pairingInputLabel: {
    id: "settings.cloudHubMachine.pairingInputLabel",
    defaultMessage: "Enrollment command or pairing token",
  },
  pairingInputPlaceholder: {
    id: "settings.cloudHubMachine.pairingInputPlaceholder",
    defaultMessage: "Paste the one-time command from Cloud Hub → Settings → Machines…",
  },
  enrollAction: {
    id: "settings.cloudHubMachine.enrollAction",
    defaultMessage: "Join Cloud Hub",
  },
  statusOnline: {
    id: "settings.cloudHubMachine.statusOnline",
    defaultMessage: "Online",
  },
  statusConnecting: {
    id: "settings.cloudHubMachine.statusConnecting",
    defaultMessage: "Connecting…",
  },
  statusPaused: {
    id: "settings.cloudHubMachine.statusPaused",
    defaultMessage: "Paused",
  },
  isolatedWorkspaceLabel: {
    id: "settings.cloudHubMachine.isolatedWorkspace",
    defaultMessage: "Isolated workspace: {path}",
  },
  enableSharingSwitch: {
    id: "settings.cloudHubMachine.enableSwitch",
    defaultMessage: "Enable compute access for {origin}",
  },
  ceilingLabel: {
    id: "settings.cloudHubMachine.ceilingLabel",
    defaultMessage: "Local permission ceiling",
  },
  ceilingDescription: {
    id: "settings.cloudHubMachine.ceilingDescription",
    defaultMessage: "Caps the maximum sandbox and approval level Cloud Hub tasks may request on this computer.",
  },
  ceilingAcceptEdits: {
    id: "settings.cloudHubMachine.ceilingAcceptEdits",
    defaultMessage: "Require interactive approval (recommended)",
  },
  ceilingReadOnly: {
    id: "settings.cloudHubMachine.ceilingReadOnly",
    defaultMessage: "Read-only (block file edits and terminal)",
  },
  ceilingFullAccess: {
    id: "settings.cloudHubMachine.ceilingFullAccess",
    defaultMessage: "Allow full access",
  },
  allowedFoldersLabel: {
    id: "settings.cloudHubMachine.allowedFoldersLabel",
    defaultMessage: "Authorized project folders",
  },
  allowedFoldersEmpty: {
    id: "settings.cloudHubMachine.allowedFoldersEmpty",
    defaultMessage: "Only the isolated Cloud Hub workspace folder is accessible until you add project folders.",
  },
  addFolderAction: {
    id: "settings.cloudHubMachine.addFolderAction",
    defaultMessage: "Add folder…",
  },
  removeFolderAction: {
    id: "settings.cloudHubMachine.removeFolderAction",
    defaultMessage: "Remove",
  },
  disconnectAction: {
    id: "settings.cloudHubMachine.disconnectAction",
    defaultMessage: "Disconnect from Cloud Hub",
  },
  enrollFailed: {
    id: "settings.cloudHubMachine.enrollFailed",
    defaultMessage: "Could not enroll this computer with the Cloud Hub. Check the pairing token and try again.",
  },
  deepLinkTitle: {
    id: "settings.cloudHubMachine.deepLinkTitle",
    defaultMessage: "Confirm connecting this Mac to {origin}",
  },
  deepLinkDescription: {
    id: "settings.cloudHubMachine.deepLinkDescription",
    defaultMessage: "Choose the permission ceiling and optional project folders before enabling reverse relay access.",
  },
  deepLinkConfirm: {
    id: "settings.cloudHubMachine.deepLinkConfirm",
    defaultMessage: "Confirm & Connect",
  },
  deepLinkCancel: {
    id: "remoteWelcome.cancelClaim",
    defaultMessage: "Cancel",
  },
  openHubSpaceAction: {
    id: "settings.cloudHubMachine.openHubSpace",
    defaultMessage: "Open Cloud Hub",
  },
  remoteControlCrossHint: {
    id: "settings.cloudHubMachine.remoteControlCrossHint",
    defaultMessage: "Want direct mobile/browser access to your private Desktop workspace without joining a Cloud Hub?",
  },
  remoteControlCrossAction: {
    id: "settings.cloudHubMachine.remoteControlCrossAction",
    defaultMessage: "Open Remote Control",
  },
});

interface DesktopHubEnrollDeepLinkBridge {
  consumeHubEnrollUrls?: () => Promise<readonly string[]>;
  onHubEnrollUrl?: (listener: (url: string) => void) => () => void;
}

function getHubEnrollDeepLinkBridge(): DesktopHubEnrollDeepLinkBridge | null {
  return (
    (globalThis as typeof globalThis & { opencraftDesktop?: { relay?: DesktopHubEnrollDeepLinkBridge } })
      .opencraftDesktop?.relay ?? null
  );
}

export function CloudHubMachineUplinkSettings({
  personalMachines = null,
  directory = null,
  onSectionChange,
  reportError,
}: {
  readonly personalMachines?: PersonalMachinesController | null;
  readonly directory?: PersonalMachinesDirectory | null;
  readonly onSectionChange?: (section: string) => void;
  readonly reportError?: (notice: OperationNotice) => void;
}) {
  const intl = useIntl();
  const relayBridge = getDesktopRelayBridge();
  const deepLinkBridge = getHubEnrollDeepLinkBridge();
  const projectsBridge = getDesktopProjectsBridge();
  const [entries, setEntries] = useState<readonly CloudHubMachineStatusEntry[]>([]);
  const [localMachineId, setLocalMachineId] = useState<string | null>(null);
  const [sleepMode, setSleepMode] = useState<"ac" | "always" | "off">("ac");
  const [sleepActive, setSleepActive] = useState(false);
  const [onBattery, setOnBattery] = useState(false);
  const [pairingInput, setPairingInput] = useState("");
  const [pendingDeepLink, setPendingDeepLink] = useState<HubEnrollLinkPayload | null>(null);
  const [pendingCeiling, setPendingCeiling] = useState<HubMachinePermissionCeiling>("accept-edits");
  const [pendingRoots, setPendingRoots] = useState<readonly string[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const loadList = useCallback(async () => {
    if (!relayBridge) return;
    try {
      const [res, relayStatus] = await Promise.all([
        relayBridge.invoke("hub-machines/list") as Promise<HubMachinesListResponse | null>,
        relayBridge.invoke("status", { ensureInvite: false }) as Promise<{
          sleepProtectionMode?: "ac" | "always" | "off";
          sleepBlockerActive?: boolean;
          onBattery?: boolean;
        } | null>,
      ]);
      if (!mountedRef.current) return;
      if (res) {
        if (res.machineIdentity?.machineId) setLocalMachineId(res.machineIdentity.machineId);
        if (Array.isArray(res.entries)) setEntries(res.entries);
      }
      if (relayStatus) {
        if (relayStatus.sleepProtectionMode) setSleepMode(relayStatus.sleepProtectionMode);
        setSleepActive(Boolean(relayStatus.sleepBlockerActive));
        setOnBattery(Boolean(relayStatus.onBattery));
      }
    } catch {
      // Daemon may still be starting; next poll reconciles.
    }
  }, [relayBridge]);

  useEffect(() => {
    if (!deepLinkBridge) return;
    const ingest = (url: string) => {
      const parsed = parseHubEnrollUrl(url);
      if (parsed && mountedRef.current) {
        setPendingDeepLink(parsed);
        setPendingCeiling("accept-edits");
        setPendingRoots([]);
      }
    };
    void deepLinkBridge
      .consumeHubEnrollUrls?.()
      .then((urls) => {
        for (const u of urls) ingest(u);
      })
      .catch(() => undefined);
    return deepLinkBridge.onHubEnrollUrl?.((url) => {
      ingest(url);
      void deepLinkBridge.consumeHubEnrollUrls?.().catch(() => undefined);
    });
  }, [deepLinkBridge]);

  useEffect(() => {
    mountedRef.current = true;
    void loadList();
    const timer = setInterval(() => {
      void loadList();
    }, 5_000);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
    };
  }, [loadList]);

  if (!relayBridge) return null;

  const alreadyEnrolledInCurrentHub = Boolean(
    directory &&
    ((localMachineId &&
      directory.machines.some((m) => m.phase === "enrolled" && m.machine?.machineId === localMachineId)) ||
      entries.some((e) => e.hubId === directory.hubId)),
  );

  const canQuickJoinCurrentHub = Boolean(
    personalMachines && directory?.enrollmentOrigin && !alreadyEnrolledInCurrentHub,
  );

  const runAction = async (key: string, fn: () => Promise<void>) => {
    if (busyKey !== null) return;
    setBusyKey(key);
    setInlineError(null);
    try {
      await fn();
      await loadList();
    } catch {
      const msg = intl.formatMessage(cloudHubMachineMessages.enrollFailed);
      if (mountedRef.current) setInlineError(msg);
      reportError?.({ key: `cloud-hub-machine:${key}`, message: msg });
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  return (
    <SettingsSection
      title={intl.formatMessage(cloudHubMachineMessages.sectionTitle)}
      description={intl.formatMessage(cloudHubMachineMessages.sectionDescription)}
    >
      {inlineError ? (
        <SettingsNotice tone="error" role="alert">
          {inlineError}
        </SettingsNotice>
      ) : null}

      {pendingDeepLink ? (
        <SettingsGroup>
          <SettingsRow
            label={intl.formatMessage(cloudHubMachineMessages.deepLinkTitle, { origin: pendingDeepLink.origin })}
            description={intl.formatMessage(cloudHubMachineMessages.deepLinkDescription)}
          />
          <SettingsRow label={intl.formatMessage(cloudHubMachineMessages.ceilingLabel)}>
            <SettingsSelect
              aria-label={intl.formatMessage(cloudHubMachineMessages.ceilingLabel)}
              value={pendingCeiling}
              disabled={busyKey !== null}
              onChange={(event) => setPendingCeiling(event.currentTarget.value as HubMachinePermissionCeiling)}
            >
              <option value="accept-edits">{intl.formatMessage(cloudHubMachineMessages.ceilingAcceptEdits)}</option>
              <option value="read-only">{intl.formatMessage(cloudHubMachineMessages.ceilingReadOnly)}</option>
              <option value="full-access">{intl.formatMessage(cloudHubMachineMessages.ceilingFullAccess)}</option>
            </SettingsSelect>
          </SettingsRow>
          <SettingsRow layout="stacked" label={intl.formatMessage(cloudHubMachineMessages.allowedFoldersLabel)}>
            {pendingRoots.map((folderPath) => (
              <SettingsListItem
                key={folderPath}
                icon={<Folder size={16} aria-hidden="true" />}
                label={folderPath}
                actions={
                  <SettingsButton
                    variant="quiet"
                    disabled={busyKey !== null}
                    onClick={() => setPendingRoots((prev) => prev.filter((item) => item !== folderPath))}
                  >
                    {intl.formatMessage(cloudHubMachineMessages.removeFolderAction)}
                  </SettingsButton>
                }
              />
            ))}
            <SettingsActions>
              {projectsBridge ? (
                <SettingsButton
                  variant="secondary"
                  disabled={busyKey !== null}
                  onClick={() => {
                    void projectsBridge.pickDirectory().then((picked) => {
                      const nextPath =
                        typeof picked === "string"
                          ? picked
                          : picked && !picked.canceled && Array.isArray(picked.filePaths)
                            ? (picked.filePaths[0] ?? null)
                            : null;
                      if (nextPath) setPendingRoots((prev) => [...new Set([...prev, nextPath])]);
                    });
                  }}
                >
                  {intl.formatMessage(cloudHubMachineMessages.addFolderAction)}
                </SettingsButton>
              ) : null}
              <SettingsButton
                variant="primary"
                loading={busyKey === "deeplink-enroll"}
                disabled={busyKey !== null}
                onClick={() =>
                  void runAction("deeplink-enroll", async () => {
                    await relayBridge.invoke("hub-machines/enroll", {
                      pairingInput: pendingDeepLink.command,
                      origin: pendingDeepLink.origin,
                      permissionCeiling: pendingCeiling,
                      allowedRoots: pendingRoots,
                    });
                    setPendingDeepLink(null);
                    setPendingRoots([]);
                    if (personalMachines) await personalMachines.refresh().catch(() => undefined);
                  })
                }
              >
                {intl.formatMessage(cloudHubMachineMessages.deepLinkConfirm)}
              </SettingsButton>
              <SettingsButton
                variant="quiet"
                disabled={busyKey !== null}
                onClick={() => {
                  setPendingDeepLink(null);
                  setPendingRoots([]);
                }}
              >
                {intl.formatMessage(cloudHubMachineMessages.deepLinkCancel)}
              </SettingsButton>
            </SettingsActions>
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      {canQuickJoinCurrentHub && directory?.enrollmentOrigin && personalMachines ? (
        <SettingsGroup>
          <SettingsRow
            label={intl.formatMessage(cloudHubMachineMessages.quickJoinCurrentTitle, {
              origin: directory.enrollmentOrigin,
            })}
          >
            <SettingsButton
              variant="primary"
              loading={busyKey === "quick-join"}
              disabled={busyKey !== null}
              onClick={() =>
                void runAction("quick-join", async () => {
                  const created = await personalMachines.command({ action: "create" });
                  if (!created.command) throw new Error("Missing enrollment command");
                  await relayBridge.invoke("hub-machines/enroll", {
                    pairingInput: created.command,
                    origin: directory.enrollmentOrigin ?? undefined,
                  });
                  await personalMachines.refresh();
                })
              }
            >
              {intl.formatMessage(cloudHubMachineMessages.quickJoinCurrentAction)}
            </SettingsButton>
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      <SettingsGroup>
        <SettingsRow layout="stacked" label={intl.formatMessage(cloudHubMachineMessages.pairingInputLabel)}>
          <SettingsTextInput
            aria-label={intl.formatMessage(cloudHubMachineMessages.pairingInputLabel)}
            placeholder={intl.formatMessage(cloudHubMachineMessages.pairingInputPlaceholder)}
            value={pairingInput}
            onChange={(event) => setPairingInput(event.currentTarget.value)}
          />
          <SettingsActions>
            <SettingsButton
              variant="secondary"
              loading={busyKey === "manual-enroll"}
              disabled={busyKey !== null || !pairingInput.trim()}
              onClick={() =>
                void runAction("manual-enroll", async () => {
                  await relayBridge.invoke("hub-machines/enroll", {
                    pairingInput: pairingInput.trim(),
                  });
                  setPairingInput("");
                  if (personalMachines) await personalMachines.refresh().catch(() => undefined);
                })
              }
            >
              {intl.formatMessage(cloudHubMachineMessages.enrollAction)}
            </SettingsButton>
          </SettingsActions>
        </SettingsRow>
      </SettingsGroup>

      {entries.map((entry) => {
        const statusText = !entry.enabled
          ? intl.formatMessage(cloudHubMachineMessages.statusPaused)
          : entry.connected
            ? intl.formatMessage(cloudHubMachineMessages.statusOnline)
            : intl.formatMessage(cloudHubMachineMessages.statusConnecting);
        return (
          <SettingsGroup key={entry.id}>
            <SettingsListItem
              icon={<Cloud size={20} aria-hidden="true" />}
              label={entry.origin}
              description={intl.formatMessage(cloudHubMachineMessages.isolatedWorkspaceLabel, {
                path: entry.isolatedWorkspaceRoot,
              })}
              metadata={<span>{statusText}</span>}
              actions={
                <SettingsActions>
                  <SettingsButton
                    variant="quiet"
                    disabled={busyKey !== null}
                    onClick={() => {
                      void relayBridge.invoke("open-hub-origin", { origin: entry.origin }).catch(() => undefined);
                    }}
                  >
                    {intl.formatMessage(cloudHubMachineMessages.openHubSpaceAction)}
                  </SettingsButton>
                  <SettingsSwitch
                    label={intl.formatMessage(cloudHubMachineMessages.enableSharingSwitch, {
                      origin: entry.origin,
                    })}
                    checked={entry.enabled}
                    disabled={busyKey !== null}
                    onCheckedChange={(checked) =>
                      void runAction(`toggle:${entry.id}`, async () => {
                        await relayBridge.invoke("hub-machines/update-policy", {
                          id: entry.id,
                          enabled: checked,
                        });
                      })
                    }
                  />
                </SettingsActions>
              }
            />
            <SettingsRow
              label={intl.formatMessage(cloudHubMachineMessages.ceilingLabel)}
              description={intl.formatMessage(cloudHubMachineMessages.ceilingDescription)}
            >
              <SettingsSelect
                aria-label={intl.formatMessage(cloudHubMachineMessages.ceilingLabel)}
                value={entry.permissionCeiling}
                disabled={busyKey !== null}
                onChange={(event) => {
                  const next = event.currentTarget.value as HubMachinePermissionCeiling;
                  void runAction(`ceiling:${entry.id}`, async () => {
                    await relayBridge.invoke("hub-machines/update-policy", {
                      id: entry.id,
                      permissionCeiling: next,
                    });
                  });
                }}
              >
                <option value="accept-edits">{intl.formatMessage(cloudHubMachineMessages.ceilingAcceptEdits)}</option>
                <option value="read-only">{intl.formatMessage(cloudHubMachineMessages.ceilingReadOnly)}</option>
                <option value="full-access">{intl.formatMessage(cloudHubMachineMessages.ceilingFullAccess)}</option>
              </SettingsSelect>
            </SettingsRow>

            <SettingsRow
              layout="stacked"
              label={intl.formatMessage(cloudHubMachineMessages.allowedFoldersLabel)}
              description={
                entry.allowedRoots.length === 0
                  ? intl.formatMessage(cloudHubMachineMessages.allowedFoldersEmpty)
                  : undefined
              }
            >
              {entry.allowedRoots.map((folderPath) => (
                <SettingsListItem
                  key={folderPath}
                  icon={<Folder size={16} aria-hidden="true" />}
                  label={folderPath}
                  actions={
                    <SettingsButton
                      variant="quiet"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runAction(`rm-root:${entry.id}:${folderPath}`, async () => {
                          await relayBridge.invoke("hub-machines/update-policy", {
                            id: entry.id,
                            allowedRoots: entry.allowedRoots.filter((r) => r !== folderPath),
                          });
                        })
                      }
                    >
                      {intl.formatMessage(cloudHubMachineMessages.removeFolderAction)}
                    </SettingsButton>
                  }
                />
              ))}
              {projectsBridge ? (
                <SettingsActions>
                  <SettingsButton
                    variant="secondary"
                    disabled={busyKey !== null}
                    onClick={() =>
                      void runAction(`add-root:${entry.id}`, async () => {
                        const picked = await projectsBridge.pickDirectory();
                        const nextPath =
                          typeof picked === "string"
                            ? picked
                            : picked && !picked.canceled && Array.isArray(picked.filePaths)
                              ? (picked.filePaths[0] ?? null)
                              : null;
                        if (!nextPath) return;
                        await relayBridge.invoke("hub-machines/update-policy", {
                          id: entry.id,
                          allowedRoots: [...new Set([...entry.allowedRoots, nextPath])],
                        });
                      })
                    }
                  >
                    {intl.formatMessage(cloudHubMachineMessages.addFolderAction)}
                  </SettingsButton>
                </SettingsActions>
              ) : null}
            </SettingsRow>

            <SettingsRow label={intl.formatMessage(cloudHubMachineMessages.disconnectAction)}>
              <SettingsButton
                variant="danger"
                loading={busyKey === `remove:${entry.id}`}
                disabled={busyKey !== null}
                onClick={() =>
                  void runAction(`remove:${entry.id}`, async () => {
                    await relayBridge.invoke("hub-machines/remove", { id: entry.id });
                    if (personalMachines && directory?.hubId === entry.hubId) {
                      await personalMachines.command({ action: "revoke", id: entry.id }).catch(() => undefined);
                    }
                  })
                }
              >
                {intl.formatMessage(cloudHubMachineMessages.disconnectAction)}
              </SettingsButton>
            </SettingsRow>
          </SettingsGroup>
        );
      })}

      {entries.length > 0 ? (
        <SettingsGroup>
          <SettingsRow
            label={intl.formatMessage(remoteAccessMessages.sleepTitle)}
            description={
              sleepMode !== "off" && sleepActive
                ? intl.formatMessage(remoteAccessMessages.sleepStatusActive)
                : sleepMode === "ac" && onBattery
                  ? intl.formatMessage(remoteAccessMessages.sleepStatusBatteryPaused)
                  : intl.formatMessage(remoteAccessMessages.sleepDescription)
            }
          >
            <SettingsSelect
              aria-label={intl.formatMessage(remoteAccessMessages.sleepTitle)}
              value={sleepMode}
              disabled={busyKey !== null}
              onChange={(event) => {
                const nextMode = event.currentTarget.value as "ac" | "always" | "off";
                setSleepMode(nextMode);
                void runAction("sleep-mode", async () => {
                  await relayBridge.invoke("set-sleep-protection", { mode: nextMode });
                });
              }}
            >
              <option value="ac">{intl.formatMessage(remoteAccessMessages.sleepModeAc)}</option>
              <option value="always">{intl.formatMessage(remoteAccessMessages.sleepModeAlways)}</option>
              <option value="off">{intl.formatMessage(remoteAccessMessages.sleepModeOff)}</option>
            </SettingsSelect>
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      {onSectionChange ? (
        <SettingsGroup>
          <SettingsRow label={intl.formatMessage(cloudHubMachineMessages.remoteControlCrossHint)}>
            <SettingsButton variant="quiet" onClick={() => onSectionChange("remote-access")}>
              {intl.formatMessage(cloudHubMachineMessages.remoteControlCrossAction)}
            </SettingsButton>
          </SettingsRow>
        </SettingsGroup>
      ) : null}
    </SettingsSection>
  );
}

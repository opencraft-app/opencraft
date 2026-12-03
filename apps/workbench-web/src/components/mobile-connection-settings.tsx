import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveMobileServerWebSocketUrl } from "@opencraft/client-product/mobile-container";
import { Button } from "@opencraft/design-system-web/button";
import { useIntl } from "@opencraft/i18n/react";
import { SettingsPageHeader, type ProvisionHostInput } from "@opencraft/extension-react";
import type { HostConnectionProfile, HostConnectionProfileStore } from "@opencraft/workbench-runtime";
import { remoteServerOrigin } from "@opencraft/plugin-local-account/connections";
import { useAppearanceTheme } from "../appearance-theme";
import { getCloudRelayPairingState, requestWorkbenchReinitialize } from "../runtime/cloud-relay-banner-state";
import {
  canScanMobileQr,
  consumePendingMobilePairingUrl,
  mobileContainer,
  openMobileQrScanner,
  openMobileSourceSettings,
  subscribeMobilePairing,
} from "../runtime/mobile-container";
import { requestMobileHaptic } from "../runtime/mobile-valdi-bridge";
import { setLocalPreference } from "../runtime/workbench-application-services";
import { mobileConnectionMessages } from "./mobile-connection-messages";
import { useValdiTouchDensity } from "./shell-navigation/valdi-sidebar-dock";
import "./valdi-surfaces.scss";

export { mobileConnectionMessages } from "./mobile-connection-messages";

const LazyValdiServerConnection = lazy(async () => {
  const mod = await import("@opencraft/design-system-web/valdi-pages");
  function ValdiServerConnectionMount({
    viewModel,
  }: {
    readonly viewModel: import("@opencraft/design-system-web/valdi-pages").ServerConnectionProps;
  }) {
    return (
      <mod.ValdiSurface
        component={mod.ServerConnectionSurface}
        viewModel={viewModel}
        className="valdi-server-connection-surface"
        data-testid="valdi-server-connection-surface"
      />
    );
  }
  return { default: ValdiServerConnectionMount };
});

function looksLikeCloudRelayInput(trimmed: string): boolean {
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "opencraft:") {
      return parsed.searchParams.has("m") && parsed.hash.includes("code=");
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const pathname = parsed.pathname.replace(/\/+$/u, "") || "/";
    return pathname === "/pair" || pathname === "/claim" || /^\/s\/[A-Za-z0-9_-]{38,160}$/u.test(pathname);
  } catch {
    return false;
  }
}

async function probeHubRequiresWebSignIn(origin: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 2_500);
  try {
    const res = await fetch(new URL("/__opencraft_access/admission", origin).href, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      signal: controller.signal,
    });
    return res.status === 401 || res.status === 403;
  } catch {
    return false;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export function MobileConnectionSettings({
  onProvisionHost,
  hostProfiles,
  onConnected,
  onCancel,
  compact = false,
}: {
  readonly onProvisionHost: (input: ProvisionHostInput) => Promise<HostConnectionProfile>;
  readonly hostProfiles?: HostConnectionProfileStore;
  readonly onConnected?: (profile: HostConnectionProfile) => void;
  readonly onCancel?: () => void;
  readonly compact?: boolean;
}) {
  const intl = useIntl();
  const appearance = useAppearanceTheme();
  const touch = useValdiTouchDensity();
  const [pending, setPending] = useState(false);
  const [passkeySupported, setPasskeySupported] = useState(false);
  const [pairedInitialUrl, setPairedInitialUrl] = useState<string | undefined>(undefined);
  const [errorText, setErrorText] = useState<string | undefined>(undefined);
  const [connectedText, setConnectedText] = useState<string | undefined>(undefined);
  const busyRef = useRef(false);
  const qrAvailable = canScanMobileQr();

  useEffect(() => {
    if (!hostProfiles) return;
    let cancelled = false;
    void import("../runtime/cloud-relay-client").then((mod) => {
      if (!cancelled) setPasskeySupported(mod.isWebAuthnPasskeySupported());
    });
    return () => {
      cancelled = true;
    };
  }, [hostProfiles]);

  const handlePasskeyReconnect = useCallback(async () => {
    if (!hostProfiles || busyRef.current) return;
    busyRef.current = true;
    setPending(true);
    setErrorText(undefined);
    setConnectedText(undefined);
    try {
      const mod = await import("../runtime/cloud-relay-client");
      const session = (await mod.readStoredPersonalHubSession()) ?? (await mod.signInPersonalHubWithPasskey("https://relay.opencraft.app"));
      const overview = await mod.fetchPersonalHubOverview(session);
      if (!overview || overview.machines.length === 0) {
        setErrorText(intl.formatMessage(mobileConnectionMessages.failed));
        return;
      }
      const chosen = await mod.activateHubMachineInWorkbench(hostProfiles, session, overview);
      if (!chosen) {
        setErrorText(intl.formatMessage(mobileConnectionMessages.failed));
        return;
      }
      setLocalPreference("opencraft.active-host-id", chosen);
      setConnectedText(intl.formatMessage(mobileConnectionMessages.connected));
      requestWorkbenchReinitialize();
    } catch (err) {
      const mod = await import("../runtime/cloud-relay-client");
      if (!mod.isPasskeyUserCancelledOrNotFound(err)) {
        setErrorText(intl.formatMessage(mobileConnectionMessages.failed));
      }
    } finally {
      busyRef.current = false;
      setPending(false);
    }
  }, [hostProfiles, intl]);

  const handleConnect = useCallback(
    async (rawUrl: string, rawName: string) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setPending(true);
      setErrorText(undefined);
      setConnectedText(undefined);
      try {
        const trimmed = rawUrl.trim();
        if (looksLikeCloudRelayInput(trimmed)) {
          const mod = await import("../runtime/cloud-relay-client");
          const claim = mod.parseClaimTicketFromUrl(trimmed);
          if (claim && hostProfiles) {
            const session =
              mod.readStoredPersonalHubSession() ??
              (await mod.signInPersonalHubWithPasskey(claim.relayOrigin).catch(() =>
                mod.createPersonalHubWithPasskey(claim.relayOrigin, claim.displayName),
              ));
            const claimed = await mod.claimMachineIntoPersonalHub(session, claim.rawTicket);
            const overview = await mod.fetchPersonalHubOverview(session);
            if (overview) {
              const chosen = await mod.activateHubMachineInWorkbench(hostProfiles, session, overview, claimed.machineId);
              if (chosen) {
                setLocalPreference("opencraft.active-host-id", chosen);
                setConnectedText(intl.formatMessage(mobileConnectionMessages.connected));
                requestWorkbenchReinitialize();
                return;
              }
            }
            throw new Error("Claim activation failed");
          }

          let activated = false;
          const redeemed = await mod.redeemCloudRelayUrl(trimmed, async (readySession) => {
            if (hostProfiles) {
              const nextHostId = await mod.provisionCloudRelaySessionProfiles(hostProfiles, readySession);
              setLocalPreference("opencraft.active-host-id", nextHostId);
              activated = true;
              setConnectedText(intl.formatMessage(mobileConnectionMessages.connected));
              requestWorkbenchReinitialize();
              return;
            }
            const profile = await onProvisionHost({
              displayName: rawName.trim() || readySession.displayName,
              providerId: mod.CLOUD_RELAY_PROVIDER_ID,
              providerConfig: {
                sessionKey: readySession.sessionKey,
                relayOrigin: readySession.relayOrigin,
                machineId: readySession.machineId,
                targetHostId: "local",
                ...(readySession.grantId ? { grantId: readySession.grantId } : {}),
                allowExecution: readySession.allowExecution,
              },
              hostKind: "remote-control",
            });
            activated = true;
            setConnectedText(intl.formatMessage(mobileConnectionMessages.connected));
            onConnected?.(profile);
          });
          const banner = getCloudRelayPairingState();
          if (banner.phase === "pending_approval") {
            setConnectedText(
              intl.formatMessage(mobileConnectionMessages.pendingApproval, { code: banner.shortCode }),
            );
            return;
          }
          if (redeemed || activated) return;
          throw new Error("Invalid pairing or share link");
        }

        let cleanHttpsOrigin: string | null = null;
        try {
          cleanHttpsOrigin = remoteServerOrigin(trimmed);
        } catch {
          cleanHttpsOrigin = null;
        }

        const smartWs = resolveMobileServerWebSocketUrl(trimmed, {
          allowInsecureLoopback:
            typeof window !== "undefined" &&
            (window.location.protocol === "http:" || mobileContainer(window) !== null),
        });
        let resolvedWsHref: string;
        if (smartWs) {
          resolvedWsHref = smartWs;
        } else if (cleanHttpsOrigin) {
          resolvedWsHref = new URL("/appserver", cleanHttpsOrigin.replace(/^https:/u, "wss:")).href;
        } else {
          throw new Error("Invalid connection URL");
        }
        const wsEndpoint = new URL(resolvedWsHref);
        try {
          const profile = await onProvisionHost({
            displayName: rawName.trim() || wsEndpoint.host,
            providerId: "opencraft.websocket",
            providerConfig: { url: wsEndpoint.href },
            hostKind: "remote-control",
          });
          setConnectedText(intl.formatMessage(mobileConnectionMessages.connected));
          onConnected?.(profile);
        } catch (provisionError) {
          if (cleanHttpsOrigin && mobileContainer() !== null && (await probeHubRequiresWebSignIn(cleanHttpsOrigin))) {
            void navigator.clipboard?.writeText(cleanHttpsOrigin).catch(() => undefined);
            openMobileSourceSettings();
            setConnectedText(intl.formatMessage(mobileConnectionMessages.hubAuthRedirect));
            return;
          }
          throw provisionError;
        }
      } catch {
        setErrorText(intl.formatMessage(mobileConnectionMessages.failed));
      } finally {
        busyRef.current = false;
        setPending(false);
      }
    },
    [hostProfiles, intl, onConnected, onProvisionHost],
  );

  useEffect(() => {
    const initial = consumePendingMobilePairingUrl();
    if (initial) {
      setPairedInitialUrl(initial);
      void handleConnect(initial, "");
    }
    return subscribeMobilePairing((pairedUrl) => {
      setPairedInitialUrl(pairedUrl);
      void handleConnect(pairedUrl, "");
    });
  }, [handleConnect]);

  const viewModel = useMemo(
    (): import("@opencraft/design-system-web/valdi-pages").ServerConnectionProps => ({
      dark: appearance.resolvedTheme === "dark",
      touch,
      compact,
      badgeLabel: intl.formatMessage(mobileConnectionMessages.badge),
      title: intl.formatMessage(mobileConnectionMessages.title),
      subtitle: intl.formatMessage(mobileConnectionMessages.description),
      groupTitle: intl.formatMessage(mobileConnectionMessages.group),
      addressLabel: intl.formatMessage(mobileConnectionMessages.address),
      addressPlaceholder: intl.formatMessage(mobileConnectionMessages.addressPlaceholder),
      addressHint: intl.formatMessage(mobileConnectionMessages.addressHint),
      nameLabel: intl.formatMessage(mobileConnectionMessages.nameLabel),
      namePlaceholder: intl.formatMessage(mobileConnectionMessages.namePlaceholder),
      clearLabel: intl.formatMessage(mobileConnectionMessages.clear),
      privacyTitle: intl.formatMessage(mobileConnectionMessages.privacyTitle),
      privacyMessage: intl.formatMessage(mobileConnectionMessages.privacyMessage),
      connectLabel: intl.formatMessage(mobileConnectionMessages.title),
      connectingLabel: intl.formatMessage(mobileConnectionMessages.connecting),
      scanQrLabel: qrAvailable ? intl.formatMessage(mobileConnectionMessages.scanQr) : undefined,
      cancelLabel: onCancel ? intl.formatMessage({ id: "mobile.cancel", defaultMessage: "Cancel" }) : undefined,
      initialUrl: pairedInitialUrl,
      pending,
      error: errorText,
      connectedMessage: connectedText,
      onConnect: (url, name) => {
        void handleConnect(url, name);
      },
      onScanQr: qrAvailable
        ? () => {
            openMobileQrScanner();
          }
        : undefined,
      onInputChange: () => {
        setErrorText((prev) => (prev === undefined ? prev : undefined));
        setConnectedText((prev) => (prev === undefined ? prev : undefined));
      },
      onCancel,
      onHaptic: (style: string) => {
        requestMobileHaptic(style === "warning" ? "warning" : style === "light" ? "light" : "selection");
      },
    }),
    [appearance.resolvedTheme, compact, connectedText, errorText, handleConnect, intl, onCancel, pairedInitialUrl, pending, qrAvailable, touch],
  );

  return (
    <Suspense
      fallback={
        !compact ? (
          <SettingsPageHeader
            title={intl.formatMessage(mobileConnectionMessages.title)}
            description={intl.formatMessage(mobileConnectionMessages.description)}
          />
        ) : null
      }
    >
      <LazyValdiServerConnection viewModel={viewModel} />
      {passkeySupported && hostProfiles ? (
        <div className="mobile-connection-passkey-bar">
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => { void handlePasskeyReconnect(); }}>
            {intl.formatMessage(mobileConnectionMessages.passkeySignIn)}
          </Button>
        </div>
      ) : null}
    </Suspense>
  );
}

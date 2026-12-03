import { lazy, Suspense, useEffect, useMemo, useSyncExternalStore } from "react";
import { defineMessages } from "@opencraft/i18n";
import { useIntl } from "@opencraft/i18n/react";
import {
  dismissCloudRelayPairingState,
  getCloudRelayPairingState,
  getCloudRelayStandalonePortalOpen,
  openCloudRelayStandalonePortal,
  subscribeCloudRelayPairingState,
  subscribeCloudRelayStandalonePortal,
} from "../runtime/cloud-relay-banner-state";
import {
  mobileContainerSupportsValdiPairingOverlay,
  syncMobileNativePairingBanner,
} from "../runtime/mobile-container";

const pairingOverlayMessages = defineMessages({
  redeeming: {
    id: "cloudRelay.pairing.redeeming",
    defaultMessage: "Connecting to remote workstation…",
  },
  pendingTitle: {
    id: "cloudRelay.pairing.pendingTitle",
    defaultMessage: "Confirm this code on your computer",
  },
  pendingDetail: {
    id: "cloudRelay.pairing.pendingDetail",
    defaultMessage: "Open Settings → Remote access on your workstation and approve this 6-character code.",
  },
  connected: {
    id: "cloudRelay.pairing.connected",
    defaultMessage: "Remote workstation connected.",
  },
  offlineTitle: {
    id: "cloudRelay.pairing.offlineTitle",
    defaultMessage: "Computer is offline or reconnecting",
  },
  switchComputer: {
    id: "remoteWelcome.hubMachinesTitle",
    defaultMessage: "My Computers",
  },
  cancelPairing: {
    id: "cloudRelay.pairing.cancelPairing",
    defaultMessage: "Cancel pairing",
  },
  dismiss: {
    id: "cloudRelay.pairing.dismiss",
    defaultMessage: "Dismiss",
  },
  errorInvalidCode: {
    id: "cloudRelay.pairing.errorInvalidCode",
    defaultMessage: "This pairing code is invalid or expired. Scan or copy a fresh link from your computer.",
  },
  errorShareExpired: {
    id: "cloudRelay.pairing.errorShareExpired",
    defaultMessage: "This collaborator share link has expired or been revoked.",
  },
  errorRateLimited: {
    id: "cloudRelay.pairing.errorRateLimited",
    defaultMessage: "Too many connection attempts. Wait a moment and try again.",
  },
  errorNetwork: {
    id: "cloudRelay.pairing.errorNetwork",
    defaultMessage: "Could not reach the relay service. Check your network connection and try again.",
  },
  errorApprovalTimeout: {
    id: "cloudRelay.pairing.errorApprovalTimeout",
    defaultMessage: "Confirmation timed out. Refresh the QR code on your computer and try again.",
  },
  errorGeneric: {
    id: "cloudRelay.pairing.errorGeneric",
    defaultMessage: "Could not connect to your computer. Try scanning or pasting a fresh link.",
  },
});

type ValdiBannerViewModel = {
  id: string;
  tone?: "info" | "success" | "warning" | "danger";
  title: string;
  message?: string;
  actionTitle?: string;
  dark?: boolean;
  onAction?: () => void;
  onDismiss?: () => void;
};

const LazyValdiPairingBanner = lazy(async () => {
  const mod = await import("@opencraft/design-system-web/valdi-core");
  function PairingBannerMount({ viewModel }: { readonly viewModel: ValdiBannerViewModel }) {
    return <mod.ValdiSurface component={mod.Banner} viewModel={viewModel} />;
  }
  return { default: PairingBannerMount };
});

export function CloudRelayPairingOverlay({ isHostless = false }: { readonly isHostless?: boolean } = {}) {
  const intl = useIntl();
  const state = useSyncExternalStore(
    subscribeCloudRelayPairingState,
    getCloudRelayPairingState,
    getCloudRelayPairingState,
  );
  const portalOpen = useSyncExternalStore(
    subscribeCloudRelayStandalonePortal,
    getCloudRelayStandalonePortalOpen,
    getCloudRelayStandalonePortalOpen,
  );

  const viewModel = useMemo((): ValdiBannerViewModel | null => {
    if (state.phase === "idle" || portalOpen || isHostless) return null;
    const dark =
      typeof document !== "undefined"
        ? document.documentElement.dataset.theme === "dark" ||
          window.matchMedia?.("(prefers-color-scheme: dark)").matches
        : true;
    if (state.phase === "redeeming") {
      return {
        id: "oc-cloud-relay-pairing-banner",
        tone: "info",
        title: intl.formatMessage(pairingOverlayMessages.redeeming),
        dark,
      };
    }
    if (state.phase === "pending_approval") {
      return {
        id: "oc-cloud-relay-pairing-banner",
        tone: "warning",
        title: `${intl.formatMessage(pairingOverlayMessages.pendingTitle)}: ${state.shortCode ?? ""}`,
        message: intl.formatMessage(pairingOverlayMessages.pendingDetail),
        actionTitle: intl.formatMessage(pairingOverlayMessages.cancelPairing),
        onAction: dismissCloudRelayPairingState,
        dark,
      };
    }
    if (state.phase === "connected") {
      return {
        id: "oc-cloud-relay-pairing-banner",
        tone: "success",
        title: intl.formatMessage(pairingOverlayMessages.connected),
        onDismiss: dismissCloudRelayPairingState,
        dark,
      };
    }
    if (state.phase === "offline") {
      return {
        id: "oc-cloud-relay-pairing-banner",
        tone: "info",
        title: intl.formatMessage(pairingOverlayMessages.offlineTitle),
        actionTitle: intl.formatMessage(pairingOverlayMessages.switchComputer),
        onAction: () => {
          dismissCloudRelayPairingState();
          openCloudRelayStandalonePortal();
        },
        onDismiss: dismissCloudRelayPairingState,
        dark,
      };
    }
    const localizedError =
      state.errorCode === "invalid_or_expired_code"
        ? intl.formatMessage(pairingOverlayMessages.errorInvalidCode)
        : state.errorCode === "share_expired"
          ? intl.formatMessage(pairingOverlayMessages.errorShareExpired)
          : state.errorCode === "rate_limited"
            ? intl.formatMessage(pairingOverlayMessages.errorRateLimited)
            : state.errorCode === "network"
              ? intl.formatMessage(pairingOverlayMessages.errorNetwork)
              : state.errorCode === "approval_timeout"
                ? intl.formatMessage(pairingOverlayMessages.errorApprovalTimeout)
                : intl.formatMessage(pairingOverlayMessages.errorGeneric);
    return {
      id: "oc-cloud-relay-pairing-banner",
      tone: "danger",
      title: localizedError,
      actionTitle: intl.formatMessage(pairingOverlayMessages.dismiss),
      onAction: dismissCloudRelayPairingState,
      dark,
    };
  }, [intl, isHostless, portalOpen, state]);

  const useNativeValdiOverlay = mobileContainerSupportsValdiPairingOverlay();
  useEffect(() => {
    if (!useNativeValdiOverlay) return;
    if (!viewModel) {
      syncMobileNativePairingBanner({ visible: false });
      return;
    }
    syncMobileNativePairingBanner({
      visible: true,
      tone: viewModel.tone ?? "info",
      title: viewModel.title,
      ...(viewModel.message ? { message: viewModel.message } : {}),
      ...(viewModel.actionTitle ? { actionLabel: viewModel.actionTitle } : {}),
      ...(viewModel.actionTitle
        ? { actionKind: state.phase === "offline" ? "switch-computer" : "dismiss" }
        : {}),
      dismissible: Boolean(viewModel.onDismiss),
    });
  }, [state.phase, useNativeValdiOverlay, viewModel]);

  if (!viewModel || useNativeValdiOverlay) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="cloud-relay-pairing-overlay"
      style={{
        position: "fixed",
        right: 16,
        bottom: 16,
        zIndex: 90,
        width: 360,
        maxWidth: "calc(100vw - 32px)",
      }}
    >
      <Suspense fallback={null}>
        <LazyValdiPairingBanner viewModel={viewModel} />
      </Suspense>
    </div>
  );
}

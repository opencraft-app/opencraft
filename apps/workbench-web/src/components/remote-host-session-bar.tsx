import { useCallback, useEffect, useState } from "react";
import { defineMessages } from "@opencraft/i18n";
import { useIntl } from "@opencraft/i18n/react";
import { EyeIcon, LaptopIcon, ShieldIcon } from "@opencraft/design-system-web/action-icons";
import { Button } from "@opencraft/design-system-web/button";
import { openCloudRelayStandalonePortal } from "../runtime/cloud-relay-banner-state";
import { isReadOnlyRelayHostProfile } from "../runtime/cloud-relay-client";
import "./remote-host-session-bar.scss";

export { isReadOnlyRelayHostProfile };

export const remoteSessionMessages = defineMessages({
  statusOnline: {
    id: "remoteSession.statusOnline",
    defaultMessage: "Connected",
  },
  statusReconnecting: {
    id: "remoteSession.statusReconnecting",
    defaultMessage: "Offline · Reconnecting…",
  },
  statusViewOnly: {
    id: "remoteSession.statusViewOnly",
    defaultMessage: "View only",
  },
  bindPasskey: {
    id: "remoteSession.bindPasskey",
    defaultMessage: "Bind Passkey",
  },
  passkeyBound: {
    id: "remoteSession.passkeyBound",
    defaultMessage: "Passkey bound",
  },
  switchComputer: {
    id: "remoteSession.switchComputer",
    defaultMessage: "Switch computer",
  },
  viewOnlyTitle: {
    id: "remoteSession.viewOnlyTitle",
    defaultMessage: "View-only shared workspace",
  },
  viewOnlyDescription: {
    id: "remoteSession.viewOnlyDescription",
    defaultMessage:
      "You are viewing “{host}” in real time. This collaborator link does not allow sending prompts or running commands.",
  },
  offlineReadonlyTitle: {
    id: "remoteSession.offlineReadonlyTitle",
    defaultMessage: "{host} is currently offline",
  },
  offlineReadonlyDescription: {
    id: "remoteSession.offlineReadonlyDescription",
    defaultMessage:
      "Showing cached conversation history. Wake the computer or restore its connection to continue chatting.",
  },
});

export function RemoteHostStatusStrip({
  hostId,
  hostLabel,
  connected,
  viewOnly,
}: {
  readonly hostId: string;
  readonly hostLabel: string;
  readonly connected: boolean;
  readonly viewOnly: boolean;
}) {
  const intl = useIntl();
  const [canBindPasskey, setCanBindPasskey] = useState(false);
  const [bindingPasskey, setBindingPasskey] = useState(false);
  const [justBound, setJustBound] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setJustBound(false);
    if (viewOnly || !hostId.startsWith("relay:")) {
      setCanBindPasskey(false);
      return;
    }
    void import("../runtime/cloud-relay-client").then((mod) => {
      if (cancelled) return;
      const hubSession = mod.readStoredPersonalHubSession();
      const paired = mod.findStoredSessionForHostId(hostId);
      setCanBindPasskey(Boolean(!hubSession && paired && !paired.grantId && mod.isWebAuthnPasskeySupported()));
    });
    return () => {
      cancelled = true;
    };
  }, [hostId, viewOnly]);

  const handleBindPasskey = useCallback(async () => {
    if (bindingPasskey) return;
    setBindingPasskey(true);
    try {
      const mod = await import("../runtime/cloud-relay-client");
      const paired = mod.findStoredSessionForHostId(hostId);
      if (!paired) return;
      try {
        await mod.claimPairedMachineWithPasskey(paired, "create");
      } catch (err) {
        if (!mod.isPasskeyUserCancelledOrNotFound(err)) {
          await mod.claimPairedMachineWithPasskey(paired, "signin");
        } else {
          return;
        }
      }
      setCanBindPasskey(false);
      setJustBound(true);
    } catch {
      // User cancelled or authenticator rejected; keep strip calm without layout shift.
    } finally {
      setBindingPasskey(false);
    }
  }, [bindingPasskey, hostId]);

  const stateText = viewOnly
    ? intl.formatMessage(remoteSessionMessages.statusViewOnly)
    : connected
      ? intl.formatMessage(remoteSessionMessages.statusOnline)
      : intl.formatMessage(remoteSessionMessages.statusReconnecting);

  return (
    <div className="remote-host-session-bar" role="status" data-testid="remote-host-session-bar">
      <div className="remote-host-session-bar__identity">
        <span
          aria-hidden="true"
          className={`remote-host-session-bar__dot ${connected ? "is-online" : "is-reconnecting"}`}
        />
        {viewOnly ? <EyeIcon size={14} aria-hidden="true" /> : <LaptopIcon size={14} aria-hidden="true" />}
        <span className="remote-host-session-bar__name">{hostLabel}</span>
        <span aria-hidden="true">·</span>
        <span className="remote-host-session-bar__state">{stateText}</span>
      </div>
      <div className="remote-host-session-bar__actions">
        {justBound ? (
          <span className="remote-host-session-bar__state">
            {intl.formatMessage(remoteSessionMessages.passkeyBound)}
          </span>
        ) : canBindPasskey && connected ? (
          <Button
            variant="secondary"
            size="sm"
            contentLayout="row"
            loading={bindingPasskey}
            disabled={bindingPasskey}
            onClick={() => void handleBindPasskey()}
            type="button"
          >
            <ShieldIcon size={13} aria-hidden="true" />
            <span>{intl.formatMessage(remoteSessionMessages.bindPasskey)}</span>
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" onClick={() => openCloudRelayStandalonePortal()} type="button">
          <span>{intl.formatMessage(remoteSessionMessages.switchComputer)}</span>
        </Button>
      </div>
    </div>
  );
}

export function ConversationRemoteReadonlyNotice({
  mode,
  hostLabel,
  showSwitchComputer = false,
}: {
  readonly mode: "view-only-share" | "offline-machine";
  readonly hostLabel: string;
  readonly showSwitchComputer?: boolean;
}) {
  const intl = useIntl();
  const isViewOnly = mode === "view-only-share";
  return (
    <section
      aria-live="polite"
      className="conversation-unavailable-state"
      data-reason={mode}
      data-testid={`conversation-readonly-${mode}`}
      role="status"
    >
      <span aria-hidden="true" className="conversation-unavailable-state__icon">
        {isViewOnly ? <EyeIcon size={18} /> : <LaptopIcon size={18} />}
      </span>
      <div className="conversation-unavailable-state__copy">
        <strong>
          {isViewOnly
            ? intl.formatMessage(remoteSessionMessages.viewOnlyTitle)
            : intl.formatMessage(remoteSessionMessages.offlineReadonlyTitle, { host: hostLabel })}
        </strong>
        <p>
          {isViewOnly
            ? intl.formatMessage(remoteSessionMessages.viewOnlyDescription, { host: hostLabel })
            : intl.formatMessage(remoteSessionMessages.offlineReadonlyDescription)}
        </p>
      </div>
      {!isViewOnly && showSwitchComputer ? (
        <Button
          variant="secondary"
          className="conversation-unavailable-state__restore"
          onClick={() => openCloudRelayStandalonePortal()}
          type="button"
        >
          <span>{intl.formatMessage(remoteSessionMessages.switchComputer)}</span>
        </Button>
      ) : null}
    </section>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { resolveMobileServerWebSocketUrl } from "@opencraft/client-product/mobile-container";
import { useIntl } from "@opencraft/i18n/react";
import { SettingsActions, SettingsButton, SettingsGroup, SettingsPageHeader, SettingsRow, SettingsTextInput, type ProvisionHostInput } from "@opencraft/extension-react";
import type { HostConnectionProfile } from "@opencraft/workbench-runtime";
import { canScanMobileQr, consumePendingMobilePairingUrl, openMobileQrScanner, subscribeMobilePairing } from "../runtime/mobile-container";
import { useOptionalAsyncNotices } from "./async-notices";

import { mobileConnectionMessages } from "./mobile-connection-messages";
export { mobileConnectionMessages } from "./mobile-connection-messages";

export function MobileConnectionSettings({ onProvisionHost }: { onProvisionHost(input: ProvisionHostInput): Promise<HostConnectionProfile> }) {
  const intl = useIntl();
  const notices = useOptionalAsyncNotices();
  const [url, setUrl] = useState("");
  const [pending, setPending] = useState(false);
  const busyRef = useRef(false);
  const qrAvailable = canScanMobileQr();

  const saveAddress = useCallback(async (rawInput: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setPending(true);
    try {
      const resolved = resolveMobileServerWebSocketUrl(rawInput, {
        allowInsecureLoopback: typeof window !== "undefined" && window.location.protocol === "http:",
      });
      if (!resolved) throw new Error("Invalid connection address");
      const endpoint = new URL(resolved);
      await onProvisionHost({
        displayName: endpoint.host,
        providerId: "opencraft.websocket",
        providerConfig: { url: endpoint.href },
        hostKind: "remote-control",
      });
      setUrl("");
      notices?.success({
        key: "mobile-connection-save",
        message: intl.formatMessage(mobileConnectionMessages.connected, { host: endpoint.host }),
      });
    } catch {
      notices?.error({ key: "mobile-connection-save", message: intl.formatMessage(mobileConnectionMessages.failed) });
    } finally {
      busyRef.current = false;
      setPending(false);
    }
  }, [intl, notices, onProvisionHost]);

  useEffect(() => {
    const initialUrl = consumePendingMobilePairingUrl();
    if (initialUrl) {
      setUrl(initialUrl);
      void saveAddress(initialUrl);
    }
    return subscribeMobilePairing(pairedUrl => {
      setUrl(pairedUrl);
      void saveAddress(pairedUrl);
    });
  }, [saveAddress]);

  return <>
    <SettingsPageHeader title={intl.formatMessage(mobileConnectionMessages.title)} description={intl.formatMessage(mobileConnectionMessages.description)} />
    <form onSubmit={event => { event.preventDefault(); void saveAddress(url); }}>
      <SettingsGroup><SettingsRow label={intl.formatMessage(mobileConnectionMessages.address)} description={intl.formatMessage(mobileConnectionMessages.addressHint)} htmlFor="mobile-server-address" layout="stacked" controlWidth="wide">
        <SettingsTextInput id="mobile-server-address" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} required
          disabled={pending} value={url} onChange={event => setUrl(event.target.value)} />
      </SettingsRow></SettingsGroup>
      <SettingsActions>
        <SettingsButton type="submit" variant="primary" loading={pending} disabled={!url.trim() || pending}>
          {intl.formatMessage(mobileConnectionMessages.title)}
        </SettingsButton>
        {qrAvailable ? (
          <SettingsButton type="button" variant="secondary" disabled={pending} onClick={() => { openMobileQrScanner(); }}>
            {intl.formatMessage(mobileConnectionMessages.scanQr)}
          </SettingsButton>
        ) : null}
      </SettingsActions>
    </form>
  </>;
}

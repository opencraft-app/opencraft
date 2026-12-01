import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useIntl } from '@opencraft/i18n/react';
import { LaptopIcon, ServerIcon } from '@opencraft/design-system-web/action-icons';
import { SettingsButton, SettingsTextInput } from '@opencraft/extension-react';
import { remoteServerOrigin } from '@opencraft/plugin-local-account/connections';
import { useAsyncNotices } from './async-notices-context';
import { ModalSurface } from './modal/modal-surface';
import { ApplicationBrand } from './application-brand';
import { valdiUiKitMessages } from './valdi-ui-kit-messages';
import './desktop-welcome.scss';

// Protocol example, identical in every locale.
const SERVER_ADDRESS_EXAMPLE = 'https://hub.example.com';

interface WelcomeChoicesProps {
  readonly onDismiss?: () => void;
  readonly onConfigureLocal?: () => void;
  readonly onOpenUiKit?: () => void;
  readonly localStartCommand?: string;
  readonly onConnectServer?: (origin: string, signal: AbortSignal) => Promise<void>;
}

/** Shared choices; the containing route or dialog owns placement and dismissal. */
export function WelcomeChoices({ onDismiss, onConfigureLocal, onOpenUiKit, onConnectServer, localStartCommand }: WelcomeChoicesProps) {
  const intl = useIntl();
  const notices = useAsyncNotices();
  const [address, setAddress] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [serverOpen, setServerOpen] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  const title = intl.formatMessage({ id: 'welcome.title', defaultMessage: 'Welcome to OpenCraft' });
  const connect = (event: FormEvent) => {
    event.preventDefault();
    if (request.current || !onConnectServer) return;
    let origin: string;
    try { origin = remoteServerOrigin(address.trim()); }
    catch { setInvalid(true); setServerOpen(true); return; }
    setInvalid(false);
    const controller = new AbortController();
    request.current = controller;
    setConnecting(true);
    void onConnectServer(origin, controller.signal).then(() => {
      if (request.current === controller) onDismiss?.();
    }).catch(error => {
      if (request.current === controller && !controller.signal.aborted && !(error instanceof Error && error.name === 'AbortError')) notices.error({
        key: 'desktop-welcome-connect',
        message: intl.formatMessage({ id: 'welcome.connect.failed', defaultMessage: 'Could not connect to the server. Check the address and your access, then try again.' }),
      });
    }).finally(() => {
      if (request.current === controller) { request.current = null; setConnecting(false); }
    });
  };
  return <main className="desktop-welcome">
      <header className="desktop-welcome__heading">
        <div className="desktop-welcome__brand"><ApplicationBrand /></div>
        <h1>{title}</h1>
        <p>{intl.formatMessage({ id: 'welcome.descriptionSimple', defaultMessage: 'Work locally with coding agents on this computer, or join your team Hub.' })}</p>
      </header>
      <section className="desktop-welcome__choice desktop-welcome__choice--primary" aria-labelledby="welcome-local-title">
        <span className="desktop-welcome__icon" aria-hidden="true"><LaptopIcon size={24} /></span>
        <h2 id="welcome-local-title">{intl.formatMessage({ id: 'welcome.local.title', defaultMessage: 'Work on this device' })}</h2>
        <p>{intl.formatMessage({ id: 'welcome.local.description', defaultMessage: 'Connect an AI service and let OpenCraft work with files and tools on this device.' })}</p>
        <div className="desktop-welcome__local-action">
          {localStartCommand ? <>
            <p>{intl.formatMessage({ id: 'welcome.local.start', defaultMessage: 'From the source checkout, start local execution and Web together, then open the printed address.' })}</p>
            <code>{localStartCommand}</code>
          </> : <SettingsButton variant="primary" disabled={!onConfigureLocal} onClick={onConfigureLocal}>
            {intl.formatMessage({ id: 'welcome.local.getStarted', defaultMessage: 'Get started' })}
          </SettingsButton>}
          <span className="desktop-welcome__hint">{intl.formatMessage({ id: 'welcome.local.hint', defaultMessage: 'No OpenCraft account required.' })}</span>
        </div>
      </section>
      <details
        className="desktop-welcome__server-disclosure"
        open={serverOpen || invalid || connecting}
        onToggle={event => setServerOpen(event.currentTarget.open)}
      >
        <summary className="ui-native-disclosure desktop-welcome__server-summary">
          <ServerIcon size={16} aria-hidden="true" />
          <span>{intl.formatMessage({ id: 'welcome.server.disclosureTitle', defaultMessage: 'Join a team Hub or existing server' })}</span>
        </summary>
        <div className="desktop-welcome__server-body">
          <p>{intl.formatMessage({ id: 'welcome.server.disclosureDescription', defaultMessage: 'Sign in to a multi-user OpenCraft Hub or connect an existing HTTPS server.' })}</p>
          <form className="desktop-welcome__server-form" noValidate onSubmit={connect}>
            <label htmlFor="welcome-server-address">{intl.formatMessage({ id: 'welcome.server.address', defaultMessage: 'Server address' })}</label>
            <SettingsTextInput id="welcome-server-address" type="url" value={address} placeholder={SERVER_ADDRESS_EXAMPLE} autoComplete="url"
              aria-invalid={invalid || undefined} aria-describedby="welcome-server-validation"
              onChange={event => { setAddress(event.currentTarget.value); setInvalid(false); }} />
            <span className="desktop-welcome__validation" id="welcome-server-validation" role="status">
              {invalid ? intl.formatMessage({ id: 'welcome.server.invalid', defaultMessage: 'Enter an HTTPS server address without a path or sign-in details.' }) : '\u00a0'}
            </span>
            <SettingsButton type="submit" loading={connecting} disabled={!address.trim() || !onConnectServer}>
              {intl.formatMessage({ id: 'welcome.server.connect', defaultMessage: 'Connect server' })}
            </SettingsButton>
          </form>
        </div>
      </details>
      {onDismiss ? <footer className="desktop-welcome__footer">
        <span>{intl.formatMessage({ id: 'welcome.later.hint', defaultMessage: 'You can also configure everything later in Settings.' })}</span>
        <SettingsButton variant="quiet" onClick={onDismiss}>{intl.formatMessage({ id: 'welcome.later', defaultMessage: 'Set up later' })}</SettingsButton>
      </footer> : onOpenUiKit ? <footer className="desktop-welcome__footer">
        <span>{intl.formatMessage(valdiUiKitMessages.appearanceRowDescription)}</span>
        <SettingsButton variant="primary" onClick={onOpenUiKit}>{intl.formatMessage(valdiUiKitMessages.openStyleLab)}</SettingsButton>
      </footer> : null}
    </main>;
}

/** First-use content is independent of automatic startup and Settings lifetime. */
export function DesktopWelcome(props: WelcomeChoicesProps & { readonly onDismiss: () => void }) {
  const intl = useIntl();
  return <ModalSurface label={intl.formatMessage({ id: 'welcome.title', defaultMessage: 'Welcome to OpenCraft' })}
    presentation="fullscreen" className="desktop-welcome-modal" dismissOnOutsidePress={false}
    closeLabel={intl.formatMessage({ id: 'welcome.close', defaultMessage: 'Close welcome page' })} onDismiss={props.onDismiss}>
    <WelcomeChoices {...props} />
  </ModalSurface>;
}

import { useIntl } from '@opencraft/i18n/react';
import { Button } from './ui/button';
import './draft-setup-notice.scss';

/** An actionable projection of the selected Host; never owns a draft or connection. */
export function DraftSetupNotice({ kind, hostName, onConfigure, onRetry, onConnectionSettings, onConnectAgents }: {
  readonly kind: 'models' | 'catalog-error' | 'connection';
  readonly hostName: string;
  readonly onConfigure?: () => void;
  readonly onRetry: () => void;
  readonly onConnectionSettings: () => void;
  readonly onConnectAgents?: () => void;
}) {
  const intl = useIntl();
  const message = kind === 'models'
    ? onConnectAgents
      ? intl.formatMessage({ id: 'welcome.models.requiredLocal', defaultMessage: 'Connect a coding agent or add an API key to start chatting.' })
      : onConfigure
        ? intl.formatMessage({ id: 'welcome.models.requiredWorkspace', defaultMessage: 'Configure a model service to start chatting in this workspace.' })
        : intl.formatMessage({ id: 'welcome.models.requiredManaged', defaultMessage: 'No models are available in this workspace yet. Ask an administrator to configure a model service.' })
    : kind === 'catalog-error'
      ? intl.formatMessage({ id: 'welcome.models.failedSimple', defaultMessage: 'Could not load available models. Try again.' })
      : intl.formatMessage({ id: 'welcome.connection.failed', defaultMessage: 'Could not connect to {host}. Check the connection or retry.' }, { host: hostName });

  return <section className="draft-setup-notice thread-layout-width" aria-label={intl.formatMessage({ id: 'welcome.nextStep', defaultMessage: 'Next step' })}>
    <p>{message}</p>
    <div className="draft-setup-notice__actions">
      {kind === 'models' && onConnectAgents ? <Button variant="primary" onClick={onConnectAgents}>
        {intl.formatMessage({ id: 'welcome.models.setupAction', defaultMessage: 'Set up agent or API key' })}
      </Button> : kind === 'models' && onConfigure ? <Button variant="primary" onClick={onConfigure}>
        {intl.formatMessage({ id: 'welcome.local.configure', defaultMessage: 'Configure models' })}
      </Button> : null}
      {kind !== 'models' ? <Button variant="secondary" onClick={onRetry}>
        {intl.formatMessage({ id: 'welcome.retry', defaultMessage: 'Retry' })}
      </Button> : null}
      {kind === 'connection' && onConnectAgents ? <Button variant="secondary" onClick={onConnectAgents}>
        {intl.formatMessage({ id: 'onboard.agent.reopenAction', defaultMessage: 'Open agent setup' })}
      </Button> : null}
      {kind === 'connection' ? <Button variant="ghost" onClick={onConnectionSettings}>
        {intl.formatMessage({ id: 'welcome.connection.settings', defaultMessage: 'Connection settings' })}
      </Button> : null}
    </div>
  </section>;
}

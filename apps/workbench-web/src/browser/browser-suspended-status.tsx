import { GlobeIcon } from "@opencraft/design-system-web/action-icons";
import { useIntl } from "@opencraft/i18n/react";

export function BrowserSuspendedStatus() {
  const intl = useIntl();
  return (
    <div className="browser-panel__presentation-status">
      <div className="browser-panel__presentation-message" role="status">
        <GlobeIcon size={20} aria-hidden="true" />
        <span>
          {intl.formatMessage({
            id: "browser.presentation.suspended",
            defaultMessage: "Tab suspended",
          })}
        </span>
      </div>
    </div>
  );
}

import { lazy, Suspense } from "react";
import { useIntl } from "@opencraft/i18n/react";
import { useAppearanceTheme } from "../appearance-theme";
import { useValdiTouchDensity } from "../runtime/valdi-touch-density";
import { ModalSurface } from "./modal";

const LazyValdiRenameMount = lazy(async () => {
  const [mod] = await Promise.all([
    import("@opencraft/design-system-web/valdi-core"),
    import("./valdi-surfaces.scss"),
  ]);
  function RenameMount({
    viewModel,
  }: {
    readonly viewModel: import("@opencraft/design-system-web/valdi").RenameThreadModalProps;
  }) {
    return <mod.ValdiSurface component={mod.RenameThreadModalSurface} viewModel={viewModel} />;
  }
  return { default: RenameMount };
});

/** Shared Valdi Liquid Glass rename sheet for header and sidebar; caller owns draft and write. */
export function ConversationRenameDialog({
  value,
  pending,
  onChange,
  onSubmit,
  onDismiss,
  returnFocus,
}: {
  readonly value: string;
  readonly pending: boolean;
  readonly onChange: (value: string) => void;
  readonly onSubmit: (value: string) => void;
  readonly onDismiss: () => void;
  readonly returnFocus?: () => HTMLElement | null;
}) {
  const intl = useIntl();
  const appearance = useAppearanceTheme();
  const touch = useValdiTouchDensity();
  const title = intl.formatMessage({ id: "chat.rename.title", defaultMessage: "Rename conversation" });

  return (
    <ModalSurface
      label={title}
      size="compact"
      appearance="utility"
      showCloseButton={false}
      className="valdi-modal-host-surface conversation-rename-dialog"
      onDismiss={() => {
        if (!pending) onDismiss();
      }}
      returnFocus={returnFocus}
    >
      <Suspense fallback={null}>
        <LazyValdiRenameMount
          viewModel={{
            dark: appearance.resolvedTheme === "dark",
            touch,
            title,
            fieldLabel: intl.formatMessage({ id: "chat.rename.name", defaultMessage: "Conversation name" }),
            clearLabel: intl.formatMessage({ id: "settings.remoteAccess.clearInput", defaultMessage: "Clear" }),
            value,
            cancelLabel: intl.formatMessage({ id: "common.cancel", defaultMessage: "Cancel" }),
            saveLabel: intl.formatMessage(
              pending
                ? { id: "sidebar.thread.saving", defaultMessage: "Saving…" }
                : { id: "common.save", defaultMessage: "Save" },
            ),
            saving: pending,
            onChange,
            onCancel: onDismiss,
            onSubmit: () => {
              if (!pending && value.trim()) onSubmit(value.trim());
            },
          }}
        />
      </Suspense>
    </ModalSurface>
  );
}

export type ServerConnectionViewModel = {
  dark?: boolean;
  touch?: boolean;
  compact?: boolean;
  badgeLabel: string;
  title: string;
  subtitle: string;
  groupTitle: string;
  addressLabel: string;
  addressPlaceholder: string;
  addressHint: string;
  nameLabel: string;
  namePlaceholder: string;
  clearLabel: string;
  privacyTitle: string;
  privacyMessage: string;
  connectLabel: string;
  connectingLabel: string;
  scanQrLabel?: string;
  cancelLabel?: string;
  initialUrl?: string;
  initialName?: string;
  pending?: boolean;
  error?: string;
  connectedMessage?: string;
  onConnect: (url: string, displayName: string) => void;
  onScanQr?: () => void;
  onInputChange?: () => void;
  onCancel?: () => void;
  onHaptic?: (style: string) => void;
};

export type ValdiModelPickerFamilyItem = {
  readonly id: string;
  readonly label: string;
  readonly backupLabel?: string;
  readonly selected?: boolean;
  readonly disabled?: boolean;
};

export type ValdiModelPickerEffortOption = {
  readonly id: string;
  readonly label: string;
};

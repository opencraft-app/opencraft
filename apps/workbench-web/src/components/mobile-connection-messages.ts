import { defineMessages } from "@opencraft/i18n";

export const mobileConnectionMessages = defineMessages({
  title: { id: "mobile.connection.title", defaultMessage: "Connect computer or Hub" },
  description: {
    id: "mobile.connection.description",
    defaultMessage: "Paste a pairing link from your computer, or enter your team's OpenCraft Hub address.",
  },
  badge: { id: "mobile.connection.badge", defaultMessage: "Remote & Hub" },
  group: { id: "mobile.connection.group", defaultMessage: "Connection" },
  address: { id: "mobile.connection.address", defaultMessage: "Pairing link or Hub address" },
  addressPlaceholder: {
    id: "mobile.connection.addressPlaceholder",
    defaultMessage: "https://hub.example.com or pairing link",
  },
  addressHint: {
    id: "mobile.connection.addressHint",
    defaultMessage: "Supports computer pairing links, share links, and HTTPS Hub addresses.",
  },
  nameLabel: { id: "mobile.connection.nameLabel", defaultMessage: "Display name (optional)" },
  namePlaceholder: { id: "mobile.connection.namePlaceholder", defaultMessage: "My Mac or Team Hub" },
  clear: { id: "mobile.connection.clear", defaultMessage: "Clear" },
  scanQr: { id: "mobile.connection.scanQr", defaultMessage: "Scan QR code" },
  privacyTitle: { id: "mobile.connection.privacyTitle", defaultMessage: "Encrypted & isolated" },
  privacyMessage: {
    id: "mobile.connection.privacyMessage",
    defaultMessage: "API keys and workspace files remain on your computer or team Hub.",
  },
  connecting: { id: "mobile.connection.connecting", defaultMessage: "Connecting…" },
  connected: { id: "mobile.connection.connected", defaultMessage: "Connected and added to your machines." },
  pendingApproval: {
    id: "mobile.connection.pendingApproval",
    defaultMessage: "Confirm code {code} in Settings → Remote Control on your computer.",
  },
  hubAuthRedirect: {
    id: "mobile.connection.hubAuthRedirect",
    defaultMessage: "This Hub requires sign-in. Confirm the Hub address in Workspace source to sign in.",
  },
  passkeySignIn: {
    id: "mobile.connection.passkeySignIn",
    defaultMessage: "Sign in with Passkey",
  },
  failed: {
    id: "mobile.connection.failed",
    defaultMessage: "The connection could not be saved. Check the address and try again.",
  },
});

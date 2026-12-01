import { classifyValdiMobileInboundLink, type ValdiInboundLinkMatch } from "./MobileInboundLinkPresenter";
import type { ServerConnectionViewModel } from "./types";

export interface ServerConnectionCopy {
  readonly badgeLabel: string;
  readonly title: string;
  readonly subtitle: string;
  readonly groupTitle: string;
  readonly addressLabel: string;
  readonly addressPlaceholder: string;
  readonly addressHint: string;
  readonly nameLabel: string;
  readonly namePlaceholder: string;
  readonly clearLabel: string;
  readonly privacyTitle: string;
  readonly privacyMessage: string;
  readonly connectLabel: string;
  readonly connectingLabel: string;
  readonly connectedLabel: string;
  readonly failedLabel: string;
  readonly scanQrLabel?: string;
  readonly cancelLabel?: string;
}

export interface ServerConnectionPresenterState {
  readonly initialUrl?: string;
  readonly initialName?: string;
  readonly pending: boolean;
  readonly error?: string;
  readonly connectedMessage?: string;
}

export interface ServerConnectionPresenterDeps {
  readonly allowInsecureLoopback?: boolean;
  readonly connectDirectWebSocket: (wsUrl: string, displayName: string) => Promise<void>;
  readonly redeemCloudRelayLink?: (
    match: Extract<ValdiInboundLinkMatch, { kind: "cloud-relay-pair" | "cloud-relay-share" }>,
  ) => Promise<void>;
  readonly resolveFallbackOriginWsUrl?: (rawInput: string) => string | null;
}

/**
 * Framework-free Presenter for `ServerConnectionSurface`.
 * Runs identically inside Web Workbench and native iOS/Android Valdi runtimes.
 */
export class ServerConnectionPresenter {
  private state: ServerConnectionPresenterState = {
    pending: false,
  };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: ServerConnectionPresenterDeps) {}

  getSnapshot(): ServerConnectionPresenterState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private update(patch: Partial<ServerConnectionPresenterState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  clearFeedback(): void {
    if (this.state.error !== undefined || this.state.connectedMessage !== undefined) {
      this.update({ error: undefined, connectedMessage: undefined });
    }
  }

  prefillAndSubmit(rawUrl: string, displayName = ""): Promise<boolean> {
    this.update({ initialUrl: rawUrl, error: undefined, connectedMessage: undefined });
    return this.submit(rawUrl, displayName);
  }

  async submit(rawUrl: string, rawName: string): Promise<boolean> {
    if (this.state.pending) return false;
    const trimmed = rawUrl.trim();
    if (!trimmed) return false;

    this.update({ pending: true, error: undefined, connectedMessage: undefined });
    try {
      const classified = classifyValdiMobileInboundLink(trimmed, {
        allowInsecureLoopback: this.deps.allowInsecureLoopback,
      });

      if (classified && (classified.kind === "cloud-relay-pair" || classified.kind === "cloud-relay-share")) {
        if (!this.deps.redeemCloudRelayLink) {
          throw new Error("cloud-relay-unsupported");
        }
        await this.deps.redeemCloudRelayLink(classified);
        this.update({ pending: false, connectedMessage: "" });
        return true;
      }

      const resolvedWsUrl =
        classified?.kind === "appserver-ws"
          ? classified.wsUrl
          : (this.deps.resolveFallbackOriginWsUrl?.(trimmed) ?? null);

      if (!resolvedWsUrl) {
        throw new Error("invalid-server-url");
      }

      const hostDisplay = rawName.trim() || extractHostLabel(resolvedWsUrl);
      await this.deps.connectDirectWebSocket(resolvedWsUrl, hostDisplay);
      this.update({ pending: false, connectedMessage: "connected" });
      return true;
    } catch {
      this.update({ pending: false, error: "failed", connectedMessage: undefined });
      return false;
    }
  }

  buildViewModel(options: {
    readonly copy: ServerConnectionCopy;
    readonly dark: boolean;
    readonly touch: boolean;
    readonly compact?: boolean;
    readonly qrAvailable?: boolean;
    readonly onScanQr?: () => void;
    readonly onCancel?: () => void;
    readonly onHaptic?: (style: string) => void;
  }): ServerConnectionViewModel {
    const { copy } = options;
    return {
      dark: options.dark,
      touch: options.touch,
      compact: options.compact,
      badgeLabel: copy.badgeLabel,
      title: copy.title,
      subtitle: copy.subtitle,
      groupTitle: copy.groupTitle,
      addressLabel: copy.addressLabel,
      addressPlaceholder: copy.addressPlaceholder,
      addressHint: copy.addressHint,
      nameLabel: copy.nameLabel,
      namePlaceholder: copy.namePlaceholder,
      clearLabel: copy.clearLabel,
      privacyTitle: copy.privacyTitle,
      privacyMessage: copy.privacyMessage,
      connectLabel: copy.connectLabel,
      connectingLabel: copy.connectingLabel,
      scanQrLabel: options.qrAvailable ? copy.scanQrLabel : undefined,
      cancelLabel: options.onCancel ? copy.cancelLabel : undefined,
      initialUrl: this.state.initialUrl,
      initialName: this.state.initialName,
      pending: this.state.pending,
      error: this.state.error ? copy.failedLabel : undefined,
      connectedMessage: this.state.connectedMessage ? copy.connectedLabel : undefined,
      onConnect: (url, name) => {
        void this.submit(url, name);
      },
      onScanQr: options.qrAvailable ? options.onScanQr : undefined,
      onInputChange: () => this.clearFeedback(),
      onCancel: options.onCancel,
      onHaptic: options.onHaptic,
    };
  }
}

function extractHostLabel(wsUrl: string): string {
  const match = /^[a-z]+:\/\/([^/?#]+)/iu.exec(wsUrl);
  return match?.[1] ?? wsUrl;
}

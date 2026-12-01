import { classifyValdiMobileInboundLink, type ValdiInboundLinkMatch } from "./MobileInboundLinkPresenter";

export type PairingBannerTone = "info" | "success" | "warning" | "danger";

export interface PairingBannerModel {
  readonly visible: boolean;
  readonly tone: PairingBannerTone;
  readonly title: string;
  readonly message?: string;
  readonly actionTitle?: string;
  readonly dismissible: boolean;
}

export interface MobilePairingOverlayCopy {
  readonly connectingTitle: string;
  readonly invalidLinkTitle: string;
  readonly dismissLabel: string;
}

export type MobilePairingInboundEffect =
  | { readonly type: "prefill-source"; readonly sourceUrl: string }
  | {
      readonly type: "connect";
      readonly kind: "cloud-relay-pair" | "cloud-relay-share" | "appserver-ws";
      readonly targetUrl: string;
      readonly match: ValdiInboundLinkMatch;
    }
  | { readonly type: "invalid-link" };

const HIDDEN_BANNER: PairingBannerModel = {
  visible: false,
  tone: "info",
  title: "",
  dismissible: false,
};

/**
 * Pure ES2022 Presenter executed inside the Valdi JS runtime (JSCore on iOS, QuickJS on Android)
 * to classify scanned QR / OS deep-link URLs and coordinate the native Valdi Pairing Banner.
 */
export class MobilePairingOverlayPresenter {
  private banner: PairingBannerModel = HIDDEN_BANNER;

  getBanner(): PairingBannerModel {
    return this.banner;
  }

  handleInboundUrl(
    rawUrl: string,
    copy: MobilePairingOverlayCopy,
    options?: { readonly allowInsecureLoopback?: boolean },
  ): MobilePairingInboundEffect {
    const match = classifyValdiMobileInboundLink(rawUrl, options);
    if (!match) {
      this.banner = {
        visible: true,
        tone: "danger",
        title: copy.invalidLinkTitle,
        actionTitle: copy.dismissLabel,
        dismissible: true,
      };
      return { type: "invalid-link" };
    }

    if (match.kind === "self-hosted-source") {
      this.banner = HIDDEN_BANNER;
      return { type: "prefill-source", sourceUrl: match.sourceUrl };
    }

    const targetUrl = match.kind === "appserver-ws" ? match.wsUrl : match.rawUrl;
    this.banner = {
      visible: true,
      tone: "info",
      title: copy.connectingTitle,
      dismissible: match.kind === "appserver-ws",
    };
    return {
      type: "connect",
      kind: match.kind,
      targetUrl,
      match,
    };
  }

  applyRuntimeSync(next: PairingBannerModel | null): PairingBannerModel {
    if (!next || !next.visible || !next.title.trim()) {
      this.banner = HIDDEN_BANNER;
      return this.banner;
    }
    this.banner = {
      visible: true,
      tone: next.tone,
      title: next.title,
      message: next.message && next.message.length > 0 ? next.message : undefined,
      actionTitle: next.actionTitle && next.actionTitle.length > 0 ? next.actionTitle : undefined,
      dismissible: Boolean(next.dismissible),
    };
    return this.banner;
  }

  dismiss(): PairingBannerModel {
    this.banner = HIDDEN_BANNER;
    return this.banner;
  }
}

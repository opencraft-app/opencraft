import { validateValdiSelfHostedSourceUrl } from "./MobileInboundLinkPresenter";

export type MobileSourceSelection =
  { readonly kind: "bundled" } | { readonly kind: "self-hosted"; readonly url: string };

export interface MobileSourcePresenterState {
  readonly remoteSelected: boolean;
  readonly draftUrl: string;
  readonly pending: boolean;
  readonly errorCode: "invalid_url" | "save_failed" | null;
}

export interface MobileSourcePresenterDeps {
  readonly allowInsecureLoopback?: boolean;
  readonly saveSource: (next: MobileSourceSelection) => boolean | Promise<boolean>;
}

/**
 * Pure TypeScript Presenter for workspace source selection (`bundled` vs `self-hosted`).
 * Shared across native Valdi overlays and Web/Hybrid settings sheets.
 */
export class MobileSourcePresenter {
  private state: MobileSourcePresenterState;
  private readonly listeners = new Set<() => void>();

  constructor(
    initial: MobileSourceSelection,
    private readonly deps: MobileSourcePresenterDeps,
    prefillRemoteUrl?: string,
  ) {
    const startRemote = Boolean(prefillRemoteUrl) || initial.kind === "self-hosted";
    this.state = {
      remoteSelected: startRemote,
      draftUrl: prefillRemoteUrl ?? (initial.kind === "self-hosted" ? initial.url : ""),
      pending: false,
      errorCode: null,
    };
  }

  getSnapshot(): MobileSourcePresenterState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private update(patch: Partial<MobileSourcePresenterState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  selectMode(mode: "bundled" | "self-hosted"): void {
    this.update({ remoteSelected: mode === "self-hosted", errorCode: null });
  }

  setDraftUrl(nextUrl: string): void {
    this.update({ draftUrl: nextUrl, errorCode: null });
  }

  async submit(): Promise<MobileSourceSelection | null> {
    if (this.state.pending) return null;

    let target: MobileSourceSelection;
    if (!this.state.remoteSelected) {
      target = { kind: "bundled" };
    } else {
      const normalized = validateValdiSelfHostedSourceUrl(this.state.draftUrl, {
        allowInsecureLoopback: this.deps.allowInsecureLoopback,
      });
      if (!normalized) {
        this.update({ errorCode: "invalid_url" });
        return null;
      }
      target = { kind: "self-hosted", url: normalized };
    }

    this.update({ pending: true, errorCode: null });
    try {
      const ok = await this.deps.saveSource(target);
      if (!ok) {
        this.update({ pending: false, errorCode: "save_failed" });
        return null;
      }
      this.update({ pending: false, errorCode: null });
      return target;
    } catch {
      this.update({ pending: false, errorCode: "save_failed" });
      return null;
    }
  }
}

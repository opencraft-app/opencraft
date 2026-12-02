import { DisclosureButton } from "@opencraft/design-system-web/button";
import * as DropdownMenu from "@opencraft/design-system-web/dropdown-menu";
import { isTouchInteraction, isTouchPresentation } from "@opencraft/design-system-web/input-presentation";
import { ModelIcon, LightningIcon } from "@opencraft/design-system-web/action-icons";
import { useIntl } from "@opencraft/i18n/react";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type * as ModelMenuModule from "./composer-model-menu";
import { queryAllMenuFocusables, type useInputAuxiliaryMenuFocus } from "./use-input-auxiliary-menu-focus";

function hasNativeValdiModelSheet(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as Window & {
    opencraftMobile?: { capabilities?: { valdiModelSheet?: boolean } };
    opencraftMobileHost?: { postMessage?: unknown };
    ReactNativeWebView?: { postMessage?: unknown };
  };
  return (
    w.opencraftMobile?.capabilities?.valdiModelSheet === true &&
    (typeof w.opencraftMobileHost?.postMessage === "function" ||
      typeof w.ReactNativeWebView?.postMessage === "function")
  );
}

type ModelMenuMod = typeof ModelMenuModule;

let cachedModelMenuMod: ModelMenuMod | null = null;
let pendingModelMenuMod: Promise<ModelMenuMod> | null = null;

export function preloadComposerModelMenu(): Promise<ModelMenuMod> {
  if (cachedModelMenuMod) return Promise.resolve(cachedModelMenuMod);
  if (!pendingModelMenuMod) {
    pendingModelMenuMod = import("./composer-model-menu").then(mod => {
      cachedModelMenuMod = mod;
      if (!hasNativeValdiModelSheet()) {
        void mod.preloadValdiModelPicker();
      }
      return mod;
    });
  }
  return pendingModelMenuMod;
}

export function LazyComposerModelMenu(props: ComponentProps<ModelMenuMod["ComposerModelMenu"]>) {
  const [mod, setMod] = useState<ModelMenuMod | null>(() => cachedModelMenuMod);
  useEffect(() => {
    if (cachedModelMenuMod || mod) return;
    let cancelled = false;
    void preloadComposerModelMenu().then(loaded => {
      if (!cancelled) setMod(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [mod]);
  const Active = (cachedModelMenuMod ?? mod)?.ComposerModelMenu;
  return Active ? <Active {...props} /> : <div style={{ minHeight: 160 }} aria-busy="true" />;
}

/** The same menu owns source browsing, model choices and supported controls. */
export function ComposerModelPicker({ policyRestricted, label, fullLabel, effortLabel, disabled, open, onOpenChange,
  portalContainer, focus, displayFast, children }: {
  readonly policyRestricted?: boolean;
  readonly label: string;
  readonly fullLabel: string;
  readonly effortLabel?: string;
  readonly disabled: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly portalContainer?: HTMLElement | null;
  readonly focus: ReturnType<typeof useInputAuxiliaryMenuFocus>;
  readonly displayFast?: boolean;
  readonly children: ReactNode;
}) {
  const intl = useIntl();
  const content = useRef<HTMLDivElement | null>(null);
  const nativeSheet = hasNativeValdiModelSheet();

  useEffect(() => {
    if (disabled || typeof window === "undefined") return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === "function") {
      const id = win.requestIdleCallback(() => { void preloadComposerModelMenu(); }, { timeout: 1200 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => { void preloadComposerModelMenu(); }, 250);
    return () => window.clearTimeout(timer);
  }, [disabled]);

  const contentFocus = { ...focus.contentProps, onOpenAutoFocus(event: Event) {
    focus.contentProps.onOpenAutoFocus(event);
    if (!event.defaultPrevented) {
      event.preventDefault();
      if (nativeSheet) return;
      const doc = content.current?.ownerDocument;
      const touchMode = Boolean(doc && (isTouchInteraction(doc) || isTouchPresentation(doc)));
      const selector = touchMode
        ? '.oc-segment-option[aria-checked="true"], [role="slider"], .oc-model-choice-row[data-selected="true"], .oc-model-choice-row:not([aria-disabled="true"]), [role="menuitem"][data-selected], [role="menuitem"]:not([data-disabled])'
        : '.oc-segment-option[aria-checked="true"], [role="slider"], input#oc-model-search, input[type="search"], .oc-model-choice-row:not([aria-disabled="true"]), [role="menuitem"]:not([data-disabled])';
      const target = queryAllMenuFocusables(content.current, selector)[0] ?? content.current;
      target?.focus({ preventScroll: true });
    }
  } };
  return <DropdownMenu.Root open={open} onOpenChange={onOpenChange} dismissOnWindowBlur={!nativeSheet}>
    <div className="opencraft-composer-picker opencraft-composer-picker--intelligence">
      <DropdownMenu.Trigger asChild>
        <DisclosureButton {...focus.triggerProps} className="opencraft-composer-mode opencraft-composer-mode--intelligence opencraft-composer-mode--depth"
          type="button" disabled={disabled} aria-label={fullLabel} title={fullLabel}
          onPointerEnter={event => { if (event.pointerType === "mouse") void preloadComposerModelMenu(); }}
          onFocus={() => { void preloadComposerModelMenu(); }}>
          <ModelIcon className="opencraft-composer-mode__model-icon" size={16} aria-hidden="true" />
          <span className="opencraft-composer-mode__model-label">{label}</span>
          {effortLabel ? <span className="opencraft-composer-mode__effort-label">{effortLabel}</span> : null}
          {displayFast ? <LightningIcon className="opencraft-composer-mode__fast" size={14} filled aria-label={intl.formatMessage({ id: "composer.model.fastMode", defaultMessage: "Fast mode" })} /> : null}
        </DisclosureButton>
      </DropdownMenu.Trigger>
    </div>
    <DropdownMenu.Portal container={portalContainer}>
      <DropdownMenu.Content {...contentFocus} ref={node => { content.current = node; focus.contentProps.ref(node); }}
        className="opencraft-composer-selection-menu opencraft-composer-model-browser-surface"
        aria-label={intl.formatMessage({ id: "chat.model", defaultMessage: "Model" })}
        side="top" align="start" sideOffset={8} collisionPadding={12}
        onKeyDownCapture={event => { if (event.key === "Tab") event.stopPropagation(); }}>
        {children}
        {policyRestricted ? <div className="opencraft-composer-model-status__hint">{intl.formatMessage({ id: "modelPolicy.hint", defaultMessage: "Some options are disabled by your administrator." })}</div> : null}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

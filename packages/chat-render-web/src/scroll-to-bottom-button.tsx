import { ArrowUpIcon } from "@opencraft/design-system-web/action-icons";
import { IconButton } from "@opencraft/design-system-web/button";
import {
  isTouchPresentation,
  subscribeTouchPresentation,
} from "@opencraft/design-system-web/input-presentation";
import { useTimelineEngineContext } from "@opencraft/design-system-web/timeline-engine";
import type { ChatScrollToBottomSurfaceProps } from "@opencraft/design-system-web/valdi";
import * as React from "react";

type ValdiWebModule = typeof import("@opencraft/design-system-web/valdi");
let cachedValdiModule: ValdiWebModule | null = null;
let pendingValdiImport: Promise<ValdiWebModule> | null = null;

export function preloadValdiScrollToBottom(): Promise<ValdiWebModule> {
  if (cachedValdiModule) return Promise.resolve(cachedValdiModule);
  if (!pendingValdiImport) {
    pendingValdiImport = import("@opencraft/design-system-web/valdi").then((mod) => {
      cachedValdiModule = mod;
      return mod;
    });
  }
  return pendingValdiImport;
}

export interface ScrollToBottomButtonProps {
  readonly label: string;
  readonly onClick: () => void;
  readonly show: boolean;
  readonly showWorkingDots?: boolean;
}

const AUTO_PILL_STYLE = { width: "auto", height: "auto" } as const;

function readDocumentDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  return (
    document.documentElement.dataset.theme === "dark" ||
    document.documentElement.classList.contains("dark")
  );
}

function useDocumentDarkTheme(enabled: boolean): boolean {
  const [dark, setDark] = React.useState(readDocumentDarkTheme);
  React.useEffect(() => {
    if (!enabled || typeof document === "undefined") return undefined;
    setDark(readDocumentDarkTheme());
    const observer = new MutationObserver(() => {
      setDark(readDocumentDarkTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    return () => observer.disconnect();
  }, [enabled]);
  return dark;
}

export function ScrollToBottomButton({
  label,
  onClick,
  show,
  showWorkingDots = false,
}: ScrollToBottomButtonProps) {
  const timelineEngine = useTimelineEngineContext();
  const isValdi = timelineEngine === "valdi";
  const [valdiMod, setValdiMod] = React.useState<ValdiWebModule | null>(() => cachedValdiModule);
  React.useEffect(() => {
    if (!isValdi || valdiMod) return undefined;
    let cancelled = false;
    void preloadValdiScrollToBottom().then((loaded) => {
      if (!cancelled) setValdiMod(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [isValdi, valdiMod]);
  const dark = useDocumentDarkTheme(isValdi);
  const touch = React.useSyncExternalStore(
    (onChange) =>
      typeof document === "undefined"
        ? () => {}
        : subscribeTouchPresentation(document, onChange),
    () => (typeof document === "undefined" ? false : isTouchPresentation(document)),
    () => false,
  );
  const viewModel = React.useMemo<ChatScrollToBottomSurfaceProps>(
    () => ({
      dark,
      touch,
      show,
      label,
      showWorkingDots,
      onPress: onClick,
    }),
    [dark, label, onClick, show, showWorkingDots, touch],
  );

  if (isValdi && valdiMod) {
    return (
      <div
        aria-hidden={!show || undefined}
        className="thread-scroll-to-bottom-button thread-scroll-to-bottom-button--valdi"
        data-visible={show}
      >
        <valdiMod.ValdiSurface
          component={valdiMod.ChatScrollToBottomSurface}
          style={AUTO_PILL_STYLE}
          viewModel={viewModel}
        />
      </div>
    );
  }

  return (
    <IconButton surface="floating" size="toolbar"
      aria-hidden={!show}
      aria-label={label}
      className="thread-scroll-to-bottom-button"
      data-visible={show}
      onClick={show ? onClick : undefined}
      tabIndex={show ? 0 : -1}
      type="button"
    >
      {showWorkingDots ? (
        <span aria-hidden="true" className="thread-scroll-to-bottom-button__working">
          <i className="thread-scroll-to-bottom-button__dot" />
          <i className="thread-scroll-to-bottom-button__dot" />
          <i className="thread-scroll-to-bottom-button__dot" />
        </span>
      ) : <ArrowUpIcon size={20} strokeWidth={2} className="thread-scroll-to-bottom-button__icon" />}
    </IconButton>
  );
}

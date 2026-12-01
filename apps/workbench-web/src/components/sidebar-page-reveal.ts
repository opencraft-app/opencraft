import { flushSync } from "react-dom";

export interface SidebarPageAction {
  page: object;
  enabled: boolean;
  reveal: () => void;
  fill?: (additional: number) => void;
}

/** Fit and page the actual Valdi scrollport, inside its renderer's shadow root. */
export function attachSidebarPageReveal(marker: HTMLDivElement, action: () => SidebarPageAction) {
  // The marker is a light-DOM child of the Valdi renderer host.
  const shadow = marker.parentElement?.shadowRoot;
  if (!shadow) return;
  const doc = marker.ownerDocument;
  const viewport = () => shadow.querySelector<HTMLElement>(".oc-sidebar-task-scroll");
  const stream = () => shadow.querySelector<HTMLElement>(".oc-sidebar-task-content");
  const isVisible = (root: HTMLElement) =>
    root.isConnected &&
    root.clientHeight > 0 &&
    root.clientWidth > 0 &&
    !shadow.host.closest('[inert], [aria-hidden="true"]');
  let touch: { x: number; y: number } | null = null;
  let touchDragged = false;
  let downward = false;
  let consumedPage: object | undefined;
  let pointerScrolling = false;
  let wheelIntentUntil = 0;
  let keyIntentUntil = 0;
  let pointerIntentUntil = 0;
  let touchMomentumUntil = 0;
  const now = () => doc.defaultView?.performance.now() ?? Date.now();
  const clearScrollIntent = () => {
    pointerScrolling = false;
    wheelIntentUntil = 0;
    keyIntentUntil = 0;
    pointerIntentUntil = 0;
    touchMomentumUntil = 0;
  };
  const hasScrollIntent = () => {
    const current = now();
    return (
      touchDragged ||
      pointerScrolling ||
      current <= wheelIntentUntil ||
      current <= keyIntentUntil ||
      current <= pointerIntentUntil ||
      current <= touchMomentumUntil
    );
  };
  let observedViewport: HTMLElement | null = null;
  let observedStream: HTMLElement | null = null;
  let frame: number | null = null;
  let rejected: { root: HTMLElement; lastRow: Element; width: number; free: number } | undefined;
  const measure = () => {
    frame = null;
    const root = viewport();
    const content = stream();
    if (root !== observedViewport || content !== observedStream) {
      observer.disconnect();
      if (root) observer.observe(root);
      if (content) observer.observe(content);
      observedViewport = root;
      observedStream = content;
    }
    const { fill } = action();
    if (
      !fill ||
      !root ||
      !content ||
      !isVisible(root) ||
      root.scrollTop !== 0 ||
      root.scrollHeight > root.clientHeight + 1
    )
      return;
    const lastRow = [...content.querySelectorAll(".oc-sidebar-recent .oc-sidebar-row")].at(-1);
    if (!lastRow) return;
    const bottom = root.getBoundingClientRect().top + root.clientTop + root.clientHeight;
    const free = bottom - content.getBoundingClientRect().bottom;
    const rowHeight = lastRow.getBoundingClientRect().height;
    if (rowHeight <= 0 || free <= 1) return;
    const width = root.clientWidth;
    if (rejected?.root === root && rejected.lastRow === lastRow && rejected.width === width && free <= rejected.free)
      return;

    // Block heights vary with dates and descendants. Probe the estimated count,
    // then find the largest fitting prefix before the browser paints. A later
    // resize starts from the committed page and never removes those rows.
    const guess = Math.max(1, Math.floor(free / rowHeight));
    let applied = 0;
    const tryFit = (additional: number) => {
      flushSync(() => fill(additional));
      applied = additional;
      return root.scrollHeight <= root.clientHeight + 1;
    };
    if (tryFit(guess)) return;
    let low = 0;
    let high = guess;
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (tryFit(mid)) low = mid;
      else high = mid;
    }
    if (applied !== low) tryFit(low);
    if (low === 0) rejected = { root, lastRow, width, free };
  };
  // Appending rows changes both the normal-flow tail and the scroll range.
  const schedule = () => {
    frame ??= requestAnimationFrame(measure);
  };
  const observer = new ResizeObserver(schedule);
  const mutations = new MutationObserver(schedule);
  mutations.observe(shadow, { childList: true, subtree: true });
  schedule();

  let lastViewport = viewport();
  let lastScrollTop = lastViewport?.scrollTop ?? 0;
  const atEnd = (root = viewport()) =>
    root && isVisible(root) && root.scrollHeight - root.scrollTop - root.clientHeight <= 2;
  const rearmForExplicitIntent = () => {
    // Collapsing may restore the exact previous scroll height. Compare the
    // committed page so that a fresh gesture still works at that same bottom.
    if (!touch && (!atEnd() || action().page !== consumedPage)) consumedPage = undefined;
  };
  const tryReveal = () => {
    const { page, enabled, reveal } = action();
    if (!downward || consumedPage || !enabled || !atEnd()) return;
    consumedPage = page;
    downward = false;
    clearScrollIntent();
    reveal();
  };
  const scroll = (event: Event) => {
    const root = viewport();
    if (!root || event.target !== root) return;
    const previous = root === lastViewport ? lastScrollTop : 0;
    lastViewport = root;
    lastScrollTop = root.scrollTop;
    if (root.scrollTop <= 0 || root.scrollTop < previous) {
      if (consumedPage && !touch && !atEnd(root)) consumedPage = undefined;
      return;
    }
    if (consumedPage && !touch && !atEnd(root)) consumedPage = undefined;
    if (!hasScrollIntent()) return;
    // Scrollbar drags, keyboard navigation, wheel and touch momentum arrive here.
    // A held touch still consumes at most one page, including its final scroll.
    downward = true;
    tryReveal();
  };
  const withinList = (event: Event) => {
    const root = viewport();
    return root && event.composedPath().includes(root);
  };
  const interactiveTarget = (event: Event) => {
    const target = event.composedPath()[0];
    return (
      target instanceof Element &&
      Boolean(target.closest('button, a, input, textarea, select, [role="button"], [role="radio"], [contenteditable]'))
    );
  };
  const wheel = (event: WheelEvent) => {
    if (!withinList(event)) return;
    downward = event.deltaY > 0 && Math.abs(event.deltaY) > Math.abs(event.deltaX);
    if (downward) wheelIntentUntil = now() + 250;
    else clearScrollIntent();
    // A new gesture can page after the previous page changes the scroll range,
    // even when the browser reaches the new bottom before the next event.
    rearmForExplicitIntent();
    tryReveal();
  };
  const pointerDown = (event: PointerEvent) => {
    const root = viewport();
    if (root && event.composedPath()[0] === root) {
      pointerScrolling = true;
      pointerIntentUntil = now() + 250;
      rearmForExplicitIntent();
    } else {
      clearScrollIntent();
    }
  };
  const pointerMove = (event: PointerEvent) => {
    if (pointerScrolling && event.buttons === 0) pointerScrolling = false;
  };
  const pointerEnd = () => {
    if (!pointerScrolling) return;
    pointerScrolling = false;
    pointerIntentUntil = now() + 100;
  };
  const click = () => {
    clearScrollIntent();
  };
  const keyDown = (event: KeyboardEvent) => {
    if (!withinList(event)) return;
    if (
      event.key === "ArrowDown" ||
      event.key === "PageDown" ||
      event.key === "End" ||
      (event.key === " " && !interactiveTarget(event))
    ) {
      keyIntentUntil = now() + 250;
      rearmForExplicitIntent();
      downward = true;
      tryReveal();
    } else {
      clearScrollIntent();
    }
  };
  const start = (event: TouchEvent) => {
    clearScrollIntent();
    const point = event.touches.length === 1 && withinList(event) ? event.touches[0] : null;
    touch = point ? { x: point.clientX, y: point.clientY } : null;
    touchDragged = false;
    downward = false;
    consumedPage = undefined;
  };
  const move = (event: TouchEvent) => {
    if (!touch || event.touches.length !== 1) {
      downward = false;
      return;
    }
    const point = event.touches[0]!;
    const dy = touch.y - point.clientY;
    downward = dy > 8 && dy > Math.abs(touch.x - point.clientX);
    if (downward) touchDragged = true;
    tryReveal();
  };
  const end = (event: TouchEvent) => {
    const momentum = event.type === "touchend" && touchDragged && !consumedPage;
    touch = null;
    touchDragged = false;
    downward = false;
    touchMomentumUntil = momentum ? now() + 500 : 0;
  };
  shadow.addEventListener("scroll", scroll, { capture: true, passive: true });
  doc.addEventListener("wheel", wheel, { capture: true, passive: true });
  doc.addEventListener("pointerdown", pointerDown, { capture: true, passive: true });
  doc.addEventListener("pointermove", pointerMove, { capture: true, passive: true });
  doc.addEventListener("pointerup", pointerEnd, { capture: true, passive: true });
  doc.addEventListener("pointercancel", clearScrollIntent, { capture: true, passive: true });
  doc.addEventListener("click", click, { capture: true, passive: true });
  doc.addEventListener("keydown", keyDown, { capture: true, passive: true });
  doc.addEventListener("touchstart", start, { capture: true, passive: true });
  doc.addEventListener("touchmove", move, { capture: true, passive: true });
  doc.addEventListener("touchend", end, { capture: true, passive: true });
  doc.addEventListener("touchcancel", end, { capture: true, passive: true });
  const detach = () => {
    observer.disconnect();
    mutations.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
    shadow.removeEventListener("scroll", scroll, true);
    doc.removeEventListener("wheel", wheel, true);
    doc.removeEventListener("pointerdown", pointerDown, true);
    doc.removeEventListener("pointermove", pointerMove, true);
    doc.removeEventListener("pointerup", pointerEnd, true);
    doc.removeEventListener("pointercancel", clearScrollIntent, true);
    doc.removeEventListener("click", click, true);
    doc.removeEventListener("keydown", keyDown, true);
    doc.removeEventListener("touchstart", start, true);
    doc.removeEventListener("touchmove", move, true);
    doc.removeEventListener("touchend", end, true);
    doc.removeEventListener("touchcancel", end, true);
  };
  return { detach, schedule };
}

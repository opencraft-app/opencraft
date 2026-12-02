import { extractMarkdownElement } from "@opencraft/chat-render-web";
import * as Popover from "@radix-ui/react-popover";
import { NewMessageIcon as MessageSquarePlus } from "@opencraft/design-system-web/action-icons";
import { isTouchPresentation } from "@opencraft/design-system-web/input-presentation";
import { useTouchLayout } from "@opencraft/design-system-web/use-touch-layout";
import { extractRegisteredValdiShadowRangeText } from "@opencraft/design-system-web/timeline-engine";
import { useCallback, useEffect, useRef, useState } from "react";
import { FormattedMessage } from "@opencraft/i18n/react";
import "./selection-menu.scss";

interface TextSelection {
  readonly text: string;
  readonly range: Range;
  readonly rect: DOMRect;
  readonly shadowRoot?: ShadowRoot;
}

function computeVisibleRangeRect(root: HTMLElement, range: Range): DOMRect | null {
  const win = root.ownerDocument.defaultView!;
  const bounds = root.getBoundingClientRect();
  const left = Math.max(0, bounds.left);
  const right = Math.min(win.innerWidth, bounds.right);
  const top = Math.max(0, bounds.top);
  const bottom = Math.min(win.innerHeight, bounds.bottom);
  if (right <= left || bottom <= top) return null;
  const rects = Array.from(range.getClientRects());
  const candidates = rects.length > 0 ? rects : [range.getBoundingClientRect()];
  const visible = candidates.find(
    (rect) =>
      rect.width > 0 &&
      rect.height > 0 &&
      rect.right > left &&
      rect.left < right &&
      rect.bottom > top &&
      rect.top < bottom,
  );
  if (!visible) return null;
  const x = Math.max(left, visible.left);
  const y = Math.max(top, visible.top);
  return new DOMRect(x, y, Math.min(right, visible.right) - x, Math.min(bottom, visible.bottom) - y);
}

function readValdiShadowSelection(root: HTMLElement, docSelection: Selection | null): TextSelection | null {
  const doc = root.ownerDocument;
  const excluded =
    'button, [role="button"], input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"], [aria-hidden="true"]';
  const elementFor = (node: Node) => (node.nodeType === 1 ? (node as Element) : node.parentElement);

  const hosts = root.querySelectorAll<HTMLElement>(
    ".opencraft-chat-document--valdi [data-valdi-surface] > div, [data-valdi-chat-selectable] [data-valdi-surface] > div",
  );
  for (const host of hosts) {
    if (host.closest('[hidden], [inert], [aria-hidden="true"]')) continue;
    const sr = host.shadowRoot;
    if (!sr) continue;

    let liveRange: Range | null = null;
    const shadowSel = (sr as unknown as { getSelection?: () => Selection | null }).getSelection?.();
    if (
      shadowSel &&
      !shadowSel.isCollapsed &&
      shadowSel.anchorNode &&
      shadowSel.focusNode &&
      sr.contains(shadowSel.anchorNode) &&
      sr.contains(shadowSel.focusNode)
    ) {
      if (shadowSel.rangeCount > 0) {
        liveRange = shadowSel.getRangeAt(0).cloneRange();
      } else {
        const r = doc.createRange();
        r.setStart(shadowSel.anchorNode, shadowSel.anchorOffset);
        r.setEnd(shadowSel.focusNode, shadowSel.focusOffset);
        liveRange = r;
      }
    } else if (docSelection) {
      const getComposed = (
        docSelection as unknown as {
          getComposedRanges?: (root: ShadowRoot) => Array<{
            startContainer: Node;
            startOffset: number;
            endContainer: Node;
            endOffset: number;
            collapsed: boolean;
          }>;
        }
      ).getComposedRanges;
      if (typeof getComposed === "function") {
        try {
          const composed = getComposed.call(docSelection, sr)?.[0];
          if (
            composed &&
            !composed.collapsed &&
            sr.contains(composed.startContainer) &&
            sr.contains(composed.endContainer)
          ) {
            const r = doc.createRange();
            r.setStart(composed.startContainer, composed.startOffset);
            r.setEnd(composed.endContainer, composed.endOffset);
            liveRange = r;
          }
        } catch {
          // Ignore unsupported signature variations across engines
        }
      }
      if (!liveRange && !docSelection.isCollapsed && docSelection.rangeCount === 1) {
        const raw = docSelection.getRangeAt(0);
        if (sr.contains(raw.startContainer) && sr.contains(raw.endContainer)) {
          liveRange = raw.cloneRange();
        }
      }
    }

    if (!liveRange || liveRange.collapsed) continue;
    if (
      elementFor(liveRange.startContainer)?.closest(excluded) ||
      elementFor(liveRange.endContainer)?.closest(excluded)
    ) {
      continue;
    }
    const text = extractRegisteredValdiShadowRangeText(liveRange).trim();
    if (!text) continue;
    const rect = computeVisibleRangeRect(root, liveRange);
    if (!rect) continue;
    return { text, range: liveRange, rect, shadowRoot: sr };
  }
  return null;
}

/** One selection owner per timeline; editor, sender labels and controls are excluded. */
export function readConversationSelection(root: HTMLElement): TextSelection | null {
  const selection = root.ownerDocument.getSelection();
  if (selection && !selection.isCollapsed && selection.rangeCount === 1) {
    const range = selection.getRangeAt(0);
    const elementFor = (node: Node) => (node.nodeType === 1 ? (node as Element) : node.parentElement);
    const excluded =
      'button, input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"], [data-markdown-copy="exclude"], [aria-hidden="true"]';
    const start = elementFor(range.startContainer)?.closest(".opencraft-chat-document");
    const end = elementFor(range.endContainer)?.closest(".opencraft-chat-document");
    if (
      start &&
      start === end &&
      !start.classList.contains("opencraft-chat-document--valdi") &&
      root.contains(start) &&
      !start.closest('[hidden], [inert], [aria-hidden="true"]') &&
      !elementFor(range.startContainer)?.closest(excluded) &&
      !elementFor(range.endContainer)?.closest(excluded)
    ) {
      const fragment = root.ownerDocument.createElement("div");
      fragment.append(range.cloneContents());
      // Cloned code metadata describes the full block; a quote must keep only the selection.
      fragment
        .querySelectorAll("[data-markdown-copy-text]")
        .forEach((element) => element.removeAttribute("data-markdown-copy-text"));
      const text = extractMarkdownElement(fragment).plainText;
      if (text) {
        const rect = computeVisibleRangeRect(root, range);
        if (rect) return { text, range: range.cloneRange(), rect };
      }
    }
  }
  return readValdiShadowSelection(root, selection);
}

export function ConversationSelectionMenu({ root, onAddToChat }: {
  readonly root: HTMLElement | null;
  readonly onAddToChat?: (text: string) => boolean;
}) {
  const [selection, setSelection] = useState<TextSelection | null>(null);
  const dismiss = useCallback(() => setSelection(null), []);
  const dragging = useRef(false);
  const touchLayout = useTouchLayout();
  const enabled = onAddToChat !== undefined && !touchLayout;
  useEffect(() => {
    dismiss();
    if (!root || !enabled) return;
    const doc = root.ownerDocument;
    const win = doc.defaultView!;
    const update = () => { if (!dragging.current) setSelection(readConversationSelection(root)); };
    const down = () => { dragging.current = true; dismiss(); };
    const up = () => { dragging.current = false; update(); };
    const cancel = () => { dragging.current = false; dismiss(); };
    root.addEventListener("pointerdown", down);
    doc.addEventListener("pointerup", up);
    doc.addEventListener("pointercancel", cancel);
    doc.addEventListener("selectionchange", update);
    win.addEventListener("scroll", dismiss, true);
    win.addEventListener("resize", dismiss);
    win.addEventListener("blur", dismiss);
    return () => {
      dragging.current = false;
      root.removeEventListener("pointerdown", down);
      doc.removeEventListener("pointerup", up);
      doc.removeEventListener("pointercancel", cancel);
      doc.removeEventListener("selectionchange", update);
      win.removeEventListener("scroll", dismiss, true);
      win.removeEventListener("resize", dismiss);
      win.removeEventListener("blur", dismiss);
    };
  // Callback identity changes with live snapshots, but does not change selection ownership.
  }, [root, enabled, dismiss]);

  const virtualAnchor = useRef({ getBoundingClientRect: () => selection?.rect ?? new DOMRect() });
  virtualAnchor.current = { getBoundingClientRect: () => selection?.rect ?? new DOMRect() };
  if (!enabled || !selection || !root || !onAddToChat) return null;
  const activate = () => {
    if (isTouchPresentation(root.ownerDocument)) return;
    const current = readConversationSelection(root);
    const sameRange =
      current !== null &&
      current.text === selection.text &&
      current.shadowRoot === selection.shadowRoot &&
      current.range.compareBoundaryPoints(Range.START_TO_START, selection.range) === 0 &&
      current.range.compareBoundaryPoints(Range.END_TO_END, selection.range) === 0;
    if (sameRange) {
      // Clear first: focusing the editor must retain its newly placed caret.
      root.ownerDocument.getSelection()?.removeAllRanges();
      (selection.shadowRoot as unknown as { getSelection?: () => Selection | null })
        ?.getSelection?.()
        ?.removeAllRanges();
      onAddToChat(selection.text);
    }
    dismiss();
  };
  return <Popover.Root open onOpenChange={open => { if (!open) dismiss(); }}>
    <Popover.Anchor virtualRef={virtualAnchor} />
    <Popover.Portal>
      <Popover.Content className="conversation-selection-menu" side="top" sideOffset={6}
        collisionPadding={8} onOpenAutoFocus={event => event.preventDefault()}
        onCloseAutoFocus={event => event.preventDefault()}>
        <button type="button" onMouseDown={event => event.preventDefault()}
          onPointerDown={event => { if (event.pointerType !== "mouse") event.preventDefault(); }}
          onClick={activate}>
          <MessageSquarePlus aria-hidden="true" />
          <FormattedMessage id="chat.addSelectionToChat" defaultMessage="Add to chat" />
        </button>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

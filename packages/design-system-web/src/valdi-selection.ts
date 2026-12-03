const COPY_EXCLUDED_SELECTOR =
  '.oc-code-fence-header, .oc-ghost-button, .oc-pill-button, [role="button"], [aria-hidden="true"]';

function serializeValdiFragmentNode(node: Node): string {
  if (node.nodeType === 3) {
    return node.textContent ?? "";
  }
  if (node.nodeType !== 1 && node.nodeType !== 11) {
    return "";
  }
  if (node.nodeType === 1) {
    const el = node as Element;
    if (el.matches(COPY_EXCLUDED_SELECTOR)) {
      return "";
    }
    if (el.tagName === "BR") {
      return "\n";
    }
    if (el.classList.contains("oc-chat-list-marker")) {
      return "";
    }
    if (el.classList.contains("oc-chat-tr")) {
      const cells = Array.from(el.children).filter((child) => child.classList.contains("oc-chat-td"));
      if (cells.length > 0) {
        return cells.map((cell) => serializeValdiFragmentNode(cell).trim()).join("\t");
      }
    }
    if (el.classList.contains("oc-chat-list-item")) {
      const markerEl = el.querySelector(".oc-chat-list-marker");
      const checkOn = el.querySelector(".oc-chat-task-check-on");
      const checkOff = el.querySelector(".oc-chat-task-check-off");
      const rawMarker = markerEl?.textContent?.trim() ?? "";
      const prefix = checkOn
        ? "- [x] "
        : checkOff
          ? "- [ ] "
          : rawMarker === "•"
            ? "- "
            : rawMarker
              ? `${rawMarker} `
              : "";
      const bodyParts: string[] = [];
      for (const child of Array.from(el.childNodes)) {
        const part = serializeValdiFragmentNode(child).trim();
        if (part) bodyParts.push(part);
      }
      const body = bodyParts.join("\n");
      return body ? `${prefix}${body}` : "";
    }
    if (el.classList.contains("oc-chat-blockquote")) {
      const inner = Array.from(el.childNodes)
        .map(serializeValdiFragmentNode)
        .filter((s) => s.length > 0)
        .join("\n\n")
        .trim();
      return inner
        ? inner
            .split("\n")
            .map((line) => (line.length > 0 ? `> ${line}` : ">"))
            .join("\n")
        : "";
    }
    if (el.classList.contains("oc-chat-code-fence")) {
      const codeBody = el.querySelector(".oc-chat-code-body");
      return codeBody ? (codeBody.textContent ?? "") : "";
    }
  }

  const children = Array.from(node.childNodes);
  if (children.length === 0) return "";
  let out = "";
  let prevSeparator: "" | "\n" | "\n\n" = "";
  for (const child of children) {
    const childEl = child.nodeType === 1 ? (child as Element) : null;
    const isBlock = Boolean(childEl?.classList.contains("oc-chat-block"));
    const isRow = Boolean(
      childEl && (childEl.classList.contains("oc-chat-list-item") || childEl.classList.contains("oc-chat-tr")),
    );
    const text = serializeValdiFragmentNode(child);
    if (!text) continue;
    if (out.length > 0) {
      const sep = isBlock || prevSeparator === "\n\n" ? "\n\n" : isRow || prevSeparator === "\n" ? "\n" : "";
      if (sep && !out.endsWith("\n")) {
        out += sep;
      } else if (sep === "\n\n" && out.endsWith("\n") && !out.endsWith("\n\n")) {
        out += "\n";
      }
    }
    out += text;
    prevSeparator = isBlock ? "\n\n" : isRow ? "\n" : "";
  }
  return out;
}

/**
 * Extracts structured, human-readable text from a DOM `Range` inside a Valdi chat
 * ShadowRoot, preserving paragraph breaks, list markers, blockquotes, table tabs,
 * and code blocks while stripping UI chrome (copy buttons, language headers).
 */
export function extractValdiShadowRangeText(range: Range): string {
  if (range.collapsed) return "";
  if (typeof range.cloneContents !== "function") {
    return range.toString().trim();
  }
  const elementFor = (n: Node) => (n.nodeType === 1 ? (n as Element) : n.parentElement);
  const startCode = elementFor(range.startContainer)?.closest(".oc-chat-code-body");
  const endCode = elementFor(range.endContainer)?.closest(".oc-chat-code-body");
  if (startCode && startCode === endCode) {
    return range.toString();
  }
  const fragment = range.cloneContents();
  const formatted = serializeValdiFragmentNode(fragment).trim();
  return formatted || range.toString().trim();
}

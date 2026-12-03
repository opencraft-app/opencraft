/**
 * Engine-agnostic DOM probes for OpenCraft Composer hosts (`"web"` Light DOM
 * ProseMirror and `"valdi"` Shadow DOM `ValdiSurface`).
 */

function isDomNode(value: unknown): value is Node {
  return typeof Node !== "undefined" && value instanceof Node;
}

function isDomElement(value: unknown): value is Element {
  return typeof Element !== "undefined" && value instanceof Element;
}

function isDomHtmlElement(value: unknown): value is HTMLElement {
  return typeof HTMLElement !== "undefined" && value instanceof HTMLElement;
}

export function resolveDeepActiveElement(root: Document | ShadowRoot = document): HTMLElement | null {
  let current: Element | null = root.activeElement;
  while (current?.shadowRoot?.activeElement) {
    current = current.shadowRoot.activeElement;
  }
  return isDomHtmlElement(current) ? current : null;
}

export function isEditableComposerElement(element: Element | null): element is HTMLElement {
  if (!isDomHtmlElement(element)) return false;
  if (element.isContentEditable) return true;
  if (element.contentEditable === "true" || element.contentEditable === "plaintext-only") {
    return true;
  }
  const ce = element.getAttribute("contenteditable");
  if (ce === "true" || ce === "plaintext-only" || ce === "") return true;
  if (element.getAttribute("data-composer-input") === "true") return true;
  return /^(INPUT|TEXTAREA)$/.test(element.tagName);
}

export function closestAcrossShadow<T extends Element = Element>(
  target: EventTarget | null,
  selector: string,
): T | null {
  let node: Node | null = isDomNode(target) ? target : null;
  while (node) {
    const el: Element | null = isDomElement(node) ? node : node.parentElement;
    if (el) {
      const matched = el.closest<T>(selector);
      if (matched) return matched;
      const root = el.getRootNode();
      if (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) {
        node = root.host;
        continue;
      }
    }
    break;
  }
  return null;
}

function queryValdiShadow<T extends Element = HTMLElement>(root: ParentNode, selector: string): T | null {
  if (typeof root.querySelectorAll !== "function") return null;
  const hosts = root.querySelectorAll<HTMLElement>("[data-valdi-surface] > div");
  for (const host of hosts) {
    const found = host.shadowRoot?.querySelector<T>(selector);
    if (found) return found;
  }
  return null;
}

export function findComposerEditorElement(root: ParentNode | null): HTMLElement | null {
  if (!root || typeof root.querySelector !== "function") return null;
  const light = root.querySelector<HTMLElement>(
    ".opencraft-composer-editor, .opencraft-composer-editor-mount .ProseMirror, .opencraft-composer-editor-mount",
  );
  if (light) return light;
  return queryValdiShadow<HTMLElement>(root, ".oc-valdi-composer-input, [data-composer-input='true']");
}

export function findComposerShellElement(source: ParentNode | Element | null): HTMLElement | null {
  if (!source) return null;
  if (isDomElement(source)) {
    const ancestor = closestAcrossShadow<HTMLElement>(source, ".opencraft-composer-shell, .oc-valdi-composer-shell");
    if (ancestor) return ancestor;
  }
  if ("querySelector" in source && typeof source.querySelector === "function") {
    const light = source.querySelector<HTMLElement>(".opencraft-composer-shell");
    if (light) return light;
    return queryValdiShadow<HTMLElement>(source, ".oc-valdi-composer-shell");
  }
  return null;
}

export function findComposerSubmitElement(
  root: ParentNode | null,
  options?: { readonly excludeStop?: boolean },
): HTMLElement | null {
  if (!root || typeof root.querySelector !== "function") return null;
  const suffix = options?.excludeStop ? ":not(.is-stop)" : "";
  const light = root.querySelector<HTMLElement>(`.opencraft-composer-submit${suffix}`);
  if (light) return light;
  const composerStack = isDomElement(root)
    ? (closestAcrossShadow<HTMLElement>(root, ".opencraft-composer-stack, .opencraft-composer") ?? root)
    : root;
  return queryValdiShadow<HTMLElement>(composerStack, `.oc-composer-submit${suffix}`);
}

export function matchComposerSubmitEvent(event: Event): HTMLElement | null {
  const selector = ".opencraft-composer-submit:not(.is-stop), .oc-composer-submit:not(.is-stop)";
  if (typeof event.composedPath === "function") {
    for (const entry of event.composedPath()) {
      if (isDomHtmlElement(entry) && entry.matches(selector)) {
        return entry;
      }
    }
  }
  return closestAcrossShadow<HTMLElement>(event.target, selector);
}

export function isPointHittingElement(element: Element, x: number, y: number): boolean {
  if (typeof document === "undefined" || typeof document.elementFromPoint !== "function") {
    return false;
  }
  let hit: Element | null = document.elementFromPoint(x, y);
  while (hit) {
    if (element.contains(hit)) return true;
    const shadow = hit.shadowRoot;
    if (!shadow || typeof shadow.elementFromPoint !== "function") break;
    const inner = shadow.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  return false;
}

export function resolveFocusedElementWithin(container: HTMLElement | null): HTMLElement | null {
  if (!container || typeof document === "undefined") return null;
  const lightActive = document.activeElement;
  if (!lightActive || !container.contains(lightActive)) return null;
  return resolveDeepActiveElement(document) ?? (isDomHtmlElement(lightActive) ? lightActive : null);
}

export function blurComposerWithin(container: HTMLElement | null): void {
  const deep = resolveFocusedElementWithin(container);
  if (!deep) return;
  deep.blur();
  if (
    typeof document !== "undefined" &&
    isDomHtmlElement(document.activeElement) &&
    container?.contains(document.activeElement)
  ) {
    document.activeElement.blur();
  }
}

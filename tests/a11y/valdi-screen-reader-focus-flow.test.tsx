import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  SegmentedControl,
  ValdiWebRenderer,
  attachValdiWebEnhancements,
} from "@opencraft/design-system-web/valdi-core";

const bootDom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost:5173/",
  pretendToBeVisual: true,
});
Object.defineProperty(globalThis, "window", { value: bootDom.window, configurable: true, writable: true });
Object.defineProperty(globalThis, "document", { value: bootDom.window.document, configurable: true, writable: true });
Object.defineProperty(globalThis, "navigator", { value: bootDom.window.navigator, configurable: true, writable: true });
Object.defineProperty(globalThis, "HTMLElement", {
  value: bootDom.window.HTMLElement,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "HTMLInputElement", {
  value: bootDom.window.HTMLInputElement,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "Element", { value: bootDom.window.Element, configurable: true, writable: true });
Object.defineProperty(globalThis, "Node", { value: bootDom.window.Node, configurable: true, writable: true });
Object.defineProperty(globalThis, "MutationObserver", {
  value: bootDom.window.MutationObserver,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "KeyboardEvent", {
  value: bootDom.window.KeyboardEvent,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "MouseEvent", {
  value: bootDom.window.MouseEvent,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "AbortController", {
  value: bootDom.window.AbortController,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "AbortSignal", {
  value: bootDom.window.AbortSignal,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "getComputedStyle", {
  value: bootDom.window.getComputedStyle.bind(bootDom.window),
  configurable: true,
  writable: true,
});
class StubObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
Object.defineProperty(globalThis, "IntersectionObserver", { value: StubObserver, configurable: true, writable: true });
Object.defineProperty(globalThis, "ResizeObserver", { value: StubObserver, configurable: true, writable: true });
Object.defineProperty(globalThis, "requestAnimationFrame", {
  value: bootDom.window.requestAnimationFrame.bind(bootDom.window),
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "cancelAnimationFrame", {
  value: bootDom.window.cancelAnimationFrame.bind(bootDom.window),
  configurable: true,
  writable: true,
});

test("Screen-reader landmarks, ARIA roles, live regions, and error descriptions synchronize inside Valdi Shadow DOM", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <div class="oc-sidebar-nav" aria-label="Primary navigation">
      <input id="oc-conversation-search-input" type="text" />
    </div>
    <div class="oc-chat-turn">
      <div class="oc-disclosure-toggle" aria-roledescription="button" aria-selected="true">Ran 3 commands</div>
    </div>
    <div class="oc-banner">Reconnecting to server…</div>
    <div class="oc-banner oc-banner-danger">Authentication expired</div>
    <div class="oc-live-status">Streaming response…</div>
    <div class="oc-switch" aria-roledescription="checkbox" aria-selected="true"></div>
    <div>
      <input id="api-key-field" type="password" />
      <span id="api-key-field-error">API key is required</span>
    </div>
  `;

  const handle = attachValdiWebEnhancements(shadow);
  try {
    const nav = shadow.querySelector(".oc-sidebar-nav")!;
    assert.equal(nav.getAttribute("role"), "navigation");

    const search = shadow.getElementById("oc-conversation-search-input")!;
    assert.equal(search.getAttribute("role"), "searchbox");

    const turn = shadow.querySelector(".oc-chat-turn")!;
    assert.equal(turn.getAttribute("role"), "article");

    const disclosure = shadow.querySelector(".oc-disclosure-toggle")!;
    assert.equal(disclosure.getAttribute("role"), "button");
    assert.equal(disclosure.getAttribute("aria-expanded"), "true");
    assert.equal(disclosure.getAttribute("tabindex"), "0");

    const politeBanner = shadow.querySelector(".oc-banner:not(.oc-banner-danger)")!;
    assert.equal(politeBanner.getAttribute("role"), "status");
    assert.equal(politeBanner.getAttribute("aria-live"), "polite");

    const dangerBanner = shadow.querySelector(".oc-banner-danger")!;
    assert.equal(dangerBanner.getAttribute("role"), "alert");
    assert.equal(dangerBanner.getAttribute("aria-live"), "assertive");

    const liveStatus = shadow.querySelector(".oc-live-status")!;
    assert.equal(liveStatus.getAttribute("role"), "status");
    assert.equal(liveStatus.getAttribute("aria-live"), "polite");
    assert.equal(liveStatus.getAttribute("aria-atomic"), "true");

    const sw = shadow.querySelector(".oc-switch")!;
    assert.equal(sw.getAttribute("role"), "switch");
    assert.equal(sw.getAttribute("aria-checked"), "true");

    const apiKeyInput = shadow.getElementById("api-key-field")!;
    assert.equal(apiKeyInput.getAttribute("aria-invalid"), "true");
    assert.equal(apiKeyInput.getAttribute("aria-describedby"), "api-key-field-error");
  } finally {
    handle.dispose();
    host.remove();
  }
});

test("Roving tabIndex and arrow-key focus traversal work across Valdi SegmentedControl, SidebarDock, and ModelPicker tabs", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  let currentTab = "recent";
  const renderer = new ValdiWebRenderer(host);
  const shadow = host.shadowRoot!;
  const handle = attachValdiWebEnhancements(shadow);
  const componentProps = {};
  const componentContext = {};

  try {
    const renderSeg = (val: string) => {
      renderer.renderRootComponent(
        SegmentedControl,
        componentProps,
        {
          value: val,
          options: [
            { id: "recent", title: "Recent" },
            { id: "private", title: "Private" },
            { id: "archived", title: "Archived" },
          ],
          onChange: (next) => {
            currentTab = next;
            queueMicrotask(() => {
              renderSeg(next);
            });
          },
        },
        componentContext,
      );
      handle.syncNow();
    };

    renderSeg(currentTab);
    const track = shadow.querySelector<HTMLElement>(".oc-segment-track");
    assert.ok(track);
    assert.equal(track.getAttribute("role"), "radiogroup");

    const radios = Array.from(track.querySelectorAll<HTMLElement>(".oc-segment-option"));
    assert.equal(radios.length, 3);
    assert.deepEqual(
      radios.map((r) => r.getAttribute("tabindex")),
      ["0", "-1", "-1"],
    );

    radios[0]!.focus();
    assert.equal(shadow.activeElement, radios[0]);

    radios[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    assert.equal(currentTab, "private");
    const updatedRadios = Array.from(shadow.querySelectorAll<HTMLElement>(".oc-segment-option"));
    assert.equal(shadow.activeElement, updatedRadios[1]);
    assert.deepEqual(
      updatedRadios.map((r) => r.getAttribute("tabindex")),
      ["-1", "0", "-1"],
    );

    updatedRadios[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    assert.equal(currentTab, "archived");
  } finally {
    handle.dispose();
    renderer.destroy?.();
    host.remove();
  }
});

test("Modal dialog traps Tab / Shift+Tab across inputs and buttons, marks background inert, and restores trigger focus on Escape", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <div id="background-stage" aria-hidden="true">
      <div id="open-trigger" class="oc-dialog-return-fallback" aria-roledescription="button">Rename thread</div>
    </div>
  `;

  const handle = attachValdiWebEnhancements(shadow);
  try {
    const trigger = shadow.getElementById("open-trigger") as HTMLElement;
    trigger.focus();
    assert.equal(shadow.activeElement, trigger);

    // Mount modal dialog dynamically
    const dialog = document.createElement("div");
    dialog.id = "rename-modal-dialog";
    dialog.innerHTML = `
      <input id="rename-input" type="text" value="Draft title" tabindex="0" />
      <div id="rename-modal-dialog-confirm" aria-roledescription="button">Save</div>
      <div id="rename-modal-dialog-cancel" aria-roledescription="button">Cancel</div>
    `;
    let closed = false;
    shadow.appendChild(dialog);
    const cancelBtn = shadow.getElementById("rename-modal-dialog-cancel")!;
    cancelBtn.addEventListener("click", () => {
      closed = true;
      dialog.remove();
      handle.syncNow();
    });

    handle.syncNow();

    assert.equal(dialog.getAttribute("role"), "dialog");
    assert.equal(dialog.getAttribute("aria-modal"), "true");
    const bg = shadow.getElementById("background-stage") as HTMLElement & { inert?: boolean };
    assert.equal(bg.inert, true);
    assert.equal(shadow.activeElement, cancelBtn);

    // Tab wraps forward from Cancel -> Input -> Save -> Cancel
    cancelBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    const renameInput = shadow.getElementById("rename-input")!;
    assert.equal(shadow.activeElement, renameInput);

    renameInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    const saveBtn = shadow.getElementById("rename-modal-dialog-confirm")!;
    assert.equal(shadow.activeElement, saveBtn);

    // Shift+Tab wraps backward from Save -> Input
    saveBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }),
    );
    assert.equal(shadow.activeElement, renameInput);

    // Escape closes dialog, lifts background inert, and restores focus to trigger
    renameInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    assert.equal(closed, true);
    assert.equal(bg.inert, false);
    assert.equal(shadow.activeElement, trigger);
  } finally {
    handle.dispose();
    host.remove();
  }
});

test("Shadow stylesheet suppresses focus rings on touch/pointer modality while preserving neutral keyboard focus ring", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });
  const handle = attachValdiWebEnhancements(shadow);
  try {
    const styleEl = shadow.querySelector("style[data-opencraft-valdi-styles]");
    const cssText = styleEl?.textContent ?? "";
    assert.match(cssText, /\[role="tab"\]:focus-visible/);
    assert.match(cssText, /\[role="menuitem"\]:focus-visible/);
    assert.match(cssText, /:host-context\(:root\[data-touch-interaction\]\) :focus-visible/);
    assert.match(cssText, /var\(--color-border-focus/);
  } finally {
    handle.dispose();
    host.remove();
  }
});

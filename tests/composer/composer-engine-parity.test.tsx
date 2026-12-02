import assert from "node:assert/strict";
import test from "node:test";
import React, { createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IntlProvider } from "react-intl";
import { JSDOM } from "jsdom";
import enMessages from "../../apps/workbench-web/src/i18n/locales/en-US.json";
import { createConversationKey } from "@opencraft/chat-core";
import { encodeConversationRef } from "@opencraft/appserver-protocol/collaboration";
import {
  composerDocumentToPlainText,
  createComposerController,
  type ComposerAttachment,
  type ComposerCatalog,
  type ComposerController,
  type ComposerDocument,
  type ComposerFollowUpAction,
  type SubmitIntent,
} from "@opencraft/composer-core";
import {
  ComposerEngineProvider,
  ConversationReferenceProvider,
  OpenCraftComposer,
  SwitchableOpenCraftComposer,
  ValdiOpenCraftComposer,
  composerSchema,
  type ComposerModelOption,
  type ComposerPermissionOption,
  type ComposerQueuedSubmissionPresentation,
  type ComposerSelectionCatalog,
  type ConversationReferencePort,
  type OpenCraftComposerHandle,
  type OpenCraftComposerProps,
} from "@opencraft/composer-editor";
import {
  installSendFlight,
  takeSendOrigin,
} from "../../apps/workbench-web/src/components/conversation/send-flight";
import {
  blurComposerWithin,
  findComposerEditorElement,
  findComposerShellElement,
  findComposerSubmitElement,
  isEditableComposerElement,
  resolveDeepActiveElement,
} from "../../apps/workbench-web/src/runtime/composer-dom-probe";

export type ComposerEngineKind = "web" | "valdi";

/**
 * Explicit registry of intentional capability deltas between the Web ProseMirror
 * editor and the V1 Valdi `<textview>` composer. Any behavioral difference NOT
 * declared here is treated as a regression by the differential parity suite.
 */
export const KNOWN_CAPABILITY_DELTAS = {
  liveMarkdownInputRules: {
    web: "ProseMirror inputRules convert live block prefixes (e.g. ```fence, - list) into rich block nodes while typing.",
    valdi:
      "Valdi V1 <textview> edits plain-text Markdown source in-place while preserving pre-existing structured blocks (quotes/lists/code) untouched across switches.",
  },
} as const;

interface NormalizedComposerState {
  readonly engine: ComposerEngineKind;
  readonly document: ComposerDocument;
  readonly plainText: string;
  readonly canSubmit: boolean;
  readonly phase: string;
  readonly attachmentsCount: number;
  readonly primaryAction: string | null;
  readonly primaryDisabled: boolean;
  readonly stopVisible: boolean;
  readonly suggestionsVisible: boolean;
  readonly suggestionLabels: readonly string[];
}

interface SubmittedRecord {
  readonly plainText: string;
  readonly document: ComposerDocument;
  readonly inlineTypes: readonly string[];
  readonly attachmentNames: readonly string[];
  readonly selections: SubmitIntent["selections"];
  readonly followUpAction: ComposerFollowUpAction | null;
}

const TEST_MODELS: readonly ComposerModelOption[] = [
  {
    id: "claude-sonnet-4-5",
    value: "claude-sonnet-4-5",
    label: "Claude Sonnet 4.5",
    agentId: "claude",
    agentLabel: "Claude",
    description: "Balanced coding model",
    isDefault: true,
    defaultEffort: "medium",
    efforts: [
      { value: "low", label: "Low", description: null },
      { value: "medium", label: "Medium", description: null },
      { value: "high", label: "High", description: null },
    ],
    serviceTiers: [{ id: "fast", name: "Fast", description: "Priority tier" }],
  },
];

const TEST_PERMISSIONS: readonly ComposerPermissionOption[] = [
  {
    id: "perm-auto",
    value: "auto",
    label: "Auto review",
    description: "Automatically review permission requests.",
    disabled: false,
    mode: "auto",
  },
  {
    id: "perm-full",
    value: "full",
    label: "Full access",
    description: "Full access to files and execution.",
    disabled: false,
    mode: "full",
  },
];

const TEST_CATALOG: ComposerCatalog = {
  async search(request) {
    if (request.kind === "mention") {
      const entries = [
        {
          id: "file-app",
          kind: "file" as const,
          label: "src/app.ts",
          detail: "Application entry",
          uri: "file:///workspace/src/app.ts",
        },
        {
          id: "file-arch",
          kind: "file" as const,
          label: "docs/architecture.md",
          detail: "Architecture guide",
          uri: "file:///workspace/docs/architecture.md",
        },
      ];
      return entries.filter((item) =>
        item.label.toLowerCase().includes(request.query.toLowerCase()),
      );
    }
    if (request.kind === "skill") {
      const skills = [
        {
          id: "skill-review",
          kind: "skill" as const,
          label: "code-review",
          detail: "Run structured code review",
          uri: "skill://code-review",
        },
      ];
      return skills.filter((item) =>
        item.label.toLowerCase().includes(request.query.toLowerCase()),
      );
    }
    return [];
  },
};

function installDomGlobals(dom: JSDOM): () => void {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const win = dom.window;

  // Polyfill layout/selection geometry required by ProseMirror and ValdiWebRenderer in JSDOM
  const zeroRect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 20,
    right: 200,
    width: 200,
    height: 20,
    toJSON: () => ({}),
  } as DOMRect;
  if (!win.Range.prototype.getClientRects) {
    win.Range.prototype.getClientRects = () => [zeroRect] as unknown as DOMRectList;
  }
  if (!win.Range.prototype.getBoundingClientRect) {
    win.Range.prototype.getBoundingClientRect = () => zeroRect;
  }
  if (!win.HTMLElement.prototype.scrollIntoView) {
    win.HTMLElement.prototype.scrollIntoView = () => {};
  }
  if (!win.Element.prototype.getAnimations) {
    win.Element.prototype.getAnimations = () => [];
  }
  win.HTMLCanvasElement.prototype.getContext = (() => ({
    drawImage() {},
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    putImageData() {},
    clearRect() {},
    fillRect() {},
    setTransform() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
  })) as unknown as typeof win.HTMLCanvasElement.prototype.getContext;
  win.scrollBy = (() => {}) as typeof window.scrollBy;
  win.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;

  const ResizeObserverMock = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const IntersectionObserverMock = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  };
  (win as unknown as Record<string, unknown>).ResizeObserver = ResizeObserverMock;
  (win as unknown as Record<string, unknown>).IntersectionObserver = IntersectionObserverMock;

  const globals: Record<string, unknown> = {
    window: win,
    location: win.location,
    document: win.document,
    Document: win.Document,
    ShadowRoot: win.ShadowRoot,
    Image: win.Image,
    HTMLImageElement: win.HTMLImageElement,
    navigator: win.navigator,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    HTMLDivElement: win.HTMLDivElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLButtonElement: win.HTMLButtonElement,
    Node: win.Node,
    Text: win.Text,
    Range: win.Range,
    Selection: win.Selection,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    KeyboardEvent: win.KeyboardEvent,
    MouseEvent: win.MouseEvent,
    InputEvent: win.InputEvent,
    ClipboardEvent: win.ClipboardEvent,
    AbortController: win.AbortController,
    AbortSignal: win.AbortSignal,
    MutationObserver: win.MutationObserver,
    getComputedStyle: win.getComputedStyle.bind(win),
    ResizeObserver: ResizeObserverMock,
    IntersectionObserver: IntersectionObserverMock,
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number,
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    React,
    IS_REACT_ACT_ENVIRONMENT: true,
  };

  for (const [key, value] of Object.entries(globals)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  return () => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    win.close();
  };
}

async function settleAsync(turns = 4): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

interface SharedDomEnv {
  readonly dom: JSDOM;
  dispose(): void;
}

function createSharedDomEnv(): SharedDomEnv {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: "http://localhost:5173/",
    pretendToBeVisual: true,
  });
  const cleanupDom = installDomGlobals(dom);
  return {
    dom,
    dispose: cleanupDom,
  };
}

interface HarnessOptions {
  readonly env?: SharedDomEnv;
  readonly initialEngine: ComposerEngineKind;
  readonly isStreaming?: boolean;
  readonly defaultFollowUpAction?: ComposerFollowUpAction;
  readonly availableFollowUpActions?: readonly ComposerFollowUpAction[];
  readonly queuedSubmissions?: readonly ComposerQueuedSubmissionPresentation[];
  readonly onWithdrawQueuedSubmission?: (id: string) => Promise<unknown>;
  readonly conversationReferences?: ConversationReferencePort | null;
  readonly extraProps?: Partial<OpenCraftComposerProps>;
  readonly onSubmitResult?: (
    intent: SubmitIntent,
    context: { readonly followUpAction: ComposerFollowUpAction | null },
  ) => boolean | Promise<boolean>;
}

async function createParityDriver(options: HarnessOptions) {
  const ownedEnv = options.env ? null : createSharedDomEnv();
  const dom = (options.env ?? ownedEnv!).dom;
  const container = dom.window.document.createElement("div");
  container.className = "opencraft-composer";
  dom.window.document.body.appendChild(container);
  let idSeq = 0;
  const controller = createComposerController(
    { type: "existing-thread", key: createConversationKey("local", "parity-thread") },
    {
      now: () => 1_700_000_000_000 + ++idSeq,
      createId: () => `parity-id-${++idSeq}`,
    },
  );

  const submitted: SubmittedRecord[] = [];
  let cancelCount = 0;
  const composerRef = createRef<OpenCraftComposerHandle>();
  const selectionCatalog: ComposerSelectionCatalog = {
    models: TEST_MODELS,
    permissionProfiles: TEST_PERMISSIONS,
  };

  let setHarnessState!: React.Dispatch<
    React.SetStateAction<{
      engine: ComposerEngineKind;
      isStreaming: boolean;
      defaultFollowUpAction: ComposerFollowUpAction;
      queuedSubmissions: readonly ComposerQueuedSubmissionPresentation[];
    }>
  >;
  let currentEngine: ComposerEngineKind = options.initialEngine;

  function SwitchableHarness() {
    const [state, setState] = useState({
      engine: options.initialEngine,
      isStreaming: options.isStreaming ?? false,
      defaultFollowUpAction: options.defaultFollowUpAction ?? ("queue" as ComposerFollowUpAction),
      queuedSubmissions: options.queuedSubmissions ?? [],
    });
    setHarnessState = setState;
    currentEngine = state.engine;
    const Active = state.engine === "valdi" ? ValdiOpenCraftComposer : OpenCraftComposer;
    const sharedProps: OpenCraftComposerProps = {
      controller,
      catalog: TEST_CATALOG,
      selectionCatalog,
      mentionSuggestionsEnabled: true,
      isStreaming: state.isStreaming,
      defaultFollowUpAction: state.defaultFollowUpAction,
      availableFollowUpActions: options.availableFollowUpActions ?? ["queue", "steer"],
      queuedSubmissions: state.queuedSubmissions,
      onWithdrawQueuedSubmission: options.onWithdrawQueuedSubmission,
      onResolveAttachment: async (_file, pending): Promise<ComposerAttachment> => ({
        ...pending,
        lifecycle: "ready",
        uri: `file:///tmp/${pending.name}`,
      }),
      onSubmit: (intent, ctx) => {
        const firstBlock = intent.document.blocks[0];
        submitted.push({
          plainText: composerDocumentToPlainText(intent.document),
          document: intent.document,
          inlineTypes:
            firstBlock?.type === "paragraph" ? firstBlock.children.map((c) => c.type) : [],
          attachmentNames: intent.attachments.map((att) => att.name),
          selections: intent.selections,
          followUpAction: ctx.followUpAction,
        });
        if (options.onSubmitResult) {
          return options.onSubmitResult(intent, ctx);
        }
        return true;
      },
      onCancel: () => {
        cancelCount += 1;
      },
      ...options.extraProps,
    };
    const inner = <Active ref={composerRef} {...sharedProps} />;
    return (
      <IntlProvider locale="en-US" messages={enMessages}>
        {options.conversationReferences !== undefined ? (
          <ConversationReferenceProvider value={options.conversationReferences}>
            {inner}
          </ConversationReferenceProvider>
        ) : (
          inner
        )}
      </IntlProvider>
    );
  }

  function getValdiShadowRoot(): ShadowRoot | null {
    const host = container.querySelector<HTMLElement>("[data-valdi-surface] > div");
    return host?.shadowRoot ?? null;
  }

  async function waitForEngineMount(): Promise<void> {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (currentEngine === "web") {
        if (container.querySelector(".opencraft-composer-editor")) return;
      } else {
        const shadow = getValdiShadowRoot();
        if (shadow?.querySelector(".oc-valdi-composer-input")) return;
      }
      await settleAsync(1);
    }
  }

  const root: Root = createRoot(container);
  await React.act(async () => {
    root.render(<SwitchableHarness />);
  });
  await waitForEngineMount();
  await settleAsync(2);

  function getEditorElement(): HTMLElement {
    if (currentEngine === "web") {
      const el = container.querySelector<HTMLElement>(".opencraft-composer-editor");
      assert.ok(el, "Expected Web ProseMirror .opencraft-composer-editor element");
      return el;
    }
    const shadow = getValdiShadowRoot();
    assert.ok(shadow, "Expected Valdi ShadowRoot");
    const el = shadow.querySelector<HTMLElement>(".oc-valdi-composer-input");
    assert.ok(el, "Expected Valdi .oc-valdi-composer-input element");
    return el;
  }

  function setValdiDomTextAndCaret(el: HTMLElement, nextText: string, caretOffset: number): void {
    el.textContent = nextText;
    let textNode = el.firstChild;
    if (!textNode) {
      textNode = dom.window.document.createTextNode("");
      el.appendChild(textNode);
    }
    const clamped = Math.max(0, Math.min(caretOffset, textNode.textContent?.length ?? 0));
    (el as HTMLElement & { selectionStart?: number; selectionEnd?: number }).selectionStart = clamped;
    (el as HTMLElement & { selectionStart?: number; selectionEnd?: number }).selectionEnd = clamped;
    const range = dom.window.document.createRange();
    range.setStart(textNode, clamped);
    range.setEnd(textNode, clamped);
    const sel = dom.window.document.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    el.dispatchEvent(
      new dom.window.InputEvent("input", {
        bubbles: true,
        composed: true,
        inputType: "insertText",
      }),
    );
  }

  return {
    dom,
    container,
    getValdiShadowRoot,
    getEditorElement,
    controller,
    submitted,
    get cancelCount() {
      return cancelCount;
    },
    get engine() {
      return currentEngine;
    },
    readState(): NormalizedComposerState {
      const snap = controller.getSnapshot();
      const doc = composerRef.current?.getDocument() ?? snap.input.document;
      if (currentEngine === "web") {
        const primaryBtn = container.querySelector<HTMLButtonElement>(
          "[data-composer-primary-action]",
        );
        const stopBtn = container.querySelector<HTMLButtonElement>("[data-composer-stop='true']");
        const suggestionBox = container.querySelector<HTMLElement>(".opencraft-composer-suggestions");
        const optionNodes = suggestionBox
          ? Array.from(suggestionBox.querySelectorAll<HTMLElement>("[role='option'] strong"))
          : [];
        return {
          engine: "web",
          document: doc,
          plainText: composerDocumentToPlainText(doc),
          canSubmit: snap.canSubmit,
          phase: snap.draft.lifecycle.phase,
          attachmentsCount: snap.input.attachments.length,
          primaryAction: primaryBtn?.getAttribute("data-composer-primary-action") ?? null,
          primaryDisabled: primaryBtn?.disabled ?? true,
          stopVisible: stopBtn !== null,
          suggestionsVisible: suggestionBox !== null,
          suggestionLabels: optionNodes.map((n) => n.textContent ?? ""),
        };
      }

      const shadow = getValdiShadowRoot()!;
      const primaryNode = shadow.querySelector<HTMLElement>(
        "[id^='oc-composer-primary-']",
      );
      const primaryAction = primaryNode
        ? primaryNode.id.replace("oc-composer-primary-", "")
        : null;
      const stopNode = shadow.querySelector<HTMLElement>("#oc-composer-stop");
      const suggestionBox = shadow.querySelector<HTMLElement>(
        "#oc-valdi-composer-suggestions",
      );
      const optionNodes = suggestionBox
        ? Array.from(suggestionBox.querySelectorAll<HTMLElement>("[id^='oc-suggestion-']"))
        : [];
      return {
        engine: "valdi",
        document: doc,
        plainText: composerDocumentToPlainText(doc),
        canSubmit: snap.canSubmit,
        phase: snap.draft.lifecycle.phase,
        attachmentsCount: snap.input.attachments.length,
        primaryAction,
        primaryDisabled: primaryNode?.getAttribute("aria-disabled") === "true",
        stopVisible: stopNode !== null,
        suggestionsVisible: suggestionBox !== null,
        suggestionLabels: optionNodes.map((n) => n.getAttribute("aria-label") ?? ""),
      };
    },

    async typeText(text: string): Promise<void> {
      await React.act(async () => {
        if (currentEngine === "web") {
          controller.insertText(text);
        } else {
          const el = getEditorElement();
          const current = el.textContent ?? "";
          const next = current + text;
          setValdiDomTextAndCaret(el, next, next.length);
        }
      });
      await settleAsync(3);
    },

    async backspaceAtEnd(): Promise<void> {
      await React.act(async () => {
        if (currentEngine === "web") {
          // Simulate browser contenteditable Backspace at trailing cursor:
          // A real browser removes 1 trailing character from a text node, or
          // removes a trailing non-editable `span[data-composer-token]` atom as a whole,
          // which ProseMirror's DOMObserver reconciles into its EditorState.
          assert.equal(composerSchema.nodes.token.spec.atom, true);
          const pmEl = getEditorElement();
          const lastBlock = pmEl.lastElementChild;
          const children = Array.from(lastBlock?.childNodes ?? []).filter(
            (n) =>
              !(
                n instanceof dom.window.Element &&
                (n.classList.contains("ProseMirror-trailingBreak") ||
                  n.classList.contains("ProseMirror-separator"))
              ),
          );
          const lastNode = children.at(-1) ?? null;
          if (lastNode?.nodeType === dom.window.Node.TEXT_NODE) {
            const text = lastNode.textContent ?? "";
            if (text.length > 1) {
              lastNode.textContent = text.slice(0, -1);
            } else {
              lastNode.remove();
            }
          } else if (lastNode) {
            lastNode.remove();
          }
        } else {
          const el = getEditorElement();
          const current = el.textContent ?? "";
          if (current.length > 0) {
            const next = current.slice(0, -1);
            setValdiDomTextAndCaret(el, next, next.length);
          }
        }
      });
      await settleAsync(3);
    },

    async replaceValdiText(nextText: string, caretOffset: number): Promise<void> {
      assert.equal(currentEngine, "valdi");
      await React.act(async () => {
        const el = getEditorElement();
        setValdiDomTextAndCaret(el, nextText, caretOffset);
      });
      await settleAsync(3);
    },

    async pressKey(
      key: string,
      init: KeyboardEventInit & { keyCode?: number } = {},
    ): Promise<void> {
      await React.act(async () => {
        const el = getEditorElement();
        const evt = new dom.window.KeyboardEvent("keydown", {
          key,
          bubbles: true,
          composed: true,
          cancelable: true,
          ...init,
        });
        if (typeof init.keyCode === "number") {
          Object.defineProperty(evt, "keyCode", { value: init.keyCode });
        }
        el.dispatchEvent(evt);
      });
      await settleAsync(3);
    },

    async startComposition(): Promise<void> {
      await React.act(async () => {
        getEditorElement().dispatchEvent(
          new dom.window.CompositionEvent("compositionstart", {
            bubbles: true,
            composed: true,
          }),
        );
      });
      await settleAsync(1);
    },

    async endComposition(): Promise<void> {
      await React.act(async () => {
        getEditorElement().dispatchEvent(
          new dom.window.CompositionEvent("compositionend", {
            bubbles: true,
            composed: true,
          }),
        );
      });
      await settleAsync(2);
    },

    async clickPrimary(): Promise<void> {
      await React.act(async () => {
        if (currentEngine === "web") {
          const btn = container.querySelector<HTMLButtonElement>("[data-composer-primary-action]");
          assert.ok(btn, "Expected Web primary action button");
          btn.click();
        } else {
          const shadow = getValdiShadowRoot()!;
          const node = shadow.querySelector<HTMLElement>("[id^='oc-composer-primary-']");
          assert.ok(node, "Expected Valdi primary action node");
          node.click();
        }
      });
      await settleAsync(3);
    },

    async attachFile(name: string, content: string, mimeType = "text/plain"): Promise<void> {
      await React.act(async () => {
        const input = container.querySelector<HTMLInputElement>("input[type='file']");
        assert.ok(input, "Expected hidden file input");
        if (currentEngine === "web") {
          const addBtn = container.querySelector<HTMLButtonElement>("button[aria-label='Add']");
          addBtn?.click();
        }
        const file = new dom.window.File([content], name, { type: mimeType });
        Object.defineProperty(input, "files", {
          value: [file],
          configurable: true,
        });
        input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
      });
      await settleAsync(3);
    },

    async switchEngine(nextEngine: ComposerEngineKind): Promise<void> {
      await React.act(async () => {
        setHarnessState((prev) => ({ ...prev, engine: nextEngine }));
      });
      await waitForEngineMount();
      await settleAsync(2);
    },

    async setStreaming(
      isStreaming: boolean,
      defaultFollowUpAction: ComposerFollowUpAction = "queue",
    ): Promise<void> {
      await React.act(async () => {
        setHarnessState((prev) => ({ ...prev, isStreaming, defaultFollowUpAction }));
      });
      await settleAsync(2);
    },

    async withdrawLocalQueued(id: string): Promise<void> {
      await React.act(async () => {
        if (currentEngine === "web") {
          const menuTrigger = container.querySelector<HTMLButtonElement>(
            "button[aria-label='Message actions']",
          );
          assert.ok(menuTrigger);
          menuTrigger.dispatchEvent(
            new dom.window.PointerEvent("pointerdown", { bubbles: true, button: 0 }),
          );
          menuTrigger.click();
        } else {
          const shadow = getValdiShadowRoot()!;
          const btn = shadow.querySelector<HTMLElement>(
            `[id='oc-local-withdraw-${id}']`,
          );
          assert.ok(btn, "Expected Valdi local withdraw button");
          btn.click();
        }
      });
      await settleAsync(2);
      if (currentEngine === "web") {
        await React.act(async () => {
          const item = dom.window.document.body.querySelector<HTMLElement>(
            "[role='menuitem']",
          );
          item?.click();
        });
        await settleAsync(3);
      }
    },

    async destroy(): Promise<void> {
      await React.act(async () => {
        root.unmount();
      });
      container.remove();
      controller.dispose();
      ownedEnv?.dispose();
    },
  };
}

function stripEngineTag(state: NormalizedComposerState) {
  const { engine: _engine, ...comparable } = state;
  return comparable;
}

test("differential parity: plain-text authoring, trailing action state, and submission settlement match identically", async () => {
  const env = createSharedDomEnv();
  const web = await createParityDriver({ env, initialEngine: "web" });
  const valdi = await createParityDriver({ env, initialEngine: "valdi" });
  try {
    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));
    assert.equal(web.readState().primaryAction, "send");
    assert.equal(web.readState().primaryDisabled, true);

    await web.typeText("Fix flaky websocket reconnect");
    await valdi.typeText("Fix flaky websocket reconnect");

    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));
    assert.equal(valdi.readState().canSubmit, true);
    assert.equal(valdi.readState().primaryDisabled, false);

    await web.clickPrimary();
    await valdi.clickPrimary();

    assert.equal(web.submitted.length, 1);
    assert.equal(valdi.submitted.length, 1);
    assert.deepEqual(valdi.submitted[0], web.submitted[0]);
    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));
    assert.equal(valdi.readState().plainText, "");
  } finally {
    await web.destroy();
    await valdi.destroy();
    env.dispose();
  }
});

test("differential parity: streaming 4-state trailing controls (stop / queue / steer) and Cmd+Enter inverse follow-up match", async () => {
  const env = createSharedDomEnv();
  const web = await createParityDriver({
    env,
    initialEngine: "web",
    isStreaming: true,
    defaultFollowUpAction: "queue",
  });
  const valdi = await createParityDriver({
    env,
    initialEngine: "valdi",
    isStreaming: true,
    defaultFollowUpAction: "queue",
  });
  try {
    // Streaming + empty draft -> primary action is "stop"
    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));
    assert.equal(valdi.readState().primaryAction, "stop");
    assert.equal(valdi.readState().stopVisible, false);

    await web.clickPrimary();
    await valdi.clickPrimary();
    assert.equal(web.cancelCount, 1);
    assert.equal(valdi.cancelCount, 1);

    // Streaming + non-empty draft -> separate Stop button + Queue primary action
    await web.typeText("Also update tests");
    await valdi.typeText("Also update tests");
    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));
    assert.equal(valdi.readState().primaryAction, "queue");
    assert.equal(valdi.readState().stopVisible, true);

    // Cmd+Enter triggers inverse follow-up ("steer") on both engines
    await web.pressKey("Enter", { metaKey: true });
    await valdi.pressKey("Enter", { metaKey: true });
    assert.equal(web.submitted.length, 1);
    assert.equal(valdi.submitted.length, 1);
    assert.equal(web.submitted[0]?.followUpAction, "steer");
    assert.deepEqual(valdi.submitted[0], web.submitted[0]);
  } finally {
    await web.destroy();
    await valdi.destroy();
    env.dispose();
  }
});

test("differential parity: /command and @mention suggestions, atomic insertion, and single-Backspace whole-token deletion match", async () => {
  const env = createSharedDomEnv();
  const web = await createParityDriver({ env, initialEngine: "web" });
  const valdi = await createParityDriver({ env, initialEngine: "valdi" });
  try {
    // 1. Trigger /command suggestion and accept with Enter (read each before moving focus)
    await web.typeText("/pl");
    const webCmdSuggestions = web.readState();
    assert.equal(webCmdSuggestions.suggestionsVisible, true);
    await web.pressKey("Enter");

    await valdi.typeText("/pl");
    const valdiCmdSuggestions = valdi.readState();
    assert.equal(valdiCmdSuggestions.suggestionsVisible, true);
    assert.deepEqual(valdiCmdSuggestions.suggestionLabels, webCmdSuggestions.suggestionLabels);
    await valdi.pressKey("Enter");

    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));
    assert.equal(valdi.readState().plainText, "/plan ");

    // 2. Trigger @mention catalog search, wait for debounce, and accept with Enter
    await web.typeText("@app");
    await settleAsync(25);
    const webMentionSuggestions = web.readState();
    assert.equal(webMentionSuggestions.suggestionsVisible, true);
    await web.pressKey("Enter");

    await valdi.typeText("@app");
    await settleAsync(25);
    const valdiMentionSuggestions = valdi.readState();
    assert.equal(valdiMentionSuggestions.suggestionsVisible, true);
    assert.deepEqual(valdiMentionSuggestions.suggestionLabels, ["@src/app.ts"]);
    assert.deepEqual(valdiMentionSuggestions.suggestionLabels, webMentionSuggestions.suggestionLabels);
    await valdi.pressKey("Enter");

    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));
    assert.equal(valdi.readState().plainText, "/plan @src/app.ts ");

    // 3. Backspace once removes trailing space; second Backspace at token trailing edge
    //    atomically deletes the ENTIRE `@src/app.ts` mention in one keystroke on BOTH engines!
    await web.backspaceAtEnd();
    await valdi.backspaceAtEnd();
    assert.equal(valdi.readState().plainText, "/plan @src/app.ts");
    assert.deepEqual(valdi.readState().document, web.readState().document);

    await web.backspaceAtEnd();
    await valdi.backspaceAtEnd();
    assert.equal(web.readState().plainText, "/plan ");
    assert.equal(valdi.readState().plainText, "/plan ");
    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));

    // 4. Interior edit inside a Valdi token degrades ONLY that token to plain text while preserving `/plan`
    await valdi.typeText("@arch");
    await settleAsync(25);
    await valdi.pressKey("Enter");
    assert.equal(valdi.readState().plainText, "/plan @docs/architecture.md ");
    await valdi.replaceValdiText("/plan @docs/README.md ", "/plan @docs/README.md".length);
    const degradedDoc = valdi.readState().document;
    assert.equal(degradedDoc.blocks[0]?.type, "paragraph");
    if (degradedDoc.blocks[0]?.type === "paragraph") {
      assert.equal(degradedDoc.blocks[0].children[0]?.type, "command");
      assert.equal(
        degradedDoc.blocks[0].children.some((node) => node.type === "mention"),
        false,
      );
    }
  } finally {
    await web.destroy();
    await valdi.destroy();
    env.dispose();
  }
});

test("differential parity: IME composition Enter never prematurely submits on either engine", async () => {
  const env = createSharedDomEnv();
  const web = await createParityDriver({ env, initialEngine: "web" });
  const valdi = await createParityDriver({ env, initialEngine: "valdi" });
  try {
    await web.typeText("nihao");
    await valdi.typeText("nihao");

    await web.startComposition();
    await valdi.startComposition();

    await web.pressKey("Enter", { isComposing: true, keyCode: 229 });
    await valdi.pressKey("Enter", { isComposing: true, keyCode: 229 });

    assert.equal(web.submitted.length, 0);
    assert.equal(valdi.submitted.length, 0);

    await web.endComposition();
    await valdi.endComposition();

    assert.equal(web.readState().plainText, "nihao");
    assert.equal(valdi.readState().plainText, "nihao");
  } finally {
    await web.destroy();
    await valdi.destroy();
    env.dispose();
  }
});

test("live engine hot-switching (web -> valdi -> web) preserves drafts, @mention URIs, attachments, and model selections losslessly", async () => {
  const driver = await createParityDriver({ initialEngine: "web" });
  try {
    // 1. Compose in Web ProseMirror with text + @mention + attachment + model/permission selection
    await driver.typeText("Inspect ");
    await driver.typeText("@arch");
    await settleAsync(25);
    await driver.pressKey("Enter");
    await driver.attachFile("trace.log", "stacktrace line 1");
    await React.act(async () => {
      driver.controller.dispatch({
        type: "set-selections",
        patch: {
          model: "claude-sonnet-4-5",
          effort: "high",
          serviceTier: "fast",
          permissionProfile: "full",
        },
      });
    });
    await settleAsync(2);

    assert.equal(driver.engine, "web");
    assert.equal(driver.readState().plainText, "Inspect @docs/architecture.md ");
    assert.equal(driver.readState().attachmentsCount, 1);

    // 2. Live hot-switch to Valdi mid-draft without losing structured @mention or attachment!
    await driver.switchEngine("valdi");
    assert.equal(driver.engine, "valdi");
    assert.equal(driver.readState().plainText, "Inspect @docs/architecture.md ");
    assert.equal(driver.readState().attachmentsCount, 1);

    // 3. Continue typing in Valdi after the @mention
    await driver.typeText("carefully");
    assert.equal(driver.readState().plainText, "Inspect @docs/architecture.md carefully");

    // 4. Live hot-switch back to Web ProseMirror and finish submitting!
    await driver.switchEngine("web");
    assert.equal(driver.engine, "web");
    assert.equal(driver.readState().plainText, "Inspect @docs/architecture.md carefully");
    await driver.typeText("!");

    await driver.clickPrimary();
    assert.equal(driver.submitted.length, 1);
    const record = driver.submitted[0]!;
    assert.equal(record.plainText, "Inspect @docs/architecture.md carefully!");
    assert.deepEqual(record.attachmentNames, ["trace.log"]);
    assert.deepEqual(record.inlineTypes, ["text", "mention", "text"]);
    assert.equal(record.selections.model, "claude-sonnet-4-5");
    assert.equal(record.selections.effort, "high");
    assert.equal(record.selections.serviceTier, "fast");
    assert.equal(record.selections.permissionProfile, "full");

    const paragraph = record.document.blocks[0];
    assert.equal(paragraph?.type, "paragraph");
    if (paragraph?.type === "paragraph") {
      const mention = paragraph.children.find((c) => c.type === "mention");
      assert.deepEqual(mention, {
        type: "mention",
        id: "file-arch",
        label: "docs/architecture.md",
        mentionKind: "generic",
        uri: "file:///workspace/docs/architecture.md",
      });
    }
  } finally {
    await driver.destroy();
  }
});

test("differential parity: failed submission draft retention and dictation TransientTextInput commit match", async () => {
  const env = createSharedDomEnv();
  let rejectWeb = true;
  let rejectValdi = true;
  const web = await createParityDriver({
    env,
    initialEngine: "web",
    onSubmitResult: async () => {
      if (rejectWeb) throw new Error("Host temporarily unreachable");
      return true;
    },
  });
  const valdi = await createParityDriver({
    env,
    initialEngine: "valdi",
    onSubmitResult: async () => {
      if (rejectValdi) throw new Error("Host temporarily unreachable");
      return true;
    },
  });

  try {
    // Commit dictation via Controller's TransientTextInput port on both engines
    await React.act(async () => {
      const webTransient = web.controller.beginTransientTextInput();
      const valdiTransient = valdi.controller.beginTransientTextInput();
      assert.ok(webTransient && valdiTransient);
      webTransient.update("Drafting voice");
      valdiTransient.update("Drafting voice");
      assert.equal(webTransient.commit("Voice prompt ready"), true);
      assert.equal(valdiTransient.commit("Voice prompt ready"), true);
    });
    await settleAsync(3);
    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));
    assert.equal(valdi.readState().plainText, "Voice prompt ready");

    // First submit fails -> both retain the exact draft and enter "failed" lifecycle
    await web.clickPrimary();
    await valdi.clickPrimary();
    assert.equal(web.readState().phase, "failed");
    assert.equal(valdi.readState().phase, "failed");
    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));

    // Retry succeeds -> both clear draft cleanly
    rejectWeb = false;
    rejectValdi = false;
    await web.clickPrimary();
    await valdi.clickPrimary();
    assert.equal(web.readState().phase, "editing");
    assert.equal(valdi.readState().phase, "editing");
    assert.equal(valdi.readState().plainText, "");
    assert.deepEqual(stripEngineTag(valdi.readState()), stripEngineTag(web.readState()));
    assert.ok(KNOWN_CAPABILITY_DELTAS.liveMarkdownInputRules);
  } finally {
    await web.destroy();
    await valdi.destroy();
    env.dispose();
  }
});

test("differential parity: inline AttributedText token pill styling, @thread click-to-open, and ARIA combobox sync", async () => {
  const env = createSharedDomEnv();
  const openedWebUris: string[] = [];
  const openedValdiUris: string[] = [];
  const threadUri = encodeConversationRef({ serverId: "local", threadId: "thread-42" });
  const makeRefPort = (sink: string[]): ConversationReferencePort => ({
    async search() {
      return [
        {
          id: "thread-ref-1",
          kind: "generic",
          label: "Architecture Thread",
          detail: "Previous discussion",
          uri: threadUri,
          metadata: { mentionKind: "thread" },
        },
      ];
    },
    async open(uri) {
      sink.push(uri);
    },
  });

  const web = await createParityDriver({
    env,
    initialEngine: "web",
    conversationReferences: makeRefPort(openedWebUris),
  });
  const valdi = await createParityDriver({
    env,
    initialEngine: "valdi",
    conversationReferences: makeRefPort(openedValdiUris),
  });

  try {
    // 1) Web: open @mention suggestions and accept @Architecture Thread before moving focus
    await web.typeText("@");
    await settleAsync(25);
    await web.pressKey("Enter");
    await settleAsync(3);

    // 2) Valdi: open @mention suggestions -> verify ARIA combobox state -> accept with Enter
    await valdi.typeText("@");
    await settleAsync(25);

    const valdiInput = valdi.getEditorElement();
    assert.equal(valdiInput.getAttribute("aria-expanded"), "true", "Expected aria-expanded=true while suggestions open");
    assert.ok(
      valdiInput.getAttribute("aria-activedescendant")?.startsWith("oc-suggestion-"),
      "Expected aria-activedescendant pointing to active suggestion",
    );

    await valdi.pressKey("Enter");
    await settleAsync(4);

    assert.equal(valdiInput.getAttribute("aria-expanded"), "false", "Expected aria-expanded=false after selection");
    assert.equal(web.readState().plainText, "@Architecture Thread ", "Expected Web plainText to match");
    assert.equal(valdi.readState().plainText, "@Architecture Thread ", "Expected Valdi plainText to match");

    // Verify Valdi <textview> rendered an AttributedText pill <span> with background highlight + plain trailing text!
    const styledPillSpans = Array.from(valdiInput.querySelectorAll<HTMLElement>("span")).filter(
      (span) => Boolean(span.style.backgroundColor) && span.textContent === "@Architecture Thread",
    );
    assert.equal(styledPillSpans.length, 1, "Expected styled AttributedText pill span in Valdi <textview>");

    // Clicking the @thread pill opens the referenced conversation on BOTH engines!
    const webToken = web.container.querySelector<HTMLElement>(
      "[data-composer-token='true'][data-kind='mention']",
    );
    assert.ok(webToken, "Expected Web mention token span");
    env.dom.window.document.elementFromPoint = () => webToken;
    await React.act(async () => {
      webToken.dispatchEvent(new env.dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 }));
      webToken.dispatchEvent(new env.dom.window.MouseEvent("mouseup", { bubbles: true, button: 0 }));
      webToken.click();
      styledPillSpans[0]!.click();
    });
    await settleAsync(2);
    assert.deepEqual(openedWebUris, [threadUri], "Expected Web @thread click to open conversation URI");
    assert.deepEqual(openedValdiUris, [threadUri], "Expected Valdi @thread click to open conversation URI");
  } finally {
    await web.destroy();
    await valdi.destroy();
    env.dispose();
  }
});

test("differential parity: server queue loadQueuedImage, onRetryUnconfirmedSteer, and onReorderQueuedSubmissions", async () => {
  const env = createSharedDomEnv();
  const retriedCalls: Array<{ engine: string; id: string; turnId: string }> = [];
  const reorderedCalls: Array<{ engine: string; ids: readonly string[] }> = [];
  const loadedImageSources: string[] = [];
  let releasedCount = 0;

  const queuedItems: readonly ComposerQueuedSubmissionPresentation[] = [
    {
      id: "q-1",
      preview: "First follow-up",
      state: "queued",
      operation: "idle",
      actionable: true,
      reorderable: true,
      editableContent: {
        document: {
          version: 1,
          blocks: [{ type: "paragraph", children: [{ type: "text", text: "First follow-up" }] }],
        },
        attachments: [
          {
            id: "att-q1",
            name: "diagram.png",
            mimeType: "image/png",
            size: 1024,
            lifecycle: "ready",
            uri: "file:///server/diagram.png",
            error: null,
          },
        ],
        context: [],
      },
    },
    {
      id: "q-2",
      preview: "Second unconfirmed steer",
      state: "unknown",
      operation: "idle",
      actionable: true,
      reorderable: true,
      unconfirmedTargetTurnId: "turn-99",
      retryable: true,
      editableContent: {
        document: {
          version: 1,
          blocks: [
            { type: "paragraph", children: [{ type: "text", text: "Second unconfirmed steer" }] },
          ],
        },
        attachments: [],
        context: [],
      },
    },
  ];

  const valdi = await createParityDriver({
    env,
    initialEngine: "valdi",
    isStreaming: true,
    queuedSubmissions: queuedItems,
    extraProps: {
      loadQueuedImage: async (source) => {
        loadedImageSources.push(source);
        return {
          source: `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==`,
          release: () => {
            releasedCount += 1;
          },
        };
      },
      onRetryUnconfirmedSteer: async (id, turnId) => {
        retriedCalls.push({ engine: "valdi", id, turnId });
      },
      onReorderQueuedSubmissions: async (ids) => {
        reorderedCalls.push({ engine: "valdi", ids });
      },
    },
  });

  try {
    await settleAsync(6);
    const shadow = valdi.getValdiShadowRoot()!;

    // 1) File-backed queued image resolved via loadQueuedImage into Valdi <image> thumbnail
    assert.deepEqual(loadedImageSources, ["file:///server/diagram.png"]);
    const imgWrap = shadow.querySelector<HTMLElement>("#oc-queue-images-q-1");
    assert.ok(imgWrap, "Expected queued image thumbnail container for q-1");
    assert.equal(imgWrap.children.length, 1, "Expected 1 resolved queued image thumbnail slot");

    // 2) Unconfirmed steer displays Delivery unconfirmed + Retry button invoking onRetryUnconfirmedSteer
    const statusLabel = shadow.querySelector<HTMLElement>("#oc-queue-delivery-status-q-2");
    assert.equal(statusLabel?.textContent, "Delivery unconfirmed");
    const retryBtn = shadow.querySelector<HTMLElement>("#oc-queue-retry-unconfirmed-q-2");
    assert.ok(retryBtn, "Expected unconfirmed steer retry button");
    await React.act(async () => {
      retryBtn.click();
    });
    await settleAsync(3);
    assert.deepEqual(retriedCalls, [{ engine: "valdi", id: "q-2", turnId: "turn-99" }]);

    // 3) Reorder button moves q-1 down -> ["q-2", "q-1"]
    const moveDownBtn = shadow.querySelector<HTMLElement>("#oc-queue-move-down-q-1");
    assert.ok(moveDownBtn, "Expected queue move-down reorder button");
    await React.act(async () => {
      moveDownBtn.click();
    });
    await settleAsync(2);
    assert.deepEqual(reorderedCalls, [{ engine: "valdi", ids: ["q-2", "q-1"] }]);
  } finally {
    await valdi.destroy();
    assert.equal(releasedCount, 1, "Expected loadQueuedImage release() cleanup on unmount");
    env.dispose();
  }
});

test("iOS native ValdiModelPickerSheet bridge & session-only model policy work cleanly in ValdiOpenCraftComposer", async () => {
  const env = createSharedDomEnv();
  const win = env.dom.window as Window & {
    opencraftMobile?: Record<string, unknown>;
    opencraftMobileHost?: { postMessage(raw: string): void };
  };
  const bridgeMessages: Array<Record<string, unknown>> = [];
  win.opencraftMobile = {
    version: 1,
    runtimeId: "ios-runtime-1",
    capabilities: { valdi: true, valdiModelSheet: true },
  };
  win.opencraftMobileHost = {
    postMessage(raw: string) {
      bridgeMessages.push(JSON.parse(raw) as Record<string, unknown>);
    },
  };

  const sessionDriver = await createParityDriver({
    env,
    initialEngine: "valdi",
    extraProps: { modelSelectionPolicy: "session" },
  });

  try {
    const shadow = sessionDriver.getValdiShadowRoot()!;
    const trigger = shadow.querySelector<HTMLElement>("#oc-composer-model-trigger");
    assert.ok(trigger, "Expected Valdi model trigger button");

    await React.act(async () => {
      trigger.click();
    });
    await settleAsync(3);

    // Delegated to native iOS sheet -> Web popover is NOT rendered inside Shadow DOM!
    assert.equal(shadow.querySelector("#oc-valdi-model-popover"), null);
    const presentMsg = bridgeMessages.find((m) => m.type === "model-picker-present");
    assert.ok(presentMsg, "Expected model-picker-present posted to opencraftMobileHost");
    const vm = presentMsg.viewModel as { agentTabs: unknown[]; machineTabs: unknown[] };
    // Session policy hides Agent & Machine tabs!
    assert.deepEqual(vm.agentTabs, []);
    assert.deepEqual(vm.machineTabs, []);
  } finally {
    await sessionDriver.destroy();
    delete win.opencraftMobile;
    delete win.opencraftMobileHost;
    env.dispose();
  }
});

test("Workbench Shadow DOM probes and FLIP send-flight animation capture identically across web and valdi", async () => {
  const env = createSharedDomEnv();
  installSendFlight();
  const web = await createParityDriver({ env, initialEngine: "web" });
  const valdi = await createParityDriver({ env, initialEngine: "valdi" });

  try {
    await web.typeText("Launch rocket from Web");
    await valdi.typeText("Launch rocket from Valdi");

    // Verify shared Workbench probes locate shell, editor, and submit button in BOTH Light DOM and Shadow DOM:
    assert.ok(findComposerEditorElement(web.container));
    assert.ok(findComposerEditorElement(valdi.container));
    assert.ok(findComposerShellElement(web.container));
    assert.ok(findComposerShellElement(valdi.container));
    assert.ok(findComposerSubmitElement(web.container, { excludeStop: true }));
    assert.ok(findComposerSubmitElement(valdi.container, { excludeStop: true }));

    // Focus Valdi editor inside ShadowRoot -> deep active probe detects contenteditable="plaintext-only" & blurs cleanly!
    const valdiEditor = valdi.getEditorElement();
    await React.act(async () => {
      valdiEditor.focus();
    });
    const deepActive = resolveDeepActiveElement(env.dom.window.document);
    assert.equal(deepActive, valdiEditor);
    assert.equal(isEditableComposerElement(deepActive), true);
    await React.act(async () => {
      blurComposerWithin(valdi.container);
    });

    // Verify FLIP send-flight captures origin when pressing Enter inside Valdi Shadow DOM editor!
    await valdi.pressKey("Enter");
    const valdiOrigin = takeSendOrigin("Launch rocket from Valdi");
    assert.ok(valdiOrigin, "Expected send-flight origin captured from Valdi Shadow DOM editor");

    // And when clicking Web primary send button:
    const webSendBtn = findComposerSubmitElement(web.container, { excludeStop: true })!;
    await React.act(async () => {
      webSendBtn.dispatchEvent(
        new env.dom.window.MouseEvent("pointerdown", { bubbles: true, composed: true }),
      );
    });
    const webOrigin = takeSendOrigin("Launch rocket from Web");
    assert.ok(webOrigin, "Expected send-flight origin captured from Web ProseMirror editor");
  } finally {
    await web.destroy();
    await valdi.destroy();
    env.dispose();
  }
});

test("Valdi <textview> vertical scroll, out-of-flow floating popovers, and outside-click dismissal in clipped containers", async () => {
  const env = createSharedDomEnv();
  const valdi = await createParityDriver({
    env,
    initialEngine: "valdi",
    extraProps: {
      shortcutCommands: [
        { name: "review", description: "Review diff" },
        { name: "compact", description: "Compact context" },
      ],
    },
  });

  try {
    const editor = valdi.getEditorElement();
    assert.equal(
      editor.style.overflowY,
      "auto",
      "Expected Valdi <textview> inline overflowY to be auto for >6-line scrolling",
    );
    assert.equal(
      editor.style.overflowX,
      "hidden",
      "Expected Valdi <textview> inline overflowX to be hidden",
    );

    // Trigger floating slash suggestions:
    await valdi.typeText("/r");
    const shadow = valdi.getValdiShadowRoot()!;
    const suggestionsEl = shadow.querySelector<HTMLElement>("#oc-valdi-composer-suggestions");
    assert.ok(suggestionsEl, "Expected floating suggestions popover");
    const floatingStack = suggestionsEl.parentElement;
    assert.equal(
      floatingStack?.style.position,
      "absolute",
      "Expected floating popover stack to be out-of-flow (position: absolute)",
    );
    assert.equal(
      floatingStack?.parentElement?.style.height,
      "0px",
      "Expected floating anchor wrapper to have 0px layout height",
    );

    // Outside pointerdown on document.body (even outside clipped containers) dismisses suggestions:
    await React.act(async () => {
      env.dom.window.document.body.dispatchEvent(
        new env.dom.window.MouseEvent("pointerdown", { bubbles: true, composed: true }),
      );
    });
    await settleAsync(2);
    assert.equal(
      shadow.querySelector("#oc-valdi-composer-suggestions"),
      null,
      "Expected outside pointerdown to dismiss suggestions",
    );

    // Open model picker popover, then click outside -> dismisses cleanly:
    const modelTrigger = shadow.querySelector<HTMLElement>("#oc-composer-model-trigger");
    assert.ok(modelTrigger, "Expected model trigger");
    await React.act(async () => {
      modelTrigger.click();
    });
    await settleAsync(2);
    assert.ok(shadow.querySelector("#oc-valdi-model-popover"), "Expected model popover open");

    await React.act(async () => {
      env.dom.window.document.body.dispatchEvent(
        new env.dom.window.MouseEvent("pointerdown", { bubbles: true, composed: true }),
      );
    });
    await settleAsync(2);
    assert.equal(
      shadow.querySelector("#oc-valdi-model-popover"),
      null,
      "Expected outside pointerdown to close model popover",
    );
  } finally {
    await valdi.destroy();
    env.dispose();
  }
});

test("Press-and-hold dictation preserves <slot name='end-actions'> DOM identity so PointerCapture is never lost", async () => {
  const env = createSharedDomEnv();
  const valdi = await createParityDriver({
    env,
    initialEngine: "valdi",
    extraProps: {
      endActions: <button data-testid="voice-hold-btn" type="button">Hold to talk</button>,
    },
  });

  try {
    const shadow = valdi.getValdiShadowRoot()!;
    const voiceBtn = valdi.container.querySelector<HTMLButtonElement>("[data-testid='voice-hold-btn']");
    assert.ok(voiceBtn, "Expected slotted voice button in host Light DOM");
    const slotBefore = shadow.querySelector<HTMLSlotElement>("slot[name='end-actions']");
    assert.ok(slotBefore, "Expected <slot name='end-actions'> before dictation");

    let finishInteraction: (() => void) | null = null;
    await React.act(async () => {
      const transient = valdi.controller.beginTransientTextInput();
      assert.ok(transient, "Expected transient dictation input handle");
      transient.setInteraction?.({
        kind: "dictation",
        phase: "listening",
        startedAt: Date.now(),
        audioLevels: { subscribe: () => () => {} },
        finish: async () => true,
        cancel: () => transient.cancel(),
      });
      finishInteraction = () => transient.cancel();
    });
    await settleAsync(2);

    assert.ok(
      shadow.querySelector("#oc-valdi-dictation-bar"),
      "Expected dictation bar rendered while listening",
    );
    const slotDuring = shadow.querySelector<HTMLSlotElement>("slot[name='end-actions']");
    assert.equal(
      slotDuring,
      slotBefore,
      "Expected <slot name='end-actions'> to remain the exact same DOM node during dictation",
    );
    assert.equal(
      slotDuring?.isConnected,
      true,
      "Expected <slot name='end-actions'> to stay connected during dictation",
    );

    await React.act(async () => {
      finishInteraction?.();
    });
    await settleAsync(2);

    const slotAfter = shadow.querySelector<HTMLSlotElement>("slot[name='end-actions']");
    assert.equal(
      slotAfter,
      slotBefore,
      "Expected <slot name='end-actions'> identity preserved after dictation ends",
    );
  } finally {
    await valdi.destroy();
    env.dispose();
  }
});

test("presentation='message' inline 3-column bar, compactOverlay density, and SwitchableOpenCraftComposer work cleanly", async () => {
  const env = createSharedDomEnv();
  const { dom } = env;

  // 1) SwitchableOpenCraftComposer in `presentation="message"` mode (used by IM channels):
  const msgContainer = dom.window.document.createElement("div");
  dom.window.document.body.appendChild(msgContainer);
  let localId = 0;
  const services = {
    now: () => 1_700_000_000_000 + ++localId,
    createId: () => `local-id-${++localId}`,
  };
  const msgController = createComposerController({ type: "new-thread" }, services);
  const msgRoot = createRoot(msgContainer);

  await React.act(async () => {
    msgRoot.render(
      <IntlProvider locale="en-US" messages={enMessages}>
        <ComposerEngineProvider value="valdi">
          <SwitchableOpenCraftComposer
            controller={msgController}
            presentation="message"
            placeholder="Message…"
            isStreaming={false}
            onSubmit={async () => ({ status: "accepted" as const })}
            onCancel={() => {}}
          />
        </ComposerEngineProvider>
      </IntlProvider>,
    );
  });
  await settleAsync(5);

  // Wait for lazy Valdi surface
  for (let i = 0; i < 40; i += 1) {
    if (msgContainer.querySelector("[data-valdi-surface] > div")?.shadowRoot) break;
    await settleAsync(1);
  }
  const msgShadow = msgContainer.querySelector<HTMLElement>("[data-valdi-surface] > div")?.shadowRoot;
  assert.ok(msgShadow, "Expected SwitchableOpenCraftComposer to mount Valdi surface when context='valdi'");
  assert.equal(
    msgShadow.querySelector("#oc-valdi-composer-footer"),
    null,
    "Expected message presentation to omit expanded workbench footer",
  );
  assert.equal(
    msgShadow.querySelector("#oc-composer-model-trigger"),
    null,
    "Expected message presentation to omit model trigger",
  );
  assert.ok(msgShadow.querySelector("#oc-composer-add"), "Expected inline [+] button in message mode");
  assert.ok(
    msgShadow.querySelector("#oc-valdi-composer-input"),
    "Expected inline <textview> in message mode",
  );

  // 2) Desktop `thread-composer-overlay__content[data-density='compact']` collapses Valdi composer to compact preview:
  const overlayWrap = dom.window.document.createElement("div");
  overlayWrap.className = "thread-composer-overlay__content";
  overlayWrap.setAttribute("data-density", "compact");
  dom.window.document.body.appendChild(overlayWrap);
  const compactController = createComposerController({ type: "new-thread" }, services);
  const compactRoot = createRoot(overlayWrap);

  try {
    await React.act(async () => {
      compactRoot.render(
        <IntlProvider locale="en-US" messages={enMessages}>
          <ValdiOpenCraftComposer
            controller={compactController}
            placeholder="Ask about this page…"
            isStreaming={false}
            onSubmit={async () => ({ status: "accepted" as const })}
            onCancel={() => {}}
          />
        </IntlProvider>,
      );
    });
    for (let i = 0; i < 40; i += 1) {
      if (overlayWrap.querySelector("[data-valdi-surface] > div")?.shadowRoot) break;
      await settleAsync(1);
    }
    await settleAsync(2);
    const compactShadow = overlayWrap.querySelector<HTMLElement>("[data-valdi-surface] > div")!.shadowRoot!;
    assert.ok(
      compactShadow.querySelector("#oc-composer-compact-preview"),
      "Expected compact preview pill when data-density='compact' on desktop",
    );

    await React.act(async () => {
      overlayWrap.setAttribute("data-density", "expanded");
    });
    await settleAsync(2);
    assert.equal(
      compactShadow.querySelector("#oc-composer-compact-preview"),
      null,
      "Expected compact preview hidden once data-density='expanded'",
    );
    assert.ok(
      compactShadow.querySelector("#oc-valdi-composer-footer"),
      "Expected expanded footer once data-density='expanded'",
    );
  } finally {
    await React.act(async () => {
      msgRoot.unmount();
      compactRoot.unmount();
    });
    msgContainer.remove();
    overlayWrap.remove();
    msgController.dispose();
    compactController.dispose();
    env.dispose();
  }
});

test("Desktop Enter inside code-block or list inserts newline / splits item instead of submitting, while Cmd+Enter submits", async () => {
  const env = createSharedDomEnv();
  const valdi = await createParityDriver({ env, initialEngine: "valdi" });

  try {
    await React.act(async () => {
      valdi.controller.dispatch({
        type: "set-document",
        document: {
          version: 1,
          blocks: [
            { type: "code-block", language: "ts", text: "const a = 1;" },
            {
              type: "list",
              ordered: false,
              items: [
                {
                  id: "item-1",
                  children: [{ type: "paragraph", children: [{ type: "text", text: "FirstSecond" }] }],
                },
              ],
            },
          ],
        },
      });
    });
    await settleAsync(3);

    const editor = valdi.getEditorElement();
    const initialText = editor.textContent ?? "";
    const listCaret = initialText.indexOf("FirstSecond") + "First".length;

    // Place selection inside list item and press plain Enter -> splits list item, does NOT submit!
    await React.act(async () => {
      editor.focus();
      editor.setSelectionRange?.(listCaret, listCaret);
      env.dom.window.document.dispatchEvent(new env.dom.window.Event("selectionchange"));
    });
    await settleAsync(2);

    await valdi.pressKey("Enter");
    assert.equal(valdi.submitted.length, 0, "Expected plain Enter inside list not to submit");
    const docAfterEnter = valdi.readState().document;
    const listNode = docAfterEnter.blocks[1];
    assert.equal(listNode?.type, "list", "Expected block[1] to remain a list");
    if (listNode?.type === "list") {
      assert.equal(listNode.items.length, 2, "Expected Enter inside list item to split into 2 items");
    }

    // Pressing Cmd+Enter submits immediately even when caret is inside a list or code-block!
    await valdi.pressKey("Enter", { metaKey: true });
    assert.equal(valdi.submitted.length, 1, "Expected Cmd+Enter inside multiline block to submit");
  } finally {
    await valdi.destroy();
    env.dispose();
  }
});

test("Valdi composer UX polish: trailing pill plain-text sentinel node and compact popover search auto-focus & Escape/outside dismiss", async () => {
  const env = createSharedDomEnv();
  const valdi = await createParityDriver({ env, initialEngine: "valdi" });

  try {
    // 1. Insert @mention at end without trailing space -> <textview> appends trailing empty Text("") outside styled pill <span>
    await React.act(async () => {
      valdi.controller.dispatch({
        type: "set-document",
        document: {
          version: 1,
          blocks: [
            {
              type: "paragraph",
              children: [
                { type: "text", text: "Inspect " },
                {
                  type: "mention",
                  id: "file-app",
                  label: "src/app.ts",
                  mentionKind: "generic",
                  uri: "file:///workspace/src/app.ts",
                },
              ],
            },
          ],
        },
      });
    });
    await settleAsync(4);

    const editor = valdi.getEditorElement();
    const attrContainer = editor.firstElementChild;
    assert.ok(attrContainer, "Expected AttributedText container inside <textview>");
    const lastNode = attrContainer.lastChild;
    assert.ok(
      lastNode !== null && lastNode.nodeType === 3 && lastNode.textContent === "",
      "Expected trailing empty Text('') sentinel after styled pill <span> so typing does not bleed pill background",
    );

    // 2. Clicking model trigger opens compact popover, auto-focuses #oc-model-search on desktop, and Escape closes & returns focus
    const host = valdi.container.querySelector<HTMLElement>("[data-valdi-surface] > div");
    const sr = host?.shadowRoot;
    assert.ok(sr, "Expected Valdi composer ShadowRoot");

    // New thread before first model selection opens 'models' layer when no effort layer is armed and selected is null,
    // or switch to models layer if effort layer opened first
    const modelTrigger = sr.getElementById("oc-composer-model-trigger") as HTMLElement | null;
    assert.ok(modelTrigger, "Expected #oc-composer-model-trigger");
    await React.act(async () => {
      modelTrigger.click();
    });
    await settleAsync(4);

    const popover = sr.getElementById("oc-valdi-model-popover");
    assert.ok(popover, "Expected #oc-valdi-model-popover to open");
    const changeModelBtn = sr.getElementById("oc-effort-change-model") as HTMLElement | null;
    if (changeModelBtn) {
      await React.act(async () => {
        changeModelBtn.click();
      });
      await settleAsync(4);
    }

    const searchInput = sr.getElementById("oc-model-search") as HTMLInputElement | null;
    assert.ok(searchInput, "Expected #oc-model-search in compact popover");
    assert.equal(sr.activeElement, searchInput, "Expected #oc-model-search to auto-focus on desktop");

    // Pressing Escape inside #oc-model-search closes the popover
    await React.act(async () => {
      searchInput.dispatchEvent(
        new env.dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
      );
    });
    await settleAsync(3);
    assert.equal(
      sr.getElementById("oc-valdi-model-popover"),
      null,
      "Pressing Escape inside #oc-model-search should close #oc-valdi-model-popover",
    );
  } finally {
    await valdi.destroy();
    env.dispose();
  }
});

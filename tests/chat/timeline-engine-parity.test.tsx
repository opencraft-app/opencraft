import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";
import React, { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IntlProvider, createIntl, createIntlCache } from "react-intl";
import { JSDOM } from "jsdom";
import enMessages from "../../apps/workbench-web/src/i18n/locales/en-US.json";
import {
  createConversationKey,
  createDefaultToolActivityPresenterRegistry,
  createTimelineTurnPresentationPlan,
  createTimelineTurnGrouper,
  type AgentActivityRenderUnit,
  type ApprovalTimelineBlock,
  type CommandExecutionTimelineBlock,
  type ItemId,
  type QuestionTimelineBlock,
  type TimelineFrame,
  type TimelineSnapshot,
  type TurnDiffTimelineBlock,
  type TurnId,
} from "@opencraft/chat-core";
import {
  compileMarkdownToValdiBlocks,
  projectAgentActivityUnitToValdi,
  projectUserMessageBlockToValdi,
  renderValdiBlocksToHtml,
  tokenizeAnsiForValdi,
  tokenizeCodeForValdi,
} from "@opencraft/chat-core/valdi-timeline-projection";
import { ChatDocumentStreamingSession } from "@opencraft/chat-document";
import { createWebConversationViewportOwner, hasTimelineInteraction } from "@opencraft/timeline-host-web";
import {
  ChatMessageSurface,
  ChatSettingsSurface,
  ImChannelHeaderSurface,
  ImChatSwitcherModalSurface,
  ImDockStatusSurface,
  ImForwardModalSurface,
  MobileNativeChatSurface,
  TimelineEngineProvider,
  ValdiSurface,
  type TimelineEngineKind,
} from "@opencraft/design-system-web/valdi";
import { ScrollToBottomButton, preloadValdiScrollToBottom } from "@opencraft/chat-render-web/scroll-to-bottom-button";
import { createClientId, createComposerController } from "@opencraft/composer-core";
import { ComposerEngineProvider, SwitchableOpenCraftComposer, preloadValdiComposer } from "@opencraft/composer-editor";
import { Context } from "@deepseek-ai/cordis";
import { TimelineBlockRendererProvider, TimelineBlockRendererRegistryService } from "@opencraft/timeline-render-react";
import { InteractionDraftStore } from "../../apps/workbench-web/src/components/conversation-renderers/interaction/interaction-drafts";
import type { ConversationInteractionAction } from "../../apps/workbench-web/src/components/conversation-renderers/render-contexts";
import { resolveTimelineEngineOverride } from "../../apps/workbench-web/src/runtime/use-timeline-engine";

register(
  `data:text/javascript,${encodeURIComponent(
    'export async function load(url, context, nextLoad) { const p = new URL(url).pathname; if (/\\.(?:css|scss)$/u.test(p)) return { format: "module", source: "export default {};", shortCircuit: true }; if (/\\.(?:svg|png|jpg|jpeg|webp)$/u.test(p)) return { format: "module", source: "export default \\"\\";", shortCircuit: true }; return nextLoad(url, context); }',
  )}`,
);
const bootDom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost:5173/" });
Object.defineProperty(globalThis, "window", { value: bootDom.window, configurable: true, writable: true });
Object.defineProperty(globalThis, "document", { value: bootDom.window.document, configurable: true, writable: true });
Object.assign(globalThis, { React });

const { Conversation, preloadValdiTimelineSlots } =
  await import("../../apps/workbench-web/src/components/conversation");
const { VirtualizedConversationTurns } =
  await import("../../apps/workbench-web/src/components/conversation/virtualized-conversation-turns");
const { BuiltinTimelineRendererPlugin } =
  await import("../../apps/workbench-web/src/components/conversation-renderers/builtin-timeline-renderer-plugin");
const { ConversationPendingInteractionPanel, preloadValdiInteractionCards } =
  await import("../../apps/workbench-web/src/components/conversation-renderers/interaction/interaction-renderers");
await Promise.all([
  preloadValdiTimelineSlots(),
  preloadValdiInteractionCards(),
  preloadValdiScrollToBottom(),
  preloadValdiComposer(),
]);
const { readConversationSelection } =
  await import("../../apps/workbench-web/src/components/conversation/selection-menu");
const { findConversationItemElement } =
  await import("../../apps/workbench-web/src/components/conversation/search-target");
const { projectTimelineForMobileNativeChat } = await import("../../apps/workbench-web/src/runtime/native-chat-bridge");

const testCordis = new Context();
await testCordis.plugin(TimelineBlockRendererRegistryService);
await testCordis.plugin(BuiltinTimelineRendererPlugin);
const testTimelineRegistry = testCordis.timelineBlockRenderers;

function installDomEnvironment(): { dom: JSDOM; cleanup: () => void } {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost:5173/",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const saved: Record<string, PropertyDescriptor | undefined> = {};
  const globalsToPatch = [
    "window",
    "document",
    "Document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "ShadowRoot",
    "DOMRect",
    "Range",
    "Image",
    "MutationObserver",
    "CustomEvent",
    "Event",
    "KeyboardEvent",
    "MouseEvent",
    "AbortController",
    "AbortSignal",
    "CSS",
    "IS_REACT_ACT_ENVIRONMENT",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ];
  for (const key of globalsToPatch) {
    saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  }

  Object.defineProperty(globalThis, "window", { value: window, configurable: true, writable: true });
  Object.defineProperty(globalThis, "document", { value: window.document, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Document", { value: window.Document, configurable: true, writable: true });
  Object.defineProperty(globalThis, "navigator", {
    value: Object.assign(window.navigator, {
      clipboard: {
        writeText: async (text: string) => {
          (window as unknown as { __copiedText?: string }).__copiedText = text;
        },
      },
    }),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "HTMLElement", { value: window.HTMLElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Element", { value: window.Element, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Node", { value: window.Node, configurable: true, writable: true });
  Object.defineProperty(globalThis, "ShadowRoot", { value: window.ShadowRoot, configurable: true, writable: true });
  const MockDOMRect =
    (window as unknown as { DOMRect?: typeof DOMRect }).DOMRect ??
    class DOMRectPolyfill {
      x: number;
      y: number;
      width: number;
      height: number;
      top: number;
      right: number;
      bottom: number;
      left: number;
      constructor(x = 0, y = 0, width = 0, height = 0) {
        this.x = x;
        this.y = y;
        this.width = width;
        this.height = height;
        this.top = y;
        this.left = x;
        this.right = x + width;
        this.bottom = y + height;
      }
      toJSON() {
        return this;
      }
    };
  (window as unknown as Record<string, unknown>).DOMRect = MockDOMRect;
  Object.defineProperty(globalThis, "DOMRect", { value: MockDOMRect, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Range", { value: window.Range, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Image", { value: window.Image, configurable: true, writable: true });
  Object.defineProperty(globalThis, "MutationObserver", {
    value: window.MutationObserver,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "CustomEvent", { value: window.CustomEvent, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Event", { value: window.Event, configurable: true, writable: true });
  Object.defineProperty(globalThis, "KeyboardEvent", {
    value: window.KeyboardEvent,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "MouseEvent", { value: window.MouseEvent, configurable: true, writable: true });
  Object.defineProperty(globalThis, "AbortController", {
    value: window.AbortController,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "AbortSignal", {
    value: window.AbortSignal,
    configurable: true,
    writable: true,
  });
  const cssMock = { supports: () => false, escape: (s: string) => s };
  (window as unknown as Record<string, unknown>).CSS = cssMock;
  Object.defineProperty(globalThis, "CSS", { value: cssMock, configurable: true, writable: true });
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true, writable: true });

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  class MockIntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  (window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  (window as unknown as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;
  Object.defineProperty(globalThis, "ResizeObserver", {
    value: MockResizeObserver,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "IntersectionObserver", {
    value: MockIntersectionObserver,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    value: window.getComputedStyle.bind(window),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "requestAnimationFrame", {
    value: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "cancelAnimationFrame", {
    value: (id: number) => clearTimeout(id),
    configurable: true,
    writable: true,
  });
  if (!window.HTMLElement.prototype.scrollTo) {
    window.HTMLElement.prototype.scrollTo = function () {};
  }
  if (!window.HTMLElement.prototype.scrollIntoView) {
    window.HTMLElement.prototype.scrollIntoView = function () {};
  }

  return {
    dom,
    cleanup: () => {
      dom.window.close();
      for (const key of globalsToPatch) {
        const desc = saved[key];
        if (desc) {
          Object.defineProperty(globalThis, key, desc);
        } else {
          delete (globalThis as Record<string, unknown>)[key];
        }
      }
    },
  };
}

async function flushRender(ticks = 4): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await React.act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 8));
    });
  }
}

async function renderAct(root: Root, node: React.ReactNode): Promise<void> {
  await React.act(async () => {
    root.render(node);
  });
  await flushRender(2);
}

async function clickAct(el: HTMLElement): Promise<void> {
  await React.act(async () => {
    el.click();
  });
  await flushRender(2);
}

function collectDeepText(node: Node): string {
  let out = "";
  if (node.nodeType === 3) {
    return node.textContent ?? "";
  }
  if (node instanceof Element) {
    if (node.tagName === "STYLE" || node.tagName === "SCRIPT") return "";
    if (node.shadowRoot) {
      out += collectDeepText(node.shadowRoot);
    }
    if (node.tagName === "SLOT") {
      const assigned = (node as HTMLSlotElement).assignedNodes({ flatten: true });
      for (const a of assigned) out += collectDeepText(a);
      return out;
    }
  }
  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes.item(i);
    if (child && !(node instanceof Element && node.shadowRoot && child.parentNode === node)) {
      out += collectDeepText(child);
    }
  }
  return out;
}

function queryShadowSelector(root: ParentNode, selector: string): HTMLElement | null {
  const direct = root.querySelector<HTMLElement>(selector);
  if (direct) return direct;
  const hosts = root.querySelectorAll<HTMLElement>("*");
  for (const el of Array.from(hosts)) {
    if (el.shadowRoot) {
      const found = queryShadowSelector(el.shadowRoot, selector);
      if (found) return found;
    }
  }
  return null;
}

function queryShadowById(root: ParentNode, id: string): HTMLElement | null {
  const safeId = id.replace(/"/g, '\\"');
  return queryShadowSelector(root, `[id="${safeId}"]`);
}

function buildSampleTimeline(
  options: {
    readonly streaming?: boolean;
    readonly includeError?: boolean;
    readonly includeAsyncQuestion?: boolean;
  } = {},
): TimelineSnapshot {
  const streaming = Boolean(options.streaming);
  const turnId = "turn-1" as TurnId;
  const frames: TimelineFrame[] = [
    {
      type: "user",
      id: "frame-user-1",
      turnId,
      status: "complete",
      durationMs: null,
      hookStats: null,
      anchors: [{ type: "turn", id: "turn-1" }],
      blocks: [
        {
          type: "user-message",
          id: "msg-user-1",
          sourceItemIds: ["item-user-1" as ItemId],
          message: "Inspect @src/app.tsx and summarize the render path.",
          content: [
            {
              type: "text",
              text: "Inspect @src/app.tsx and summarize the render path.",
              textElements: [],
            },
            {
              type: "mention",
              name: "src/app.tsx",
              path: "src/app.tsx",
            },
          ],
          attachments: [
            {
              type: "file",
              id: "att-file-1",
              name: "architecture.md",
              target: "docs/architecture.md",
              mimeType: "text/markdown",
              startLine: 10,
              endLine: 24,
            },
          ],
          messageKind: "user",
          clientId: "client-1",
          steeringStatus: null,
          sentAtMs: 1700000000000,
          deliveryStatus: "sent",
          referencesPriorConversation: false,
          reviewMode: false,
          pullRequestFixMode: false,
          autoResolveSync: false,
          goal: false,
          hookFeedback: false,
          commentCount: 0,
          hasExternalAttachments: false,
        },
      ],
    },
    {
      type: "assistant",
      id: "frame-asst-1",
      turnId,
      status: streaming ? "streaming" : options.includeError ? "failed" : "complete",
      durationMs: 4200,
      workStatus: {
        id: "work-1",
        status: streaming ? "working" : "worked",
        startedAtMs: 1700000000000,
        completedAtMs: streaming ? null : 1700000004200,
      },
      changeSummary: {
        type: "turn-diff",
        id: "diff-1",
        sourceItemIds: [],
        unifiedDiff: "@@ -1,2 +1,3 @@\n const a = 1;\n+const b = 2;\n",
        files: [{ path: "src/app.tsx", additions: 1, deletions: 0 }],
        additions: 1,
        deletions: 0,
        status: "complete",
      },
      hookStats: null,
      anchors: [{ type: "turn", id: "turn-1" }],
      blocks: [
        {
          type: "command-execution",
          id: "cmd-1",
          sourceItemIds: ["item-cmd-1" as ItemId],
          callId: "call-cmd-1",
          command: "rg -n Conversation src/app.tsx",
          cwd: "/workspace",
          processId: null,
          startedAtMs: 1700000000100,
          turnInProgress: streaming,
          output: "185:import { Conversation } from './components/conversation';",
          exitCode: 0,
          durationMs: 180,
          actions: [
            {
              type: "search",
              command: "rg -n Conversation src/app.tsx",
              query: "Conversation",
              path: "src/app.tsx",
            },
          ],
          automaticApprovalReviews: [],
          status: "complete",
        },
        {
          type: "patch",
          id: "patch-1",
          sourceItemIds: ["item-patch-1" as ItemId],
          title: "Edited src/app.tsx",
          changes: [
            {
              path: "src/app.tsx",
              kind: "modify",
              additions: 1,
              deletions: 0,
              unifiedDiff: "@@ -1,2 +1,3 @@\n const a = 1;\n+const b = 2;\n",
              movePath: null,
            },
          ],
          automaticApprovalReviews: [],
          status: "complete",
        },
        {
          type: "todo",
          id: "todo-1",
          sourceItemIds: ["item-todo-1" as ItemId],
          explanation: "Verification checklist",
          entries: [
            { id: "t1", text: "Inspect render pipeline", status: "complete" },
            { id: "t2", text: "Verify dual-engine toggle", status: streaming ? "in-progress" : "complete" },
          ],
        },
        {
          type: "text",
          id: "txt-1",
          sourceItemIds: ["item-txt-1" as ItemId],
          text: options.includeAsyncQuestion
            ? "Choose target environment"
            : "## Render Summary\n\nUpdated `src/app.tsx` with **atomic** timeline slots.\n\n```ts\nexport const engine = 'valdi';\n```\n\n| Layer | Scope |\n| --- | --- |\n| L0 | Document |\n| L1 | Message |",
          streaming,
          completed: !streaming,
          sentAtMs: streaming ? null : 1700000004200,
          phase: "final_answer",
          asyncQuestions: options.includeAsyncQuestion
            ? [
                {
                  id: "aq-1",
                  title: "Which **target** should we verify first?",
                  options: ["Desktop Web", "Touch Mobile"],
                },
              ]
            : undefined,
        },
        ...(options.includeError
          ? [
              {
                type: "error" as const,
                id: "err-1",
                sourceItemIds: ["item-err-1" as ItemId],
                code: "acpPromptFailed",
                message: "Connection interrupted",
                recovery: "terminal" as const,
                additionalDetails: null,
              },
            ]
          : []),
      ],
    },
  ];

  return {
    key: createConversationKey("local" as never, "thread-parity-1" as never),
    revision: streaming ? 1 : 2,
    phase: "live",
    authoritative: true,
    frames,
    anchorFrameIds: new Map([["turn:turn-1", "frame-asst-1"]]),
  };
}

test("L0 Valdi AST projection compiles Markdown, code/diff tokens, embeds, and verified IM mentions", () => {
  const session = new ChatDocumentStreamingSession("doc-test-session");
  const markdown = [
    "# Heading One",
    "",
    "Paragraph with **bold**, *italic*, ~~strike~~, `inlineCode`, [Docs](https://example.com), and @src/index.ts.",
    "",
    "```ts",
    "export function greet(name: string): number { return 42; }",
    "```",
    "",
    "- [x] Done task",
    "- [ ] Pending task",
    "",
    "| Col A | Col B |",
    "| --- | --- |",
    "| 1 | 2 |",
    "",
    "```mermaid",
    "graph TD; A-->B;",
    "```",
  ].join("\n");

  const blocks = compileMarkdownToValdiBlocks(markdown, {
    session,
    slotPrefix: "doc-test",
  });

  assert.equal(blocks[0]?.kind, "heading", "Expected first block to be heading");
  assert.equal(blocks[1]?.kind, "paragraph", "Expected second block to be paragraph");
  if (blocks[1]?.kind === "paragraph") {
    assert.ok(
      blocks[1].spans.some((s) => s.bold && s.text === "bold"),
      "Expected bold span",
    );
    assert.ok(
      blocks[1].spans.some((s) => s.italic && s.text === "italic"),
      "Expected italic span",
    );
    assert.ok(
      blocks[1].spans.some((s) => s.strikethrough && s.text === "strike"),
      "Expected strike span",
    );
    assert.ok(
      blocks[1].spans.some((s) => s.code && s.text === "inlineCode"),
      "Expected inline code span",
    );
    assert.ok(
      blocks[1].spans.some((s) => s.linkHref === "https://example.com" && s.text === "Docs"),
      "Expected link span",
    );
  }

  const codeFence = blocks.find((b) => b.kind === "code-fence");
  assert.ok(codeFence && codeFence.kind === "code-fence", "Expected code-fence block");
  assert.ok(
    codeFence.tokens.some((t) => t.role === "keyword" && t.text === "export"),
    "Expected keyword token in TypeScript fence",
  );
  assert.ok(
    codeFence.tokens.some((t) => t.role === "number" && t.text === "42"),
    "Expected number token in TypeScript fence",
  );

  const listBlock = blocks.find((b) => b.kind === "list");
  assert.ok(listBlock && listBlock.kind === "list", "Expected task list block");
  assert.equal(listBlock.items[0]?.checked, true, "Expected checked task item");
  assert.equal(listBlock.items[1]?.checked, false, "Expected unchecked task item");

  const tableBlock = blocks.find((b) => b.kind === "table");
  assert.ok(tableBlock && tableBlock.kind === "table", "Expected table block");
  assert.equal(tableBlock.header.length, 2, "Expected 2 table header columns");

  const mermaidEmbed = blocks.find((b) => b.kind === "embed");
  assert.ok(mermaidEmbed && mermaidEmbed.kind === "embed", "Expected mermaid embed descriptor");
  assert.equal(mermaidEmbed.embedKind, "mermaid", "Expected embedKind=mermaid");

  const diffTokens = tokenizeCodeForValdi("@@ -1,1 +1,2 @@\n-old\n+new", "diff");
  assert.ok(
    diffTokens.some((t) => t.role === "diff-meta"),
    "Expected diff-meta token",
  );
  assert.ok(
    diffTokens.some((t) => t.role === "diff-del"),
    "Expected diff-del token",
  );
  assert.ok(
    diffTokens.some((t) => t.role === "diff-add"),
    "Expected diff-add token",
  );

  // IM @mention identity invariant: only exact literalSpans get mentionActorId
  const imSource = "Hello @Alice and unverified @Alice";
  const imBlocks = compileMarkdownToValdiBlocks(imSource, {
    dialect: "user-message",
    literalSpans: [{ start: 6, end: 12 }],
    mentionDecorations: [{ start: 6, end: 12, actorId: "actor-alice", isSelf: true }],
  });
  assert.equal(imBlocks[0]?.kind, "paragraph", "Expected IM paragraph");
  if (imBlocks[0]?.kind === "paragraph") {
    const mentionSpans = imBlocks[0].spans.filter((s) => s.mentionActorId === "actor-alice");
    assert.equal(mentionSpans.length, 1, "Only verified literalSpan should become an actor mention");
    assert.equal(mentionSpans[0]?.mentionSelf, true, "Expected mentionSelf=true");
  }
});

test("Differential Conversation parity: Web and Valdi preserve anchors, streaming action gating, activity collapse state, code copy, and retry", async () => {
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    const openedResources: string[] = [];
    let retriedTurnId: string | null = null;
    let forkedTurnId: string | null = null;

    function Harness({
      engine,
      timeline,
    }: {
      readonly engine: TimelineEngineKind;
      readonly timeline: TimelineSnapshot;
    }) {
      return (
        <IntlProvider locale="en-US" messages={enMessages}>
          <TimelineBlockRendererProvider registry={testTimelineRegistry}>
            <TimelineEngineProvider value={engine}>
              <Conversation
                scrollPolicy="natural"
                timeline={timeline}
                continuableTurnId={"turn-1" as TurnId}
                onContinueTurn={(id) => {
                  retriedTurnId = id;
                }}
                documentContext={{
                  conversationId: "conv-1",
                  cwd: "/workspace",
                  hostId: "local" as never,
                  theme: "light",
                  onOpenResource: (target) => {
                    openedResources.push(target);
                  },
                  onForkTurn: async (id) => {
                    forkedTurnId = id;
                  },
                }}
              />
            </TimelineEngineProvider>
          </TimelineBlockRendererProvider>
        </IntlProvider>
      );
    }

    // 1. Streaming state in both engines must NOT reveal completed message actions
    for (const engine of ["web", "valdi"] as const) {
      await renderAct(root, <Harness engine={engine} timeline={buildSampleTimeline({ streaming: true })} />);
      const layout = container.querySelector(".thread-scroll-layout");
      assert.equal(layout?.getAttribute("data-timeline-engine"), engine, `Expected data-timeline-engine=${engine}`);
      const userAnchor = container.querySelector("[data-local-conversation-user-anchor]");
      assert.ok(userAnchor !== null, `[${engine}] User navigation anchor must remain in light DOM`);
      const actionsBar = container.querySelector(".thread-message-actions");
      if (actionsBar) {
        assert.equal(
          actionsBar.getAttribute("aria-hidden"),
          "true",
          `[${engine}] Settled assistant actions must stay hidden while streaming`,
        );
      }
      const deepText = collectDeepText(container);
      assert.ok(deepText.includes("Render Summary"), `[${engine}] Expected assistant heading in rendered output`);
      assert.ok(
        deepText.includes("summarize the render path.") && deepText.includes("src/app.tsx"),
        `[${engine}] Expected user message text and file reference in rendered output`,
      );
    }

    // 2. Settled state + live engine switching preserves AgentActivity collapse state
    const settledTimeline = buildSampleTimeline({ streaming: false, includeError: true });
    await renderAct(root, <Harness engine="valdi" timeline={settledTimeline} />);

    const valdiDeepText = collectDeepText(container);
    assert.ok(valdiDeepText.includes("Worked for 4s"), "Valdi should render outer Worked for 4s summary");
    assert.ok(valdiDeepText.includes("Edited app.tsx"), "Valdi should render turn-diff Edited <basename> summary card");

    // Expand outer "Worked for 4s" disclosure in Valdi
    const outerToggle = queryShadowSelector(container, '[id^="oc-activity-outer-"]');
    assert.ok(outerToggle !== null, "Expected Valdi outer activity toggle button");
    assert.equal(outerToggle.getAttribute("aria-expanded"), "false", "Closed activity starts collapsed");
    await clickAct(outerToggle);
    assert.equal(outerToggle.getAttribute("aria-expanded"), "true", "Clicking outer toggle expands activity in Valdi");

    // Switch live from Valdi -> Web on the same mounted Conversation: expanded state must persist!
    await renderAct(root, <Harness engine="web" timeline={settledTimeline} />);
    const webExpandedButton = container.querySelector<HTMLButtonElement>(
      ".thread-activity-group > button[aria-expanded], .thread-agent-activity button[aria-expanded]",
    );
    if (webExpandedButton) {
      assert.equal(
        webExpandedButton.getAttribute("aria-expanded"),
        "true",
        "Switching Valdi -> Web must preserve expanded activity state",
      );
    }

    // Switch back Web -> Valdi: still expanded, test code-block copy + file click + error retry
    await renderAct(root, <Harness engine="valdi" timeline={settledTimeline} />);
    const outerToggleAfter = queryShadowSelector(container, '[id^="oc-activity-outer-"]');
    assert.equal(
      outerToggleAfter?.getAttribute("aria-expanded"),
      "true",
      "Switching Web -> Valdi must preserve expanded activity state",
    );

    // Click code copy inside Valdi ChatCodeBlockView
    const copyCodeBtn = queryShadowSelector(container, '[id^="oc-copy-code-"]');
    assert.ok(copyCodeBtn !== null, "Expected Valdi code-fence copy button");
    await clickAct(copyCodeBtn);
    assert.equal(
      (dom.window as unknown as { __copiedText?: string }).__copiedText,
      "export const engine = 'valdi';",
      "Valdi code fence copy button should copy exact code payload",
    );

    // Click attachment chip in Valdi user message
    const fileAttBtn = queryShadowById(container, "oc-chat-att-att-file-1");
    assert.ok(fileAttBtn !== null, "Expected Valdi user file attachment chip");
    await clickAct(fileAttBtn);
    assert.ok(
      openedResources.some((r) => r.includes("docs/architecture.md")),
      "Clicking Valdi attachment chip should open resolved resource",
    );

    // Click error Continue retry button in Valdi ChatResourceSurface
    const retryBtn = queryShadowById(container, "oc-error-retry-err-1");
    assert.ok(retryBtn !== null, "Expected Valdi error retry button");
    await clickAct(retryBtn);
    assert.equal(retriedTurnId, "turn-1", "Valdi error retry button should invoke onContinueTurn");

    // Settled Valdi Fork button in frame actions
    const actionsLane = container.querySelector<HTMLElement>(".thread-message-actions");
    assert.ok(actionsLane !== null, "Expected .thread-message-actions container");
    const forkBtn = queryShadowSelector(actionsLane, '[id^="oc-turn-fork-"]');
    assert.ok(forkBtn !== null, "Expected settled Valdi assistant actions bar");
    await clickAct(forkBtn);
    assert.equal(forkedTurnId, "turn-1", "Valdi turn fork button should invoke onForkTurn");
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

test("Differential Interaction parity: Approval, Question draft persistence across Web<->Valdi, and AsyncQuestion", async () => {
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    const approvalBlock: ApprovalTimelineBlock = {
      type: "approval",
      id: "appr-1",
      sourceItemIds: ["item-appr-1" as ItemId],
      requestId: "req-appr-1",
      targetItemId: null,
      method: "item/commandExecution/requestApproval",
      approvalKind: "command",
      title: "Run production migration check?",
      detail: null,
      reason: "Needs read-only DB check",
      command: "npm run db:check",
      cwd: "/workspace",
      grantRoot: null,
      permissions: null,
      networkApprovalContext: null,
      proposedExecpolicyAmendment: [],
      proposedNetworkPolicyAmendments: [],
      additionalPermissions: null,
      availableDecisions: ["accept", "decline"],
      approvalScopes: ["once", "always", "deny"],
      state: "pending",
    };

    const recordedActions: Array<{
      engine: TimelineEngineKind;
      requestId: string;
      action: ConversationInteractionAction;
    }> = [];

    for (const engine of ["web", "valdi"] as const) {
      await renderAct(
        root,
        <IntlProvider locale="en-US" messages={enMessages}>
          <TimelineEngineProvider value={engine}>
            <ConversationPendingInteractionPanel
              block={approvalBlock}
              requestTurnId="turn-1"
              onRespondInteraction={async (requestId, action) => {
                recordedActions.push({ engine, requestId, action });
              }}
            />
          </TimelineEngineProvider>
        </IntlProvider>,
      );

      if (engine === "web") {
        const allowBtn = container.querySelector<HTMLButtonElement>(
          ".thread-approval-request__approve-group button.is-primary",
        );
        assert.ok(allowBtn !== null, "[web] Expected primary approve button");
        await clickAct(allowBtn);
      } else {
        const valdiAllowBtn = queryShadowById(container, "oc-approval-once-appr-1");
        assert.ok(valdiAllowBtn !== null, "[valdi] Expected primary approve button");
        await clickAct(valdiAllowBtn);
      }
    }

    assert.equal(recordedActions.length, 2, "Both engines should submit approval decision");
    assert.deepEqual(
      recordedActions[0]?.action,
      recordedActions[1]?.action,
      "Web and Valdi approval primary action payloads must match identically",
    );

    // Question draft persistence across Web -> Valdi live switch!
    const draftStore = new InteractionDraftStore();
    const questionBlock: QuestionTimelineBlock = {
      type: "question",
      id: "q-block-1",
      sourceItemIds: ["item-q-1" as ItemId],
      requestId: "req-q-1",
      targetItemId: null,
      method: "item/tool/requestUserInput",
      state: "pending",
      questions: [
        {
          id: "q1",
          header: "Scope",
          prompt: "Select target platforms",
          multiSelect: true,
          isOther: true,
          isSecret: false,
          options: [
            { id: "opt-ios", label: "iOS", description: "UIKit / Valdi" },
            { id: "opt-web", label: "Web", description: "Shadow DOM / Valdi" },
          ],
        },
      ],
    };

    let questionSubmitted: ConversationInteractionAction | null = null;
    const renderQuestion = (engine: TimelineEngineKind) => (
      <IntlProvider locale="en-US" messages={enMessages}>
        <TimelineEngineProvider value={engine}>
          <ConversationPendingInteractionPanel
            block={questionBlock}
            draftStore={draftStore}
            draftScope="thread-1"
            requestTurnId="turn-1"
            onRespondInteraction={async (_id, action) => {
              questionSubmitted = action;
            }}
          />
        </TimelineEngineProvider>
      </IntlProvider>
    );

    // Select "iOS" in Web mode
    await renderAct(root, renderQuestion("web"));
    const webIosOption = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.includes("iOS"),
    );
    assert.ok(webIosOption !== undefined, "Expected iOS option in Web QuestionBlock");
    await clickAct(webIosOption);

    // Switch live to Valdi mode, select "Web" as well, and click Submit!
    await renderAct(root, renderQuestion("valdi"));
    const valdiWebOption = queryShadowById(container, "oc-question-opt-opt-web");
    assert.ok(valdiWebOption !== null, "Expected Web option in Valdi QuestionCard");
    await clickAct(valdiWebOption);

    const valdiSubmitBtn = queryShadowById(container, "oc-question-submit-q-block-1");
    assert.ok(valdiSubmitBtn !== null, "Expected Submit button in Valdi QuestionCard");
    await clickAct(valdiSubmitBtn);

    assert.deepEqual(
      questionSubmitted,
      {
        type: "answer-questions",
        answers: { q1: ["iOS", "Web"] },
      },
      "Multi-select draft started in Web and completed in Valdi must submit combined answers",
    );

    // Inline AsyncQuestion inside Conversation Valdi mode
    let asyncAnswered: { id: string; answer: string } | null = null;
    const asyncTimeline = buildSampleTimeline({ streaming: false, includeAsyncQuestion: true });
    await renderAct(
      root,
      <IntlProvider locale="en-US" messages={enMessages}>
        <TimelineBlockRendererProvider registry={testTimelineRegistry}>
          <TimelineEngineProvider value="valdi">
            <Conversation
              scrollPolicy="natural"
              timeline={asyncTimeline}
              onAnswerAsyncQuestion={async (q, answer) => {
                asyncAnswered = { id: q.id, answer };
              }}
            />
          </TimelineEngineProvider>
        </TimelineBlockRendererProvider>
      </IntlProvider>,
    );
    const aqOpt = queryShadowById(container, "oc-async-opt-aq-1-1");
    assert.ok(aqOpt !== null, "Expected AsyncQuestion option 1 in Valdi timeline");
    await clickAct(aqOpt);
    const aqSend = queryShadowById(container, "oc-async-submit-aq-1");
    assert.ok(aqSend !== null, "Expected AsyncQuestion Send button in Valdi timeline");
    await clickAct(aqSend);
    assert.deepEqual(
      asyncAnswered,
      { id: "aq-1", answer: "Touch Mobile" },
      "Valdi AsyncQuestion card should submit selected option text",
    );
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

test("Reusable L1 ChatMessageSurface powers ordinary IM bubbles (reply quote, @mention, forwarded record) and ChatSettings toggle", async () => {
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    assert.equal(resolveTimelineEngineOverride("?timeline=valdi"), "valdi", "URL override ?timeline=valdi");
    assert.equal(resolveTimelineEngineOverride("?timeline=web"), "web", "URL override ?timeline=web");
    assert.equal(resolveTimelineEngineOverride("?timeline=other"), null, "Invalid URL override returns null");

    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    let openedRecordId: string | null = null;
    let tappedMentionId: string | null = null;
    let selectedEngine: TimelineEngineKind = "web";

    const imBlocks = compileMarkdownToValdiBlocks("Hey @Skip check `v2.0`!", {
      dialect: "user-message",
      literalSpans: [{ start: 4, end: 9 }],
      mentionDecorations: [{ start: 4, end: 9, actorId: "user-skip", isSelf: true }],
    });

    function ImAndSettingsHarness() {
      const [engine, setEngine] = useState<TimelineEngineKind>("web");
      return (
        <div>
          <ValdiSurface
            component={ChatMessageSurface}
            viewModel={{
              id: "im-msg-42",
              appearance: "im-incoming",
              senderName: " Mia ",
              senderInitial: "M",
              senderBadge: "Mentioned you",
              replyQuote: { author: "Skip", preview: "Are we shipping atomic Chat UI?" },
              forwardedRecord: {
                id: "rec-99",
                title: "Design Sync",
                summaryLines: ["Alice: L0 atoms ready", "Bob: L1 surfaces shared"],
                countLabel: "Chat history",
              },
              blocks: imBlocks,
              timestampText: "21:15",
              onPressMention: (actorId) => {
                tappedMentionId = actorId;
              },
              onOpenForwardedRecord: (id) => {
                openedRecordId = id;
              },
            }}
          />
          <ValdiSurface
            component={ChatSettingsSurface}
            viewModel={{
              badgeLabel: "Settings",
              title: "Chat",
              subtitle: "Preferences",
              behaviorGroupTitle: "Behavior",
              followUpTitle: "Immediate follow-up",
              followUpDescription: "Desc",
              immediateFollowUp: false,
              rightPanelTitle: "Right panel",
              rightPanelDescription: "Desc",
              openPagesInRightPanel: true,
              composerEngineTitle: "Composer engine",
              composerEngineDescription: "Desc",
              composerEngineWebLabel: "Web",
              composerEngineValdiLabel: "Valdi",
              composerEngine: "valdi",
              timelineEngineTitle: "Message timeline engine",
              timelineEngineDescription: "Switch between Web and Valdi timeline",
              timelineEngineWebLabel: "Web (DOM)",
              timelineEngineValdiLabel: "Valdi (Native)",
              timelineEngine: engine,
              notificationsGroupTitle: "Notifications",
              notifyTitle: "Notify",
              notifyDescription: "Desc",
              notifyEnabled: false,
              testNotifyLabel: "Test",
              testNotifyActionLabel: "Send",
              onChangeImmediateFollowUp: () => {},
              onChangeOpenPagesInRightPanel: () => {},
              onChangeTimelineEngine: (next) => {
                selectedEngine = next;
                setEngine(next);
              },
              onChangeNotifyEnabled: () => {},
              onTestNotification: () => {},
            }}
          />
        </div>
      );
    }

    await renderAct(root, <ImAndSettingsHarness />);

    const text = collectDeepText(container);
    assert.ok(text.includes("Are we shipping atomic Chat UI?"), "Expected IM reply quote preview");
    assert.ok(text.includes("Design Sync"), "Expected IM forwarded record title");
    assert.ok(text.includes("Mentioned you"), "Expected IM unread mention badge");

    const recordCard = queryShadowById(container, "oc-forwarded-rec-99");
    assert.ok(recordCard !== null, "Expected Valdi forwarded record button");
    await clickAct(recordCard);
    assert.equal(openedRecordId, "rec-99", "Clicking forwarded record in IM surface opens record modal");

    // Click @Skip inline AttributedText mention span
    const msgSurface = queryShadowById(container, "oc-valdi-msg-im-msg-42");
    assert.ok(msgSurface !== null, "Expected Valdi IM message surface");
    const mentionSpan = Array.from(msgSurface.querySelectorAll<HTMLElement>("span")).find(
      (s) => s.textContent === "@Skip" && s.style.cursor === "pointer",
    );
    assert.ok(mentionSpan !== undefined, "Expected clickable @Skip mention span in Valdi IM bubble");
    await clickAct(mentionSpan);
    assert.equal(tappedMentionId, "user-skip", "Tapping @Skip span invokes onPressMention with actorId");

    // Toggle #oc-chat-timeline-engine in ChatSettingsSurface
    const segControl = queryShadowById(container, "oc-chat-timeline-engine");
    assert.ok(segControl !== null, "Expected #oc-chat-timeline-engine SegmentedControl in ChatSettingsSurface");
    const radioButtons = segControl.querySelectorAll<HTMLElement>('[role="radio"]');
    assert.equal(radioButtons.length, 2, "Expected 2 radio options in timeline engine control");
    await clickAct(radioButtons[1]!);
    assert.equal(selectedEngine, "valdi", "Clicking Valdi segment updates chat.timelineEngine to 'valdi'");
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

test("Shadow DOM host boundaries: text selection (Add to chat), reading anchor, reflow anchor, and search auto-reveal", async () => {
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    const settled = buildSampleTimeline({ streaming: false });
    await renderAct(
      root,
      <IntlProvider locale="en-US" messages={enMessages}>
        <TimelineBlockRendererProvider registry={testTimelineRegistry}>
          <TimelineEngineProvider value="valdi">
            <Conversation
              scrollPolicy="natural"
              timeline={settled}
              searchTarget={{
                requestId: "search-req-1",
                turnId: "turn-1",
                itemId: "item-cmd-1",
                query: "Conversation",
              }}
            />
          </TimelineEngineProvider>
        </TimelineBlockRendererProvider>
      </IntlProvider>,
    );

    const scrollEl = container.querySelector<HTMLElement>(".thread-scroll");
    assert.ok(scrollEl !== null, "Expected .thread-scroll container");

    // 1. Search auto-reveal + findConversationItemElement light-DOM anchor
    const matchedSearchEl = findConversationItemElement(scrollEl, "item-cmd-1");
    assert.ok(
      matchedSearchEl !== null,
      "findConversationItemElement must resolve item-cmd-1 on .thread-agent-activity--valdi in light DOM",
    );
    const outerAfterSearch = queryShadowSelector(container, '[id^="oc-activity-outer-"]');
    assert.equal(
      outerAfterSearch?.getAttribute("aria-expanded"),
      "true",
      "searchTarget matching an activity item must auto-expand outer Valdi AgentActivity",
    );
    const cmdRowAfterSearch = queryShadowById(container, "oc-cmd-row-cmd-1");
    assert.equal(
      cmdRowAfterSearch?.getAttribute("aria-expanded"),
      "true",
      "searchTarget matching item-cmd-1 must auto-expand Valdi command row",
    );
    const deepAfterSearch = collectDeepText(container);
    assert.ok(
      deepAfterSearch.includes("$ rg -n Conversation src/app.tsx"),
      "Auto-expanded Valdi command row must reveal command detail",
    );

    // 2. Shadow DOM text selection -> readConversationSelection ("Add to chat")
    Object.defineProperty(dom.window, "innerWidth", { value: 1280, configurable: true });
    Object.defineProperty(dom.window, "innerHeight", { value: 800, configurable: true });
    scrollEl.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 760);

    const asstHost = container.querySelector<HTMLElement>(".opencraft-chat-document--valdi [data-valdi-surface] > div");
    assert.ok(asstHost?.shadowRoot, "Expected open ShadowRoot on assistant Valdi document");
    const selectableSpan = Array.from(asstHost.shadowRoot.querySelectorAll<HTMLElement>("span")).find((el) =>
      el.textContent?.includes("atomic"),
    );
    assert.ok(selectableSpan !== undefined && selectableSpan.firstChild !== null, "Expected selectable text span");

    const textNode = selectableSpan.firstChild;
    const mockShadowRange = {
      collapsed: false,
      startContainer: textNode,
      startOffset: 0,
      endContainer: textNode,
      endOffset: textNode.textContent!.length,
      toString: () => textNode.textContent ?? "",
      getClientRects: () => [new DOMRect(40, 120, 90, 20)],
      getBoundingClientRect: () => new DOMRect(40, 120, 90, 20),
      cloneRange: () => mockShadowRange,
      compareBoundaryPoints: () => 0,
    };

    (asstHost.shadowRoot as unknown as { getSelection?: () => unknown }).getSelection = () => ({
      isCollapsed: false,
      anchorNode: textNode,
      anchorOffset: 0,
      focusNode: textNode,
      focusOffset: textNode.textContent!.length,
      rangeCount: 1,
      getRangeAt: () => mockShadowRange,
      removeAllRanges: () => {},
    });

    const capturedSel = readConversationSelection(scrollEl);
    assert.ok(capturedSel !== null, "readConversationSelection must detect selection inside Valdi Shadow DOM");
    assert.ok(capturedSel.text.includes("atomic"), "Selected text must match Shadow DOM span");
    assert.equal(capturedSel.shadowRoot, asstHost.shadowRoot, "Selection must record owning ShadowRoot");

    // 3. ViewportOwner captureReadingAnchor & captureReflowAnchor across Shadow DOM
    Object.defineProperty(scrollEl, "clientHeight", { value: 760, configurable: true });
    Object.defineProperty(scrollEl, "clientWidth", { value: 1000, configurable: true });
    Object.defineProperty(scrollEl, "scrollHeight", { value: 2000, configurable: true });
    scrollEl.scrollTop = -200;

    const owner = createWebConversationViewportOwner(200);
    owner.attachScrollElement(scrollEl as HTMLDivElement);
    const turnRow = container.querySelector<HTMLDivElement>(".thread-turn[data-turn-key]");
    assert.ok(turnRow !== null, "Expected .thread-turn[data-turn-key]");
    const turnKey = turnRow.getAttribute("data-turn-key")!;
    Object.defineProperty(turnRow, "offsetHeight", { value: 500, configurable: true });
    turnRow.getBoundingClientRect = () => new DOMRect(0, 40, 900, 500);
    for (const host of Array.from(turnRow.querySelectorAll<HTMLElement>("[data-valdi-surface] > div"))) {
      for (const s of Array.from(host.shadowRoot?.querySelectorAll<HTMLElement>("span") ?? [])) {
        if (s === selectableSpan) {
          s.getBoundingClientRect = () => new DOMRect(40, 140, 220, 22);
        }
      }
    }
    owner.turnElementsRef.current.set(turnKey, turnRow);

    owner.captureReadingAnchor({ [turnKey]: 500 });
    const initialCorrection = owner.readingAnchorCorrection();
    assert.deepEqual(
      initialCorrection,
      { distanceFromBottomPx: 200, baseDistanceFromBottomPx: 200 },
      "Shadow DOM readingAnchor should capture cleanly and report 0px drift before layout shift",
    );
    selectableSpan.getBoundingClientRect = () => new DOMRect(40, 175, 220, 22);
    const shiftedCorrection = owner.readingAnchorCorrection();
    assert.deepEqual(
      shiftedCorrection,
      { distanceFromBottomPx: 165, baseDistanceFromBottomPx: 200 },
      "Shadow DOM readingAnchorCorrection must compensate 35px vertical shift of Shadow DOM text span",
    );

    // Reflow anchor across Shadow DOM composedPath
    assert.ok(outerAfterSearch !== null, "Expected outer disclosure inside ShadowRoot");
    outerAfterSearch.getBoundingClientRect = () => new DOMRect(20, 60, 180, 28);
    owner.captureReflowAnchor({
      target: asstHost,
      composedPath: () => [outerAfterSearch, asstHost.shadowRoot!, asstHost, turnRow, scrollEl],
    });
    assert.notEqual(
      owner.synchronizeReflowAnchor(),
      null,
      "captureReflowAnchor must anchor Shadow DOM [aria-expanded] toggles via composedPath",
    );
    const explicitLease = owner.beginReflowAnchor(outerAfterSearch);
    assert.ok(
      explicitLease !== null && typeof explicitLease.cancel === "function",
      "beginReflowAnchor must accept an element inside ShadowRoot",
    );
    explicitLease.cancel();
    owner.dispose();
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

test("Engineering workflow cards & shortcuts: ANSI Command copy, TurnDiff View changes & >3 collapse, Plan actions, compact Todo, /slash pill, HTML copy, and Approval/Question keys", async () => {
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    // 1. ANSI color tokenizer + Rich HTML serializer unit checks
    const ansiTokens = tokenizeAnsiForValdi("\u001B[32mPASS\u001B[0m suite \u001B[31mFAIL\u001B[0m");
    assert.deepEqual(ansiTokens, [
      { text: "PASS", role: "diff-add" },
      { text: " suite ", role: "plain" },
      { text: "FAIL", role: "diff-del" },
    ]);

    const html = renderValdiBlocksToHtml(
      compileMarkdownToValdiBlocks("## Heading\n\nUse **Valdi** and `ts`.\n\n| A | B |\n| - | - |\n| 1 | 2 |"),
    );
    assert.ok(html.includes("<h2><strong>Heading</strong></h2>"), "Expected semantic <h2> HTML");
    assert.ok(html.includes("<strong>Valdi</strong>") && html.includes("<code>ts</code>"), "Expected inline HTML tags");
    assert.ok(html.includes("<table><thead><tr><th>"), "Expected semantic <table> HTML");

    // 2. Slash command user message + steerEvidence badge projection
    const slashUser = projectUserMessageBlockToValdi({
      type: "user-message",
      id: "u-slash",
      sourceItemIds: ["item-u-slash" as ItemId],
      message: "/review check edge cases",
      content: [],
      attachments: [],
      messageKind: "steering",
      clientId: null,
      steerEvidence: {
        admission: { value: "accepted", observedAtMs: 1 },
        evidence: { value: "context-confirmed", observedAtMs: 2 },
      } as never,
      steeringStatus: "accepted",
      sentAtMs: null,
      deliveryStatus: "sent",
      referencesPriorConversation: false,
      reviewMode: true,
      pullRequestFixMode: false,
      autoResolveSync: false,
      goal: false,
      hookFeedback: false,
      commentCount: 2,
      hasExternalAttachments: false,
    });
    assert.equal(slashUser.slashCommandName, "/review", "Expected /review slashCommandName pill");
    assert.ok(
      slashUser.statusBadges?.some((b) => b.label === "Input confirmed in task context"),
      "Expected steerEvidence context-confirmed badge",
    );
    assert.ok(
      slashUser.statusBadges?.some((b) => b.label === "Review mode"),
      "Expected Review mode badge",
    );
    assert.ok(
      slashUser.statusBadges?.some((b) => b.label === "2 comments"),
      "Expected 2 comments badge",
    );

    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    let reviewedDiff: { blockId: string; path?: string } | null = null;
    const fiveFilesDiff: TurnDiffTimelineBlock = {
      type: "turn-diff",
      id: "diff-5",
      sourceItemIds: [],
      unifiedDiff: "@@ -1,1 +1,2 @@\n+export const ok = true;\n",
      files: [
        { path: "src/a.ts", additions: 2, deletions: 0 },
        { path: "src/b.ts", additions: 1, deletions: 1 },
        { path: "src/c.ts", additions: 4, deletions: 0 },
        { path: "src/d.ts", additions: 3, deletions: 2 },
        { path: "src/e.ts", additions: 5, deletions: 0 },
      ],
      additions: 15,
      deletions: 3,
      status: "complete",
    };

    const longPlanMarkdown = Array.from({ length: 18 }, (_, idx) => `${idx + 1}. Step item ${idx + 1}`).join("\n");
    const workflowTimeline: TimelineSnapshot = {
      key: createConversationKey("local" as never, "thread-workflow" as never),
      revision: 3,
      phase: "live",
      authoritative: true,
      anchorFrameIds: new Map(),
      frames: [
        {
          type: "user",
          id: "f-u1",
          turnId: "turn-wf" as TurnId,
          status: "complete",
          durationMs: null,
          hookStats: null,
          anchors: [],
          blocks: [
            {
              type: "user-message",
              id: "msg-slash-1",
              sourceItemIds: ["item-msg-slash" as ItemId],
              message: "/plan build atomic surfaces",
              content: [],
              attachments: [],
              messageKind: "user",
              clientId: null,
              steeringStatus: null,
              sentAtMs: 1700000000000,
              deliveryStatus: "sent",
              referencesPriorConversation: false,
              reviewMode: false,
              pullRequestFixMode: false,
              autoResolveSync: false,
              goal: false,
              hookFeedback: false,
              commentCount: 0,
              hasExternalAttachments: false,
            },
          ],
        },
        {
          type: "assistant",
          id: "f-a1",
          turnId: "turn-wf" as TurnId,
          status: "streaming",
          durationMs: null,
          workStatus: {
            id: "w-wf",
            status: "working",
            startedAtMs: Date.now() - 5000,
            completedAtMs: null,
          },
          changeSummary: fiveFilesDiff,
          hookStats: null,
          anchors: [],
          blocks: [
            {
              type: "command-execution",
              id: "cmd-ansi",
              sourceItemIds: ["item-cmd-ansi" as ItemId],
              callId: "c-ansi",
              command: "npm test",
              cwd: "/workspace",
              processId: null,
              startedAtMs: Date.now() - 4000,
              turnInProgress: false,
              output: "\u001B[32m✔ 8 passed\u001B[0m",
              exitCode: 0,
              durationMs: 1200,
              actions: [],
              automaticApprovalReviews: [
                {
                  id: "rev-1",
                  targetItemId: "item-cmd-ansi",
                  startedAtMs: 1,
                  completedAtMs: 2,
                  status: "approved",
                  riskLevel: "low",
                  userAuthorization: "high",
                  rationale: "Safe test run",
                  action: null,
                  decisionSource: "agent",
                },
              ],
              status: "complete",
            },
            {
              type: "plan",
              id: "plan-1",
              sourceItemIds: ["item-plan-1" as ItemId],
              title: "Atomic Architecture Plan",
              text: longPlanMarkdown,
              completed: true,
            },
            {
              type: "todo",
              id: "todo-live",
              sourceItemIds: ["item-todo-live" as ItemId],
              explanation: null,
              entries: [
                { id: "s1", text: "Wire Shadow DOM selection", status: "complete" },
                { id: "s2", text: "Verify engineering cards", status: "in-progress" },
              ],
            },
          ],
        },
      ],
    };

    await renderAct(
      root,
      <IntlProvider locale="en-US" messages={enMessages}>
        <TimelineBlockRendererProvider registry={testTimelineRegistry}>
          <TimelineEngineProvider value="valdi">
            <Conversation
              scrollPolicy="natural"
              timeline={workflowTimeline}
              documentContext={{
                conversationId: "conv-wf",
                cwd: "/workspace",
                hostId: "local" as never,
                theme: "light",
                onReviewTurnDiff: (block, path) => {
                  reviewedDiff = { blockId: block.id, path };
                },
              }}
            />
          </TimelineEngineProvider>
        </TimelineBlockRendererProvider>
      </IntlProvider>,
    );

    // /slash pill rendered
    const slashPill = queryShadowById(container, "oc-msg-slash-msg-slash-1");
    assert.ok(slashPill !== null, "Expected /plan slash command pill in Valdi user bubble");
    assert.ok(collectDeepText(slashPill).includes("/plan"), "Slash pill should display /plan");

    // Compact footer activeTodo rendered instead of tall card
    const compactTodo = queryShadowById(container, "oc-valdi-todo-compact-todo-live");
    assert.ok(compactTodo !== null, "Footer activeTodo must render in compact single-row mode");

    // Expand command row and test Copy command + Copy output + Auto-review badge
    const cmdRow = queryShadowById(container, "oc-cmd-row-cmd-ansi");
    assert.ok(cmdRow !== null, "Expected command row in active streaming group");
    assert.ok(collectDeepText(cmdRow).includes("Auto-review approved"), "Expected Auto-review shield badge");
    await clickAct(cmdRow);

    const copyCmdBtn = queryShadowById(container, "oc-cmd-copy-cmd-ansi");
    assert.ok(copyCmdBtn !== null, "Expected Copy command button");
    await clickAct(copyCmdBtn);
    assert.equal(
      (dom.window as unknown as { __copiedText?: string }).__copiedText,
      "npm test",
      "Copy command button must copy command string",
    );

    const copyOutBtn = queryShadowById(container, "oc-cmd-copy-out-cmd-ansi");
    assert.ok(copyOutBtn !== null, "Expected Copy output button");
    await clickAct(copyOutBtn);
    assert.equal(
      (dom.window as unknown as { __copiedText?: string }).__copiedText,
      "✔ 8 passed",
      "Copy output button must copy ANSI-stripped output",
    );

    // Plan copy + expand toggle
    const planCopyBtn = queryShadowById(container, "oc-plan-copy-plan-1");
    assert.ok(planCopyBtn !== null, "Expected Plan copy button");
    await clickAct(planCopyBtn);
    assert.equal(
      (dom.window as unknown as { __copiedText?: string }).__copiedText,
      longPlanMarkdown,
      "Plan copy button must copy raw plan markdown",
    );
    const planToggleBtn = queryShadowById(container, "oc-plan-toggle-plan-1");
    assert.ok(planToggleBtn !== null, "Long completed Plan must show Expand plan toggle");
    await clickAct(planToggleBtn);
    assert.equal(planToggleBtn.getAttribute("aria-expanded"), "true", "Plan toggle expands full plan");

    // TurnDiff View changes + >3 files collapse
    const viewChangesBtn = queryShadowById(container, "oc-turn-diff-review-diff-5");
    assert.ok(viewChangesBtn !== null, "Expected View changes button on TurnDiff card");
    await clickAct(viewChangesBtn);
    assert.deepEqual(reviewedDiff, { blockId: "diff-5", path: undefined }, "View changes invokes onReviewTurnDiff");

    assert.equal(
      queryShadowById(container, "oc-turn-diff-file-diff-5-src/e.ts"),
      null,
      "5th file in TurnDiff should start collapsed behind Show 2 more files",
    );
    const showMoreFilesBtn = queryShadowById(container, "oc-turn-diff-more-diff-5");
    assert.ok(showMoreFilesBtn !== null, "Expected Show 2 more files button");
    await clickAct(showMoreFilesBtn);
    const fifthFileBtn = queryShadowById(container, "oc-turn-diff-file-diff-5-src/e.ts");
    assert.ok(fifthFileBtn !== null, "Clicking Show more files reveals src/e.ts");
    await clickAct(fifthFileBtn);
    assert.deepEqual(
      reviewedDiff,
      { blockId: "diff-5", path: "src/e.ts" },
      "Clicking individual file in TurnDiff opens review at that file path",
    );

    // 3. Keyboard shortcuts on pending ValdiApprovalCard (Enter / Escape) and ValdiQuestionCard (1-9)
    const keyActions: ConversationInteractionAction[] = [];
    const approvalBlock: ApprovalTimelineBlock = {
      type: "approval",
      id: "appr-key",
      sourceItemIds: ["item-appr-key" as ItemId],
      requestId: "req-appr-key",
      targetItemId: null,
      method: "item/commandExecution/requestApproval",
      approvalKind: "command",
      title: "Allow git status?",
      detail: null,
      reason: null,
      command: "git status",
      cwd: "/workspace",
      grantRoot: null,
      permissions: null,
      networkApprovalContext: null,
      proposedExecpolicyAmendment: [],
      proposedNetworkPolicyAmendments: [],
      additionalPermissions: null,
      availableDecisions: ["accept", "decline"],
      approvalScopes: ["once", "deny"],
      state: "pending",
    };

    await renderAct(
      root,
      <IntlProvider locale="en-US" messages={enMessages}>
        <TimelineEngineProvider value="valdi">
          <ConversationPendingInteractionPanel
            block={approvalBlock}
            requestTurnId="turn-k"
            onRespondInteraction={async (_id, action) => {
              keyActions.push(action);
            }}
          />
        </TimelineEngineProvider>
      </IntlProvider>,
    );

    await React.act(async () => {
      dom.window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await flushRender(2);
    assert.deepEqual(keyActions[0], { type: "approve-once" }, "Enter shortcut on ValdiApprovalCard approves once");

    const singleQuestion: QuestionTimelineBlock = {
      type: "question",
      id: "q-key",
      sourceItemIds: ["item-q-key" as ItemId],
      requestId: "req-q-key",
      targetItemId: null,
      method: "item/tool/requestUserInput",
      state: "pending",
      questions: [
        {
          id: "qk1",
          header: "Mode",
          prompt: "Choose mode",
          multiSelect: false,
          isOther: false,
          isSecret: false,
          options: [
            { id: "m1", label: "Fast", description: null },
            { id: "m2", label: "Thorough", description: null },
          ],
        },
      ],
    };

    await renderAct(
      root,
      <IntlProvider locale="en-US" messages={enMessages}>
        <TimelineEngineProvider value="valdi">
          <ConversationPendingInteractionPanel
            block={singleQuestion}
            requestTurnId="turn-k"
            onRespondInteraction={async (_id, action) => {
              keyActions.push(action);
            }}
          />
        </TimelineEngineProvider>
      </IntlProvider>,
    );

    await React.act(async () => {
      dom.window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "2", bubbles: true }));
    });
    await flushRender(2);
    assert.deepEqual(
      keyActions[1],
      { type: "answer-questions", answers: { qk1: ["Thorough"] } },
      "Pressing '2' on single-select ValdiQuestionCard selects option 2 and submits",
    );
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

test("100+ step streaming performance (WeakMap row cache + >80-row windowing + collapsed skip) & unified IM media bubble", async () => {
  // 1. Build a 110-step settled AgentActivity unit
  const manyCmdBlocks: CommandExecutionTimelineBlock[] = Array.from({ length: 110 }, (_, idx) => ({
    type: "command-execution",
    id: `cmd-step-${idx}`,
    sourceItemIds: [`item-step-${idx}` as ItemId],
    callId: `call-step-${idx}`,
    command: `echo step-${idx}`,
    cwd: "/workspace",
    processId: null,
    startedAtMs: 1700000000000 + idx * 10,
    turnInProgress: false,
    output: `step-${idx}`,
    exitCode: 0,
    durationMs: 25,
    actions: [],
    automaticApprovalReviews: [],
    status: "complete",
  }));

  const snap: TimelineSnapshot = {
    key: createConversationKey("local" as never, "thread-perf" as never),
    revision: 1,
    phase: "live",
    authoritative: true,
    anchorFrameIds: new Map(),
    frames: [
      {
        type: "assistant",
        id: "f-perf",
        turnId: "t-perf" as TurnId,
        status: "complete",
        durationMs: 5000,
        workStatus: { id: "w-perf", status: "worked", startedAtMs: 1000, completedAtMs: 6000 },
        hookStats: null,
        anchors: [],
        blocks: [
          ...manyCmdBlocks,
          {
            type: "text",
            id: "txt-perf",
            sourceItemIds: ["item-txt-perf" as ItemId],
            text: "Done all 110 steps.",
            streaming: false,
            completed: true,
            phase: "final_answer",
          },
        ],
      },
    ],
  };

  const turns = createTimelineTurnGrouper()(snap);
  const plan = createTimelineTurnPresentationPlan(turns[0]!, createDefaultToolActivityPresenterRegistry(), {
    isMostRecentTurn: true,
  });
  const activityUnit = plan.assistant?.slots.find((s): s is AgentActivityRenderUnit => s.type === "agent-activity");
  assert.ok(activityUnit !== undefined, "Expected AgentActivityRenderUnit for 110-step turn");

  // Collapsed outer/inner group skips projecting rows completely!
  const collapsedModel = projectAgentActivityUnitToValdi(activityUnit, {
    persistedCollapsed: true,
  });
  assert.equal(collapsedModel.outerOpen, false);
  assert.equal(collapsedModel.bodyGroups.length, 0, "Collapsed outer activity skips bodyGroups");

  // Open outer + open inner group windows 110 rows -> 10 head + 1 divider + 70 tail = 81 rows!
  const innerGroupId = activityUnit.contentUnits.find((u) => u.type === "group")?.id;
  assert.ok(innerGroupId !== undefined, "Expected inner group unit");
  const openPass1 = projectAgentActivityUnitToValdi(activityUnit, {
    persistedCollapsed: false,
    innerCollapsedById: { [innerGroupId]: false },
  });
  const openGroup1 = openPass1.bodyGroups.find((g) => g.id === innerGroupId);
  assert.ok(openGroup1 !== undefined);
  assert.equal(openGroup1.rows.length, 81, "110-step group should window to 10 head + 1 divider + 70 tail = 81 rows");
  assert.equal(openGroup1.rows[10]?.kind, "worked-divider", "Index 10 should be the omitted-steps summary divider");
  if (openGroup1.rows[10]?.kind === "worked-divider") {
    assert.ok(openGroup1.rows[10].label.includes("30 earlier steps"), "Divider should report 30 omitted steps");
  }

  // Second projection pass reuses exact WeakMap row references (`===`)!
  const openPass2 = projectAgentActivityUnitToValdi(activityUnit, {
    persistedCollapsed: false,
    innerCollapsedById: { [innerGroupId]: false },
  });
  const openGroup2 = openPass2.bodyGroups.find((g) => g.id === innerGroupId)!;
  assert.equal(
    openGroup1.rows[0],
    openGroup2.rows[0],
    "Settled row 0 must hit WeakMap cache and return identical object reference",
  );
  assert.equal(
    openGroup1.rows[80],
    openGroup2.rows[80],
    "Settled tail row must hit WeakMap cache and return identical object reference",
  );

  // 2. Unified IM mediaItems + attachments inside ChatMessageSurface
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);
    let openedMediaId: string | null = null;
    let openedAttId: string | null = null;

    await renderAct(
      root,
      <ValdiSurface
        component={ChatMessageSurface}
        viewModel={{
          id: "im-unified-1",
          appearance: "im-incoming",
          senderName: "Alex",
          senderInitial: "A",
          blocks: compileMarkdownToValdiBlocks("Here is the screenshot and spec PDF:", { dialect: "user-message" }),
          mediaItems: [
            {
              id: "im-pic-1",
              src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
              alt: "Screenshot",
            },
          ],
          attachments: [
            {
              id: "im-pdf-1",
              kind: "file",
              label: "architecture-spec.pdf",
              detail: "Preview",
              target: "architecture-spec.pdf",
            },
          ],
          onOpenMedia: (id) => {
            openedMediaId = id;
          },
          onOpenAttachment: (id) => {
            openedAttId = id;
          },
        }}
      />,
    );

    const mediaBtn = queryShadowById(container, "oc-chat-media-im-pic-1");
    assert.ok(mediaBtn !== null, "Expected unified IM inline image inside ChatMessageSurface");
    await clickAct(mediaBtn);
    assert.equal(openedMediaId, "im-pic-1", "Tapping IM image invokes onOpenMedia");

    const attBtn = queryShadowById(container, "oc-chat-att-im-pdf-1");
    assert.ok(attBtn !== null, "Expected unified IM file attachment chip inside ChatMessageSurface");
    await clickAct(attBtn);
    assert.equal(openedAttId, "im-pdf-1", "Tapping IM attachment invokes onOpenAttachment");
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

test("Virtualizer & Performance Architecture: O(delta) AST cache, 0 intra-window scroll renders, Shadow retention, and cross-unmount disclosure persistence", async () => {
  // 1. O(delta) WeakMap AST -> Valdi block cache during streaming
  const streamSession = new ChatDocumentStreamingSession("stream-perf-doc");
  const prefixMarkdown = [
    "# Architecture Overview",
    "",
    "Settled intro paragraph with `inlineCode`.",
    "",
    "```ts",
    "export function computeWindow(total: number): number { return total * 2; }",
    "```",
    "",
  ].join("\n");

  const blocksTick1 = compileMarkdownToValdiBlocks(`${prefixMarkdown}Streaming tail token 1`, {
    session: streamSession,
    streaming: true,
    slotPrefix: "stream-perf",
  });
  const blocksTick2 = compileMarkdownToValdiBlocks(`${prefixMarkdown}Streaming tail token 1 and token 2`, {
    session: streamSession,
    streaming: true,
    slotPrefix: "stream-perf",
  });
  const blocksTick3 = compileMarkdownToValdiBlocks(`${prefixMarkdown}Streaming tail token 1 and token 2 and token 3`, {
    session: streamSession,
    streaming: true,
    slotPrefix: "stream-perf",
  });

  assert.equal(blocksTick1.length, 4);
  assert.equal(blocksTick2.length, 4);
  assert.equal(blocksTick3.length, 4);
  assert.equal(
    blocksTick2[2],
    blocksTick1[2],
    "Settled code-fence block (and its syntax tokens) must reuse exact reference from tick 1 without re-tokenizing",
  );
  assert.equal(
    blocksTick3[0],
    blocksTick2[0],
    "Settled heading block must reuse exact ValdiDocBlock reference across streaming ticks",
  );
  assert.equal(
    blocksTick3[1],
    blocksTick2[1],
    "Settled paragraph block must reuse exact ValdiDocBlock reference across streaming ticks",
  );
  assert.equal(
    blocksTick3[2],
    blocksTick1[2],
    "Settled code-fence block continues reusing exact ValdiDocBlock reference across all subsequent ticks",
  );
  assert.notEqual(blocksTick3[3], blocksTick2[3], "Trailing active streaming paragraph should project updated text");

  // 2. Intra-window 120Hz scroll telemetry decoupling: 0 Turn re-renders when renderedRange stays constant
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    const manyFrames: TimelineFrame[] = [];
    for (let i = 1; i <= 20; i += 1) {
      const turnId = `vturn-${i}` as TurnId;
      manyFrames.push(
        {
          type: "user",
          id: `vframe-u-${i}`,
          turnId,
          status: "complete",
          durationMs: null,
          workStatus: null,
          hookStats: null,
          anchors: [{ type: "turn", id: `vturn-${i}` }],
          blocks: [
            {
              type: "user-message",
              id: `vmsg-u-${i}`,
              sourceItemIds: [`vitem-u-${i}` as ItemId],
              message: `Prompt number ${i}`,
              content: [{ type: "text", text: `Prompt number ${i}` }],
              attachments: [],
              messageKind: "user",
              clientId: `vc-${i}`,
              steeringStatus: null,
              sentAtMs: 1700000000000 + i * 1000,
              deliveryStatus: "sent",
              referencesPriorConversation: false,
              reviewMode: false,
              pullRequestFixMode: false,
              autoResolveSync: false,
              goal: false,
              hookFeedback: false,
              commentCount: 0,
              hasExternalAttachments: false,
            },
          ],
        },
        {
          type: "assistant",
          id: `vframe-a-${i}`,
          turnId,
          status: "complete",
          durationMs: 500,
          workStatus: { id: `vw-${i}`, status: "worked", startedAtMs: 1000, completedAtMs: 1500 },
          changeSummary:
            i === 20
              ? {
                  type: "turn-diff",
                  id: "vdiff-20",
                  sourceItemIds: [],
                  unifiedDiff: "@@ -1,1 +1,2 @@\n const x = 1;\n+const persistedDiffLine = 99;\n",
                  files: [{ path: "src/persisted.ts", additions: 1, deletions: 0 }],
                  additions: 1,
                  deletions: 0,
                  status: "complete",
                }
              : undefined,
          hookStats: null,
          anchors: [{ type: "turn", id: `vturn-${i}` }],
          blocks: [
            ...(i === 20
              ? [
                  {
                    type: "command-execution" as const,
                    id: "vcmd-20",
                    sourceItemIds: ["vitem-cmd-20" as ItemId],
                    callId: "vcall-cmd-20",
                    command: "echo persisted-valdi-cmd",
                    cwd: "/workspace",
                    processId: null,
                    startedAtMs: 1700000000100,
                    turnInProgress: false,
                    output: "persisted-cmd-stdout-marker",
                    exitCode: 0,
                    durationMs: 50,
                    actions: [
                      {
                        type: "search" as const,
                        command: "echo persisted-valdi-cmd",
                        query: "persisted",
                        path: "src/persisted.ts",
                      },
                    ],
                    automaticApprovalReviews: [],
                    status: "complete" as const,
                  },
                  {
                    type: "patch" as const,
                    id: "vpatch-20",
                    sourceItemIds: ["vitem-patch-20" as ItemId],
                    title: "Edited src/persisted.ts",
                    changes: [
                      {
                        path: "src/persisted.ts",
                        kind: "modify" as const,
                        additions: 1,
                        deletions: 0,
                        unifiedDiff: "@@ -1,1 +1,2 @@\n const x = 1;\n+const persistedDiffLine = 99;\n",
                        movePath: null,
                      },
                    ],
                    automaticApprovalReviews: [],
                    status: "complete" as const,
                  },
                ]
              : []),
            {
              type: "text",
              id: `vtxt-${i}`,
              sourceItemIds: [`vitem-a-${i}` as ItemId],
              text: `Response body for turn ${i}`,
              streaming: false,
              completed: true,
              sentAtMs: 1700000000500 + i * 1000,
              phase: "final_answer",
            },
          ],
        },
      );
    }

    const twentyTurnSnap: TimelineSnapshot = {
      key: createConversationKey("local" as never, "thread-virt-20" as never),
      revision: 1,
      phase: "live",
      authoritative: true,
      frames: manyFrames,
      anchorFrameIds: new Map(),
    };
    const groupedEntries = createTimelineTurnGrouper()(twentyTurnSnap);

    const viewportOwner = createWebConversationViewportOwner(0);
    let listApi:
      | import("../../apps/workbench-web/src/components/conversation/virtualized-conversation-turns").WebVirtualizedTurnListApi
      | null = null;
    let turnRenderCount = 0;

    const scrollHost = dom.window.document.createElement("div");
    let currentScrollTop = 0;
    Object.defineProperty(scrollHost, "clientHeight", { get: () => 600, configurable: true });
    Object.defineProperty(scrollHost, "scrollHeight", { get: () => 5800, configurable: true });
    Object.defineProperty(scrollHost, "scrollTop", {
      get: () => currentScrollTop,
      set: (v: number) => {
        currentScrollTop = v;
      },
      configurable: true,
    });
    viewportOwner.attachScrollElement(scrollHost);
    const unbindScroll = viewportOwner.bindScrollBehavior({});

    const stableRenderTurn = (entry: (typeof groupedEntries)[number]) => {
      turnRenderCount += 1;
      return <div data-test-turn={entry.turnKey}>{entry.turnKey}</div>;
    };

    await renderAct(
      root,
      <VirtualizedConversationTurns
        entries={groupedEntries}
        timelineRevision={1}
        viewportOwner={viewportOwner}
        initialRestoreState={null}
        initialDistanceFromBottomPx={0}
        preserveMeasuredTurnViewport
        expandToMountedContent
        onApiChange={(api) => {
          listApi = api;
        }}
        renderTurn={stableRenderTurn}
      />,
    );

    assert.ok(listApi !== null, "Expected VirtualizedConversationTurns API");
    const rendersBeforeIntraWindowScroll = turnRenderCount;

    // Dispatch 8 small scroll ticks (-12px each = 96px distanceFromBottomPx in inverted scroller)
    // that stay well inside the overscan window
    for (let step = 1; step <= 8; step += 1) {
      currentScrollTop = -step * 12;
      await React.act(async () => {
        scrollHost.dispatchEvent(new dom.window.Event("scroll"));
      });
    }

    assert.equal(
      turnRenderCount,
      rendersBeforeIntraWindowScroll,
      "Intra-window scroll frames must trigger ZERO React Turn re-renders when renderedRange is unchanged",
    );
    assert.equal(
      listApi!.getViewportState().distanceFromBottomPx,
      96,
      "Live viewport telemetry must still reflect exact 96px distanceFromBottomPx without React state churn",
    );
    unbindScroll();
    viewportOwner.dispose();

    // 3. Shadow-aware hasTimelineInteraction + View-owned disclosure state across virtualized unmount/remount & snapshot restore
    let capturedSnapshot:
      import("../../apps/workbench-web/src/components/conversation").ConversationRestoreSnapshot | null = null;
    let convVirtApi: import("@opencraft/timeline-virtualizer").VirtualizedTurnListApi | null = null;

    const latestTurnKey = groupedEntries[19]!.turnKey;
    await renderAct(
      root,
      <IntlProvider locale="en-US" messages={enMessages}>
        <TimelineBlockRendererProvider registry={testTimelineRegistry}>
          <TimelineEngineProvider value="valdi">
            <Conversation
              key="conv-mount-1"
              scrollPolicy="natural"
              timeline={twentyTurnSnap}
              onVirtualizedTurnListApiChange={(api) => {
                convVirtApi = api;
              }}
              onRestoreSnapshotChange={(snap) => {
                capturedSnapshot = snap;
              }}
            />
          </TimelineEngineProvider>
        </TimelineBlockRendererProvider>
      </IntlProvider>,
    );

    const turn20El = container.querySelector<HTMLElement>(`[data-turn-key="${latestTurnKey}"]`);
    assert.ok(turn20El !== null, "Expected Turn 20 to be mounted at bottom of virtualized history");
    assert.equal(
      hasTimelineInteraction(turn20El),
      false,
      "Turn 20 should not report active interaction before opening disclosures",
    );

    // Expand outer activity (if collapsed), inner group (if collapsed), Command row, and TurnDiff inside Turn 20
    const outerToggle = queryShadowSelector(turn20El, '[id^="oc-activity-outer-"]');
    if (outerToggle && outerToggle.getAttribute("aria-expanded") !== "true") {
      await clickAct(outerToggle);
    }
    const groupToggle = queryShadowSelector(turn20El, '[id^="oc-activity-group-"]');
    if (groupToggle && groupToggle.getAttribute("aria-expanded") !== "true") {
      await clickAct(groupToggle);
    }
    const cmdRowBtn = queryShadowById(turn20El, "oc-cmd-row-vcmd-20");
    assert.ok(
      cmdRowBtn !== null,
      `Expected Valdi command row in Turn 20; outer=${outerToggle?.id}/${outerToggle?.getAttribute("aria-expanded")} group=${groupToggle?.id}/${groupToggle?.getAttribute("aria-expanded")} text=${JSON.stringify(collectDeepText(turn20El))}`,
    );
    await clickAct(cmdRowBtn);

    const diffToggleBtn = queryShadowById(turn20El, "oc-turn-diff-toggle-vdiff-20");
    assert.ok(diffToggleBtn !== null, "Expected Valdi TurnDiff toggle in Turn 20");
    await clickAct(diffToggleBtn);

    assert.ok(
      collectDeepText(turn20El).includes("persisted-cmd-stdout-marker"),
      "Expected expanded command stdout in Turn 20",
    );
    assert.ok(collectDeepText(turn20El).includes("persistedDiffLine"), "Expected expanded TurnDiff code in Turn 20");
    assert.equal(
      hasTimelineInteraction(turn20El),
      true,
      "hasTimelineInteraction must detect open disclosures inside Valdi ShadowRoots",
    );

    // Jump virtualizer to Turn 1 (top of history) so Turn 20 unmounts from the virtualized window, then jump back to Turn 20!
    const scrollPlane = container.querySelector<HTMLElement>(".thread-scroll");
    if (scrollPlane && convVirtApi) {
      let convScrollTop = 0;
      Object.defineProperty(scrollPlane, "clientHeight", { get: () => 300, configurable: true });
      Object.defineProperty(scrollPlane, "scrollHeight", { get: () => 6000, configurable: true });
      Object.defineProperty(scrollPlane, "scrollTop", {
        get: () => convScrollTop,
        set: (v: number) => {
          convScrollTop = v;
        },
        configurable: true,
      });
      convScrollTop = -5600;
      await React.act(async () => {
        scrollPlane.dispatchEvent(new dom.window.Event("scroll"));
      });
      await flushRender(2);
      assert.equal(
        container.querySelector(`[data-turn-key="${latestTurnKey}"]`),
        null,
        "Expected Turn 20 to unmount when scrolled up to Turn 1 at top",
      );

      // Scroll back to bottom -> Turn 20 remounts into virtualized window
      convScrollTop = 0;
      await React.act(async () => {
        scrollPlane.dispatchEvent(new dom.window.Event("scroll"));
      });
      await flushRender(2);
      const turn20AfterScrollBack = container.querySelector<HTMLElement>(`[data-turn-key="${latestTurnKey}"]`);
      assert.ok(turn20AfterScrollBack !== null, "Expected Turn 20 to remount on scroll back down");
      const scrollBackText = collectDeepText(turn20AfterScrollBack);
      assert.ok(
        scrollBackText.includes("persisted-cmd-stdout-marker"),
        "Command output disclosure must survive intra-session virtualized Turn unmount/remount",
      );
      assert.ok(
        scrollBackText.includes("persistedDiffLine"),
        "TurnDiff disclosure must survive intra-session virtualized Turn unmount/remount",
      );
    }

    // Also unmount entire Conversation (capturing ConversationRestoreSnapshot) and remount fresh instance
    await renderAct(root, <div />);
    assert.ok(capturedSnapshot !== null, "Expected ConversationRestoreSnapshot on unmount");

    await renderAct(
      root,
      <IntlProvider locale="en-US" messages={enMessages}>
        <TimelineBlockRendererProvider registry={testTimelineRegistry}>
          <TimelineEngineProvider value="valdi">
            <Conversation
              key="conv-mount-2"
              scrollPolicy="natural"
              timeline={twentyTurnSnap}
              initialRestoreSnapshot={capturedSnapshot}
            />
          </TimelineEngineProvider>
        </TimelineBlockRendererProvider>
      </IntlProvider>,
    );

    const remountedTurn20 = container.querySelector<HTMLElement>(`[data-turn-key="${latestTurnKey}"]`);
    assert.ok(remountedTurn20 !== null, "Expected Turn 20 to remount from restore snapshot");
    const remountedText = collectDeepText(remountedTurn20);
    assert.ok(
      remountedText.includes("persisted-cmd-stdout-marker"),
      "Command output disclosure must survive virtualized unmount/remount via ActivityDisclosureStateContext",
    );
    assert.ok(
      remountedText.includes("persistedDiffLine"),
      "TurnDiff disclosure must survive virtualized unmount/remount via ActivityDisclosureStateContext",
    );
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

test("Pure Valdi chat chrome: completed turn actions, scroll-to-bottom pill, composer reply banner, and IM header/dock/menus/modals", async () => {
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  let controller: ReturnType<typeof createComposerController> | null = null;
  try {
    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    let clipboardText = "";
    Object.defineProperty(dom.window.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (txt: string) => {
          clipboardText = txt;
        },
        write: async (items: readonly { getType?: (mime: string) => Promise<Blob> }[]) => {
          const first = items[0];
          if (first && typeof first.getType === "function") {
            const blob = await first.getType("text/plain");
            clipboardText = await blob.text();
          }
        },
      },
    });

    // 1. Streaming Conversation reserves `.thread-message-actions` with hidden Valdi surface and 0 Web buttons
    const streamingSnap = buildSampleTimeline({ streaming: true });
    await renderAct(
      root,
      <IntlProvider locale="en-US" messages={enMessages}>
        <TimelineBlockRendererProvider registry={testTimelineRegistry}>
          <TimelineEngineProvider value="valdi">
            <Conversation scrollPolicy="natural" timeline={streamingSnap} />
          </TimelineEngineProvider>
        </TimelineBlockRendererProvider>
      </IntlProvider>,
    );

    const streamingActionsLane = container.querySelector<HTMLElement>(".thread-message-actions");
    assert.ok(streamingActionsLane !== null, "Expected reserved .thread-message-actions lane while streaming");
    assert.equal(streamingActionsLane.getAttribute("aria-hidden"), "true");
    assert.equal(
      streamingActionsLane.querySelectorAll("button").length,
      0,
      "Expected zero raw Web <button> elements inside Valdi .thread-message-actions",
    );
    assert.equal(
      queryShadowById(streamingActionsLane, "oc-turn-copy-frame-asst-1"),
      null,
      "Completed copy button must stay unrevealed while streaming",
    );

    // 2. Settled Conversation reveals Valdi Copy, Fork (non-retrying pending lock), Retry, HookStats popover, and Timestamp
    const settledBase = buildSampleTimeline({ streaming: false, includeError: false });
    const settledWithHooks: TimelineSnapshot = {
      ...settledBase,
      frames: settledBase.frames.map((frame) =>
        frame.id === "frame-asst-1"
          ? {
              ...frame,
              hookStats: {
                count: 2,
                blockedCount: 0,
                errorCount: 1,
                contentAvailable: true,
                entries: [],
                runs: [
                  {
                    id: "hook-run-1",
                    eventName: "Stop",
                    source: "project",
                    count: 1,
                    statusMessage: "Checked formatting",
                    entries: [{ tone: "error", text: "Trailing space warning" }],
                  },
                ],
              },
            }
          : frame,
      ),
    };

    let forkCalls = 0;
    let resolveFork: (() => void) | undefined;
    let retryCalls = 0;
    await renderAct(
      root,
      <IntlProvider locale="en-US" messages={enMessages}>
        <TimelineBlockRendererProvider registry={testTimelineRegistry}>
          <TimelineEngineProvider value="valdi">
            <Conversation
              scrollPolicy="natural"
              timeline={settledWithHooks}
              continuableTurnId={"turn-1" as TurnId}
              onContinueTurn={() => {
                retryCalls += 1;
              }}
              documentContext={{
                onForkTurn: () => {
                  forkCalls += 1;
                  return new Promise<void>((resolve) => {
                    resolveFork = resolve;
                  });
                },
              }}
            />
          </TimelineEngineProvider>
        </TimelineBlockRendererProvider>
      </IntlProvider>,
    );

    const settledActionsLane = container.querySelector<HTMLElement>(".thread-message-actions");
    assert.ok(settledActionsLane !== null, "Expected .thread-message-actions when turn settles");
    assert.equal(
      settledActionsLane.querySelectorAll("button, time").length,
      0,
      "Settled Valdi .thread-message-actions must contain zero Web <button> or <time> nodes",
    );

    const copyBtn = queryShadowSelector(settledActionsLane, '[id^="oc-turn-copy-"]');
    const forkBtn = queryShadowSelector(settledActionsLane, '[id^="oc-turn-fork-"]');
    const retryBtn = queryShadowSelector(settledActionsLane, '[id^="oc-turn-retry-"]');
    const hooksBtn = queryShadowSelector(settledActionsLane, '[id^="oc-turn-hooks-"]');
    const timeEl = queryShadowSelector(settledActionsLane, '[id^="oc-turn-time-"]');
    assert.ok(copyBtn !== null, "Expected Valdi copy button");
    assert.ok(forkBtn !== null, "Expected Valdi fork button");
    assert.ok(retryBtn !== null, "Expected Valdi retry button");
    assert.ok(hooksBtn !== null, "Expected Valdi hook stats button");
    assert.ok(timeEl !== null && collectDeepText(timeEl).trim().length > 0, "Expected Valdi timestamp");

    await clickAct(copyBtn);
    assert.ok(clipboardText.length > 0, "Expected Valdi turn copy button to write response to clipboard");

    // Duplicate fork clicks while pending must only fire mutation once
    await clickAct(forkBtn);
    await clickAct(forkBtn);
    assert.equal(forkCalls, 1, "ForkTurn must guard against duplicate clicks while pending");
    await React.act(async () => {
      resolveFork?.();
    });
    await flushRender(2);

    await clickAct(retryBtn);
    assert.equal(retryCalls, 1, "Expected Valdi retry button to invoke onContinueTurn");

    await clickAct(hooksBtn);
    const hooksMenu = queryShadowSelector(settledActionsLane, '[id^="oc-turn-hooks-menu-"]');
    assert.ok(hooksMenu !== null, "Expected Valdi hooks popover to open on tap");
    assert.ok(
      collectDeepText(hooksMenu).includes("Checked formatting"),
      "Expected Valdi hooks popover to display hook run details",
    );

    // 3. Shared Valdi ScrollToBottomButton
    let scrollBottomClicks = 0;
    await renderAct(
      root,
      <TimelineEngineProvider value="valdi">
        <ScrollToBottomButton
          show={true}
          showWorkingDots={false}
          label="Back to latest"
          onClick={() => {
            scrollBottomClicks += 1;
          }}
        />
      </TimelineEngineProvider>,
    );
    const scrollWrapper = container.querySelector<HTMLElement>(".thread-scroll-to-bottom-button--valdi");
    assert.ok(scrollWrapper !== null, "Expected Valdi scroll-to-bottom wrapper");
    assert.equal(
      scrollWrapper.querySelectorAll("button").length,
      0,
      "Expected zero Web <button> inside Valdi scroll pill",
    );
    const valdiScrollBtn = queryShadowById(scrollWrapper, "oc-valdi-scroll-bottom");
    assert.ok(valdiScrollBtn !== null, "Expected Valdi oc-valdi-scroll-bottom button");
    await clickAct(valdiScrollBtn);
    assert.equal(scrollBottomClicks, 1, "Expected Valdi scroll-to-bottom pill to invoke onClick");

    // 4. Native Valdi Composer replyBanner + Pure Valdi IM Chrome surfaces
    controller = createComposerController(
      { type: "existing-thread", key: createConversationKey("channels", "grp-1") },
      { createId: createClientId, now: Date.now },
    );
    let replyCancelled = 0;
    let openedDesk = 0;
    let openedMembers = 0;
    let openedSettings = 0;
    let jumpedMention = 0;
    let selectedMenuAction = "";
    let switchedChat = "";
    let confirmedForward = 0;

    function ImChromeHarness() {
      const [menuOpen, setMenuOpen] = useState(false);
      return (
        <IntlProvider locale="en-US" messages={enMessages}>
          <TimelineEngineProvider value="valdi">
            <ComposerEngineProvider value="valdi">
              <div>
                <ValdiSurface
                  component={ImChannelHeaderSurface}
                  viewModel={{
                    title: "Core Architecture Group",
                    avatarMembers: [
                      { id: "m1", initial: "A", isBot: true },
                      { id: "m2", initial: "S" },
                    ],
                    assistantOnline: true,
                    crewDeskLabel: "Open Desk",
                    groupMembersLabel: "Group settings",
                    moreOptionsLabel: "More options",
                    settingsMenuLabel: "Agents and assistant settings",
                    onOpenCrewDesk: () => {
                      openedDesk += 1;
                    },
                    onOpenGroupMembers: () => {
                      openedMembers += 1;
                    },
                    onOpenAssistantSettings: () => {
                      openedSettings += 1;
                    },
                  }}
                />
                <ValdiSurface
                  component={ChatMessageSurface}
                  viewModel={{
                    id: "im-row-42",
                    appearance: "im-incoming",
                    timeDividerText: "Dec 2 · 02:30",
                    senderName: "Alice",
                    senderInitial: "A",
                    blocks: compileMarkdownToValdiBlocks("Check out the 100% Valdi IM chrome!"),
                    menuTriggerLabel: "More options",
                    menuOpen,
                    menuActions: [
                      { id: "reply", label: "Reply", icon: "reply" },
                      { id: "forward", label: "Forward", icon: "forward" },
                    ],
                    onToggleMenu: () => setMenuOpen((v) => !v),
                    onSelectMenuAction: (id) => {
                      selectedMenuAction = id;
                      setMenuOpen(false);
                    },
                  }}
                />
                <ValdiSurface
                  component={ImDockStatusSurface}
                  viewModel={{
                    unreadMentionLabel: "@ you · 2 unread",
                    workSummaryStatus: "Working in the background",
                    workSummaryTitle: "Syncing channel index",
                    workCount: 1,
                    workModalTitle: "Tasks",
                    workItems: [{ id: "w1", title: "Syncing channel index", statusLabel: "Running" }],
                    onJumpUnreadMention: () => {
                      jumpedMention += 1;
                    },
                  }}
                />
                <SwitchableOpenCraftComposer
                  controller={controller!}
                  presentation="message"
                  isStreaming={false}
                  replyBanner={{
                    authorLabel: "Reply to Alice",
                    preview: "Check out the 100% Valdi IM chrome!",
                    cancelLabel: "Cancel reply",
                  }}
                  onCancelReply={() => {
                    replyCancelled += 1;
                  }}
                  onSubmit={() => true}
                  onCancel={() => {}}
                />
                <ValdiSurface
                  component={ImChatSwitcherModalSurface}
                  viewModel={{
                    searchPlaceholder: "Search chats",
                    query: "",
                    emptyText: "No matching chats",
                    footerCountLabel: "2 chats",
                    doneLabel: "Done",
                    items: [
                      { id: "grp-1", title: "Core Architecture Group", preview: "Latest", current: true, initial: "C" },
                      {
                        id: "grp-2",
                        title: "Mobile Native",
                        preview: "Ready",
                        current: false,
                        initial: "M",
                        unreadBadge: "3",
                      },
                    ],
                    onChangeQuery: () => {},
                    onSelectChat: (id) => {
                      switchedChat = id;
                    },
                    onClose: () => {},
                  }}
                />
                <ValdiSurface
                  component={ImForwardModalSurface}
                  viewModel={{
                    mode: "forward",
                    title: "Forward",
                    description: "Select destination",
                    previewText: "Check out the 100% Valdi IM chrome!",
                    destinationLabel: "Destination conversation",
                    destinations: [{ id: "grp-2", title: "Mobile Native", initial: "M", selected: true }],
                    canConfirm: true,
                    cancelLabel: "Cancel",
                    confirmLabel: "Forward",
                    onCancel: () => {},
                    onConfirm: () => {
                      confirmedForward += 1;
                    },
                  }}
                />
              </div>
            </ComposerEngineProvider>
          </TimelineEngineProvider>
        </IntlProvider>
      );
    }

    await renderAct(root, <ImChromeHarness />);
    await flushRender(4);

    // Header actions
    const deskBtn = queryShadowById(container, "oc-im-header-desk");
    const membersBtn = queryShadowById(container, "oc-im-header-members");
    const moreBtn = queryShadowById(container, "oc-im-header-more");
    assert.ok(deskBtn && membersBtn && moreBtn, "Expected Valdi IM header action buttons");
    await clickAct(deskBtn);
    await clickAct(membersBtn);
    await clickAct(moreBtn);
    const settingsItem = queryShadowById(container, "oc-im-header-settings-item");
    assert.ok(settingsItem !== null, "Expected Valdi IM header More menu item");
    await clickAct(settingsItem);
    assert.equal(openedDesk, 1);
    assert.equal(openedMembers, 1);
    assert.equal(openedSettings, 1);

    // IM row time divider + Valdi message menu
    assert.ok(collectDeepText(container).includes("Dec 2 · 02:30"), "Expected Valdi IM row time divider");
    const msgMenuTrigger = queryShadowById(container, "oc-msg-menu-trigger-im-row-42");
    assert.ok(msgMenuTrigger !== null, "Expected Valdi IM message menu trigger");
    await clickAct(msgMenuTrigger);
    const replyMenuItem = queryShadowById(container, "oc-msg-menu-item-im-row-42-reply");
    assert.ok(replyMenuItem !== null, "Expected Valdi Reply action inside IM message menu");
    await clickAct(replyMenuItem);
    assert.equal(selectedMenuAction, "reply");

    // IM dock status jump mention + active work popover
    const jumpMentionBtn = queryShadowById(container, "oc-im-jump-mention");
    const workPillBtn = queryShadowById(container, "oc-im-work-pill");
    assert.ok(jumpMentionBtn && workPillBtn, "Expected Valdi IM dock unread mention & work pills");
    await clickAct(jumpMentionBtn);
    assert.equal(jumpedMention, 1);
    await clickAct(workPillBtn);
    const workPopover = queryShadowById(container, "oc-im-work-popover");
    assert.ok(workPopover !== null && collectDeepText(workPopover).includes("Syncing channel index"));

    // Native Valdi Composer reply banner
    const replyBannerEl = queryShadowById(container, "oc-valdi-composer-reply");
    const cancelReplyBtn = queryShadowById(container, "oc-composer-cancel-reply");
    assert.ok(replyBannerEl !== null, "Expected native Valdi composer reply banner");
    assert.ok(collectDeepText(replyBannerEl).includes("Reply to Alice"));
    assert.ok(cancelReplyBtn !== null, "Expected Valdi composer cancel reply button");
    await clickAct(cancelReplyBtn);
    assert.equal(replyCancelled, 1);

    // Valdi Chat Switcher & Forward Modal
    const switcherCard = queryShadowById(container, "oc-im-switcher-item-grp-2");
    assert.ok(switcherCard !== null, "Expected Valdi chat switcher card");
    await clickAct(switcherCard);
    assert.equal(switchedChat, "grp-2");

    const forwardConfirm = queryShadowById(container, "oc-im-forward-confirm");
    assert.ok(forwardConfirm !== null, "Expected Valdi forward modal confirm button");
    await clickAct(forwardConfirm);
    assert.equal(confirmedForward, 1);
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    controller?.dispose();
    await flushRender(2);
    cleanup();
  }
});

// ---------------------------------------------------------------------------
// 10. Full-Page MobileNativeChatSurface Projection & Action Dispatch
// ---------------------------------------------------------------------------
test("MobileNativeChatSurface renders projected timeline items, header actions, turn actions, and composer in pure Valdi", async () => {
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    const sampleTimeline = buildSampleTimeline({ streaming: false });
    const intl = createIntl({ locale: "en-US", messages: enMessages }, createIntlCache());
    const projected = projectTimelineForMobileNativeChat({
      timeline: sampleTimeline,
      canForkTurn: true,
      canReviewTurnDiff: true,
      intl: intl as unknown as Parameters<typeof projectTimelineForMobileNativeChat>[0]["intl"],
    });

    assert.ok(
      projected.items.some((i) => i.kind === "user-message"),
      "Expected projected user-message item",
    );
    assert.ok(
      projected.items.some((i) => i.kind === "activity"),
      "Expected projected activity item",
    );
    assert.ok(
      projected.items.some((i) => i.kind === "assistant-text"),
      "Expected projected assistant-text item",
    );
    assert.ok(
      projected.items.some((i) => i.kind === "turn-actions"),
      "Expected projected turn-actions item",
    );

    const dispatched: Array<{ action: string; payload: Record<string, unknown> }> = [];
    await renderAct(
      root,
      <ValdiSurface
        component={MobileNativeChatSurface}
        style={{ width: "393px", height: "852px" }}
        viewModel={{
          conversationKey: "thread:mac:native-1",
          dark: false,
          touch: true,
          hasOlderHistory: true,
          header: {
            title: "Native Valdi Chat",
            subtitle: "/workspace/opencraft",
            showSidebarButton: true,
            showSearchButton: true,
            showNewChatButton: true,
            showRightPanelButton: true,
          },
          items: projected.items,
          activeTodo: projected.activeTodo,
          composer: {
            visible: true,
            value: "Ship 120fps native chat",
            bufferSync: { seq: 1, text: "Ship 120fps native chat", selection: [23, 23] },
            placeholder: "Ask anything…",
            isStreaming: false,
            attachmentsEnabled: true,
            addLabel: "Add",
            attachFilesLabel: "Attach files",
            modelLabel: "DeepSeek V4",
            effortLabel: "High",
            showPermissions: true,
            permissionsLabel: "Accept edits",
            stopVisible: false,
            primaryAction: "send",
            primaryActionLabel: "Send message",
            stopLabel: "Stop response",
            primaryDisabled: false,
          },
          labels: {
            sidebarButton: "Show sidebar",
            newChatButton: "New chat",
            searchButton: "Search conversations",
            rightPanelButton: "Tab overview",
            loadOlder: "Load earlier messages",
            loadingOlder: "Loading…",
            backToLatest: "Back to latest",
            copyCode: "Copy",
            copied: "Copied",
            copyCommand: "Copy command",
            copyOutput: "Copy output",
            copyResponse: "Copy response",
            copyMessage: "Copy message",
            forkTurn: "Branch from here",
            retryTurn: "Try again",
            hooksLabel: "Hooks",
            hooksSummary: "Hooks summary",
            reviewDiff: "View changes",
            showMoreFiles: "Show more files",
            showFewerFiles: "Show fewer files",
            writingPlan: "Writing plan…",
            copyPlan: "Copy plan",
            expandPlan: "Expand plan",
            collapsePlan: "Collapse",
            denyApproval: "Deny",
            otherOptionPlaceholder: "Other…",
            sendAnswer: "Send answer",
          },
          onAction: (action, payloadJson) => {
            dispatched.push({ action, payload: JSON.parse(payloadJson) as Record<string, unknown> });
          },
        }}
      />,
    );
    await flushRender(4);

    const renderedText = collectDeepText(container);
    assert.ok(renderedText.includes("Native Valdi Chat"), "Expected native chat header title");
    assert.ok(renderedText.includes("DeepSeek V4"), "Expected native composer model pill");

    const sidebarBtn = queryShadowById(container, "oc-native-chat-sidebar-btn");
    const newChatBtn = queryShadowById(container, "oc-native-chat-new-btn");
    const loadOlderBtn = queryShadowById(container, "oc-native-chat-load-older");
    const modelTrigger = queryShadowById(container, "oc-composer-model-trigger");
    const primarySendBtn = queryShadowById(container, "oc-composer-primary-send");
    assert.ok(
      sidebarBtn && newChatBtn && loadOlderBtn && modelTrigger && primarySendBtn,
      "Expected native header, history, model, and send controls",
    );

    await clickAct(sidebarBtn);
    await clickAct(newChatBtn);
    await clickAct(loadOlderBtn);
    await clickAct(modelTrigger);
    await clickAct(primarySendBtn);

    assert.deepEqual(
      dispatched.map((d) => d.action),
      ["open-sidebar", "new-chat", "load-older", "composer-open-model-picker", "composer-primary-action"],
      "Expected MobileNativeChatSurface to emit unified action events for header, history, model sheet, and submit",
    );
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

test("Valdi timeline UX polish: cross-block selection/copy formatting, streaming fade classes, richer code tokens, adaptive table widths, and math formatting", async () => {
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    // 1. Richer code highlighting roles (function, property, operator, type, keyword)
    const tsTokens = tokenizeCodeForValdi(
      '@Component\nexport const compute = (cfg: Config) => ({ "host": $HOME });',
      "ts",
    );
    const roles = new Set(tsTokens.map((t) => t.role));
    assert.ok(roles.has("function"), "Expected decorator/call to emit 'function' token role");
    assert.ok(roles.has("property"), "Expected JSON key / $HOME to emit 'property' token role");
    assert.ok(roles.has("operator"), "Expected => to emit 'operator' token role");
    assert.ok(roles.has("type"), "Expected Config to emit 'type' token role");
    assert.ok(roles.has("keyword"), "Expected export/const to emit 'keyword' token role");

    // 2. Inline math Unicode formatting & rich multi-block document compilation
    const md = [
      "First paragraph with inline math \\(x^2 + \\alpha \\le \\pi\\).",
      "",
      "- Bullet one",
      "- [x] Task completed",
      "",
      "> Quoted insight",
      "",
      "```ts",
      "const answer = 42;",
      "```",
      "",
      "| # | Description of the configuration parameter |",
      "| - | - |",
      "| 1 | Controls maximum reconnection backoff interval across sessions |",
      "",
      "$$\n\\frac{a + b}{2} \\ge \\sqrt{ab}\n$$",
    ].join("\n");
    const blocks = compileMarkdownToValdiBlocks(md);
    const firstPara = blocks[0];
    assert.equal(firstPara?.kind, "paragraph");
    if (firstPara?.kind === "paragraph") {
      const joined = firstPara.spans.map((s) => s.text).join("");
      assert.ok(joined.includes("x² + α ≤ π"), `Expected formatted inline math, got: ${joined}`);
    }

    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    // 3. Render streaming=true first -> tail blocks carry .oc-stream-block; native fallback formats display math
    await renderAct(
      root,
      <ValdiSurface
        component={ChatMessageSurface}
        viewModel={{
          id: "msg-ux-1",
          appearance: "assistant-stream",
          streaming: true,
          hasWebEmbedSlots: false,
          copyLabel: "Copy",
          copiedLabel: "Copied",
          onCopy: () => {},
          blocks,
        }}
      />,
    );
    await flushRender(4);

    const host = container.querySelector<HTMLElement>("[data-valdi-surface] > div");
    const sr = host?.shadowRoot;
    assert.ok(sr, "Expected ShadowRoot for ChatMessageSurface");
    assert.ok(
      sr.querySelectorAll(".oc-stream-block").length > 0,
      "Streaming ChatDocumentView should mark active tail blocks with .oc-stream-block",
    );
    assert.ok(
      collectDeepText(container).includes("(a + b)/2 ≥ √(ab)"),
      "Non-Web display math fallback should format readable Unicode math",
    );

    // Adaptive table column metrics: narrow '#' column has smaller minWidth than wide Description column
    const firstRow = sr.querySelector<HTMLElement>(".oc-chat-tr");
    const tableCells = firstRow
      ? Array.from(firstRow.children).filter(
          (el): el is HTMLElement => el instanceof dom.window.HTMLElement && el.classList.contains("oc-chat-td"),
        )
      : [];
    assert.equal(tableCells.length, 2, "Expected 2 header cells");
    const col0MinW = Number.parseFloat(tableCells[0]!.style.minWidth || "0");
    const col1MinW = Number.parseFloat(tableCells[1]!.style.minWidth || "0");
    assert.ok(
      col0MinW > 0 && col1MinW > col0MinW + 40,
      `Expected wide description column minWidth (${col1MinW}) > narrow '#' column (${col0MinW})`,
    );

    // 4. Settle streaming=false -> .oc-stream-block is removed
    await renderAct(
      root,
      <ValdiSurface
        component={ChatMessageSurface}
        viewModel={{
          id: "msg-ux-1",
          appearance: "assistant-stream",
          streaming: false,
          hasWebEmbedSlots: false,
          copyLabel: "Copy",
          copiedLabel: "Copied",
          onCopy: () => {},
          blocks,
        }}
      />,
    );
    await flushRender(3);
    assert.equal(
      sr.querySelectorAll(".oc-stream-block").length,
      0,
      "Settled ChatDocumentView must clear .oc-stream-block classes",
    );

    // 5. Cross-block DOM Range selection & copy event across paragraph + list + quote + code + table
    const docEl = sr.querySelector<HTMLElement>(".oc-chat-doc");
    assert.ok(docEl, "Expected .oc-chat-doc root");
    const fullRange = dom.window.document.createRange();
    fullRange.selectNodeContents(docEl);
    (sr as unknown as { getSelection?: () => unknown }).getSelection = () => ({
      isCollapsed: false,
      anchorNode: docEl,
      anchorOffset: 0,
      focusNode: docEl,
      focusOffset: docEl.childNodes.length,
      rangeCount: 1,
      getRangeAt: () => fullRange,
      removeAllRanges: () => {},
    });

    let copiedPlain = "";
    const copyEvent = new dom.window.Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(copyEvent, "clipboardData", {
      value: {
        setData: (mime: string, data: string) => {
          if (mime === "text/plain") copiedPlain = data;
        },
      },
    });
    docEl.dispatchEvent(copyEvent);

    assert.ok(copyEvent.defaultPrevented, "Copy event on .oc-chat-doc should format structured plain text");
    assert.ok(
      copiedPlain.includes("First paragraph with inline math x² + α ≤ π.\n\n- Bullet one\n- [x] Task completed"),
      `Expected paragraph break + bullet/task markers in copied text:\n${copiedPlain}`,
    );
    assert.ok(
      copiedPlain.includes("> Quoted insight"),
      `Expected '> ' blockquote prefix in copied text:\n${copiedPlain}`,
    );
    assert.ok(
      copiedPlain.includes("const answer = 42;") && !copiedPlain.includes("tsCopy"),
      `Expected clean code body without 'ts' / 'Copy' header chrome:\n${copiedPlain}`,
    );
    assert.ok(
      copiedPlain.includes("1\tControls maximum reconnection backoff interval across sessions"),
      `Expected tab-separated table cells:\n${copiedPlain}`,
    );
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

test("unified ChatTurnSurface mounts one ShadowRoot per assistant frame, supports deep search & cross-segment copy, and shares disclosures with Web", async () => {
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    const turnId = "turn-unified-1" as TurnId;
    const multiSegmentTimeline: TimelineSnapshot = {
      key: createConversationKey("local" as never, "thread-unified" as never),
      revision: 1,
      phase: "live",
      authoritative: true,
      anchorFrameIds: new Map([[`turn:${turnId}`, "frame-asst-u1"]]),
      frames: [
        {
          id: "frame-user-u1",
          type: "user",
          turnId,
          status: "complete",
          durationMs: null,
          hookStats: null,
          anchors: [{ type: "turn", id: turnId }],
          blocks: [
            {
              id: "u-msg-1",
              type: "user-message",
              sourceItemIds: ["item-u-1" as ItemId],
              message: "Audit reconnection flow and summarize",
              content: [{ type: "text", text: "Audit reconnection flow and summarize", textElements: [] }],
              attachments: [],
              clientId: null,
              steeringStatus: null,
              deliveryStatus: "sent",
              messageKind: "user",
              sentAtMs: 1_710_000_000_000,
              referencesPriorConversation: false,
              reviewMode: false,
              pullRequestFixMode: false,
              autoResolveSync: false,
              goal: false,
              hookFeedback: false,
              commentCount: 0,
              hasExternalAttachments: false,
            },
          ],
        },
        {
          id: "frame-asst-u1",
          type: "assistant",
          turnId,
          status: "complete",
          durationMs: 420,
          workStatus: { id: "w-u1", status: "worked", startedAtMs: 1_710_000_000_000, completedAtMs: 1_710_000_000_420 },
          changeSummary: null,
          hookStats: null,
          anchors: [{ type: "turn", id: turnId }],
          blocks: [
            {
              id: "cmd-turn-1",
              type: "command-execution",
              callId: "c-u1",
              processId: null,
              turnInProgress: false,
              sourceItemIds: ["item-cmd-u1" as ItemId],
              command: "npm run test:host-connection",
              cwd: "/repo",
              status: "complete",
              exitCode: 0,
              durationMs: 420,
              startedAtMs: null,
              output: "PASS host-connection (14 tests)",
              resultMissing: false,
              actions: [],
              automaticApprovalReviews: [],
              historyDetail: false,
            } as CommandExecutionTimelineBlock,
            {
              id: "text-seg-1",
              type: "text",
              sourceItemIds: ["item-seg-1" as ItemId],
              text: "Intro segment before plan.",
              streaming: false,
              completed: true,
              sentAtMs: 1_710_000_000_200,
              phase: "final_answer",
            },
            {
              id: "plan-seg-1",
              type: "plan",
              sourceItemIds: ["item-plan-1" as ItemId],
              text: "1. Converge turn surface\n2. Verify cross-segment copy",
              completed: true,
            },
            {
              id: "text-seg-2",
              type: "text",
              sourceItemIds: ["item-seg-2" as ItemId],
              text: "Conclusion segment after verification.",
              streaming: false,
              completed: true,
              sentAtMs: 1_710_000_000_420,
              phase: "final_answer",
            },
            {
              id: "text-seg-aq",
              type: "text",
              sourceItemIds: ["item-seg-aq" as ItemId],
              text: "",
              streaming: false,
              completed: true,
              sentAtMs: 1_710_000_000_430,
              phase: "final_answer",
              asyncQuestions: [
                {
                  id: "aq-1",
                  title: "Apply cleanup to standalone controller too?",
                  options: ["Yes, unify both", "Web only"],
                },
              ],
            },
          ],
        },
      ],
    } as unknown as TimelineSnapshot;

    function EngineHarness({ engine }: { readonly engine: TimelineEngineKind }) {
      return (
        <IntlProvider locale="en-US" messages={enMessages}>
          <TimelineBlockRendererProvider registry={testTimelineRegistry}>
            <TimelineEngineProvider value={engine}>
              <Conversation
                detailLevel="STEPS_COMMANDS"
                scrollPolicy="natural"
                timeline={multiSegmentTimeline}
              />
            </TimelineEngineProvider>
          </TimelineBlockRendererProvider>
        </IntlProvider>
      );
    }

    await renderAct(root, <EngineHarness engine="valdi" />);
    await flushRender(4);

    // 1. Entire Assistant Frame body mounts inside a SINGLE ValdiSurface ShadowRoot!
    const asstFrame = container.querySelector<HTMLElement>(".thread-frame--assistant");
    assert.ok(asstFrame, "Expected .thread-frame--assistant");
    const bodySurfaces = asstFrame.querySelectorAll(
      ".opencraft-chat-document--valdi [data-valdi-surface]",
    );
    assert.equal(
      bodySurfaces.length,
      1,
      "Expected all segments of Assistant Frame body to share 1 unified ChatTurnSurface",
    );

    // 2. Deep ShadowRoot search anchor lookup (`findConversationItemElement`) resolves `item-seg-2`!
    const deepMatch = findConversationItemElement(container, "item-seg-2");
    assert.ok(
      deepMatch !== null && deepMatch.classList.contains("oc-turn-segment"),
      "findConversationItemElement must locate .oc-turn-segment inside ChatTurnSurface ShadowRoot",
    );

    // 3. Cross-segment copy inside unified ShadowRoot formats both intro & conclusion segments cleanly
    const turnHost = asstFrame.querySelector<HTMLElement>(
      ".opencraft-chat-document--valdi [data-valdi-surface] > div",
    );
    const turnSr = turnHost?.shadowRoot;
    assert.ok(turnSr, "Expected unified ShadowRoot on ChatTurnSurface");
    const turnDoc = turnSr.querySelector<HTMLElement>(".oc-chat-turn");
    assert.ok(turnDoc, "Expected .oc-chat-turn root");

    const range = dom.window.document.createRange();
    range.selectNodeContents(turnDoc);
    (turnSr as unknown as { getSelection?: () => unknown }).getSelection = () => ({
      isCollapsed: false,
      anchorNode: turnDoc,
      anchorOffset: 0,
      focusNode: turnDoc,
      focusOffset: turnDoc.childNodes.length,
      rangeCount: 1,
      getRangeAt: () => range,
      removeAllRanges: () => {},
    });
    let copiedTurnText = "";
    const copyEv = new dom.window.Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(copyEv, "clipboardData", {
      value: {
        setData: (mime: string, data: string) => {
          if (mime === "text/plain") copiedTurnText = data;
        },
      },
    });
    turnDoc.dispatchEvent(copyEv);
    assert.ok(copyEv.defaultPrevented, "Expected structured copy across ChatTurnSurface");
    assert.ok(
      copiedTurnText.includes("Intro segment before plan.") &&
        copiedTurnText.includes("Conclusion segment after verification."),
      `Expected both segments in unified copy output:\n${copiedTurnText}`,
    );

    // 4. Expand outer activity + command row in Valdi -> switch live to Web -> CommandBlock stays expanded!
    const outerActBtn = queryShadowSelector(asstFrame, '[id^="oc-activity-outer-"]');
    if (outerActBtn && outerActBtn.getAttribute("aria-expanded") === "false") {
      await clickAct(outerActBtn);
    }
    const groupActBtn = queryShadowSelector(asstFrame, '[id^="oc-activity-group-"]');
    if (groupActBtn && groupActBtn.getAttribute("aria-expanded") === "false") {
      await clickAct(groupActBtn);
    }
    const cmdRowBtn = queryShadowSelector(asstFrame, '[id="oc-cmd-row-cmd-turn-1"]');
    assert.ok(cmdRowBtn, "Expected command row button in ChatTurnSurface");
    await clickAct(cmdRowBtn);
    assert.equal(cmdRowBtn.getAttribute("aria-expanded"), "true");

    await renderAct(root, <EngineHarness engine="web" />);
    await flushRender(4);
    assert.ok(
      container.textContent?.includes("PASS host-connection (14 tests)"),
      `Expanding command row in Valdi must persist across live switch to Web via CommandViewStateContext. Got: ${container.textContent}`,
    );

    // 5. Verify O(1) bridge streaming & settled turn cache + AsyncQuestion projection
    const intl = createIntl({ locale: "en-US", messages: enMessages }, createIntlCache());
    const streamingSessions = new Map<string, ChatDocumentStreamingSession>();
    const settledTurnCache = new WeakMap();
    const proj1 = projectTimelineForMobileNativeChat({
      timeline: multiSegmentTimeline,
      streamingSessions,
      settledTurnCache,
      canAnswerAsyncQuestions: true,
      intl,
    });
    assert.equal(streamingSessions.size, 3, "Expected 3 per-block ChatDocumentStreamingSessions");
    assert.ok(
      proj1.items.some((it) => it.kind === "interaction" && it.id === "aq-1"),
      "Expected AsyncQuestion projected as kind='interaction' on MobileNativeChatTimelineItem",
    );
    const proj2 = projectTimelineForMobileNativeChat({
      timeline: multiSegmentTimeline,
      streamingSessions,
      settledTurnCache,
      canAnswerAsyncQuestions: true,
      intl,
    });
    assert.equal(proj2.items.length, proj1.items.length);
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

test("MobileNativeChatSurface retains disclosure state across conversation switches and NativeAppServerController enforces strict protocol truth", async () => {
  const valdiBundle = (await import(
    "../../packages/design-system-web/vendor/valdi-web/valdi-web-bundle.mjs"
  )) as unknown as {
    buildComposerSuggestions: (
      text: string,
      models: readonly unknown[],
    ) => unknown;
    markdownToValdiBlocks: (
      markdown: string,
      keyPrefix: string,
    ) => readonly import("@opencraft/design-system-web/valdi").ChatValdiDocBlock[];
    projectServerTurnsToTimeline: (
      threadKey: string,
      turnsRaw: readonly unknown[],
      copy: { chat: { labels: import("@opencraft/design-system-web/valdi").MobileNativeChatLabels } },
    ) => readonly import("@opencraft/design-system-web/valdi").MobileNativeChatTimelineItem[];
    resolveNativeAppCopy: (locale?: string) => {
      chat: { labels: import("@opencraft/design-system-web/valdi").MobileNativeChatLabels };
    };
  };
  const {
    buildComposerSuggestions,
    markdownToValdiBlocks,
    projectServerTurnsToTimeline,
    resolveNativeAppCopy,
  } = valdiBundle;

  // 1. Standalone Valdi controller: no fake @file mentions, real GFM table + inline math, clientId dedupe
  assert.equal(
    buildComposerSuggestions("@ag", []),
    null,
    "Standalone NativeAppServerController must not fabricate fake @AGENTS.md file mentions",
  );
  const mdBlocks = markdownToValdiBlocks(
    "Inline math \\(x^2 + \\alpha\\)\n\n| Key | Value |\n| --- | --- |\n| retry | 3 |",
    "test-md",
  );
  assert.equal(mdBlocks.length, 2);
  assert.equal(mdBlocks[0]?.kind, "paragraph");
  if (mdBlocks[0]?.kind === "paragraph") {
    const joined = mdBlocks[0].spans.map((s) => s.text).join("");
    assert.ok(joined.includes("x² + α"), `Expected formatted inline math, got: ${joined}`);
  }
  assert.equal(mdBlocks[1]?.kind, "table");

  const copy = resolveNativeAppCopy("en-US");
  const settledTurn = {
    id: "turn-s1",
    status: "completed",
    items: [
      { id: "u-local", clientId: "cid-42", type: "userMessage", text: "Hello native" },
      { id: "u-echo", clientId: "cid-42", type: "userMessage", text: "Hello native" },
      { id: "a-1", type: "agentMessage", text: "Server reply" },
    ],
  };
  const items1 = projectServerTurnsToTimeline("srv:t1", [settledTurn], copy);
  const userItems = items1.filter((it) => it.kind === "user-message");
  assert.equal(userItems.length, 1, "Duplicate userMessage with identical clientId must be deduplicated");
  const items2 = projectServerTurnsToTimeline("srv:t1", [settledTurn], copy);
  assert.equal(items2[0], items1[0], "Settled turn projection must hit WeakMap cache");

  // 2. MobileNativeChatSurface retains expanded activity state across thread switches
  const { dom, cleanup } = installDomEnvironment();
  let root: Root | null = null;
  try {
    const container = dom.window.document.getElementById("root")!;
    root = createRoot(container);

    const makeChatProps = (convKey: string) => ({
      conversationKey: convKey,
      dark: false,
      touch: true,
      header: { title: convKey, isStreaming: false },
      items: [
        {
          kind: "activity" as const,
          key: `${convKey}-act-1`,
          id: `${convKey}-act-1`,
          showOuterToggle: true,
          initialOuterOpen: false,
          outerWorking: false,
          outerHeaderLabel: "Ran 2 commands",
          preToggleGroups: [],
          bodyGroups: [
            {
              id: `${convKey}-grp-1`,
              standalone: false,
              headerText: "Commands",
              icon: "terminal" as const,
              running: false,
              canExpand: true,
              open: true,
              rows: [
                {
                  kind: "command" as const,
                  id: `${convKey}-cmd-1`,
                  state: "completed" as const,
                  summary: "git status",
                  command: "git status",
                  cwd: null,
                  exitCode: 0,
                  durationLabel: null,
                  outputPreview: "clean",
                  canExpand: true,
                },
              ],
            },
          ],
          inlineSubagentRow: null,
        },
      ],
      composer: {
        visible: true,
        value: "",
        isStreaming: false,
        primaryAction: "send" as const,
        primaryActionLabel: "Send",
        primaryDisabled: true,
      },
      labels: copy.chat.labels,
    });

    await renderAct(
      root,
      <ValdiSurface component={MobileNativeChatSurface} viewModel={makeChatProps("conv-alpha")} />,
    );
    await flushRender(3);

    const outerBtnBefore = queryShadowSelector(container, '[id="oc-activity-outer-conv-alpha-act-1"]');
    assert.equal(outerBtnBefore?.getAttribute("aria-expanded"), "false");
    await clickAct(outerBtnBefore!);
    assert.equal(outerBtnBefore?.getAttribute("aria-expanded"), "true");

    // Switch to conv-beta, then back to conv-alpha:
    await renderAct(
      root,
      <ValdiSurface component={MobileNativeChatSurface} viewModel={makeChatProps("conv-beta")} />,
    );
    await flushRender(2);
    await renderAct(
      root,
      <ValdiSurface component={MobileNativeChatSurface} viewModel={makeChatProps("conv-alpha")} />,
    );
    await flushRender(2);

    const outerBtnRestored = queryShadowSelector(container, '[id="oc-activity-outer-conv-alpha-act-1"]');
    assert.equal(
      outerBtnRestored?.getAttribute("aria-expanded"),
      "true",
      "MobileNativeChatSurface LRU cache must restore expanded activity state when switching back to conv-alpha",
    );
  } finally {
    await React.act(async () => {
      root?.unmount();
    });
    await flushRender(2);
    cleanup();
  }
});

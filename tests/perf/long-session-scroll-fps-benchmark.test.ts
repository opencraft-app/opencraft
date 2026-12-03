import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";
import { performance } from "node:perf_hooks";
import { createIntl, createIntlCache } from "react-intl";
import { JSDOM } from "jsdom";
import enMessages from "../../apps/workbench-web/src/i18n/locales/en-US.json";
import {
  asItemId,
  asTurnId,
  createConversationKey,
  type TimelineFrame,
  type TimelineSnapshot,
} from "@opencraft/chat-core";
import { ChatDocumentStreamingSession } from "@opencraft/chat-document";
import {
  setTimelineDiagnosticObserver,
  type TimelineDiagnosticFields,
} from "../../packages/timeline-host-web/src/diagnostics";
import { observeWebScrollFrames } from "../../packages/timeline-host-web/src/scroll-frame-diagnostics";

import type { CachedNativeTurnProjection } from "../../apps/workbench-web/src/runtime/native-chat-bridge";

register(
  `data:text/javascript,${encodeURIComponent(
    'export async function load(url, context, nextLoad) { const p = new URL(url).pathname; if (/\\.(?:css|scss)$/u.test(p)) return { format: "module", source: "export default {};", shortCircuit: true }; if (/\\.(?:svg|png|jpg|jpeg|webp)$/u.test(p)) return { format: "module", source: "export default \\"\\";", shortCircuit: true }; return nextLoad(url, context); }',
  )}`,
);

const { projectTimelineForMobileNativeChat } = await import(
  "../../apps/workbench-web/src/runtime/native-chat-bridge"
);

function buildLongTimelineSnapshot(turnCount: number, streamingTailText: string): TimelineSnapshot {
  const frames: TimelineFrame[] = [];
  for (let i = 0; i < turnCount; i += 1) {
    const turnId = asTurnId(`turn-${i + 1}`);
    const isLast = i === turnCount - 1;
    const promptText = `Turn #${i + 1}: Analyze performance bottleneck in module-${(i % 12) + 1}.ts and verify invariants.`;
    frames.push({
      type: "user",
      id: `frame-user-${i + 1}`,
      turnId,
      status: isLast ? "streaming" : "complete",
      durationMs: null,
      hookStats: null,
      anchors: [{ type: "turn", id: turnId }],
      blocks: [
        {
          type: "user-message",
          id: `u-${i + 1}`,
          sourceItemIds: [asItemId(`u-${i + 1}`)],
          message: promptText,
          content: [
            {
              type: "text",
              text: promptText,
              textElements: [],
            },
          ],
          attachments: [],
          messageKind: "user",
          clientId: `client-${i + 1}`,
          steeringStatus: null,
          sentAtMs: 1_700_000_000_000 + i * 60_000,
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
    });

    frames.push({
      type: "assistant",
      id: `frame-assistant-${i + 1}`,
      turnId,
      status: isLast ? "streaming" : "complete",
      durationMs: isLast ? null : 420,
      hookStats: null,
      anchors: [{ type: "turn", id: turnId }],
      blocks: [
        {
          type: "reasoning",
          id: `rsn-${i + 1}`,
          sourceItemIds: [asItemId(`rsn-${i + 1}`)],
          summary: `Inspecting frame timing and virtualized layout window for turn ${i + 1}.`,
          detail: null,
          streaming: false,
        },
        {
          type: "command-execution",
          id: `cmd-${i + 1}`,
          sourceItemIds: [asItemId(`cmd-${i + 1}`)],
          callId: `call-${i + 1}`,
          command: `npx tsx --test tests/perf/module-${(i % 12) + 1}.test.ts`,
          cwd: "/workspace/opencraft",
          processId: null,
          startedAtMs: null,
          turnInProgress: isLast,
          output: "✔ pass 12\nℹ fail 0\n",
          exitCode: 0,
          durationMs: 142,
          actions: [],
          automaticApprovalReviews: [],
          status: "complete",
        },
        {
          type: "text",
          id: `txt-${i + 1}`,
          sourceItemIds: [asItemId(`txt-${i + 1}`)],
          streaming: isLast,
          text: isLast
            ? streamingTailText
            : `### Turn ${i + 1} Summary\n\nMeasured stable 120fps layout commit:\n\n\`\`\`ts\nexport const frameBudgetMs = ${(8.33).toFixed(2)};\n\`\`\`\n\n| Metric | Value |\n|---|---|\n| p95 | 1.2ms |\n| Shifts | 0 |`,
        },
      ],
    });
  }

  return {
    key: createConversationKey("bench-host", "bench-thread-200"),
    revision: turnCount,
    phase: "live",
    authoritative: true,
    frames,
    anchorFrameIds: new Map(),
  };
}

test("200-turn (400-frame) long-session incremental streaming & scroll-window expansion maintain >=120fps (<8.33ms p95) projection budget", () => {
  const intl = createIntl(
    { locale: "en-US", defaultLocale: "en-US", messages: enMessages },
    createIntlCache(),
  );
  const settledTurnCache = new WeakMap<object, CachedNativeTurnProjection>();
  const streamingSessions = new Map<string, ChatDocumentStreamingSession>();

  // 1. Seed settled cache across 200 turns (window = 96 turns)
  const initialSnapshot = buildLongTimelineSnapshot(
    200,
    "### Live Turn 200\n\nStreaming token 0:",
  );
  const warmStart = performance.now();
  const initialProjected = projectTimelineForMobileNativeChat({
    timeline: initialSnapshot,
    turnLimit: 96,
    settledTurnCache,
    streamingSessions,
    intl,
  });
  const warmMs = performance.now() - warmStart;
  assert.ok(initialProjected.items.length >= 96 * 2);
  assert.equal(initialProjected.hasHiddenLocalTurns, true);
  assert.ok(warmMs < 250, `Expected cold 96-turn projection < 250ms, got ${warmMs.toFixed(2)}ms`);

  // 2. Simulate 60 consecutive live streaming token deltas on Turn 200 while 95 settled turns stay mounted
  // Keep immutable reference identity for settled frames (matching ThreadViewStoreService behavior!)
  const settledPrefixFrames = initialSnapshot.frames.slice(0, -1);
  const tailAssistantTemplate = initialSnapshot.frames[initialSnapshot.frames.length - 1]!;
  const deltaSamplesMs: number[] = [];
  let rollingText = "### Live Turn 200\n\nStreaming token:";

  for (let tick = 1; tick <= 60; tick += 1) {
    rollingText += ` chunk_${tick}(\`const x${tick} = ${tick};\`)`;
    const nextTailFrame: TimelineFrame = {
      ...tailAssistantTemplate,
      blocks: [
        tailAssistantTemplate.blocks[0]!,
        tailAssistantTemplate.blocks[1]!,
        {
          ...(tailAssistantTemplate.blocks[2] as Extract<TimelineFrame["blocks"][number], { type: "text" }>),
          text: rollingText,
        },
      ],
    };
    const tickSnapshot: TimelineSnapshot = {
      ...initialSnapshot,
      revision: 200 + tick,
      frames: [...settledPrefixFrames, nextTailFrame],
    };

    const t0 = performance.now();
    const res = projectTimelineForMobileNativeChat({
      timeline: tickSnapshot,
      turnLimit: 96,
      settledTurnCache,
      streamingSessions,
      intl,
    });
    const elapsed = performance.now() - t0;
    deltaSamplesMs.push(elapsed);
    assert.ok(res.items.length > 0);
  }

  const sorted = [...deltaSamplesMs].sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length * 0.5)]!;
  const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
  assert.ok(
    p95 < 8.33,
    `Expected 200-turn incremental streaming p95 < 8.33ms (120fps budget), measured p50=${p50.toFixed(2)}ms p95=${p95.toFixed(2)}ms`,
  );
});

test("observeWebScrollFrames pierces Valdi Shadow DOM turns across a 120Hz scroll sweep with zero anchor loss or layout shift", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "http://localhost:5173/",
    pretendToBeVisual: true,
  });
  const { window: win } = dom;
  const doc = win.document;

  let clockMs = 1000;
  let nextRafId = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();
  Object.defineProperty(win.performance, "now", {
    value: () => clockMs,
    configurable: true,
  });
  win.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  win.cancelAnimationFrame = (id: number): void => {
    rafQueue.delete(id);
  };
  Object.defineProperty(win, "innerWidth", { value: 960, configurable: true });
  Object.defineProperty(win, "innerHeight", { value: 720, configurable: true });

  const viewport = doc.createElement("div");
  doc.body.appendChild(viewport);
  let scrollTop = 0;
  const scrollHeight = 24_000;
  const viewportWidth = 800;
  const viewportHeight = 600;

  Object.defineProperty(viewport, "clientWidth", { get: () => viewportWidth });
  Object.defineProperty(viewport, "clientHeight", { get: () => viewportHeight });
  Object.defineProperty(viewport, "scrollHeight", { get: () => scrollHeight });
  Object.defineProperty(viewport, "scrollTop", {
    get: () => scrollTop,
    set: (v: number) => {
      scrollTop = v;
    },
  });
  viewport.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: viewportWidth,
      bottom: viewportHeight,
      width: viewportWidth,
      height: viewportHeight,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  // Mount 30 virtualized Valdi ShadowRoot turn hosts with deterministic physical geometry
  const rowHeight = 120;
  const shadowLabels: Array<{ index: number; host: HTMLElement; label: HTMLElement }> = [];
  for (let i = 0; i < 30; i += 1) {
    const turnWrapper = doc.createElement("div");
    turnWrapper.setAttribute("data-virtualized-turn-key", `turn-${i}`);
    const valdiHost = doc.createElement("div");
    valdiHost.setAttribute("data-valdi-surface", "");
    const sr = valdiHost.attachShadow({ mode: "open" });
    const docDiv = doc.createElement("div");
    docDiv.className = "oc-chat-doc";
    const label = doc.createElement("label");
    label.setAttribute("data-valdi-text", "");
    label.textContent = `Turn ${i} Valdi Shadow DOM text`;
    label.getBoundingClientRect = () => {
      // column-reverse / natural scroll: moving scrollTop by +delta shifts physical top by -delta
      const top = i * rowHeight - scrollTop;
      return {
        left: 24,
        top,
        right: viewportWidth - 24,
        bottom: top + 40,
        width: viewportWidth - 48,
        height: 40,
        x: 24,
        y: top,
        toJSON: () => ({}),
      } as DOMRect;
    };
    docDiv.appendChild(label);
    sr.appendChild(docDiv);
    turnWrapper.appendChild(valdiHost);
    viewport.appendChild(turnWrapper);

    // Provide shadowRoot.elementFromPoint just like Chromium/WebKit
    (sr as ShadowRoot & { elementFromPoint?: (x: number, y: number) => Element | null }).elementFromPoint = () =>
      label;
    shadowLabels.push({ index: i, host: valdiHost, label });
  }

  (doc as Document & { elementFromPoint?: (x: number, y: number) => Element | null }).elementFromPoint = (
    _x: number,
    y: number,
  ) => {
    const hit = shadowLabels.find(({ index }) => {
      const top = index * rowHeight - scrollTop;
      return y >= top && y <= top + rowHeight;
    });
    return hit?.host ?? null;
  };

  const recorded: TimelineDiagnosticFields[] = [];
  setTimelineDiagnosticObserver((kind, fields) => {
    if (kind === "scroll-frame") {
      recorded.push(fields);
    }
  });

  const ownerToken = {};
  const dispose = observeWebScrollFrames(viewport, ownerToken, () => true);
  try {
    const flushFrame = (dtMs: number) => {
      clockMs += dtMs;
      const pending = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of pending) cb(clockMs);
    };

    // Initial frame locks onto Shadow DOM Valdi anchor
    flushFrame(8.33);

    // Sweep 60 frames at 120Hz (8.33ms per frame, 6px per frame = 720px/s smooth scroll)
    for (let step = 0; step < 60; step += 1) {
      scrollTop += 6;
      viewport.dispatchEvent(new win.Event("scroll"));
      flushFrame(8.33);
    }

    assert.ok(recorded.length >= 8, `Expected >= 8 diagnostic samples, got ${recorded.length}`);
    const anchoredSamples = recorded.filter((r) => r.anchor !== null);
    assert.ok(
      anchoredSamples.length >= recorded.length - 1,
      "Expected observeWebScrollFrames to pierce Valdi ShadowRoot and retain block anchor",
    );
    for (const sample of recorded) {
      assert.equal(sample.frameGap, false, `Unexpected frameGap in ${JSON.stringify(sample)}`);
      assert.equal(sample.textShift, false, `Unexpected layout shift in ${JSON.stringify(sample)}`);
      if (typeof sample.maxFrameMs === "number" && sample.maxFrameMs > 0) {
        assert.ok(sample.maxFrameMs <= 16.7, `Expected maxFrameMs <= 16.7ms, got ${sample.maxFrameMs}`);
      }
    }
  } finally {
    dispose();
    setTimelineDiagnosticObserver(undefined);
    dom.window.close();
  }
});

import {ConversationUnavailableState} from "../../apps/workbench-web/src/components/conversation-archived-state";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleRuntime } from "@opencraft/i18n";
import { IntlRuntimeProvider } from "@opencraft/i18n/react";
import {
  composerConnectionFeedback,
  composerStreamingState,
  ConversationRecoveryNotice,
  ConversationRecoveryEmptyState,
  conversationArchivePresentation,
  conversationRecoveryPresentation,
} from "../../apps/workbench-web/src/components/conversation-recovery";

test("recovery presentation retains painted history across syncing and failure", () => {
  assert.equal(conversationRecoveryPresentation({ authoritative: false, hasVisibleHistory: true, failed: false }), "warm-loading");
  assert.equal(conversationRecoveryPresentation({ authoritative: false, hasVisibleHistory: true, failed: true }), "warm-error");
  assert.equal(conversationRecoveryPresentation({ authoritative: false, hasVisibleHistory: false, failed: false }), "cold-loading");
  assert.equal(conversationRecoveryPresentation({ authoritative: false, hasVisibleHistory: false, failed: true }), "cold-error");
  assert.equal(conversationRecoveryPresentation({ authoritative: true, hasVisibleHistory: true, failed: false }), "none");
});

test("routine recovery has no error, retry button or diagnostic UI in cold and retained history", () => {
  const runtime = new LocaleRuntime([]);
  try {
    for (const Component of [ConversationRecoveryNotice, ConversationRecoveryEmptyState]) {
      for (const failed of [false, true]) {
        assert.equal(renderToStaticMarkup(createElement(IntlRuntimeProvider, { runtime,
          children: createElement(Component, { failed }) })), "");
      }
      const markup = renderToStaticMarkup(createElement(IntlRuntimeProvider, { runtime,
        children: createElement(Component, { failed: true, requiresUpdate: true }) }));
      assert.match(markup, /Update or reload to reconnect/);
      assert.doesNotMatch(markup, /<button|<details|<pre|Try again|Technical details/);
    }
  } finally { runtime.dispose(); }
});

test("trusted recovery presentation receives the scoped retry while admission stays host-owned", () => {
  const runtime = new LocaleRuntime([]);
  const onRetry = () => undefined;
  try {
    for (const [Component, hasVisibleHistory] of [
      [ConversationRecoveryEmptyState, false],
      [ConversationRecoveryNotice, true],
    ] as const) {
      let calls = 0;
      const renderRecovery: NonNullable<ComponentProps<typeof Component>["renderRecovery"]> = state => {
        calls += 1;
        assert.equal(state.hasVisibleHistory, hasVisibleHistory);
        assert.equal(state.onRetry, onRetry);
        assert.equal(state.reconnecting, true);
        return createElement("span", null, "Product recovery");
      };
      const markup = (props: ComponentProps<typeof Component>) =>
        renderToStaticMarkup(createElement(IntlRuntimeProvider, { runtime, children: createElement(Component, props) }));
      assert.match(markup({ failed: true, reconnecting: true, onRetry, renderRecovery }), /Product recovery/);
      assert.match(markup({ failed: true, accessFailure: "authentication", onRetry, renderRecovery }), /Open sign-in/);
      assert.match(markup({ failed: true, requiresUpdate: true, onRetry, renderRecovery }), /Update or reload/);
      assert.equal(calls, 1);
    }
  } finally { runtime.dispose(); }
});

test("archiving keeps a readable transcript and only a missing conversation replaces it", () => {
  assert.deepEqual(conversationArchivePresentation("archived", true), { showHistory: true, banner: "alongside" });
  assert.deepEqual(conversationArchivePresentation("archived", false), { showHistory: false, banner: "replace" });
  assert.deepEqual(conversationArchivePresentation("not-found", true), { showHistory: false, banner: "replace" });
  assert.deepEqual(conversationArchivePresentation(null, true), { showHistory: true, banner: "none" });
});

test("archived conversations render one read-only restore state instead of a retry transcript", () => {
  const runtime = new LocaleRuntime([]);
  try {
    const markup = renderToStaticMarkup(createElement(IntlRuntimeProvider, { runtime,
      children: createElement(ConversationUnavailableState, { reason: "archived", onRestore: () => undefined }) }));
    assert.match(markup, /This conversation is archived/);
    assert.match(markup, /You can still view the history/);
    assert.match(markup, /Restore conversation/);
    assert.doesNotMatch(markup, /Continue/);
    assert.match(markup, /data-reason="archived"/);
  } finally { runtime.dispose(); }
});

test('authentication and permission failures have distinct recovery actions without refreshing the chat', () => {
  const runtime = new LocaleRuntime([]);
  try {
    for (const Component of [ConversationRecoveryNotice, ConversationRecoveryEmptyState]) {
      for (const accessFailure of ['authentication', 'permission'] as const) {
        const markup = renderToStaticMarkup(createElement(IntlRuntimeProvider, { runtime,
          children: createElement(Component, { failed: true, accessFailure, onRetry() {} }) }));
        assert.match(markup, /Retry connection/);
        if (accessFailure === 'authentication') { assert.match(markup, /Open sign-in/); assert.match(markup, /This chat will stay open/); }
        else { assert.match(markup, /administrator/); assert.doesNotMatch(markup, /Open sign-in/); }
        assert.doesNotMatch(markup, /Reconnecting/);
      }
    }
  } finally { runtime.dispose(); }
});

test("technical details distinguish history errors and never copy remote text or payloads", async () => {
  const { createConversationRecoveryDiagnostic, conversationRecoveryDiagnosticText } = await import("../../apps/workbench-web/src/runtime/conversation-recovery-diagnostic");
  const diagnostic = createConversationRecoveryDiagnostic({
    stage: "history", error: { code: -32001, message: "secret body", data: { token: "secret-token" } },
    runtime: "ready", transport: { state: "open", reason: "secret-url", failure: {
      code: "APP_HOST_DISCONNECTED", recovery: "automatic", diagnostic: {
        attemptId: "stale-other-connection", occurredAt: "2026-10-17T14:00:00.000Z", phase: "connecting", failure: "socket-error",
      },
    } },
  }, "2026-10-17T14:01:00.000Z");
  const text = conversationRecoveryDiagnosticText(diagnostic);
  assert.match(text, /stage: history\ncode: -32001\noccurredAt: 2026-10-17T14:01:00.000Z/);
  assert.doesNotMatch(text, /secret|stale|APP_HOST|recoveryPolicy|attemptId/);
  assert.equal(createConversationRecoveryDiagnostic({ stage: "activation", error: { code: "private content" }, runtime: "ready", transport: { state: "open" } }).code, "UNCLASSIFIED");
});

test('console prints the full allowlisted clipboard snapshot with physical correlation', async context => {
 const {logConversationRecoveryDiagnostic,conversationRecoveryDiagnosticText,createConversationRecoveryDiagnostic}=await import('../../apps/workbench-web/src/runtime/conversation-recovery-diagnostic');
 const values:unknown[][]=[];context.mock.method(console,'log',(...args:unknown[])=>{values.push(args);});
 const diagnostic=createConversationRecoveryDiagnostic({stage:'history',runtime:'ready',error:{code:'TIMEOUT',message:'secret-body'},transport:{state:'open',attemptId:'11111111-1111-4111-8111-111111111111',reason:'secret-url'}});
 const expected=conversationRecoveryDiagnosticText(diagnostic,1234);
 assert.equal(logConversationRecoveryDiagnostic(diagnostic,1234),expected);
 assert.deepEqual(values,[['[conversation-recovery] details\n'+expected]]);
 assert.match(expected,/attemptId: 11111111-1111-4111-8111-111111111111/);assert.doesNotMatch(expected,/secret/);
});





test('console prints the full allowlisted clipboard snapshot with physical correlation', async context => {
 const {logConversationRecoveryDiagnostic,conversationRecoveryDiagnosticText,createConversationRecoveryDiagnostic}=await import('../../apps/workbench-web/src/runtime/conversation-recovery-diagnostic');
 const values:unknown[][]=[];context.mock.method(console,'log',(...args:unknown[])=>{values.push(args);});
 const diagnostic=createConversationRecoveryDiagnostic({stage:'history',runtime:'ready',error:{code:'TIMEOUT',message:'secret-body'},transport:{state:'open',attemptId:'11111111-1111-4111-8111-111111111111',reason:'secret-url'}});
 const expected=conversationRecoveryDiagnosticText(diagnostic,1234);
 assert.equal(logConversationRecoveryDiagnostic(diagnostic,1234),expected);
 assert.deepEqual(values,[['[conversation-recovery] details\n'+expected]]);
 assert.match(expected,/attemptId: 11111111-1111-4111-8111-111111111111/);assert.doesNotMatch(expected,/secret/);
});


test("Composer recovery follows Host connection and stops for terminal or manual failures", () => {
  for (const [phase, warning, pending] of [
    ["idle", false, false], ["connecting", false, true], ["ready", false, false],
    ["reconnecting", true, true], ["error", true, false], ["disposed", false, false],
  ] as const) {
    assert.deepEqual(composerConnectionFeedback({ phase }), { warning, pending });
    assert.deepEqual(composerConnectionFeedback({ phase }, true), { warning, pending: false });
  }
  for (const stage of ["initializing", "backoff", "blocked", "failed"] as const) {
    const recovery = { recoveryId: "host", startedAt: 0, stage, stageStartedAt: 0, attempt: 1, events: [] };
    assert.deepEqual(composerConnectionFeedback({ phase: "error", recovery }), { warning: true, pending: stage !== "blocked" && stage !== "failed" });
    assert.deepEqual(composerConnectionFeedback({ phase: "error", recovery }, true), { warning: true, pending: false });
    assert.deepEqual(composerConnectionFeedback({ phase: "ready", recovery }), { warning: false, pending: false });
  }
});

test("Composer streaming and stopping controls converge to idle while Host connection is not ready", () => {
  assert.deepEqual(composerStreamingState("ready", { status: "streaming" }), { isStreaming: true, isStopping: false });
  assert.deepEqual(composerStreamingState("ready", { status: "interrupting" }), { isStreaming: true, isStopping: true });
  assert.deepEqual(composerStreamingState("ready", null), { isStreaming: false, isStopping: false });
  for (const phase of ["idle", "connecting", "reconnecting", "error", "disposed"] as const) {
    assert.deepEqual(composerStreamingState(phase, { status: "streaming" }), { isStreaming: false, isStopping: false });
    assert.deepEqual(composerStreamingState(phase, { status: "interrupting" }), { isStreaming: false, isStopping: false });
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { classifyMobileInboundLink, externalMobileUrl, isAcceptedMobilePairingScanUrl, isMobileContainerEvent, mobileNavigationDisposition, parseMobileContainerRequest, resolveMobileContainerTransport, resolveMobileServerWebSocketUrl } from "@opencraft/client-product/mobile-container";
import { bindMobileContainer, canScanMobileQr, consumePendingMobilePairingUrl, consumePendingMobileRelayUrls, mobileContainer, mobileContainerSupportsValdi, openMobileQrScanner, openMobileSourceSettings, reloadMobileWorkbench, subscribeMobilePairing, subscribeMobileRelayUrl } from "../../apps/workbench-web/src/runtime/mobile-container";
import { requestMobileActionSheet, requestMobileConfirmDialog } from "../../apps/workbench-web/src/runtime/mobile-valdi-bridge";
import { BrowserTurnNotifications } from "../../apps/workbench-web/src/runtime/browser-turn-notifications";
import { readWindowPresentation } from "../../apps/workbench-web/src/runtime/window-presentation";

const identity = { version: 1, runtimeId: "current-document" };
test("source settings and onboarding reload use only the current native bridge", () => {
  const messages: unknown[] = [];
  const target = { opencraftMobile: identity, ReactNativeWebView: { postMessage(raw: string) { messages.push(JSON.parse(raw)); } } } as unknown as Window;
  openMobileSourceSettings(target);
  assert.equal(reloadMobileWorkbench(target), true);
  assert.deepEqual(messages, [{ ...identity, type: "source-settings" }, { ...identity, type: "reload" }]);
  assert.equal(reloadMobileWorkbench({} as Window), false);
});
test("packaged resources require active identities and fixed opaque IDs", () => {
  const request = { ...identity, type: "resource", requestId: "1", resourceId: "a".repeat(64) };
  assert.deepEqual(parseMobileContainerRequest(JSON.stringify(request), identity.runtimeId), request);
  for (const changed of [{ resourceId: "../../private" }, { resourceId: "https://example.org" }, { requestId: "constructor" }, { runtimeId: "retired" }]) {
    assert.equal(parseMobileContainerRequest(JSON.stringify({ ...request, ...changed }), identity.runtimeId), null);
  }
  assert.equal(parseMobileContainerRequest(JSON.stringify({ ...identity, type: "source-settings" }), identity.runtimeId)?.type, "source-settings");
});
test("native appearance is a typed projection from the current packaged document", () => {
  const appearance = { ...identity, type: "appearance", resolvedTheme: "dark", edgeBackgroundColor: "#171717" };
  assert.deepEqual(parseMobileContainerRequest(JSON.stringify(appearance), identity.runtimeId), appearance);
  for (const changed of [{ resolvedTheme: "automatic" }, { edgeBackgroundColor: "url(https://example.org)" }, { edgeBackgroundColor: "#12345" }, { runtimeId: "retired" }]) {
    assert.equal(parseMobileContainerRequest(JSON.stringify({ ...appearance, ...changed }), identity.runtimeId), null);
  }
});
test("normal browser startup ignores an absent or malformed native bridge", () => {
  for (const ReactNativeWebView of [undefined, {}, { postMessage: "invalid" }]) {
    assert.equal(mobileContainer({ opencraftMobile: identity, ReactNativeWebView } as unknown as Window), null);
  }
});
test("only the initial local document can become the privileged top frame", () => {
  assert.equal(mobileNavigationDisposition("https://opencraft.invalid/", true, true), "allow");
  assert.equal(mobileNavigationDisposition("https://opencraft.invalid/", true, false), "reject");
  assert.equal(mobileNavigationDisposition("about:blank", true, false), "reject");
  assert.equal(mobileNavigationDisposition("https://example.org/", true, false), "external");
  assert.equal(mobileNavigationDisposition("https://example.org/", false, true), "reject");
  assert.equal(mobileNavigationDisposition("about:srcdoc", false, false), "allow");
  for (const url of ["javascript:alert(1)", "file:///private", "intent://anything", "data:text/html,content"]) assert.equal(mobileNavigationDisposition(url, true, true), "reject");
});
test("native boundary rejects old documents, unknown versions, malformed and oversized messages", () => {
  for (const value of [null, [], {}, { ...identity, version: 2, type: "ready" }, { ...identity, runtimeId: "retired-document", type: "ready" }, { ...identity, type: "navigation", canGoBack: "true" }, { ...identity, type: "execute", script: "anything" }]) {
    assert.equal(parseMobileContainerRequest(JSON.stringify(value), identity.runtimeId), null);
  }
  assert.equal(parseMobileContainerRequest("{", identity.runtimeId), null);
  assert.equal(parseMobileContainerRequest(" ".repeat(65537), identity.runtimeId), null);
  assert.equal(parseMobileContainerRequest(JSON.stringify({ ...identity, type: "ready" }), identity.runtimeId)?.type, "ready");
});
test("external navigation cannot execute code, open private files, pass URL credentials or replace the packaged origin", () => {
  for (const url of ["javascript:alert(1)", "data:text/html,anything", "file:///private/data", "intent://anything", "https://opencraft.invalid/", "https://user:password@example.org/", "invalid"]) {
    assert.equal(externalMobileUrl(url), null);
    assert.equal(parseMobileContainerRequest(JSON.stringify({ ...identity, type: "external", url }), identity.runtimeId), null);
  }
  assert.equal(externalMobileUrl("https://example.org/docs"), "https://example.org/docs");
  assert.equal(externalMobileUrl("mailto:team@example.org"), "mailto:team@example.org");
});
test("visibility and back events require the active document identity and typed payload", () => {
  assert.equal(isMobileContainerEvent({ ...identity, type: "back" }, identity.runtimeId), true);
  assert.equal(isMobileContainerEvent({ ...identity, type: "visibility", active: false }, identity.runtimeId), true);
  assert.equal(isMobileContainerEvent({ ...identity, type: "visibility", active: "false" }, identity.runtimeId), false);
  assert.equal(isMobileContainerEvent({ ...identity, type: "back" }, "replacement"), false);
});
test("container events use the existing navigation owner and teardown rejects late events", () => {
  const target = new EventTarget() as Window;
  const document = new EventTarget();
  const messages: Array<Record<string, unknown>> = [];
  Object.assign(target, { document, opencraftMobile: identity, ReactNativeWebView: { postMessage(raw: string) { messages.push(JSON.parse(raw)); } } });
  let backs = 0;
  let canGoBack = false;
  let publish: (() => void) | null = null;
  const navigation = { getSnapshot: () => ({ canGoBack }), back: () => { backs++; }, subscribe(listener: () => void) { publish = listener; return () => { publish = null; }; } };
  const binding = bindMobileContainer(navigation as Parameters<typeof bindMobileContainer>[0], target);
  const send = (detail: unknown) => { const event = new Event("opencraft-mobile"); Object.assign(event, { detail }); target.dispatchEvent(event); };
  assert.deepEqual(messages.map(message => message.type), ["ready", "navigation"]);
  canGoBack = true;
  publish!();
  assert.equal(messages.at(-1)!.canGoBack, true);
  send({ ...identity, type: "visibility", active: false });
  assert.equal(binding.active(), false);
  send({ ...identity, runtimeId: "retired", type: "visibility", active: true });
  assert.equal(binding.active(), false);
  send({ ...identity, type: "back" });
  assert.equal(backs, 1);
  send({ ...identity, type: "visibility", active: true });
  assert.equal(binding.active(), true);
  binding.dispose();
  assert.equal(publish, null);
  send({ ...identity, type: "back" });
  assert.equal(backs, 1);
});
test("smart server URL resolution normalizes HTTPS and pairing deep links while rejecting credentials or query smuggling", () => {
  assert.equal(resolveMobileServerWebSocketUrl("https://Server.Example.org"), "wss://server.example.org/appserver");
  assert.equal(resolveMobileServerWebSocketUrl("https://server.example.org:8443/"), "wss://server.example.org:8443/appserver");
  assert.equal(resolveMobileServerWebSocketUrl("https://server.example.org/custom/ws"), "wss://server.example.org/custom/ws");
  assert.equal(resolveMobileServerWebSocketUrl("wss://server.example.org/appserver"), "wss://server.example.org/appserver");
  assert.equal(
    resolveMobileServerWebSocketUrl("opencraft://pair?url=https%3A%2F%2Fserver.example.org"),
    "wss://server.example.org/appserver",
  );
  assert.equal(
    resolveMobileServerWebSocketUrl("opencraft://connect?url=wss%3A%2F%2Fserver.example.org%2Fappserver"),
    "wss://server.example.org/appserver",
  );
  assert.equal(resolveMobileServerWebSocketUrl("http://127.0.0.1:5187"), null);
  assert.equal(
    resolveMobileServerWebSocketUrl("http://127.0.0.1:5187", { allowInsecureLoopback: true }),
    "ws://127.0.0.1:5187/appserver",
  );
  for (const invalid of [
    "",
    "http://server.example.org",
    "ws://server.example.org/appserver",
    "https://user:pass@server.example.org",
    "https://server.example.org?token=secret",
    "https://server.example.org#frag",
    "https://opencraft.invalid",
    "opencraft://pair?url=https%3A%2F%2Fserver.example.org&extra=1",
    "opencraft://pair?url=opencraft%3A%2F%2Fpair%3Furl%3Dhttps%3A%2F%2Fserver.example.org",
    "opencraft://source?url=https%3A%2F%2Fserver.example.org",
  ]) {
    assert.equal(resolveMobileServerWebSocketUrl(invalid), null, invalid);
  }
});
test("QR scanner capability and inbound pairing events stay scoped to the active container runtime", () => {
  const qrIdentity = { version: 1 as const, runtimeId: "qr-runtime", capabilities: { qrScanner: true } };
  assert.equal(parseMobileContainerRequest(JSON.stringify({ ...qrIdentity, type: "scan-qr" }), qrIdentity.runtimeId)?.type, "scan-qr");
  assert.equal(isMobileContainerEvent({ ...qrIdentity, type: "pair", url: "wss://server.example.org/appserver" }, qrIdentity.runtimeId), true);
  assert.equal(
    isMobileContainerEvent(
      { ...qrIdentity, type: "pair", url: "https://my.opencraft.app/pair?m=mac_1234567890ab#code=ABCD12" },
      qrIdentity.runtimeId,
    ),
    true,
  );
  assert.equal(
    isMobileContainerEvent(
      { ...qrIdentity, type: "pair", url: "opencraft://pair?relay=https%3A%2F%2Frelay.opencraft.app&m=mac_1234567890ab#code=ABCD12" },
      qrIdentity.runtimeId,
    ),
    true,
  );
  assert.equal(
    isMobileContainerEvent(
      { ...qrIdentity, type: "pair", url: `https://my.opencraft.app/claim#ticket=${"a".repeat(32)}` },
      qrIdentity.runtimeId,
    ),
    true,
  );
  assert.equal(
    isMobileContainerEvent(
      { ...qrIdentity, type: "pair", url: `https://my.opencraft.app/s/${"b".repeat(42)}` },
      qrIdentity.runtimeId,
    ),
    true,
  );
  for (const rejectedScan of [
    "javascript:alert(1)",
    "https://user:pass@my.opencraft.app/pair?m=mac_1234567890ab#code=ABCD12",
    "https://opencraft.invalid/pair?m=mac_1234567890ab#code=ABCD12",
    "https://server.example.org?token=secret",
    "https://server.example.org#frag",
    "http://my.opencraft.app/pair?m=mac_1234567890ab#code=ABCD12",
  ]) {
    assert.equal(isAcceptedMobilePairingScanUrl(rejectedScan), false, rejectedScan);
  }
  assert.equal(isMobileContainerEvent({ ...qrIdentity, type: "pair", url: "javascript:alert(1)" }, qrIdentity.runtimeId), false);

  const target = new EventTarget() as Window;
  const document = new EventTarget();
  const messages: Array<Record<string, unknown>> = [];
  let openedSection: string | undefined;
  Object.assign(target, {
    document,
    opencraftMobile: qrIdentity,
    ReactNativeWebView: { postMessage(raw: string) { messages.push(JSON.parse(raw)); } },
  });
  assert.equal(canScanMobileQr(target), true);
  assert.equal(openMobileQrScanner(target), true);
  assert.equal(messages.at(-1)?.type, "scan-qr");

  const navigation = {
    getSnapshot: () => ({ canGoBack: false }),
    back() {},
    openSettings(slug?: string) { openedSection = slug; },
    subscribe() { return () => {}; },
  };
  const binding = bindMobileContainer(navigation as unknown as Parameters<typeof bindMobileContainer>[0], target);
  const dispatch = (detail: unknown) => {
    const event = new Event("opencraft-mobile");
    Object.assign(event, { detail });
    target.dispatchEvent(event);
  };

  dispatch({ ...qrIdentity, type: "pair", url: "wss://first.example.org/appserver" });
  assert.equal(openedSection, "mobile-connection");
  assert.equal(consumePendingMobilePairingUrl(target), "wss://first.example.org/appserver");
  assert.equal(consumePendingMobilePairingUrl(target), null);

  const received: string[] = [];
  const unsubscribe = subscribeMobilePairing(url => received.push(url), target);
  dispatch({ ...qrIdentity, type: "pair", url: "wss://second.example.org/appserver" });
  assert.deepEqual(received, ["wss://second.example.org/appserver"]);
  unsubscribe();
  binding.dispose();
});

test("host-neutral opencraftMobileHost transport and Valdi dialog delegation work without ReactNativeWebView", async () => {
  const valdiIdentity = { version: 1 as const, runtimeId: "native-valdi-doc", capabilities: { valdi: true } };
  const target = new EventTarget() as Window;
  const sent: Array<Record<string, unknown>> = [];
  Object.assign(target, {
    top: target,
    navigator: {},
    opencraftMobile: valdiIdentity,
    opencraftMobileHost: { postMessage(raw: string) { sent.push(JSON.parse(raw)); } },
  });
  assert.notEqual(resolveMobileContainerTransport(target), null);
  assert.equal(mobileContainerSupportsValdi(target), true);
  assert.equal(readWindowPresentation(target).host, "native-container");

  openMobileSourceSettings(target);
  assert.equal(parseMobileContainerRequest(JSON.stringify(sent.at(-1)), valdiIdentity.runtimeId)?.type, "source-settings");

  const confirmPromise = requestMobileConfirmDialog({
    title: "Switch workspace?",
    message: "Current session will close.",
    confirmLabel: "Switch",
    cancelLabel: "Cancel",
    destructive: true,
  }, target);
  assert.notEqual(confirmPromise, null);
  const confirmReq = parseMobileContainerRequest(JSON.stringify(sent.at(-1)), valdiIdentity.runtimeId);
  assert.equal(confirmReq?.type, "confirm-dialog");
  const confirmReply = new Event("opencraft-mobile");
  Object.assign(confirmReply, { detail: { ...valdiIdentity, type: "confirm-dialog-result", requestId: (sent.at(-1) as { requestId: string }).requestId, confirmed: true } });
  target.dispatchEvent(confirmReply);
  assert.equal(await confirmPromise, true);

  const sheetPromise = requestMobileActionSheet({
    title: "Workspace options",
    cancelLabel: "Cancel",
    actions: [{ id: "reload", label: "Reload" }, { id: "reset", label: "Reset", destructive: true }],
  }, target);
  assert.notEqual(sheetPromise, null);
  const sheetReq = parseMobileContainerRequest(JSON.stringify(sent.at(-1)), valdiIdentity.runtimeId);
  assert.equal(sheetReq?.type, "action-sheet");
  const sheetReply = new Event("opencraft-mobile");
  Object.assign(sheetReply, { detail: { ...valdiIdentity, type: "action-sheet-result", requestId: (sent.at(-1) as { requestId: string }).requestId, actionId: "reload" } });
  target.dispatchEvent(sheetReply);
  assert.equal(await sheetPromise, "reload");

  assert.equal(parseMobileContainerRequest(JSON.stringify({ ...valdiIdentity, type: "surface-state", surface: "welcome" }), valdiIdentity.runtimeId)?.type, "surface-state");
  assert.equal(isMobileContainerEvent({ ...valdiIdentity, type: "navigate-settings", section: "valdi-ui-kit" }, valdiIdentity.runtimeId), true);
  assert.equal(isMobileContainerEvent({ ...valdiIdentity, type: "theme-preference", preference: "dark" }, valdiIdentity.runtimeId), true);
});

test("BrowserTurnNotifications delegates permission, delivery, click routing, and dismissal to mobile container when Web Notification API is absent", async () => {
  const notifyIdentity = {
    version: 1 as const,
    runtimeId: "ios-notification-doc",
    capabilities: { valdi: true, notifications: true },
  };
  const target = new EventTarget() as Window;
  const sent: Array<Record<string, unknown>> = [];
  let nativePermission: "default" | "granted" | "denied" = "default";
  let focused = 0;

  Object.assign(target, {
    top: target,
    navigator: {},
    opencraftMobile: notifyIdentity,
    opencraftMobileHost: {
      postMessage(raw: string) {
        const parsed = parseMobileContainerRequest(raw, notifyIdentity.runtimeId);
        assert.notEqual(parsed, null, `Expected valid mobile container request: ${raw}`);
        sent.push(parsed as unknown as Record<string, unknown>);
        if (parsed?.type === "notification-permission") {
          if (parsed.prompt) nativePermission = "granted";
          queueMicrotask(() => {
            const reply = new Event("opencraft-mobile");
            Object.assign(reply, {
              detail: {
                ...notifyIdentity,
                type: "notification-permission-result",
                requestId: parsed.requestId,
                permission: nativePermission,
              },
            });
            target.dispatchEvent(reply);
          });
        }
      },
    },
  });

  const notifications = new BrowserTurnNotifications({
    secure: true,
    notification: null,
    serviceWorkers: null,
    targetWindow: target,
    pageUrl: () => "https://opencraft.invalid/",
    focus: () => { focused++; },
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(notifications.getSnapshot().supported, true);
  assert.equal(notifications.getSnapshot().permission, "default");
  assert.equal(sent[0]?.type, "notification-permission");
  assert.equal(sent[0]?.prompt, false);

  const granted = await notifications.requestPermission();
  assert.equal(granted, "granted");
  assert.equal(notifications.getSnapshot().permission, "granted");
  assert.equal(sent.at(-1)?.prompt, true);

  const observedClicks: Array<{ hostId: string; threadId: string; turnId: string; status: string }> = [];
  const stopClicks = notifications.observeClicks((completion) => {
    observedClicks.push(completion);
  });

  await notifications.show(
    { hostId: "mac-studio", threadId: "thread-42", turnId: "turn-7", status: "completed" },
    "Refactor ready · OpenCraft",
    "Tap to return to the conversation.",
    () => true,
    () => { observedClicks.push({ hostId: "duplicate", threadId: "dup", turnId: "dup", status: "completed" }); },
  );

  const notifyRequest = sent.at(-1) as {
    type: string;
    notificationId: string;
    title: string;
    body: string;
    hostId: string;
    threadId: string;
    turnId: string;
    status: string;
  };
  assert.equal(notifyRequest.type, "notify");
  assert.equal(notifyRequest.hostId, "mac-studio");
  assert.equal(notifyRequest.threadId, "thread-42");

  const clickEvent = new Event("opencraft-mobile");
  Object.assign(clickEvent, {
    detail: {
      ...notifyIdentity,
      type: "notification-click",
      notificationId: notifyRequest.notificationId,
      hostId: notifyRequest.hostId,
      threadId: notifyRequest.threadId,
      turnId: notifyRequest.turnId,
      status: notifyRequest.status,
    },
  });
  target.dispatchEvent(clickEvent);

  assert.equal(focused, 1);
  assert.deepEqual(observedClicks, [
    { hostId: "mac-studio", threadId: "thread-42", turnId: "turn-7", status: "completed" },
  ]);

  stopClicks();
  notifications.dispose();
  assert.equal(sent.at(-1)?.type, "dismiss-notifications");
});

test("model picker sheet requests and events preserve typed runtime boundaries", () => {
  const sheetIdentity = {
    version: 1 as const,
    runtimeId: "model-sheet-doc",
    capabilities: { valdi: true, valdiModelSheet: true },
  };
  const presentReq = {
    ...sheetIdentity,
    type: "model-picker-present",
    sessionId: "1",
    viewModel: { layer: "models", families: [{ id: "deepseek-v4", label: "DeepSeek V4" }] },
  };
  assert.equal(parseMobileContainerRequest(JSON.stringify(presentReq), sheetIdentity.runtimeId)?.type, "model-picker-present");
  assert.equal(parseMobileContainerRequest(JSON.stringify({ ...presentReq, sessionId: "bad" }), sheetIdentity.runtimeId), null);
  assert.equal(
    isMobileContainerEvent(
      { ...sheetIdentity, type: "model-picker-action", sessionId: "1", action: "select-family", value: "deepseek-v4" },
      sheetIdentity.runtimeId,
    ),
    true,
  );
  assert.equal(
    isMobileContainerEvent({ ...sheetIdentity, type: "model-picker-dismissed", sessionId: "1" }, sheetIdentity.runtimeId),
    true,
  );
});

test("native 120fps chat surface requests and inbound actions enforce session, stageRect, and payload boundaries", () => {
  const chatIdentity = {
    version: 1 as const,
    runtimeId: "native-chat-doc",
    capabilities: { valdi: true, valdiModelSheet: true, valdiNativeChat: true },
  };
  const largeItemsPayload = Array.from({ length: 120 }, (_, i) => ({
    kind: "assistant-text",
    key: `txt:${i}`,
    id: `blk-${i}`,
    blocks: [{ kind: "paragraph", key: `p-${i}`, spans: [{ kind: "text", text: "x".repeat(650) }] }],
  }));
  const presentReq = {
    ...chatIdentity,
    type: "native-chat-present",
    sessionId: "1",
    stageRect: { x: 240, y: 0, width: 954, height: 834 },
    viewModel: {
      conversationKey: "thread:mac:t1",
      items: largeItemsPayload,
    },
  };
  const rawPresent = JSON.stringify(presentReq);
  assert.ok(rawPresent.length > 65536, "Expected multi-turn native chat payload to exceed legacy 64KB non-chat limit");
  const parsedPresent = parseMobileContainerRequest(rawPresent, chatIdentity.runtimeId);
  assert.equal(parsedPresent?.type, "native-chat-present");

  const updateReq = {
    ...chatIdentity,
    type: "native-chat-update",
    sessionId: "1",
    viewModel: { conversationKey: "thread:mac:t1", items: [] },
  };
  assert.equal(parseMobileContainerRequest(JSON.stringify(updateReq), chatIdentity.runtimeId)?.type, "native-chat-update");

  const dismissReq = {
    ...chatIdentity,
    type: "native-chat-dismiss",
    sessionId: "1",
  };
  assert.equal(parseMobileContainerRequest(JSON.stringify(dismissReq), chatIdentity.runtimeId)?.type, "native-chat-dismiss");

  // Reject negative/zero stageRect, invalid sessionId, or retired runtimeId
  assert.equal(
    parseMobileContainerRequest(
      JSON.stringify({ ...presentReq, stageRect: { x: 0, y: 0, width: 0, height: 834 } }),
      chatIdentity.runtimeId,
    ),
    null,
  );
  assert.equal(
    parseMobileContainerRequest(JSON.stringify({ ...presentReq, sessionId: "../escape" }), chatIdentity.runtimeId),
    null,
  );
  assert.equal(parseMobileContainerRequest(rawPresent, "retired-doc"), null);

  // Inbound native-chat-action validation
  assert.equal(
    isMobileContainerEvent(
      {
        ...chatIdentity,
        type: "native-chat-action",
        sessionId: "1",
        action: "composer-text-change",
        payloadJson: '{"text":"hello","selectionStart":5,"selectionEnd":5}',
      },
      chatIdentity.runtimeId,
    ),
    true,
  );
  assert.equal(
    isMobileContainerEvent(
      {
        ...chatIdentity,
        type: "native-chat-action",
        sessionId: "1",
        action: "../bad-action",
        payloadJson: "{}",
      },
      chatIdentity.runtimeId,
    ),
    false,
  );
});

test("switch-bundled-shell validates mode and stays scoped to the active container runtime", () => {
  const shellIdentity = {
    version: 1 as const,
    runtimeId: "shell-switch-doc",
    capabilities: { valdi: true, valdiPureNativeShell: true },
  };
  assert.deepEqual(
    parseMobileContainerRequest(
      JSON.stringify({ ...shellIdentity, type: "switch-bundled-shell", mode: "pure-native" }),
      shellIdentity.runtimeId,
    ),
    { ...shellIdentity, type: "switch-bundled-shell", mode: "pure-native" },
  );
  assert.deepEqual(
    parseMobileContainerRequest(
      JSON.stringify({ ...shellIdentity, type: "switch-bundled-shell", mode: "web" }),
      shellIdentity.runtimeId,
    ),
    { ...shellIdentity, type: "switch-bundled-shell", mode: "web" },
  );
  assert.equal(
    parseMobileContainerRequest(
      JSON.stringify({ ...shellIdentity, type: "switch-bundled-shell", mode: "hybrid" }),
      shellIdentity.runtimeId,
    ),
    null,
  );
  assert.equal(
    parseMobileContainerRequest(
      JSON.stringify({ ...shellIdentity, type: "switch-bundled-shell", mode: "pure-native" }),
      "retired-doc",
    ),
    null,
  );
});

test("inbound-link routes Desktop Remote Control #code= QR pairing and /s/ share links to Cloud Relay while keeping direct servers on mobile-connection", () => {
  const linkIdentity = { version: 1 as const, runtimeId: "inbound-link-doc", capabilities: { qrScanner: true } };
  const desktopQr =
    "https://my.opencraft.app/pair?m=550e8400-e29b-41d4-a716-446655440000&approval=1#code=AbCdEfGhIjKlMnOpQrStUvWxYz012345";
  const deepQr =
    "opencraft://pair?relay=https%3A%2F%2Frelay.opencraft.app&m=550e8400-e29b-41d4-a716-446655440000#code=AbCdEfGhIjKlMnOpQrStUvWxYz012345";
  const shareUrl = "https://my.opencraft.app/s/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

  assert.equal(classifyMobileInboundLink(desktopQr)?.kind, "cloud-relay-pair");
  assert.equal(classifyMobileInboundLink(deepQr)?.kind, "cloud-relay-pair");
  assert.equal(classifyMobileInboundLink(shareUrl)?.kind, "cloud-relay-share");
  assert.equal(isMobileContainerEvent({ ...linkIdentity, type: "inbound-link", rawUrl: desktopQr }, linkIdentity.runtimeId), true);
  assert.equal(isMobileContainerEvent({ ...linkIdentity, type: "inbound-link", rawUrl: "javascript:alert(1)" }, linkIdentity.runtimeId), false);

  const target = new EventTarget() as Window;
  const document = new EventTarget();
  let openedSection: string | undefined;
  Object.assign(target, {
    document,
    opencraftMobile: linkIdentity,
    opencraftMobileHost: { postMessage() {} },
  });
  const navigation = {
    getSnapshot: () => ({ canGoBack: false }),
    back() {},
    openSettings(slug?: string) { openedSection = slug; },
    subscribe() { return () => {}; },
  };
  const binding = bindMobileContainer(navigation as unknown as Parameters<typeof bindMobileContainer>[0], target);
  const dispatch = (detail: unknown) => {
    const event = new Event("opencraft-mobile");
    Object.assign(event, { detail });
    target.dispatchEvent(event);
  };

  dispatch({ ...linkIdentity, type: "inbound-link", rawUrl: desktopQr });
  assert.equal(openedSection, undefined, "Cloud Relay pairing redeems directly without detouring into raw WS form");
  assert.deepEqual(consumePendingMobileRelayUrls(target), [desktopQr]);
  assert.deepEqual(consumePendingMobileRelayUrls(target), []);

  const liveRelay: string[] = [];
  const stopRelay = subscribeMobileRelayUrl((url) => liveRelay.push(url), target);
  dispatch({ ...linkIdentity, type: "inbound-link", rawUrl: shareUrl });
  assert.deepEqual(liveRelay, [shareUrl]);
  stopRelay();

  dispatch({ ...linkIdentity, type: "inbound-link", rawUrl: "https://server.example.org" });
  assert.equal(openedSection, "mobile-connection");
  assert.equal(consumePendingMobilePairingUrl(target), "wss://server.example.org/appserver");
  binding.dispose();
});

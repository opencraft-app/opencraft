import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyValdiMobileInboundLink,
  filterModelPickerFamilies,
  MobileSourcePresenter,
  ModelPickerPresenter,
  resolveActiveEffortLabel,
  ServerConnectionPresenter,
} from "@opencraft/design-system-valdi/presenters";
import { formatPairingUrl, formatShareUrl } from "../../packages/relay-protocol/src/mux";

test("MobileInboundLinkPresenter classifies real Desktop formatPairingUrl and formatShareUrl outputs without DOM/URL globals", () => {
  const machineId = "550e8400-e29b-41d4-a716-446655440000";
  const secret = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";

  const httpsQr = formatPairingUrl(
    {
      relayOrigin: "https://relay.opencraft.app",
      machineId,
      code: secret,
      approvalRequired: true,
    },
    "https",
  );
  assert.deepEqual(classifyValdiMobileInboundLink(httpsQr), {
    kind: "cloud-relay-pair",
    rawUrl: httpsQr,
    relayOrigin: "https://relay.opencraft.app",
    machineId,
    code: secret,
    approvalRequired: true,
  });

  const deepLinkQr = formatPairingUrl(
    {
      relayOrigin: "https://relay.opencraft.app",
      machineId,
      code: secret,
      approvalRequired: false,
    },
    "opencraft",
  );
  assert.deepEqual(classifyValdiMobileInboundLink(deepLinkQr), {
    kind: "cloud-relay-pair",
    rawUrl: deepLinkQr,
    relayOrigin: "https://relay.opencraft.app",
    machineId,
    code: secret,
    approvalRequired: false,
  });

  const shareToken = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const shareHref = formatShareUrl("https://relay.opencraft.app", shareToken);
  assert.deepEqual(classifyValdiMobileInboundLink(shareHref), {
    kind: "cloud-relay-share",
    rawUrl: shareHref,
    relayOrigin: "https://relay.opencraft.app",
    shareToken,
  });
});

test("ServerConnectionPresenter routes both direct AppServer URLs and Desktop Cloud Relay QR links", async () => {
  const connected: Array<{ wsUrl: string; displayName: string }> = [];
  const redeemed: string[] = [];
  const presenter = new ServerConnectionPresenter({
    connectDirectWebSocket: async (wsUrl, displayName) => {
      connected.push({ wsUrl, displayName });
    },
    redeemCloudRelayLink: async (match) => {
      redeemed.push(`${match.kind}:${match.relayOrigin}`);
    },
  });

  assert.equal(await presenter.submit("http://insecure.example.org", ""), false);
  assert.equal(presenter.getSnapshot().error, "failed");
  presenter.clearFeedback();
  assert.equal(presenter.getSnapshot().error, undefined);

  assert.equal(await presenter.submit("https://workstation.example.org", "Studio"), true);
  assert.deepEqual(connected, [{ wsUrl: "wss://workstation.example.org/appserver", displayName: "Studio" }]);

  const qr =
    "https://my.opencraft.app/pair?m=550e8400-e29b-41d4-a716-446655440000&approval=1#code=AbCdEfGhIjKlMnOpQrStUvWxYz012345";
  assert.equal(await presenter.prefillAndSubmit(qr), true);
  assert.deepEqual(redeemed, ["cloud-relay-pair:https://relay.opencraft.app"]);
});

test("MobileSourcePresenter validates HTTPS self-hosted URLs and preserves bundled toggle", async () => {
  const saved: Array<{ kind: string; url?: string }> = [];
  const presenter = new MobileSourcePresenter(
    { kind: "bundled" },
    {
      saveSource: (next) => {
        saved.push(next);
        return true;
      },
    },
  );

  presenter.selectMode("self-hosted");
  presenter.setDraftUrl("http://insecure.example.org");
  assert.equal(await presenter.submit(), null);
  assert.equal(presenter.getSnapshot().errorCode, "invalid_url");

  presenter.setDraftUrl("https://SelfHosted.Example.org/app");
  const committed = await presenter.submit();
  assert.deepEqual(committed, { kind: "self-hosted", url: "https://selfhosted.example.org/app" });
  assert.deepEqual(saved, [{ kind: "self-hosted", url: "https://selfhosted.example.org/app" }]);
});

test("ModelPickerPresenter filters families, transitions layers, and resolves reasoning labels", () => {
  const families = [
    { id: "deepseek-v4", label: "DeepSeek V4", backupLabel: "Reasoner" },
    { id: "claude-sonnet", label: "Claude Sonnet" },
  ];
  const presenter = new ModelPickerPresenter();
  presenter.setQuery("reasoner");
  assert.equal(filterModelPickerFamilies(families, "reasoner").length, 1);
  assert.equal(presenter.visibleFamilies(families)[0]?.id, "deepseek-v4");

  presenter.selectFamily("deepseek-v4", true);
  assert.equal(presenter.getSnapshot().layer, "effort");
  presenter.selectEffort("high");
  assert.equal(
    resolveActiveEffortLabel(
      [
        { id: "medium", label: "Medium" },
        { id: "high", label: "High" },
      ],
      presenter.getSnapshot().activeEffortId,
    ),
    "High",
  );
  presenter.toggleFastMode();
  assert.equal(presenter.getSnapshot().fastModeActive, true);
});

test("MobilePairingOverlayPresenter classifies #code= QR links and coordinates native Valdi banner state", async () => {
  const { MobilePairingOverlayPresenter } = await import("@opencraft/design-system-valdi/presenters");
  const presenter = new MobilePairingOverlayPresenter();
  const copy = {
    connectingTitle: "正在连接远程工作站…",
    invalidLinkTitle: "未识别到有效链接",
    dismissLabel: "取消",
  };

  const pairEffect = presenter.handleInboundUrl(
    "https://my.opencraft.app/pair?m=550e8400-e29b-41d4-a716-446655440000&approval=1#code=AbCdEfGhIjKlMnOpQrStUvWxYz012345",
    copy,
  );
  assert.equal(pairEffect.type, "connect");
  if (pairEffect.type === "connect") {
    assert.equal(pairEffect.kind, "cloud-relay-pair");
  }
  assert.deepEqual(presenter.getBanner(), {
    visible: true,
    tone: "info",
    title: "正在连接远程工作站…",
    dismissible: false,
  });

  presenter.applyRuntimeSync({
    visible: true,
    tone: "warning",
    title: "请在电脑上确认配对码: 842910",
    message: "打开设置 → 远程访问确认此 6 位验证码。",
    actionTitle: "取消配对",
    dismissible: false,
  });
  assert.equal(presenter.getBanner().tone, "warning");
  assert.equal(presenter.getBanner().actionTitle, "取消配对");

  const prefillEffect = presenter.handleInboundUrl("opencraft://source?url=https%3A%2F%2Fwork.example.org%2Fapp", copy);
  assert.deepEqual(prefillEffect, { type: "prefill-source", sourceUrl: "https://work.example.org/app" });
  assert.equal(presenter.getBanner().visible, false);

  const invalidEffect = presenter.handleInboundUrl("javascript:alert(1)", copy);
  assert.deepEqual(invalidEffect, { type: "invalid-link" });
  assert.equal(presenter.getBanner().tone, "danger");
  assert.equal(presenter.getBanner().visible, true);

  presenter.dismiss();
  assert.equal(presenter.getBanner().visible, false);
});

test("SidebarDockPresenter keeps bottom dock selection strictly mutually exclusive across Home, Applications, and Settings", async () => {
  const { reduceSidebarSettingsTrigger, resolveSidebarDockState, toggleApplicationsSidebarTab } =
    await import("@opencraft/design-system-valdi/presenters");

  // 1. Initial Welcome state -> only shell.home active, dockSettingsActive=false
  let state = resolveSidebarDockState("context", false);
  assert.deepEqual(state, {
    destinationMode: "context",
    dockActiveId: "shell.home",
    dockSettingsActive: false,
  });

  // 2. Open Settings (Appearance) -> dockActiveId=null, dockSettingsActive=true
  state = resolveSidebarDockState("context", true);
  assert.deepEqual(state, {
    destinationMode: "settings",
    dockActiveId: null,
    dockSettingsActive: true,
  });

  // 3. Tap Applications while on Settings -> ONLY shell.applications active, dockSettingsActive MUST be false
  const appsTab = toggleApplicationsSidebarTab("context");
  assert.equal(appsTab, "applications");
  state = resolveSidebarDockState(appsTab, true);
  assert.deepEqual(state, {
    destinationMode: "applications",
    dockActiveId: "shell.applications",
    dockSettingsActive: false,
  });

  // 4. Tap Settings gear while Applications tab is open on a Settings route -> returns to Settings sidebar without double-highlight
  const fromAppsToSettings = reduceSidebarSettingsTrigger(appsTab, true);
  assert.deepEqual(fromAppsToSettings, { kind: "set-tab", nextTab: "context" });
  state = resolveSidebarDockState(fromAppsToSettings.nextTab, true);
  assert.deepEqual(state, {
    destinationMode: "settings",
    dockActiveId: null,
    dockSettingsActive: true,
  });

  // 5. Tap Settings gear again while Settings sidebar is already active -> toggles back to Home/context
  const fromSettingsToHome = reduceSidebarSettingsTrigger("context", true);
  assert.deepEqual(fromSettingsToHome, { kind: "open-home", nextTab: "context" });
  state = resolveSidebarDockState(fromSettingsToHome.nextTab, false);
  assert.deepEqual(state, {
    destinationMode: "context",
    dockActiveId: "shell.home",
    dockSettingsActive: false,
  });
});

test("Valdi model picker icons and preload contract cover agent brands, actions, and ShadowRoot focus lookup", async () => {
  const { VALDI_ICON_DATA_URIS } = await import("../../packages/design-system-valdi/src/icons.generated");
  const requiredIcons = [
    "brandCodex",
    "brandClaude",
    "brandCursor",
    "brandCodebuddy",
    "brandGemini",
    "brandPi",
    "model",
    "lightning",
    "lightningFilled",
    "reset",
    "cloud",
  ] as const;
  for (const name of requiredIcons) {
    const uri = VALDI_ICON_DATA_URIS[name];
    assert.ok(uri?.startsWith("data:image/svg+xml;base64,"), `Missing SVG data URI for ${name}`);
  }
  assert.equal(new Set(requiredIcons.map(name => VALDI_ICON_DATA_URIS[name])).size, requiredIcons.length);

  const { queryAllMenuFocusables } = await import("../../packages/composer-editor/src/use-input-auxiliary-menu-focus");
  assert.deepEqual(queryAllMenuFocusables(null, "input"), []);

  const prevLocation = (globalThis as { location?: unknown }).location;
  (globalThis as { location?: unknown }).location = new URL("https://opencraft.local/");
  try {
    const { preloadValdiModelPicker } = await import("../../packages/composer-editor/src/composer-model-menu");
    const valdiMod = await preloadValdiModelPicker();
    assert.equal(typeof valdiMod.ModelPickerSurface, "function");
    assert.equal(typeof valdiMod.ValdiSurface, "function");
    assert.equal("AssetsProviderPickerSurface" in valdiMod, false);
    const pagesMod = await import("@opencraft/design-system-web/valdi-pages");
    assert.equal(typeof pagesMod.AssetsProviderPickerSurface, "function");
  } finally {
    if (prevLocation === undefined) delete (globalThis as { location?: unknown }).location;
    else (globalThis as { location?: unknown }).location = prevLocation;
  }
});

test("Peer-target MarkdownValdiCompiler and ValdiHostPorts unify Web, Electron, iOS, and Android capabilities & embeds", async () => {
  const {
    compileMarkdownToValdiDocBlocks,
    resolvePeerTargetCapabilities,
  } = await import("@opencraft/design-system-valdi/presenters");

  const webCaps = resolvePeerTargetCapabilities({ platform: "web" });
  assert.equal(webCaps.nativeViewTree, false);
  assert.equal(webCaps.inlineDomCapabilitySlots, true);
  assert.ok(webCaps.supportedCapabilitySlots.includes("remote-desktop"));

  const iosCaps = resolvePeerTargetCapabilities({ platform: "ios" });
  const androidCaps = resolvePeerTargetCapabilities({ platform: "android" });
  assert.equal(iosCaps.nativeViewTree, true);
  assert.equal(androidCaps.nativeViewTree, true);
  assert.equal(iosCaps.nativeStageHost, true);
  assert.equal(androidCaps.nativeStageHost, true);
  assert.equal(iosCaps.pureNativeWorkbench, true);
  assert.equal(androidCaps.pureNativeWorkbench, true);
  assert.equal(iosCaps.inlineDomCapabilitySlots, false);
  assert.equal(androidCaps.inlineDomCapabilitySlots, false);
  assert.deepEqual(androidCaps.supportedCapabilitySlots, iosCaps.supportedCapabilitySlots);

  const md = [
    "Inline math $E = mc^2$ and \\(\\alpha_i + \\beta_j \\le \\gamma_k\\) with $100 price literal.",
    "",
    "$$",
    "\\sum_i x^2 \\le \\Omega",
    "$$",
    "",
    "```mermaid",
    "flowchart LR",
    "  A --> B",
    "```",
    "",
    "| Target | Runtime |",
    "| :--- | :---: |",
    "| Android | QuickJS |",
  ].join("\n");

  const blocks = compileMarkdownToValdiDocBlocks(md, "peer");
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0]?.kind, "paragraph");
  if (blocks[0]?.kind === "paragraph") {
    const joined = blocks[0].spans.map((s) => s.text).join("");
    assert.ok(joined.includes("E = mc²"));
    assert.ok(joined.includes("αᵢ + βⱼ ≤ γₖ"));
    assert.ok(joined.includes("$100 price literal"));
  }
  assert.equal(blocks[1]?.kind, "embed");
  if (blocks[1]?.kind === "embed") {
    assert.equal(blocks[1].embedKind, "math");
  }
  assert.equal(blocks[2]?.kind, "embed");
  if (blocks[2]?.kind === "embed") {
    assert.equal(blocks[2].embedKind, "mermaid");
    assert.ok(blocks[2].rawSource.includes("flowchart LR"));
  }
  assert.equal(blocks[3]?.kind, "table");
});

test("HeadlessWorkbenchSessionStore unifies multiplexed JSON-RPC, reconnect backoff, interactions, cursor paging, and preference sync", async () => {
  const {
    buildApprovalServerReply,
    buildUserInputQuestionServerReply,
    classifyConnectInput,
    computeValdiReconnectDelayMs,
    extractForkedThreadId,
    HeadlessJsonRpcMultiplexer,
    isTurnSteerConflictError,
    mergeOlderThreadTurns,
    parseServerInboundInteraction,
    parseThreadReadPage,
    resolveHeadlessTurnDeliveryPlan,
    syncToUnifiedPreferences,
  } = await import("@opencraft/design-system-valdi/presenters");

  // 1. Exponential backoff caps cleanly
  assert.equal(computeValdiReconnectDelayMs(0), 800);
  assert.equal(computeValdiReconnectDelayMs(1), 1600);
  assert.equal(computeValdiReconnectDelayMs(2), 3200);
  assert.equal(computeValdiReconnectDelayMs(8), 24000);

  // 2. Inbound link + WebSocket URL classification
  const relayMatch = classifyConnectInput(
    formatPairingUrl(
      {
        relayOrigin: "https://relay.opencraft.app",
        machineId: "550e8400-e29b-41d4-a716-446655440000",
        code: "AbCdEfGhIjKlMnOpQrStUvWxYz012345",
        approvalRequired: true,
      },
      "https",
    ),
  );
  assert.equal(relayMatch.kind, "cloud-relay");
  const wsMatch = classifyConnectInput("https://dev.example.com", "My Dev");
  assert.equal(wsMatch.kind, "direct-ws");
  if (wsMatch.kind === "direct-ws") {
    assert.equal(wsMatch.wsUrl, "wss://dev.example.com/appserver");
    assert.equal(wsMatch.displayName, "My Dev");
  }

  // 3. Multiplexed JSON-RPC correlation + immediate disconnect rejection + server requests
  const sentFrames: Array<{ connId: string; frame: Record<string, unknown> }> = [];
  const serverRequests: Array<{ serverId: string; id: string | number; method: string }> = [];
  const notifications: Array<{ serverId: string; method: string }> = [];
  const mux = new HeadlessJsonRpcMultiplexer({
    sendFrame: (connId, json) => {
      sentFrames.push({ connId, frame: JSON.parse(json) as Record<string, unknown> });
    },
    onServerRequest: (serverId, id, method) => {
      serverRequests.push({ serverId, id, method });
    },
    onNotification: (serverId, method) => {
      notifications.push({ serverId, method });
    },
  });

  mux.bindConnection("srv-1", "conn-a");
  const p1 = mux.request("srv-1", "thread/list", { limit: 10 }, 5000);
  const p2 = mux.request("srv-1", "model/list", {}, 5000);
  assert.equal(mux.getPendingCount(), 2);

  mux.handleMessage("conn-a", JSON.stringify({ jsonrpc: "2.0", id: 1, result: { data: ["t1"] } }));
  assert.deepEqual(await p1, { data: ["t1"] });
  assert.equal(mux.getPendingCount(), 1);

  mux.handleMessage(
    "conn-a",
    JSON.stringify({
      jsonrpc: "2.0",
      id: "srv-req-7",
      method: "item/tool/requestUserInput",
      params: { threadId: "t1" },
    }),
  );
  mux.handleMessage(
    "conn-a",
    JSON.stringify({
      jsonrpc: "2.0",
      method: "turn/started",
      params: { threadId: "t1" },
    }),
  );
  assert.equal(serverRequests.length, 1);
  assert.equal(serverRequests[0]?.id, "srv-req-7");
  assert.equal(notifications.length, 1);

  // Socket drop immediately rejects remaining pending call p2
  mux.handleDisconnect("conn-a", "Network reset");
  await assert.rejects(p2, /Network reset/);
  assert.equal(mux.getPendingCount(), 0);

  // 4. Multi-step question + MCP elicitation parsing & reply payloads
  const parsedQuestion = parseServerInboundInteraction("req-99", "item/tool/requestUserInput", {
    threadId: "t-1",
    questions: [
      {
        id: "arch",
        header: "Target",
        question: "Which target should own layout?",
        isMultiSelect: true,
        options: [{ id: "valdi", label: "Valdi" }, { id: "dom", label: "Legacy DOM" }],
      },
    ],
  });
  assert.equal(parsedQuestion?.kind, "question");
  if (parsedQuestion?.kind === "question") {
    const reply = buildUserInputQuestionServerReply(parsedQuestion.questions, {
      arch: { selectedIds: ["valdi"], otherText: "All platforms" },
    });
    assert.deepEqual(reply, {
      answers: { arch: { answers: ["Valdi", "All platforms"] } },
    });
  }
  assert.deepEqual(buildApprovalServerReply("mcpServer/elicitation/request", "accept"), {
    action: "accept",
    content: {},
  });

  // 5. Cursor thread/read merging, steer conflict & preference migration
  const page = parseThreadReadPage({
    thread: { turns: [{ id: "turn-2", status: "inProgress" }], nextCursor: "cur-1", hasMore: true },
  });
  assert.equal(page.hasOlder, true);
  assert.equal(page.nextCursor, "cur-1");
  assert.equal(page.running, true);
  assert.equal(page.activeTurnId, "turn-2");

  const merged = mergeOlderThreadTurns(
    [{ id: "turn-0" }, { id: "turn-1" }],
    [{ id: "turn-1" }, { id: "turn-2" }],
  );
  assert.deepEqual(merged.map((t) => (t as { id: string }).id), ["turn-0", "turn-1", "turn-2"]);

  assert.deepEqual(
    resolveHeadlessTurnDeliveryPlan({
      running: true,
      activeTurnId: "turn-2",
      immediateFollowUp: true,
    }),
    { mode: "steer", expectedTurnId: "turn-2" },
  );
  assert.equal(isTurnSteerConflictError(new Error("expectedTurnId mismatch: turn is not active")), true);
  assert.equal(extractForkedThreadId({ thread: { id: "forked-42" } }), "forked-42");

  const synced = syncToUnifiedPreferences({
    nativePrefs: {
      themeMode: "dark",
      servers: [{ id: "srv-a", name: "Mac Studio", url: "wss://mac.local/appserver" }],
    },
    shellPrefs: {
      hosts: [
        {
          hostId: "ws:cloud",
          displayName: "Cloud Dev",
          url: "wss://cloud.local/appserver",
          hostKind: "cloud",
        },
      ],
    },
  });
  assert.equal(synced.themeMode, "dark");
  assert.equal(synced.servers.length, 2);
});

test("NativeAppI18n resolves canonical 4-locale catalog and NativeAppServerController projects reviewable turn-diff cards", async () => {
  const { resolveNativeAppCopy } = await import("../../packages/design-system-valdi/src/NativeAppI18n");
  const { projectServerTurnsToTimeline } = await import(
    "../../packages/design-system-web/vendor/valdi-web/valdi-web-bundle.mjs"
  );

  const zh = resolveNativeAppCopy("zh-CN");
  const en = resolveNativeAppCopy("en-US");
  const ms = resolveNativeAppCopy("ms-MY");
  const th = resolveNativeAppCopy("th-TH");

  assert.ok(zh.rightPanel.openLabel.length > 0);
  assert.ok(en.diffReview.title.length > 0);
  assert.notEqual(ms.sidebar.cancel, en.sidebar.cancel);
  assert.notEqual(th.sidebar.cancel, en.sidebar.cancel);
  assert.ok(ms.diffReview.title.length > 0);
  assert.ok(th.diffReview.title.length > 0);
  assert.ok(zh.draftStarters.reviewCodePrompt.length > 0);

  const sampleDiff = [
    "diff --git a/src/kernel.ts b/src/kernel.ts",
    "--- a/src/kernel.ts",
    "+++ b/src/kernel.ts",
    "@@ -1,2 +1,3 @@",
    " export const a = 1;",
    "-export const b = 2;",
    "+export const b = 3;",
    "+export const c = 4;",
  ].join("\n");

  const projected = projectServerTurnsToTimeline(
    "srv:t-1",
    [
      {
        id: "turn-99",
        status: "completed",
        unifiedDiff: sampleDiff,
        items: [
          {
            id: "fc-1",
            type: "fileChange",
            changes: [{ path: "src/kernel.ts", diff: sampleDiff }],
          },
        ],
      },
    ],
    en,
  );

  const diffItem = projected.find((item) => item.kind === "resource" && item.card.kind === "turn-diff");
  assert.ok(diffItem && diffItem.kind === "resource" && diffItem.card.kind === "turn-diff");
  assert.equal(diffItem.turnId, "turn-99");
  assert.equal(diffItem.card.canReview, true);
  assert.equal(diffItem.card.viewChangesLabel, en.chat.labels.reviewDiff);
  assert.deepEqual(diffItem.card.files, [{ path: "src/kernel.ts", additions: 2, deletions: 1 }]);
});

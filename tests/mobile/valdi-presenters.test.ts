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
  } finally {
    if (prevLocation === undefined) delete (globalThis as { location?: unknown }).location;
    else (globalThis as { location?: unknown }).location = prevLocation;
  }
});

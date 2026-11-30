import { DesktopServerConnections } from "./desktop-server-connections.js";
import { codexBridgeStackEnabled } from "./codex-bridge-default.js";
import { CONNECT_DESKTOP_SERVER, isDesktopServerConnectMessage } from "@opencraft/app-host-protocol/desktop-server";
import { basename, dirname, extname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import {
  isWindowAppearanceMessage,
  applyNativeWindowAppearance,
  type WindowAppearanceMessage,
} from "./window-appearance.js";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { NativeSpeechManager } from "./native-speech.js";
import type { NativeSpeechInfo, NativeSpeechPreferences, NativeSpeechOptions } from "@opencraft/app-host-protocol";
import { createDesktopProduct } from "./desktop-product-main-entry.js";
import { activateDesktopProduct } from "./desktop-product-lifetime.js";
import type { DesktopProductSession } from "./product-contract.js";
import { desktopSkillHubPublicError, requestDesktopSkillHub } from "./skillhub-http.js";
import { desktopPreviewProduct } from "./product-identity.js";
import { resolveDesktopProduct } from "./desktop-product-identity-entry.js";
import {
  prepareDesktopDirectories,
  resolveDesktopDirectoryPlan,
  type DesktopDirectoryPlan,
} from "./desktop-directories.js";
import { DesktopLifecycle } from "./desktop-lifecycle.js";
import { evaluateDesktopQuit, type PersistedQuitBehavior } from "./desktop-quit-guard.js";
import { createDesktopTray, type DesktopTrayController, type DesktopTrayState } from "./desktop-tray.js";
import { createDesktopLocaleRuntime, requireDesktopLocale } from "./desktop-locale.js";
import { installBrowserGuests } from "./browser-guests.js";
import { installBrowserAutomationIpc } from "./browser-automation-ipc.js";
import { installRemoteBrowserMenu } from "./remote-browser-menu.js";
import { openFilePrivateStorage, type FilePrivateStorage } from "./private-storage.js";
import { BrowserPermissionPolicy } from "./browser-permissions.js";
import { ProjectFolderPicker } from "./project-folder-picker.js";
import { SqliteDebugReader } from "./sqlite-debug-reader.js";
import { DesktopUiPreferenceStore } from "./ui-preferences-store.js";
import { SqliteClientResources } from "@opencraft/document-storage/client-resources-sqlite";
import { createDesktopClientResourcePort } from "./client-resource-port.js";
import { DesktopConnectorConfigurationStore } from "./connector-configuration-store.js";
import { SqliteDocumentStore as DesktopExtensionDataStore } from "@opencraft/document-storage/sqlite";
import type { BorrowedDatabase } from "@opencraft/sqlite-node";
import { openDesktopClientStorage } from "./desktop-client-import.js";
import { createAccountRouteProxy } from "./account-route-proxy.js";
import { registerExtensionDataIpc } from "./extension-data-ipc.js";
import { workbenchWindowMetrics } from "@opencraft/workbench-runtime/window-metrics";
import {
  bindMainWindowFramePersistence,
  collectDisplayWorkAreas,
  readStoredMainWindowFrame,
  resolveInitialWindowPlacement,
  windowConstructorBounds,
  type WindowFramePersistenceBinding,
} from "./window-bounds.js";
import {
  browserMetadataKeys as browserMetadataIdentity,
  normalizeBrowserMetadata,
} from "@opencraft/workbench-runtime/browser-metadata-identity";
import { resolveCodexLaunch } from "./codex-executable.js";

/** The bundled Codex is the builtin source; record where the started Codex actually came from. */
function codexLaunchOptions(launch: Awaited<ReturnType<typeof resolveCodexLaunch>>) {
  if (app.isPackaged && launch.source !== "builtin" && launch.source !== "explicit") {
    console.warn(`[opencraft codex] The bundled Codex is unavailable; starting a ${launch.source} Codex instead`);
  }
  return { codexExecutable: launch.executable, codexExecutableSource: launch.source };
}
import { remoteServerOrigin } from "@opencraft/plugin-local-account/connections";

import {
  BrowserWindow,
  app,
  autoUpdater,
  dialog,
  ipcMain,
  nativeTheme,
  net,
  powerMonitor,
  powerSaveBlocker,
  screen,
  shell,
  session,
  type MessagePortMain,
  type WebContents,
} from "electron";
import { DesktopPowerSaveCoordinator } from "./power-save-coordinator.js";
import {
  DesktopUpdateCoordinator,
  applyLinuxAppImageReplacement,
  detectDesktopUpdateMode,
  spawnDetachedExecutable,
  stageMacSquirrelLoopbackUpdate,
} from "./desktop-update-coordinator.js";
import type { DesktopUpdateAction } from "@opencraft/app-host-protocol/client-updates";
import { CONNECT_APP_HOST_MESSAGE, isConnectAppHostMessage } from "@opencraft/app-host-protocol";

declare const __OPENCRAFT_DESKTOP_RELEASE_VERSION__: string | undefined;

import {
  createWorkbenchStaticServer,
  type WorkbenchStaticServer,
} from "@opencraft/headless-server/serve-workbench-static";
import {
  OpenCraftDaemonClientManager,
  type DesktopAccountAttachment,
  type OpenCraftDaemonAppHostConnection,
} from "./daemon-client.js";

// Resolve storage before requestSingleInstanceLock, session creation or the daemon.
// A brand change must not create a second runtime owner for the same local work.
const executableName = basename(process.execPath, extname(process.execPath));
const desktopProduct = resolveDesktopProduct(executableName);
app.setName(desktopProduct.displayName);
const requestedProfile = app.commandLine.getSwitchValue("user-data-dir");
const directoryPlan = resolveDesktopDirectoryPlan({
  appDataDirectory: app.getPath("appData"),
  homeDirectory: homedir(),
  product: desktopProduct,
  requestedUserDataDirectory: requestedProfile,
  requestedProductHomeDirectory: process.env.OPENCRAFT_HOME,
});
let desktopPaths!: DesktopDirectoryPlan;

const thinServer = app.commandLine.getSwitchValue("server-url");
const devWorktreeLabel = !app.isPackaged ? process.env.OPENCRAFT_DEV_WORKTREE_LABEL?.trim() || null : null;
const devRendererOrigin =
  !app.isPackaged && /^http:\/\/127\.0\.0\.1:\d+$/u.test(process.env.OPENCRAFT_DEV_RENDERER_ORIGIN?.trim() ?? "")
    ? process.env.OPENCRAFT_DEV_RENDERER_ORIGIN!.trim()
    : null;
const devLoopbackStateFile = !app.isPackaged ? process.env.OPENCRAFT_DEV_LOOPBACK_STATE_FILE?.trim() || null : null;
let mainWindow: BrowserWindow | null = null;
let mainWindowFrameBinding: WindowFramePersistenceBinding | null = null;
const remoteWindows = new Set<BrowserWindow>();
let mainWebContents: WebContents | null = null;
let browserGuests: ReturnType<typeof installBrowserGuests> | null = null;
let browserPermissions!: BrowserPermissionPolicy;
let tray: DesktopTrayController | null = null;
let loopbackHost: WorkbenchStaticServer | null = null;
let accountAttachment: DesktopAccountAttachment | null = null;
let rendererOrigin: string | null = null;
let daemonManager: OpenCraftDaemonClientManager | null = null;
let desktopUpdates: DesktopUpdateCoordinator | null = null;
let allowNativeQuitForUpdate = false;
const daemonBridges = new Set<{ close(): void }>();
let daemonBridgeSequence = 0;
const desktopPowerSave = new DesktopPowerSaveCoordinator(
  {
    start: () => powerSaveBlocker.start("prevent-app-suspension"),
    stop: (id) => {
      if (powerSaveBlocker.isStarted(id)) powerSaveBlocker.stop(id);
    },
  },
  {
    onChange: () => refreshDesktopTrayState(),
  },
);
let sqliteDebugReader!: SqliteDebugReader;
let desktopClientStorage!: BorrowedDatabase;
let uiPreferences!: DesktopUiPreferenceStore;
let clientResourceStore: SqliteClientResources | undefined;
const desktopLocale = createDesktopLocaleRuntime();
const desktopServers = new DesktopServerConnections(
  () => mainWindow,
  (value) => {
    if (mainWebContents && !mainWebContents.isDestroyed()) mainWebContents.send("opencraft:server-revoked", value);
  },
  () =>
    desktopLocale
      .getSnapshot()
      .intl.formatMessage({ id: "desktop.server.signIn", defaultMessage: "Sign in to your server" }),
);
ipcMain.handle("opencraft:server-prepare", (event, id: string, origin: string) => {
  if (!trustedLoginCaller(event) || typeof id !== "string" || typeof origin !== "string")
    throw new Error("Untrusted server configuration caller");
  return desktopServers.prepare(id, origin);
});
ipcMain.handle("opencraft:server-validate", (event, value: unknown) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted server configuration caller");
  return desktopServers.validate(value);
});
ipcMain.handle("opencraft:server-cancel", (event, id: string) => {
  if (!trustedLoginCaller(event) || typeof id !== "string") throw new Error("Untrusted server configuration caller");
  desktopServers.cancel(id);
});
ipcMain.on(CONNECT_DESKTOP_SERVER, (event, value: unknown) => {
  if (!trustedLoginCaller(event) || !isDesktopServerConnectMessage(value) || event.ports.length !== 1) {
    for (const port of event.ports) port.close();
    return;
  }
  void desktopServers.connect(value, event.ports[0]!);
});
let connectorConfiguration: DesktopConnectorConfigurationStore | null = null;
const connectorStore = () => (connectorConfiguration ??= new DesktopConnectorConfigurationStore(desktopClientStorage));
let extensionData: DesktopExtensionDataStore | null = null;
registerExtensionDataIpc(
  () => (extensionData ??= new DesktopExtensionDataStore(desktopClientStorage)),
  trustedLoginCaller,
);
let desktopProductSession: DesktopProductSession | null = null;
let desktopProductReady = false;
const pendingProductUrls: string[] = [];
const pendingRelayPairUrls: string[] = [];
const pendingHubEnrollUrls: string[] = [];
let pendingSettingsSection: string | null = null;
let startupCallbackFlight: Promise<boolean> | null = null;

async function openDesktopSettings(section: string): Promise<void> {
  pendingSettingsSection = section;
  await ensureMainWindow();
  if (mainWebContents && !mainWebContents.isDestroyed() && !mainWebContents.isLoadingMainFrame()) {
    mainWebContents.send("opencraft:open-settings", section);
  }
}
ipcMain.on("opencraft:ack-open-settings", (event) => {
  if (event.sender === mainWebContents) pendingSettingsSection = null;
});

function deliverRelayPairUrl(url: string): void {
  if (mainWebContents && !mainWebContents.isDestroyed()) {
    mainWebContents.send("opencraft:relay-pair-url", url);
  } else {
    pendingRelayPairUrls.push(url);
  }
}

function deliverHubEnrollUrl(url: string): void {
  if (mainWebContents && !mainWebContents.isDestroyed() && !mainWebContents.isLoadingMainFrame()) {
    mainWebContents.send("opencraft:relay-hub-enroll-url", url);
  }
}

function receiveProductUrl(url: string): void {
  if (url.startsWith("opencraft://pair")) {
    pendingRelayPairUrls.push(url);
    if (pendingRelayPairUrls.length > 8) pendingRelayPairUrls.splice(0, pendingRelayPairUrls.length - 8);
    void ensureMainWindow()
      .then(() => {
        deliverRelayPairUrl(url);
      })
      .catch(console.error);
    return;
  }
  if (url.startsWith("opencraft://enroll-hub")) {
    pendingHubEnrollUrls.push(url);
    if (pendingHubEnrollUrls.length > 8) pendingHubEnrollUrls.splice(0, pendingHubEnrollUrls.length - 8);
    void openDesktopSettings("machines")
      .then(() => {
        deliverHubEnrollUrl(url);
      })
      .catch(console.error);
    return;
  }
  if (!desktopProductReady) {
    pendingProductUrls.push(url);
    return;
  }
  const forwarding = desktopProductSession?.receiveUrl(url);
  if (forwarding && mainWindow === null && daemonManager === null) startupCallbackFlight = forwarding;
}
// macOS may deliver an open-url before app.whenReady(). The live transaction
// broker also routes callbacks delivered to a different preview/profile.
app.on("open-url", (event, url) => {
  event.preventDefault();
  receiveProductUrl(url);
});

function trustedLoginCaller(event: Electron.IpcMainInvokeEvent): boolean {
  return (
    event.sender === mainWebContents &&
    event.senderFrame === mainWebContents?.mainFrame &&
    rendererOrigin !== null &&
    event.senderFrame?.url.startsWith(`${rendererOrigin}/`) === true
  );
}

const cancelRemoteBrowserMenu = installRemoteBrowserMenu(ipcMain, trustedLoginCaller, () => mainWindow);
app.on("browser-window-blur", () => cancelRemoteBrowserMenu());

async function initializeDesktopProfile(paths: DesktopDirectoryPlan): Promise<void> {
  desktopPaths = paths;
  browserMetadata = await openFilePrivateStorage(join(paths.userDataDirectory, "browser-metadata"));
  speechPreferences = await openFilePrivateStorage(join(paths.userDataDirectory, "voice-input"));
  productStorage = await openFilePrivateStorage(join(paths.userDataDirectory, "private-storage"));
  app.commandLine.appendSwitch("user-data-dir", paths.userDataDirectory);
  app.setPath("userData", paths.userDataDirectory);
  process.chdir(desktopPaths.runtimeDirectory);
  browserPermissions = new BrowserPermissionPolicy(
    {
      read: () => {
        const raw = browserMetadata.read("permissions");
        return raw ? JSON.parse(raw) : {};
      },
      write: (value) => browserMetadata.write("permissions", JSON.stringify(value)),
    },
    async (origin, permission) => {
      if (!mainWindow || mainWindow.isDestroyed()) return { allow: false, remember: false };
      const labels: Record<string, string> = {
        camera: "摄像头",
        microphone: "麦克风",
        geolocation: "位置",
        notifications: "通知",
      };
      const result = await dialog.showMessageBox(mainWindow, {
        type: "question",
        message: `${origin} 请求使用${labels[permission] ?? permission}`,
        detail: "只授权给当前网站。可从浏览器的“网站权限”入口撤销。",
        buttons: ["不允许", "允许"],
        defaultId: 0,
        cancelId: 0,
        checkboxLabel: "记住此网站的选择",
        checkboxChecked: false,
      });
      return { allow: result.response === 1, remember: result.checkboxChecked };
    },
  );
  sqliteDebugReader = new SqliteDebugReader(paths.dshDataDirectory);
  // One client-role database; earlier standalone files are merged into it on first start.
  desktopClientStorage = openDesktopClientStorage(paths.userDataDirectory);
  uiPreferences = new DesktopUiPreferenceStore(desktopClientStorage);
  // The product may register the login callback during activation.
  await registerDesktopBundle().catch((error) =>
    console.error("[opencraft protocol] LaunchServices registration failed:", error),
  );
  desktopProductSession = activateDesktopProduct(
    createDesktopProduct,
    {
      userDataDirectory: paths.userDataDirectory,
      privateStorage: productStorage,
      openExternal: (url) => shell.openExternal(url),
      showWindow: ensureMainWindow,
      registerProtocol: registerDesktopProtocol,
    },
    ipcMain,
    (event) => trustedLoginCaller(event as Electron.IpcMainInvokeEvent),
  );
  desktopProductReady = true;
  for (const url of pendingProductUrls.splice(0)) receiveProductUrl(url);
}

function speechHelperPath(): string {
  // Explicit diagnostic override; never supplied by the renderer.
  return (
    process.env.OPENCRAFT_NATIVE_SPEECH_HELPER ??
    (app.isPackaged
      ? join(process.resourcesPath, "native", "opencraft-speech-helper")
      : resolve(dirname(fileURLToPath(import.meta.url)), "../build/native/opencraft-speech-helper"))
  );
}
let speechPreferences!: FilePrivateStorage;
let browserMetadata!: FilePrivateStorage;
let productStorage!: FilePrivateStorage;
function validateSpeechPreferences(value: unknown): asserts value is NativeSpeechPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid speech preferences");
  const entry = value as NativeSpeechPreferences;
  if (
    Object.keys(entry).some((key) => !["deviceId", "language"].includes(key)) ||
    (entry.deviceId !== null &&
      (typeof entry.deviceId !== "string" || !entry.deviceId || entry.deviceId.length > 1024)) ||
    (entry.language !== null &&
      (typeof entry.language !== "string" || !/^[a-zA-Z]{2,3}([_-][a-zA-Z0-9]{2,8})*$/.test(entry.language)))
  )
    throw new Error("Invalid speech preferences");
}
function readSpeechPreferences(): NativeSpeechPreferences {
  const stored = speechPreferences.read("preferences");
  if (stored === null) return { deviceId: null, language: null };
  const value: unknown = JSON.parse(stored);
  validateSpeechPreferences(value);
  return value;
}
const nativeSpeech = new NativeSpeechManager({ spawn: () => spawn(speechHelperPath(), [], { stdio: "pipe" }) });
ipcMain.handle("opencraft:speech-preferences-read", (event) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted speech caller");
  return readSpeechPreferences();
});
ipcMain.handle("opencraft:speech-preferences-write", (event, value: unknown) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted speech caller");
  validateSpeechPreferences(value);
  speechPreferences.write("preferences", JSON.stringify(value));
});
ipcMain.handle("opencraft:speech-probe", async (event, requestedLanguage: unknown) => {
  if (!trustedLoginCaller(event) || process.platform !== "darwin") throw new Error("Unsupported speech caller");
  const language = requestedLanguage ?? readSpeechPreferences().language ?? app.getLocale();
  if (typeof language !== "string" || !/^[a-zA-Z]{2,3}([_-][a-zA-Z0-9]{2,8})*$/.test(language))
    throw new Error("Invalid speech language");
  const { stdout } = await promisify(execFile)(speechHelperPath(), ["--probe", language], {
    timeout: 10000,
    maxBuffer: 1024 * 1024,
  });
  const info = JSON.parse(stdout) as NativeSpeechInfo;
  if (
    typeof info.supported !== "boolean" ||
    typeof info.supportsOnDeviceRecognition !== "boolean" ||
    !Array.isArray(info.devices)
  )
    throw new Error("Invalid speech metadata");
  return info;
});
ipcMain.handle("opencraft:speech-start", async (event, id: string, input: NativeSpeechOptions) => {
  if (!trustedLoginCaller(event) || process.platform !== "darwin" || !input || typeof input !== "object")
    throw new Error("Unsupported speech caller");
  const preferences = readSpeechPreferences();
  await nativeSpeech.start(
    event.sender.id,
    id,
    {
      language: preferences.language ?? input.language ?? app.getLocale(),
      deviceId: input.deviceId === undefined ? preferences.deviceId : input.deviceId,
    },
    (packet) => {
      if (!event.sender.isDestroyed()) event.sender.send("opencraft:speech-event", packet);
    },
  );
});
ipcMain.handle("opencraft:speech-stop", (event, id: string) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted speech caller");
  return nativeSpeech.stop(event.sender.id, id);
});
ipcMain.handle("opencraft:speech-cancel", (event, id: string) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted speech caller");
  return nativeSpeech.cancel(event.sender.id, id);
});

const projectFolderPicker = new ProjectFolderPicker({
  open: () => {
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error("No active project window");
    return dialog.showOpenDialog(mainWindow, {
      title: "选择项目文件夹",
      buttonLabel: "选择文件夹",
      properties: ["openDirectory", "createDirectory"],
    });
  },
});
ipcMain.handle("opencraft:project-folder-pick", async (event) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted project picker caller");
  return projectFolderPicker.pick();
});
ipcMain.handle("opencraft:sqlite-debug-list", (event) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted SQLite debug caller");
  return sqliteDebugReader.list();
});
ipcMain.handle("opencraft:sqlite-debug-tables", (event, databaseId: unknown) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted SQLite debug caller");
  return sqliteDebugReader.tables(databaseId);
});
ipcMain.handle(
  "opencraft:sqlite-debug-rows",
  (event, databaseId: unknown, table: unknown, offset: unknown, limit: unknown) => {
    if (!trustedLoginCaller(event)) throw new Error("Untrusted SQLite debug caller");
    return sqliteDebugReader.rows(databaseId, table, offset, limit);
  },
);
ipcMain.handle("opencraft:connector-configuration-load", (event) => {
  if (event.sender !== mainWebContents) throw new Error("Untrusted Connector configuration request");
  return connectorStore().load();
});
ipcMain.handle("opencraft:connector-configuration-save", (event, revision: unknown, value: unknown) => {
  if (event.sender !== mainWebContents) throw new Error("Untrusted Connector configuration request");
  const result = connectorStore().compareAndSet(revision, value);
  if (result.updated) event.sender.send("opencraft:connector-configuration-changed");
  return result;
});
ipcMain.handle("opencraft:system-locale", (event) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted locale caller");
  return app.getPreferredSystemLanguages()[0] ?? app.getLocale();
});
ipcMain.handle("opencraft:application-locale", (event, value: unknown) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted locale caller");
  return desktopLocale.update({ localeOverride: requireDesktopLocale(value) });
});
ipcMain.handle("opencraft:ui-preference-load", (event, key: unknown) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted UI preference caller");
  return uiPreferences.load(key);
});
function clientResources() {
  return (clientResourceStore ??= new SqliteClientResources(desktopClientStorage));
}
const clientResourcePort = createDesktopClientResourcePort(clientResources);
ipcMain.handle("opencraft:client-resource-read", (event, key) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted client resource caller");
  return clientResourcePort.read(key);
});
ipcMain.handle("opencraft:client-resource-commit", (event, key, revision, record) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted client resource caller");
  return clientResourcePort.compareAndSet(key, revision, record);
});
ipcMain.handle("opencraft:client-resource-clear-remote", (event, namespace) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted client resource caller");
  return clientResourcePort.clearRemoteNamespace(namespace);
});
ipcMain.handle("opencraft:client-resource-list-local", (event, namespace, name) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted client resource caller");
  return clientResourcePort.listLocalKeys(namespace, name);
});
ipcMain.handle("opencraft:client-resource-clear-local", (event, namespace, name) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted client resource caller");
  return clientResourcePort.clearLocalResource(namespace, name);
});
ipcMain.handle(
  "opencraft:ui-preference-compare-and-set",
  (event, key: unknown, expectedRevision: unknown, valueJson: unknown) => {
    if (!trustedLoginCaller(event)) throw new Error("Untrusted UI preference caller");
    const result = uiPreferences.compareAndSet(key, expectedRevision, valueJson);
    if (result.outcome === "updated" && !event.sender.isDestroyed()) {
      event.sender.send("opencraft:ui-preference-changed", result.record.key);
    }
    return result;
  },
);

/** A packaged macOS app registers its bundle with LaunchServices once at startup, off the event loop. */
async function registerDesktopBundle(): Promise<void> {
  if (process.platform !== "darwin" || !app.isPackaged) return;
  await promisify(execFile)(
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
    ["-f", dirname(dirname(dirname(process.execPath)))],
    { timeout: 5000 },
  );
}
function registerDesktopProtocol(): void {
  const registered = app.isPackaged
    ? app.setAsDefaultProtocolClient("opencraft")
    : app.setAsDefaultProtocolClient("opencraft", process.execPath, [app.getAppPath()]);
  if (!registered) throw new Error("Could not register the desktop login callback. Please reopen the installed app.");
}

const browserMetadataKeys = new Set<string>(Object.values(browserMetadataIdentity));
const readBrowserMetadata = (): Record<string, string> => {
  const raw = browserMetadata.read("state");
  if (raw === null) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid browser metadata");
  return normalizeBrowserMetadata(parsed);
};
ipcMain.handle("opencraft:browser-state-read", (event) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted browser metadata caller");
  return readBrowserMetadata();
});
ipcMain.handle("opencraft:browser-state-write", (event, key: unknown, value: unknown) => {
  if (
    !trustedLoginCaller(event) ||
    typeof key !== "string" ||
    !browserMetadataKeys.has(key) ||
    typeof value !== "string"
  )
    throw new Error("Invalid browser metadata write");
  JSON.parse(value);
  browserMetadata.write("state", JSON.stringify({ ...readBrowserMetadata(), [key]: value }));
});
installBrowserAutomationIpc(ipcMain, { trusted: trustedLoginCaller, guests: () => browserGuests });
ipcMain.handle("opencraft:browser-track-pointer", (event, guestId: unknown, trackingId: unknown, enabled: unknown) => {
  if (
    !trustedLoginCaller(event) ||
    !Number.isSafeInteger(guestId) ||
    typeof trackingId !== "string" ||
    trackingId.length > 100 ||
    typeof enabled !== "boolean"
  )
    throw new Error("Invalid browser pointer tracking request");
  browserGuests?.trackPointer(guestId as number, trackingId, enabled);
});
ipcMain.on("opencraft:window-focused", (event) => {
  event.returnValue = trustedLoginCaller(event) && mainWindow?.isFocused() === true;
});
ipcMain.handle("opencraft:browser-site-settings", async (event, guestId: unknown, action: unknown) => {
  if (
    !trustedLoginCaller(event) ||
    typeof guestId !== "number" ||
    !["permissions", "clear-data"].includes(String(action))
  )
    throw new Error("Invalid browser settings request");
  const entry = browserGuests?.require(guestId);
  if (!entry || !mainWindow) throw new Error("Browser page is unavailable");
  const origin = new URL(entry.guest.getURL()).origin;
  if (!origin.startsWith("http")) throw new Error("当前页面没有网站权限");
  const permissions = ["camera", "microphone", "geolocation", "notifications"];
  const decision = await dialog.showMessageBox(mainWindow, {
    type: action === "clear-data" ? "warning" : "info",
    message: action === "clear-data" ? `清除此浏览器标签的网站数据？` : `网站权限：${origin}`,
    detail:
      action === "clear-data"
        ? "将清除此标签独立分区中的 Cookie、缓存及网站存储，网站可能退出登录。不会影响其他标签。"
        : permissions
            .map((p) => `${p}: ${browserPermissions.check(entry.partition, origin, p) ? "已允许" : "未允许"}`)
            .join("\n") + "\n撤销后会重新加载页面，停止当前页面使用这些权限。",
    buttons: ["取消", action === "clear-data" ? "清除数据" : "撤销权限并重新加载"],
    defaultId: 0,
    cancelId: 0,
  });
  if (decision.response !== 1) return { changed: false };
  if (entry.guest.isDestroyed() || new URL(entry.guest.getURL()).origin !== origin)
    throw new Error("页面已改变，请重新操作");
  browserPermissions.revoke(entry.partition, origin);
  if (action === "clear-data") {
    await entry.guest.session.clearStorageData();
    await entry.guest.session.clearCache();
  }
  if (!entry.guest.isDestroyed()) entry.guest.reload();
  return { changed: true };
});
ipcMain.handle("opencraft:browser-clear-closed-data", async (event) => {
  if (!trustedLoginCaller(event) || !mainWindow) throw new Error("Untrusted browser settings caller");
  const state = readBrowserMetadata();
  const retired = JSON.parse(state["opencraft.browser-retired-storage.v1"] ?? "[]");
  const active = new Set(Object.values(JSON.parse(state["opencraft.browser-storage.v1"] ?? "{}")));
  if (!Array.isArray(retired)) throw new Error("Invalid retired browser storage");
  const ids = retired.filter(
    (id): id is string => typeof id === "string" && /^browser[:-][a-zA-Z0-9-]+$/.test(id) && !active.has(id),
  );
  const result = await dialog.showMessageBox(mainWindow, {
    type: "warning",
    message: `清理 ${ids.length} 个已关闭标签的网站数据？`,
    detail: "将删除这些标签留下的 Cookie、缓存和网站存储，不影响当前打开的标签。",
    buttons: ["取消", "清理"],
    defaultId: 0,
    cancelId: 0,
  });
  if (result.response !== 1) return { cleared: 0 };
  let cleared = 0;
  for (const id of ids) {
    const current = readBrowserMetadata();
    if (Object.values(JSON.parse(current["opencraft.browser-storage.v1"] ?? "{}")).includes(id)) continue;
    const partition = session.fromPartition(`persist:opencraft-browser:${id.replace("browser:", "browser-")}`);
    const storagePath = partition.getStoragePath();
    if (storagePath) browserPermissions.clearPartition(storagePath);
    await partition.clearStorageData();
    await partition.clearCache();
    cleared++;
  }
  const current = readBrowserMetadata();
  const remaining = (JSON.parse(current["opencraft.browser-retired-storage.v1"] ?? "[]") as string[]).filter(
    (id) => !ids.includes(id),
  );
  browserMetadata.write(
    "state",
    JSON.stringify({ ...current, "opencraft.browser-retired-storage.v1": JSON.stringify(remaining) }),
  );
  return { cleared };
});
const ALLOWED_RELAY_ACTIONS = new Set([
  "status",
  "enable",
  "disable",
  "reset-identity",
  "pair-invite",
  "approve-device",
  "revoke-device",
  "create-share",
  "revoke-share",
  "activate-license",
  "refresh-routes",
  "set-device-name",
  "set-sleep-protection",
  "create-claim-url",
  "open-claim-url",
  "open-portal",
  "open-hub",
  "open-hub-origin",
  "publish-thread-index",
  "hub-machines/list",
  "hub-machines/enroll",
  "hub-machines/update-policy",
  "hub-machines/remove",
]);

type RelaySleepProtectionMode = "ac" | "always" | "off";
const RELAY_SLEEP_PROTECTION_KEY = "relay-sleep-protection-mode";
const DESKTOP_MENU_BAR_ONLY_KEY = "desktop-menu-bar-only";
const QUIT_PROTECTION_BEHAVIOR_KEY = "quit-protection-behavior";
let relayEnrolledState = false;
let relayConnectedState = false;
let relayActiveWatchers = 0;
let hubMachinesActiveCount = 0;
let hubMachinesConnectedCount = 0;
let relaySleepBlockerId: number | null = null;
let relayStatusPollTimer: ReturnType<typeof setInterval> | null = null;
let relayStatusPollInFlight = false;

function readRelaySleepProtectionMode(): RelaySleepProtectionMode {
  try {
    const raw = productStorage?.read(RELAY_SLEEP_PROTECTION_KEY);
    if (raw === "ac" || raw === "always" || raw === "off") return raw;
  } catch {}
  return "ac";
}

function readMenuBarOnly(): boolean {
  try {
    return productStorage?.read(DESKTOP_MENU_BAR_ONLY_KEY) === "true";
  } catch {
    return false;
  }
}

function writeMenuBarOnly(enabled: boolean): void {
  productStorage?.write(DESKTOP_MENU_BAR_ONLY_KEY, enabled ? "true" : "false");
}

function readQuitProtectionBehavior(): PersistedQuitBehavior {
  try {
    const raw = productStorage?.read(QUIT_PROTECTION_BEHAVIOR_KEY);
    if (raw === "ask" || raw === "hide" || raw === "quit") return raw;
  } catch {}
  return "ask";
}

function writeQuitProtectionBehavior(behavior: PersistedQuitBehavior): void {
  productStorage?.write(QUIT_PROTECTION_BEHAVIOR_KEY, behavior);
}

function isLoginItemSupported(): boolean {
  return app.isPackaged && (process.platform === "darwin" || process.platform === "win32");
}

function readOpenAtLogin(): boolean {
  if (!isLoginItemSupported()) return false;
  try {
    return app.getLoginItemSettings().openAtLogin === true;
  } catch {
    return false;
  }
}

function writeOpenAtLogin(enabled: boolean): void {
  if (!isLoginItemSupported()) return;
  try {
    app.setLoginItemSettings({ openAtLogin: enabled });
  } catch (error) {
    console.warn("[opencraft login-item] Could not update login item:", error);
  }
}

function safeIsOnBatteryPower(): boolean {
  try {
    return app.isReady() ? powerMonitor.isOnBatteryPower() : false;
  } catch {
    return false;
  }
}

function stopRelaySleepBlocker(): void {
  if (relaySleepBlockerId !== null) {
    try {
      if (powerSaveBlocker.isStarted(relaySleepBlockerId)) {
        powerSaveBlocker.stop(relaySleepBlockerId);
      }
    } catch {}
    relaySleepBlockerId = null;
  }
}

function stopRelayStatusPolling(): void {
  if (relayStatusPollTimer !== null) {
    clearInterval(relayStatusPollTimer);
    relayStatusPollTimer = null;
  }
}

function reconcileRelaySleepBlocker(): {
  readonly sleepProtectionMode: RelaySleepProtectionMode;
  readonly sleepBlockerActive: boolean;
  readonly onBattery: boolean;
} {
  const mode = readRelaySleepProtectionMode();
  const onBattery = safeIsOnBatteryPower();
  const uplinkActive = relayEnrolledState || hubMachinesActiveCount > 0;
  const shouldBlock = uplinkActive && (mode === "always" || (mode === "ac" && !onBattery));
  if (shouldBlock) {
    try {
      if (relaySleepBlockerId === null || !powerSaveBlocker.isStarted(relaySleepBlockerId)) {
        relaySleepBlockerId = powerSaveBlocker.start("prevent-app-suspension");
      }
    } catch {
      relaySleepBlockerId = null;
    }
  } else {
    stopRelaySleepBlocker();
  }
  const active =
    relaySleepBlockerId !== null &&
    (() => {
      try {
        return powerSaveBlocker.isStarted(relaySleepBlockerId);
      } catch {
        return false;
      }
    })();
  return { sleepProtectionMode: mode, sleepBlockerActive: active, onBattery };
}

function buildDesktopTrayState(): DesktopTrayState {
  const sleep = reconcileRelaySleepBlocker();
  const updateSnapshot = desktopUpdates?.getState();
  const trayUpdate =
    updateSnapshot &&
    (updateSnapshot.phase === "available" || updateSnapshot.phase === "ready") &&
    updateSnapshot.available &&
    updateSnapshot.dismissedVersion !== updateSnapshot.available.version
      ? {
          phase: updateSnapshot.phase,
          version: updateSnapshot.available.version,
        }
      : undefined;
  return {
    ...(daemonManager
      ? {
          relay: {
            status: !relayEnrolledState ? "disabled" : relayConnectedState ? "online" : "connecting",
            activeWatchers: relayActiveWatchers,
            sleepProtectionMode: sleep.sleepProtectionMode,
            sleepBlockerActive: sleep.sleepBlockerActive,
          },
          ...(hubMachinesActiveCount > 0
            ? {
                cloudHubMachines: {
                  activeCount: hubMachinesActiveCount,
                  connectedCount: hubMachinesConnectedCount,
                },
              }
            : {}),
          activeTaskCount: desktopPowerSave.activeCount,
          taskKeepAwakeActive: desktopPowerSave.isBlocking,
        }
      : {}),
    ...(trayUpdate ? { update: trayUpdate } : {}),
    ...(isLoginItemSupported() ? { openAtLogin: readOpenAtLogin() } : {}),
    ...(process.platform === "darwin" ? { menuBarOnly: readMenuBarOnly() } : {}),
  };
}

function refreshDesktopTrayState(): void {
  tray?.setState(buildDesktopTrayState());
}

function enrichRelayStatusWithSleepState(result: unknown): unknown {
  if (!result || typeof result !== "object" || Array.isArray(result)) return result;
  const rec = result as Record<string, unknown>;
  if (typeof rec.enrolled === "boolean") {
    relayEnrolledState = rec.enrolled;
  }
  if (typeof rec.connected === "boolean") {
    relayConnectedState = rec.connected;
  }
  if (typeof rec.activeWatchers === "number" && Number.isFinite(rec.activeWatchers)) {
    relayActiveWatchers = Math.max(0, Math.floor(rec.activeWatchers));
  }
  if (typeof rec.hubMachinesActiveCount === "number" && Number.isFinite(rec.hubMachinesActiveCount)) {
    hubMachinesActiveCount = Math.max(0, Math.floor(rec.hubMachinesActiveCount));
  }
  if (typeof rec.hubMachinesConnectedCount === "number" && Number.isFinite(rec.hubMachinesConnectedCount)) {
    hubMachinesConnectedCount = Math.max(0, Math.floor(rec.hubMachinesConnectedCount));
  }
  if (!relayEnrolledState) {
    relayConnectedState = false;
    relayActiveWatchers = 0;
  }
  const sleep = reconcileRelaySleepBlocker();
  refreshDesktopTrayState();
  return {
    ...rec,
    ...(typeof rec.hubClaimed === "boolean" ? { portalClaimed: rec.hubClaimed } : {}),
    ...sleep,
  };
}

async function pollLocalRelayStatus(): Promise<void> {
  if (relayStatusPollInFlight || lifecycle.quitting || !daemonManager) return;
  relayStatusPollInFlight = true;
  try {
    const res = await daemonManager.requestRelay("status", { localOnly: true });
    enrichRelayStatusWithSleepState(res);
  } catch {
    // Transient daemon restarts will be caught on the next tick.
  } finally {
    relayStatusPollInFlight = false;
  }
}

ipcMain.handle("opencraft:relay-invoke", async (event, action: unknown, payload: unknown) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted relay caller");
  if (typeof action !== "string" || !ALLOWED_RELAY_ACTIONS.has(action)) {
    throw new Error("Invalid relay control action");
  }
  if (action === "open-portal" || action === "open-hub") {
    await shell.openExternal("https://my.opencraft.app");
    return { ok: true };
  }
  if (action === "open-hub-origin") {
    const rawOrigin = payload && typeof payload === "object" ? (payload as { origin?: unknown }).origin : undefined;
    if (typeof rawOrigin !== "string") throw new Error("Invalid Cloud Hub origin");
    const parsed = new URL(rawOrigin);
    const allowedLoopback =
      parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
    if ((parsed.protocol !== "https:" && !allowedLoopback) || parsed.username || parsed.password) {
      throw new Error("Invalid Cloud Hub origin");
    }
    await shell.openExternal(parsed.origin);
    return { ok: true };
  }
  if (!daemonManager) throw new Error("OpenCraft Daemon is not available");
  if (action === "set-sleep-protection") {
    const rec = payload && typeof payload === "object" ? (payload as { mode?: unknown }) : {};
    const mode = rec.mode;
    if (mode !== "ac" && mode !== "always" && mode !== "off") {
      throw new Error("Invalid sleep protection mode");
    }
    productStorage.write(RELAY_SLEEP_PROTECTION_KEY, mode);
    const status = await daemonManager.requestRelay("status", { ensureInvite: false });
    return enrichRelayStatusWithSleepState(status);
  }
  if (action === "open-claim-url") {
    const issued = (await daemonManager.requestRelay("create-claim-url", payload)) as {
      claimUrl: string;
      machineId: string;
      displayName: string;
    };
    await shell.openExternal(issued.claimUrl);
    return issued;
  }
  if (action === "hub-machines/enroll" || action === "hub-machines/update-policy" || action === "hub-machines/remove") {
    const rawResult = await daemonManager.requestRelay(action, payload);
    void pollLocalRelayStatus();
    return rawResult;
  }
  const rawResult = await daemonManager.requestRelay(action, payload);
  return enrichRelayStatusWithSleepState(rawResult);
});
ipcMain.handle("opencraft:relay-consume-pair-urls", (event) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted relay caller");
  return pendingRelayPairUrls.splice(0);
});

ipcMain.handle("opencraft:updates-get-state", (event) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted updates caller");
  if (!desktopUpdates) {
    throw new Error("Desktop update service is not initialized");
  }
  return desktopUpdates.getState();
});

ipcMain.handle("opencraft:updates-invoke", async (event, rawAction: unknown) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted updates caller");
  if (!desktopUpdates) {
    throw new Error("Desktop update service is not initialized");
  }
  if (!rawAction || typeof rawAction !== "object" || Array.isArray(rawAction)) {
    throw new Error("Invalid desktop update action");
  }
  const action = rawAction as DesktopUpdateAction;
  if (
    action.type !== "check" &&
    action.type !== "download" &&
    action.type !== "cancel-download" &&
    action.type !== "install" &&
    action.type !== "open-browser-download" &&
    action.type !== "dismiss" &&
    action.type !== "set-channel"
  ) {
    throw new Error("Unsupported desktop update action");
  }
  return await desktopUpdates.invoke(action);
});
ipcMain.handle("opencraft:relay-consume-hub-enroll-urls", (event) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted relay caller");
  return pendingHubEnrollUrls.splice(0);
});
ipcMain.handle("opencraft:consume-pending-settings", (event) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted navigation caller");
  const next = pendingSettingsSection;
  pendingSettingsSection = null;
  return next;
});
ipcMain.handle("opencraft:skillhub-get", async (event, path: unknown) => {
  if (!trustedLoginCaller(event)) throw new Error("Untrusted SkillHub caller");
  try {
    return await requestDesktopSkillHub(path);
  } catch (error) {
    throw desktopSkillHubPublicError(error);
  }
});

function rejectAppHostPort(port: MessagePortMain, code: string, message: string): void {
  port.start();
  port.postMessage({
    type: "fatal",
    error: { code, message, retryable: true },
  });
  // Queue the close after the fatal frame. Closing synchronously can discard
  // the frame in Electron before the Renderer observes the failure.
  setImmediate(() => {
    try {
      port.close();
    } catch {
      /* Native port already destroyed. */
    }
  });
}

ipcMain.on("opencraft:get-window-fullscreen", (event) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  event.returnValue = window !== null && !window.isDestroyed() && window.isFullScreen();
});

ipcMain.on(CONNECT_APP_HOST_MESSAGE, (event, message: unknown) => {
  if (event.sender !== mainWebContents || !isConnectAppHostMessage(message) || event.ports.length !== 1) return;
  const nativePort = event.ports[0]!;
  const manager = daemonManager;
  if (manager === null) {
    rejectAppHostPort(nativePort, "DAEMON_NOT_READY", "OpenCraft Daemon is not ready");
    return;
  }
  void connectRendererToDaemon(nativePort, manager, message.rendererId);
});

async function connectRendererToDaemon(
  nativePort: MessagePortMain,
  manager: OpenCraftDaemonClientManager,
  rendererId: string,
): Promise<void> {
  let rendererClosed = false;
  const markRendererClosed = () => {
    rendererClosed = true;
  };
  nativePort.once("close", markRendererClosed);
  let daemon: OpenCraftDaemonAppHostConnection;
  try {
    daemon = await manager.connectAppHost(rendererId);
  } catch (cause) {
    nativePort.off("close", markRendererClosed);
    if (rendererClosed) return;
    rejectAppHostPort(nativePort, "DAEMON_CONNECTION_FAILED", cause instanceof Error ? cause.message : String(cause));
    return;
  }
  nativePort.off("close", markRendererClosed);
  if (rendererClosed) {
    daemon.close();
    return;
  }
  let closed = false;
  const bridgeId = ++daemonBridgeSequence;
  let closeBridge = (): void => {};
  const receiveRenderer = (event: Electron.MessageEvent) => daemon.send(event.data);
  const unsubscribeDaemon = daemon.subscribeMessage((payload) => {
    desktopPowerSave.observeDaemonPayload(bridgeId, payload);
    if (!closed) nativePort.postMessage(payload);
  });
  const unsubscribeDaemonClose = daemon.subscribeClose((error) => {
    if (closed) return;
    desktopPowerSave.releaseBridge(bridgeId);
    nativePort.postMessage({
      type: "fatal",
      error: {
        code: "DAEMON_CONNECTION_CLOSED",
        message: error?.message ?? "OpenCraft Daemon connection closed",
        retryable: true,
      },
    });
    setImmediate(closeBridge);
  });
  const bridge = {
    close() {
      if (closed) return;
      closed = true;
      desktopPowerSave.releaseBridge(bridgeId);
      daemonBridges.delete(bridge);
      nativePort.off("message", receiveRenderer);
      unsubscribeDaemon();
      unsubscribeDaemonClose();
      daemon.close();
      try {
        nativePort.close();
      } catch {
        /* Native port already destroyed. */
      }
    },
  };
  closeBridge = () => bridge.close();
  daemonBridges.add(bridge);
  nativePort.on("message", receiveRenderer);
  nativePort.once("close", () => bridge.close());
  nativePort.start();
}

const TRANSPARENT_WINDOW_BACKGROUND = "#00000000";
const LIGHT_OPAQUE_WINDOW_BACKGROUND = "#f9f9f9";
const DARK_OPAQUE_WINDOW_BACKGROUND = "#181818";
const APP_SHELL_HEADER_HEIGHT = 46;
const MACOS_WINDOW_BUTTON_SIZE = 14;
const MACOS_WINDOW_BUTTON_X = 16;

let currentWindowAppearance: WindowAppearanceMessage = {
  themeSource: "system",
  resolvedTheme: nativeTheme.shouldUseDarkColors ? "dark" : "light",
};

function getMacWindowButtonPosition(windowZoom = 1): { x: number; y: number } {
  return {
    x: MACOS_WINDOW_BUTTON_X,
    y: Math.round((APP_SHELL_HEADER_HEIGHT * windowZoom - MACOS_WINDOW_BUTTON_SIZE) / 2),
  };
}

function syncMacWindowButtonPosition(window: BrowserWindow): void {
  if (process.platform !== "darwin" || window.isDestroyed() || window.isFullScreen()) return;
  window.setWindowButtonPosition(getMacWindowButtonPosition(window.webContents.getZoomFactor()));
}

function applyWindowAppearance(window: BrowserWindow, appearance: WindowAppearanceMessage): void {
  if (window.isDestroyed()) return;
  currentWindowAppearance = appearance;
  nativeTheme.themeSource = appearance.themeSource;
  applyNativeWindowAppearance(window, appearance, process.platform);
}

ipcMain.on("opencraft:set-window-appearance", (event, payload: unknown) => {
  if (event.sender !== mainWebContents || !isWindowAppearanceMessage(payload)) return;
  const window = BrowserWindow.fromWebContents(event.sender);
  if (window !== null) applyWindowAppearance(window, payload);
});

function rendererRoot(): string {
  if (app.isPackaged) return join(process.resourcesPath, "renderer");
  if (devRendererOrigin !== null) return join(app.getAppPath(), "../workbench-web/public");
  return join(app.getAppPath(), "../workbench-web/dist-electron");
}

async function openRemoteWindow(input: string, primary = false): Promise<void> {
  const origin = remoteServerOrigin(input);
  const partition = session.fromPartition(
    "persist:opencraft-server-" + createHash("sha256").update(origin).digest("hex"),
  );
  partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const initialPlacement = resolveInitialWindowPlacement(
    primary ? readStoredMainWindowFrame(productStorage) : null,
    collectDisplayWorkAreas(screen),
  );
  const window = new BrowserWindow({
    title: `OpenCraft · ${origin}`,
    ...windowConstructorBounds(initialPlacement),
    minWidth: workbenchWindowMetrics.minimumWidth,
    minHeight: workbenchWindowMetrics.minimumHeight,
    webPreferences: {
      session: partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  remoteWindows.add(window);
  let frameBinding: WindowFramePersistenceBinding | null = null;
  if (primary) {
    mainWindow = window;
    lifecycle.bindWindow(window);
    mainWindowFrameBinding?.dispose();
    frameBinding = bindMainWindowFramePersistence(window, productStorage, {
      preserveUntilUserChange: initialPlacement.usedDisplayFallback,
    });
    mainWindowFrameBinding = frameBinding;
    if (initialPlacement.maximized) window.maximize();
  }
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//u.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!/^https?:\/\//u.test(url)) event.preventDefault();
  });
  window.once("closed", () => {
    remoteWindows.delete(window);
    if (frameBinding) {
      if (mainWindowFrameBinding === frameBinding) mainWindowFrameBinding = null;
      frameBinding.dispose();
    }
    if (mainWindow === window) mainWindow = null;
  });
  try {
    await window.loadURL(origin);
  } catch (error) {
    if (!window.isDestroyed()) window.destroy();
    throw error;
  }
}

async function ensureLoopbackHost(): Promise<string> {
  if (rendererOrigin !== null) return rendererOrigin;
  // The daemon owns the Server database and the account service; Main serves the
  // renderer, forwards account routes to the daemon and holds the cookies.
  if (!daemonManager) throw new Error("OpenCraft Daemon is not configured");
  await daemonManager.ensureStarted();
  try {
    loopbackHost = await createWorkbenchStaticServer({
      root: rendererRoot(),
      accountService: createAccountRouteProxy(() => accountAttachment?.endpoint ?? null),
    });
    const address = await loopbackHost.listen({ host: "127.0.0.1", port: 0 });
    const loopbackOrigin = `http://127.0.0.1:${address.port}`;
    if (devLoopbackStateFile) {
      await writeFile(devLoopbackStateFile, `${JSON.stringify({ loopbackOrigin })}\n`, "utf8");
    }
    rendererOrigin = devRendererOrigin ?? loopbackOrigin;
    await attachDesktopAccount(rendererOrigin);
    return rendererOrigin;
  } catch (error) {
    accountAttachment?.close();
    accountAttachment = null;
    await loopbackHost?.close().catch(() => {});
    loopbackHost = null;
    rendererOrigin = null;
    throw error;
  }
}

/** Attach to the daemon's account service and install its proof and session as cookies. */
async function attachDesktopAccount(origin: string): Promise<void> {
  if (!daemonManager) throw new Error("OpenCraft Daemon is not configured");
  const attachment = await daemonManager.attachAccount(origin, (remote) => openRemoteWindow(remote));
  try {
    await session.defaultSession.cookies.set({
      url: origin,
      name: "oc_desktop_owner",
      value: attachment.browserProof,
      httpOnly: true,
      sameSite: "strict",
      path: "/",
    });
    await session.defaultSession.cookies.set({
      url: origin,
      name: "oc_human",
      value: attachment.sessionToken,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
  } catch (error) {
    attachment.close();
    throw error;
  }
  accountAttachment?.close();
  accountAttachment = attachment;
  // A restarted daemon issues a new browser proof; reattach and refresh the cookies.
  attachment.subscribeClose(() => {
    if (accountAttachment !== attachment) return;
    accountAttachment = null;
    void reattachDesktopAccount(origin);
  });
}

async function reattachDesktopAccount(origin: string): Promise<void> {
  for (let attempt = 0; !lifecycle.quitting && rendererOrigin === origin && accountAttachment === null; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(5_000, 250 * 2 ** attempt)));
    if (lifecycle.quitting || rendererOrigin !== origin || accountAttachment !== null) return;
    try {
      await attachDesktopAccount(origin);
      return;
    } catch (error) {
      console.error("[opencraft account] reattach failed", error instanceof Error ? error.message : String(error));
    }
  }
}

async function createMainWindow(): Promise<void> {
  if (thinServer) {
    await openRemoteWindow(thinServer, true);
    return;
  }
  const origin = await ensureLoopbackHost();
  const initialBackgroundColor =
    process.platform === "darwin"
      ? TRANSPARENT_WINDOW_BACKGROUND
      : nativeTheme.shouldUseDarkColors
        ? DARK_OPAQUE_WINDOW_BACKGROUND
        : LIGHT_OPAQUE_WINDOW_BACKGROUND;
  const initialPlacement = resolveInitialWindowPlacement(
    readStoredMainWindowFrame(productStorage),
    collectDisplayWorkAreas(screen),
  );

  const initialWindowTitle = devWorktreeLabel ? `OpenCraft [${devWorktreeLabel}]` : "OpenCraft";
  const window = new BrowserWindow({
    title: initialWindowTitle,
    ...windowConstructorBounds(initialPlacement),
    minWidth: workbenchWindowMetrics.minimumWidth,
    minHeight: workbenchWindowMetrics.minimumHeight,
    // AppKit owns the material plane while the window is active. The focus
    // state machine below swaps it for an opaque, theme-matched backing before
    // macOS captures minimize/restore snapshots.
    backgroundColor: initialBackgroundColor,
    vibrancy: process.platform === "darwin" ? "menu" : undefined,
    // macOS owns inset traffic lights. Windows and Linux expose their native
    // caption buttons through Window Controls Overlay while the renderer owns
    // the titlebar surface. The renderer consumes the WCO geometry rather than
    // guessing left/right button placement across Wayland, X11, RTL, and user
    // desktop preferences.
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    trafficLightPosition: process.platform === "darwin" ? getMacWindowButtonPosition() : undefined,
    acceptFirstMouse: process.platform === "darwin",
    titleBarOverlay:
      process.platform === "darwin"
        ? undefined
        : {
            color: "#00000000",
            symbolColor: "#686868",
            height: 46,
          },
    // Let AppKit establish the hidden-inset titlebar and key-window lifecycle
    // from the first frame. Renderer readiness never owns native window chrome.
    show: true,
    webPreferences: {
      preload: join(app.getAppPath(), "dist-host/preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
      webviewTag: true,
      scrollBounce: process.platform === "darwin",
    },
  });
  browserGuests = installBrowserGuests(window.webContents, {
    permissions: browserPermissions,
    open: (guestId, url, background) => {
      if (!window.isDestroyed()) window.webContents.send("opencraft:browser-new-window", { guestId, url, background });
    },
  });
  const webContents = window.webContents;
  // AppKit's delta is counter-clockwise in degrees; the shared preview owns
  // direction conversion and applies it only to the viewport under the cursor.
  window.on("rotate-gesture", (_event, degrees) => {
    if (!webContents.isDestroyed() && Number.isFinite(degrees)) webContents.send("opencraft:trackpad-rotate", degrees);
  });
  webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) desktopProductSession?.cancelInteractions();
  });
  mainWindow = window;
  lifecycle.bindWindow(window);
  mainWindowFrameBinding?.dispose();
  const frameBinding = bindMainWindowFramePersistence(window, productStorage, {
    preserveUntilUserChange: initialPlacement.usedDisplayFallback,
  });
  mainWindowFrameBinding = frameBinding;
  if (initialPlacement.maximized) window.maximize();
  mainWebContents = webContents;
  webContents.once("destroyed", () => desktopServers.releaseRenderer());
  webContents.on("render-process-gone", () => desktopServers.releaseRenderer());
  webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) desktopServers.releaseRenderer();
  });
  const speechOwner = webContents.id;
  webContents.once("destroyed", () => {
    void nativeSpeech.releaseOwner(speechOwner);
  });
  webContents.on("render-process-gone", () => {
    void nativeSpeech.releaseOwner(speechOwner);
  });
  webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) void nativeSpeech.releaseOwner(speechOwner);
  });

  const refreshWindowAppearance = () => {
    applyWindowAppearance(window, currentWindowAppearance);
  };
  // naturally blurs before AppKit captures the window; restore then shows and
  // focuses it. Keeping that lifecycle native avoids animation timers and
  // Renderer-owned visibility workarounds.
  window.on("focus", refreshWindowAppearance);
  window.on("blur", refreshWindowAppearance);
  window.on("show", refreshWindowAppearance);
  window.on("hide", refreshWindowAppearance);
  refreshWindowAppearance();

  const publishFullscreen = (isFullScreen: boolean) => {
    if (!webContents.isDestroyed()) {
      webContents.send("opencraft:window-fullscreen-changed", { isFullScreen });
    }
  };
  const publishEnteredFullscreen = () => publishFullscreen(true);
  const publishLeftFullscreen = () => {
    syncMacWindowButtonPosition(window);
    publishFullscreen(false);
  };
  window.on("enter-full-screen", publishEnteredFullscreen);
  window.on("leave-full-screen", publishLeftFullscreen);

  webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  webContents.on("will-navigate", (event, url) => {
    if (url !== `${origin}/` && !url.startsWith(`${origin}/`)) event.preventDefault();
  });
  webContents.on("zoom-changed", () => {
    syncMacWindowButtonPosition(window);
  });
  webContents.once("did-finish-load", () => {
    if (!webContents.isDestroyed()) {
      webContents.setZoomLevel(0);
      syncMacWindowButtonPosition(window);
    }
  });
  if (devWorktreeLabel) {
    const titleSuffix = ` [${devWorktreeLabel}]`;
    window.on("page-title-updated", (event, nextTitle) => {
      if (nextTitle.endsWith(titleSuffix)) return;
      event.preventDefault();
      window.setTitle(`${nextTitle || "OpenCraft"}${titleSuffix}`);
    });
  }
  window.once("closed", () => {
    desktopProductSession?.cancelInteractions();
    if (mainWindowFrameBinding === frameBinding) mainWindowFrameBinding = null;
    frameBinding.dispose();
    window.off("focus", refreshWindowAppearance);
    window.off("blur", refreshWindowAppearance);
    window.off("show", refreshWindowAppearance);
    window.off("hide", refreshWindowAppearance);
    window.off("enter-full-screen", publishEnteredFullscreen);
    window.off("leave-full-screen", publishLeftFullscreen);
    if (mainWindow === window) mainWindow = null;
    if (mainWebContents === webContents) mainWebContents = null;
  });
  try {
    await window.loadURL(origin);
  } catch (error) {
    if (!window.isDestroyed()) throw error;
  }
}

function ensureMainWindow(): Promise<void> {
  return lifecycle.show();
}

const lifecycle = new DesktopLifecycle({
  getWindow: () => mainWindow,
  createWindow: createMainWindow,
  showDock: async () => {
    if (process.platform === "darwin") await app.dock?.show();
  },
  hideDock: () => {
    if (process.platform === "darwin") app.dock?.hide();
  },
  dockMode: () => (process.platform === "darwin" && readMenuBarOnly() ? "menu-bar-only" : "keep"),
  confirmQuit: (source) =>
    evaluateDesktopQuit({
      source,
      relayEnrolled: relayEnrolledState || hubMachinesActiveCount > 0,
      activeTaskCount: desktopPowerSave.activeCount,
      locale: desktopLocale,
      readSavedBehavior: readQuitProtectionBehavior,
      writeSavedBehavior: writeQuitProtectionBehavior,
      showDialog: async (spec) => {
        const owner = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : undefined;
        return owner ? dialog.showMessageBox(owner, spec) : dialog.showMessageBox(spec);
      },
    }),
  stopRuntime: async () => {
    mainWindowFrameBinding?.flush();
    stopRelayStatusPolling();
    stopRelaySleepBlocker();
    desktopUpdates?.close();
    desktopPowerSave.close();
    desktopServers.close();
    desktopLocale.dispose();
    await nativeSpeech.close();
    uiPreferences.close();
    clientResourceStore?.close();
    connectorConfiguration?.close();
    extensionData?.close();
    desktopClientStorage.database.close();
    const productErrors: unknown[] = [];
    try {
      desktopProductSession?.dispose();
    } catch (error) {
      productErrors.push(error);
    }
    desktopProductSession = null;
    for (const window of remoteWindows) if (!window.isDestroyed()) window.destroy();
    remoteWindows.clear();
    const daemon = daemonManager;
    const loopback = loopbackHost;
    for (const bridge of [...daemonBridges]) bridge.close();
    daemonBridges.clear();
    daemonManager = null;
    loopbackHost = null;
    rendererOrigin = null;
    const attachment = accountAttachment;
    accountAttachment = null;
    attachment?.close();
    const results = await Promise.allSettled([daemon?.shutdown(), loopback?.close()]);
    // Private storage writes are persisted in the background; finish them before exit.
    for (const storage of [productStorage, speechPreferences, browserMetadata]) {
      try {
        await storage?.flush();
      } catch (error) {
        productErrors.push(error);
      }
    }
    const errors = results.filter((result) => result.status === "rejected");
    if (errors.length || productErrors.length)
      throw new AggregateError([...productErrors, ...errors.map((result) => result.reason)], "Desktop shutdown failed");
  },
  destroyTray: () => {
    tray?.destroy();
    tray = null;
  },
  reportError: (error) => console.error("Desktop lifecycle:", error),
  exit: (code) => app.exit(code),
});

async function bootstrap(): Promise<void> {
  const preparedDirectories = await prepareDesktopDirectories(directoryPlan);
  if (preparedDirectories.diagnostic) console.warn(`[opencraft directories] ${preparedDirectories.diagnostic}`);
  await initializeDesktopProfile(preparedDirectories.paths);
  const singleInstance = app.requestSingleInstanceLock();
  if (!singleInstance) {
    app.quit();
    return;
  }
  if (preparedDirectories.status === "legacy-active") {
    throw new Error(
      "The legacy OpenCraft runtime is still active. Quit the existing application and retry the upgrade.",
    );
  }

  app.on("second-instance", (_event, argv) => {
    const callback = argv.find((value) => value.startsWith("opencraft://"));
    if (callback) {
      receiveProductUrl(callback);
      return;
    }
    void ensureMainWindow().catch(console.error);
  });
  app.on("activate", () => {
    void ensureMainWindow().catch(console.error);
  });
  app.on("before-quit", (event) => {
    if (allowNativeQuitForUpdate) {
      return;
    }
    event.preventDefault();
    void lifecycle.requestQuit("app");
  });
  app.on("window-all-closed", () => {
    /* Resident host; only explicit Quit stops runtime. */
  });

  await app.whenReady();
  if (process.platform === "darwin" && devWorktreeLabel) {
    app.dock?.setBadge(devWorktreeLabel.slice(0, 18));
  }
  for (const value of process.argv) if (value.startsWith("opencraft://")) receiveProductUrl(value);
  if (startupCallbackFlight && (await startupCallbackFlight)) {
    // A callback-only launch must not put an anonymous second window in front
    // of the initiating profile, which is about to finish its login.
    app.quit();
    return;
  }
  if (thinServer) remoteServerOrigin(thinServer);
  daemonManager = thinServer
    ? null
    : await OpenCraftDaemonClientManager.open({
        endpoint: desktopPaths.daemonEndpoint,
        tokenPath: desktopPaths.daemonTokenPath,
        runtimeDirectory: desktopPaths.runtimeDirectory,
        daemonEntry: app.isPackaged
          ? join(process.resourcesPath, "runtime/opencraft-daemon.cjs")
          : join(app.getAppPath(), "../opencraft-daemon/dist/main.cjs"),
        // DSH is not distributed. A packaged app bridges one the user installed;
        // without it the local host serves its other engines.
        dshExecutable: app.isPackaged
          ? process.env.OPENCRAFT_DSH_EXECUTABLE?.trim() ||
            join(process.resourcesPath, "runtime/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js")
          : join(app.getAppPath(), "../../runtime/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js"),
        dshCapabilityPlugin: app.isPackaged
          ? join(process.resourcesPath, "runtime/dsh/opencraft-capability-plugin.mjs")
          : join(app.getAppPath(), "../local-agent-host/src/dsh-capability-plugin.mjs"),
        dataDirectory: desktopPaths.dshDataDirectory,
        humanAccountDirectory: join(desktopPaths.userDataDirectory, "human-account"),
        createHumanSession: async () => {
          if (!rendererOrigin) return undefined;
          const cookies = await session.defaultSession.cookies.get({ url: rendererOrigin, name: "oc_human" });
          return cookies.length === 1 ? cookies[0]!.value : undefined;
        },
        modelStorageDirectory:
          process.env.OPENCRAFT_MODEL_STORAGE_DIRECTORY?.trim() || desktopPaths.productHomeDirectory,
        skillsDirectory:
          process.env.OPENCRAFT_SKILLS_DIRECTORY?.trim() || join(desktopPaths.productHomeDirectory, "skills"),
        ...codexLaunchOptions(
          await resolveCodexLaunch({
            explicit: process.env.OPENCRAFT_CODEX_EXECUTABLE,
            bundled: app.isPackaged
              ? join(
                  process.resourcesPath,
                  `runtime/codex-${process.arch}/bin`,
                  process.platform === "win32" ? "codex.exe" : "codex",
                )
              : null,
            path: process.env.PATH,
            homeDirectory: homedir(),
          }),
        ),
        codexDataDirectory: desktopPaths.codexDataDirectory,
        nativeCodexHomeDirectory: process.env.CODEX_HOME?.trim() || join(homedir(), ".codex"),
        // Codex runs exclusively through the daemon's bridge stack on every desktop platform.
        ...(codexBridgeStackEnabled(process.platform)
          ? {
              codexBridgeStack: app.isPackaged
                ? join(process.resourcesPath, "runtime/codex-bridge")
                : // Source runs only: drills substitute a programs copy whose Core talks to a local model.
                  process.env.OPENCRAFT_CODEX_BRIDGE_PROGRAMS?.trim() ||
                  join(app.getAppPath(), "../opencraft-daemon/dist/codex-bridge"),
            }
          : {}),
        executable: process.execPath,
      });
  if (daemonManager) {
    const onPowerSourceChange = () => {
      reconcileRelaySleepBlocker();
      refreshDesktopTrayState();
    };
    const onSystemResume = () => {
      void pollLocalRelayStatus();
    };
    powerMonitor.on("on-ac", onPowerSourceChange);
    powerMonitor.on("on-battery", onPowerSourceChange);
    powerMonitor.on("resume", onSystemResume);
    void pollLocalRelayStatus();
    relayStatusPollTimer = setInterval(() => {
      void pollLocalRelayStatus();
    }, 10_000);
    relayStatusPollTimer.unref?.();
  }
  let localeOverride: unknown;
  try {
    localeOverride = JSON.parse(uiPreferences.load("locale.override")?.valueJson ?? '""');
  } catch {
    /* Invalid preferences use system locale. */
  }
  await desktopLocale.update({
    localeOverride: typeof localeOverride === "string" ? localeOverride : null,
    localeSource: "SYSTEM",
    systemLocale: app.getPreferredSystemLanguages()[0] ?? app.getLocale(),
  });
  const desktopPlatform: "darwin" | "win32" | "linux" =
    process.platform === "win32" ? "win32" : process.platform === "linux" ? "linux" : "darwin";
  const feedOriginOverride = process.env.OPENCRAFT_UPDATE_FEED_ORIGIN?.trim() || undefined;
  const simulatedVersion = !app.isPackaged ? process.env.OPENCRAFT_SIMULATE_APP_VERSION?.trim() : undefined;
  const currentReleaseVersion =
    simulatedVersion ||
    (typeof __OPENCRAFT_DESKTOP_RELEASE_VERSION__ === "string" && __OPENCRAFT_DESKTOP_RELEASE_VERSION__) ||
    app.getVersion();
  const simulatedInPlace = !app.isPackaged && process.env.OPENCRAFT_SIMULATE_UPDATE_MODE === "in-place";
  const detectedUpdateMode = simulatedInPlace
    ? ({ mode: "in-place", disabledReason: null } as const)
    : await detectDesktopUpdateMode({
        platform: process.platform,
        isPackaged: app.isPackaged,
        isPreviewProduct: desktopProduct.applicationId === desktopPreviewProduct.applicationId,
        devWorktreeLabel,
        execPath: process.execPath,
        appImagePath: process.env.APPIMAGE,
        feedOriginOverride,
      });
  desktopUpdates = new DesktopUpdateCoordinator({
    platform: desktopPlatform,
    currentVersion: currentReleaseVersion,
    updatesDirectory: join(desktopPaths.userDataDirectory, "updates"),
    mode: detectedUpdateMode.mode,
    disabledReason: detectedUpdateMode.disabledReason,
    ...(feedOriginOverride ? { releasesOrigin: feedOriginOverride, allowHttpLoopback: true } : {}),
    fetchImpl: (input, init) => net.fetch(input as string | Request, init),
    openExternalUrl: async (url) => {
      const parsed = new URL(url);
      const isLoopback =
        parsed.protocol === "http:" &&
        Boolean(feedOriginOverride) &&
        (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
      if ((parsed.protocol !== "https:" && !isLoopback) || parsed.username || parsed.password) {
        throw new Error("Refusing to open non-HTTPS update URL");
      }
      await shell.openExternal(parsed.href);
    },
    applyStagedInstall: async (staged) => {
      if (desktopPlatform === "darwin") {
        return await lifecycle.confirmAndStopForUpdate(
          () => {
            allowNativeQuitForUpdate = true;
            autoUpdater.quitAndInstall();
          },
          {
            beforeStop: () => stageMacSquirrelLoopbackUpdate({ autoUpdater, staged }),
          },
        );
      }
      if (desktopPlatform === "linux") {
        const appImageTarget = process.env.APPIMAGE?.trim();
        if (!appImageTarget) {
          throw new Error("APPIMAGE path is unavailable for in-place replacement");
        }
        return await lifecycle.confirmAndStopForUpdate(async () => {
          await applyLinuxAppImageReplacement({
            stagedFilePath: staged.filePath,
            targetAppImagePath: appImageTarget,
          });
          spawnDetachedExecutable(appImageTarget);
          app.exit(0);
        });
      }
      return await lifecycle.confirmAndStopForUpdate(async () => {
        const openError = await shell.openPath(staged.filePath);
        if (openError) {
          spawnDetachedExecutable(staged.filePath, ["--updated"]);
        }
        app.exit(0);
      });
    },
    onChange: (state) => {
      if (mainWebContents && !mainWebContents.isDestroyed()) {
        mainWebContents.send("opencraft:updates-state-changed", state);
      }
      refreshDesktopTrayState();
    },
  });
  await desktopUpdates.initialize();
  powerMonitor.on("resume", () => {
    desktopUpdates?.notifySystemResume();
  });

  tray = createDesktopTray(
    {
      open: () => {
        void lifecycle.show().catch(console.error);
      },
      quit: () => {
        void lifecycle.requestQuit("tray");
      },
      openUpdateSettings: () => {
        void openDesktopSettings("updates").catch(console.error);
      },
      installUpdate: () => {
        void desktopUpdates?.invoke({ type: "install" }).catch(console.error);
      },
      ...(daemonManager
        ? {
            openRemoteSettings: () => {
              void openDesktopSettings("remote-access").catch(console.error);
            },
            setSleepProtectionMode: (mode) => {
              productStorage.write(RELAY_SLEEP_PROTECTION_KEY, mode);
              reconcileRelaySleepBlocker();
              refreshDesktopTrayState();
            },
          }
        : {}),
      ...(isLoginItemSupported()
        ? {
            setOpenAtLogin: (enabled) => {
              writeOpenAtLogin(enabled);
              refreshDesktopTrayState();
            },
          }
        : {}),
      ...(process.platform === "darwin"
        ? {
            setMenuBarOnly: (enabled) => {
              writeMenuBarOnly(enabled);
              void lifecycle.syncDock().catch(console.error);
              refreshDesktopTrayState();
            },
          }
        : {}),
    },
    desktopLocale,
    buildDesktopTrayState(),
  );
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const trustedRenderer =
      rendererOrigin !== null &&
      webContents === mainWebContents &&
      details.requestingUrl.startsWith(`${rendererOrigin}/`);
    const mediaTypes = "mediaTypes" in details ? details.mediaTypes : undefined;
    const audioOnly =
      permission === "media" &&
      Array.isArray(mediaTypes) &&
      mediaTypes.length > 0 &&
      mediaTypes.every((type) => type === "audio");
    callback(
      trustedRenderer && (permission === "clipboard-sanitized-write" || permission === "fullscreen" || audioOnly),
    );
  });
  await ensureMainWindow();
}

void bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? `${error.message}\n\n${error.stack ?? ""}` : String(error);
  dialog.showErrorBox("OpenCraft failed to start", message);
  app.exit(1);
});

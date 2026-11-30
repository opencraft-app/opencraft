import { CONNECT_DESKTOP_SERVER, isDesktopServerConnectMessage } from "@opencraft/app-host-protocol/desktop-server";
import { createDesktopPreload } from "./desktop-product-preload-entry.js";
import { composeDesktopBridge } from "./desktop-product-lifetime.js";
import { contextBridge, ipcRenderer } from "electron";
import type { NativeSpeechEvent, NativeSpeechOptions, NativeSpeechPreferences } from "@opencraft/app-host-protocol";
import { CONNECT_APP_HOST_MESSAGE, isConnectAppHostMessage } from "@opencraft/app-host-protocol";

window.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  if (isDesktopServerConnectMessage(event.data) && event.ports.length === 1) {
    ipcRenderer.postMessage(CONNECT_DESKTOP_SERVER, event.data, [event.ports[0]!]);
    return;
  }
  if (!isConnectAppHostMessage(event.data) || event.ports.length !== 1) return;
  ipcRenderer.postMessage(CONNECT_APP_HOST_MESSAGE, event.data, [event.ports[0]!]);
});

contextBridge.exposeInMainWorld(
  "opencraftDesktop",
  composeDesktopBridge(
    {
      kind: "electron",
      servers: Object.freeze({
        validate: (value: unknown) => ipcRenderer.invoke("opencraft:server-validate", value),
        prepare: (id: string, origin: string) => ipcRenderer.invoke("opencraft:server-prepare", id, origin),
        cancel: (id: string) => ipcRenderer.invoke("opencraft:server-cancel", id),
        onRevoked: (
          listener: (value: import("@opencraft/app-host-protocol/desktop-server").DesktopServerConnection) => void,
        ) => {
          const receive = (_event: Electron.IpcRendererEvent, value: Parameters<typeof listener>[0]) => listener(value);
          ipcRenderer.on("opencraft:server-revoked", receive);
          return () => ipcRenderer.off("opencraft:server-revoked", receive);
        },
      }),
      locale: Object.freeze({
        getSystemLocale: () => ipcRenderer.invoke("opencraft:system-locale"),
        setApplicationLocale: (locale: string) => ipcRenderer.invoke("opencraft:application-locale", locale),
      }),
      extensionData: Object.freeze({
        read: (scope: string) => ipcRenderer.invoke("opencraft:extension-data-read", scope),
        compareAndSet: (scope: string, revision: number, version: number, value: unknown) =>
          ipcRenderer.invoke("opencraft:extension-data-commit", scope, revision, version, value),
        subscribe: (listener: (scope: string) => void) => {
          const receive = (_event: Electron.IpcRendererEvent, scope: string) => listener(scope);
          ipcRenderer.on("opencraft:extension-data-changed", receive);
          return () => ipcRenderer.off("opencraft:extension-data-changed", receive);
        },
      }),
      connectorConfiguration: Object.freeze({
        load: () => ipcRenderer.invoke("opencraft:connector-configuration-load"),
        compareAndSet: (revision: number, value: unknown) =>
          ipcRenderer.invoke("opencraft:connector-configuration-save", revision, value),
        subscribe: (listener: () => void) => {
          const receive = () => listener();
          ipcRenderer.on("opencraft:connector-configuration-changed", receive);
          return () => ipcRenderer.off("opencraft:connector-configuration-changed", receive);
        },
      }),
      ...(process.platform === "darwin"
        ? {
            speech: Object.freeze({
              probe: (language?: string) => ipcRenderer.invoke("opencraft:speech-probe", language),
              readPreferences: () => ipcRenderer.invoke("opencraft:speech-preferences-read"),
              writePreferences: (value: NativeSpeechPreferences) =>
                ipcRenderer.invoke("opencraft:speech-preferences-write", value),
              start: (id: string, options: NativeSpeechOptions) =>
                ipcRenderer.invoke("opencraft:speech-start", id, options),
              stop: (id: string) => ipcRenderer.invoke("opencraft:speech-stop", id),
              cancel: (id: string) => ipcRenderer.invoke("opencraft:speech-cancel", id),
              onEvent: (listener: (event: NativeSpeechEvent) => void) => {
                const receive = (_event: Electron.IpcRendererEvent, packet: NativeSpeechEvent) => listener(packet);
                ipcRenderer.on("opencraft:speech-event", receive);
                return () => ipcRenderer.off("opencraft:speech-event", receive);
              },
            }),
          }
        : {}),
      projects: Object.freeze({
        pickDirectory: () => ipcRenderer.invoke("opencraft:project-folder-pick"),
      }),
      sqliteDebug: Object.freeze({
        list: () => ipcRenderer.invoke("opencraft:sqlite-debug-list"),
        tables: (databaseId: string) => ipcRenderer.invoke("opencraft:sqlite-debug-tables", databaseId),
        rows: (databaseId: string, table: string, offset: number, limit: number) =>
          ipcRenderer.invoke("opencraft:sqlite-debug-rows", databaseId, table, offset, limit),
      }),
      uiPreferences: Object.freeze({
        load: (key: string) => ipcRenderer.invoke("opencraft:ui-preference-load", key),
        compareAndSet: (key: string, expectedRevision: number, valueJson: string) =>
          ipcRenderer.invoke("opencraft:ui-preference-compare-and-set", key, expectedRevision, valueJson),
        subscribe: (listener: (key: string) => void) => {
          const receive = (_event: Electron.IpcRendererEvent, key: string) => listener(key);
          ipcRenderer.on("opencraft:ui-preference-changed", receive);
          return () => ipcRenderer.off("opencraft:ui-preference-changed", receive);
        },
      }),
      clientResources: Object.freeze({
        read: (key: import("@opencraft/document-storage/client-resources").ClientResourceKey) =>
          ipcRenderer.invoke("opencraft:client-resource-read", key),
        compareAndSet: (
          key: import("@opencraft/document-storage/client-resources").ClientResourceKey,
          revision: number,
          record: Omit<import("@opencraft/document-storage/client-resources").ClientResourceRecord, "revision">,
        ) => ipcRenderer.invoke("opencraft:client-resource-commit", key, revision, record),
        clearRemoteNamespace: (namespace: string) =>
          ipcRenderer.invoke("opencraft:client-resource-clear-remote", namespace),
        listLocalKeys: (namespace: string, name: string) =>
          ipcRenderer.invoke("opencraft:client-resource-list-local", namespace, name),
        clearLocalResource: (namespace: string, name: string) =>
          ipcRenderer.invoke("opencraft:client-resource-clear-local", namespace, name),
      }),
      skillHub: Object.freeze({
        get: (path: string) => ipcRenderer.invoke("opencraft:skillhub-get", path),
      }),
      relay: Object.freeze({
        invoke: (action: string, payload?: unknown) => ipcRenderer.invoke("opencraft:relay-invoke", action, payload),
        consumePairUrls: (): Promise<readonly string[]> => ipcRenderer.invoke("opencraft:relay-consume-pair-urls"),
        onPairUrl: (listener: (url: string) => void) => {
          const receive = (_event: Electron.IpcRendererEvent, url: unknown) => {
            if (typeof url === "string") listener(url);
          };
          ipcRenderer.on("opencraft:relay-pair-url", receive);
          return () => ipcRenderer.off("opencraft:relay-pair-url", receive);
        },
        consumeHubEnrollUrls: (): Promise<readonly string[]> =>
          ipcRenderer.invoke("opencraft:relay-consume-hub-enroll-urls"),
        onHubEnrollUrl: (listener: (url: string) => void) => {
          const receive = (_event: Electron.IpcRendererEvent, url: unknown) => {
            if (typeof url === "string") listener(url);
          };
          ipcRenderer.on("opencraft:relay-hub-enroll-url", receive);
          return () => ipcRenderer.off("opencraft:relay-hub-enroll-url", receive);
        },
      }),
      navigation: Object.freeze({
        consumePendingSettings: (): Promise<string | null> => ipcRenderer.invoke("opencraft:consume-pending-settings"),
        onOpenSettings: (listener: (section: string) => void) => {
          const receive = (_event: Electron.IpcRendererEvent, section: unknown) => {
            if (typeof section === "string" && section) {
              ipcRenderer.send("opencraft:ack-open-settings");
              listener(section);
            }
          };
          ipcRenderer.on("opencraft:open-settings", receive);
          return () => ipcRenderer.off("opencraft:open-settings", receive);
        },
      }),
      updates: Object.freeze({
        getState: (): Promise<import("@opencraft/app-host-protocol/client-updates").ClientUpdateState> =>
          ipcRenderer.invoke("opencraft:updates-get-state"),
        invoke: (
          action: import("@opencraft/app-host-protocol/client-updates").DesktopUpdateAction,
        ): Promise<import("@opencraft/app-host-protocol/client-updates").ClientUpdateState> =>
          ipcRenderer.invoke("opencraft:updates-invoke", action),
        onStateChanged: (
          listener: (state: import("@opencraft/app-host-protocol/client-updates").ClientUpdateState) => void,
        ) => {
          const receive = (
            _event: Electron.IpcRendererEvent,
            state: import("@opencraft/app-host-protocol/client-updates").ClientUpdateState,
          ) => {
            if (state && typeof state === "object") listener(state);
          };
          ipcRenderer.on("opencraft:updates-state-changed", receive);
          return () => ipcRenderer.off("opencraft:updates-state-changed", receive);
        },
      }),
      browserState: Object.freeze({
        read: () => ipcRenderer.invoke("opencraft:browser-state-read"),
        write: (key: string, value: string) => ipcRenderer.invoke("opencraft:browser-state-write", key, value),
      }),
      remoteBrowserMenu: Object.freeze({
        show: (id: string, x: number, y: number, items: readonly { id: string; label: string; enabled: boolean }[]) =>
          ipcRenderer.invoke("opencraft:remote-browser-menu-show", id, x, y, items),
        cancel: (id: string) => {
          void ipcRenderer.invoke("opencraft:remote-browser-menu-cancel", id).catch(() => {});
        },
        writeClipboard: (data: { text?: string; html?: string }) =>
          ipcRenderer.invoke("opencraft:remote-browser-clipboard-write", data),
      }),
      browser: Object.freeze({
        connectAutomation: (guestId: number) => ipcRenderer.invoke("opencraft:browser-automation-connect", guestId),
        invokeAutomation: (guestId: number, lease: string, requestId: string, method: string, input: unknown) =>
          ipcRenderer.invoke("opencraft:browser-automation-invoke", guestId, lease, requestId, method, input),
        cancelAutomation: (guestId: number, lease: string, requestId: string) =>
          ipcRenderer.invoke("opencraft:browser-automation-cancel", guestId, lease, requestId),
        releaseAutomation: (guestId: number, lease: string) =>
          ipcRenderer.invoke("opencraft:browser-automation-release", guestId, lease),
        trackPointer: (guestId: number, trackingId: string, enabled: boolean) =>
          ipcRenderer.invoke("opencraft:browser-track-pointer", guestId, trackingId, enabled),
        onPointer: (
          listener: (event: { guestId: number; trackingId: string; x: number; y: number; leave: boolean }) => void,
        ) => {
          const receive = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof listener>[0]) =>
            listener(payload);
          ipcRenderer.on("opencraft:browser-pointer", receive);
          return () => ipcRenderer.off("opencraft:browser-pointer", receive);
        },
        clearClosedData: () => ipcRenderer.invoke("opencraft:browser-clear-closed-data"),
        siteSettings: (guestId: number, action: "permissions" | "clear-data") =>
          ipcRenderer.invoke("opencraft:browser-site-settings", guestId, action),
        onNewWindow: (listener: (event: { guestId: number; url: string; background: boolean }) => void) => {
          const receive = (
            _event: Electron.IpcRendererEvent,
            payload: { guestId: number; url: string; background: boolean },
          ) => listener(payload);
          ipcRenderer.on("opencraft:browser-new-window", receive);
          return () => ipcRenderer.off("opencraft:browser-new-window", receive);
        },
      }),
      platform: process.platform,
      onTrackpadRotate(listener: (degrees: number) => void) {
        const receive = (_event: Electron.IpcRendererEvent, degrees: unknown) => {
          if (typeof degrees === "number" && Number.isFinite(degrees)) listener(degrees);
        };
        ipcRenderer.on("opencraft:trackpad-rotate", receive);
        return () => ipcRenderer.off("opencraft:trackpad-rotate", receive);
      },
      versions: Object.freeze({ electron: process.versions.electron }),
      getWindowFullscreen(): boolean {
        return ipcRenderer.sendSync("opencraft:get-window-fullscreen") === true;
      },
      getWindowFocused(): boolean {
        return ipcRenderer.sendSync("opencraft:window-focused") === true;
      },
      onWindowFullscreenChanged(listener: (isFullScreen: boolean) => void) {
        const receive = (_event: Electron.IpcRendererEvent, payload: { readonly isFullScreen: boolean }) =>
          listener(payload.isFullScreen);
        ipcRenderer.on("opencraft:window-fullscreen-changed", receive);
        return () => ipcRenderer.off("opencraft:window-fullscreen-changed", receive);
      },
      setWindowAppearance(appearance: import("@opencraft/design-system/theme-options").ThemeWindowAppearance): void {
        ipcRenderer.send("opencraft:set-window-appearance", appearance);
      },
    },
    createDesktopPreload(ipcRenderer),
  ),
);

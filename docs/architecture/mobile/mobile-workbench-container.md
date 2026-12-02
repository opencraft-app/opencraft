# Packaged Web Workbench in Mobile Native Containers

`@opencraft/packaged-workbench` compiles the complete existing Web
Workbench bootstrap, application, components and styles into a packaged local
module graph (`mobile-workbench.html`, `mobile-resources.json`, and hashed
`mobile-resources/*.ocasset` files). `apps/android` (Jetpack Compose + Valdi +
`WebView`) and `apps/ios` (Swift/UIKit + Valdi + `WKWebView`) stage that bundle
and serve `.ocasset` payloads directly over `__opencraftNativeReadResource` and
`window.opencraftMobileHost`.
The former Expo/React Native container (`apps/mobile`) has been retired, and
neither `apps/android` nor `apps/ios` carries a downstream product entry; device
acceptance is reported separately.

## Ownership

| Owner | Responsibilities |
| --- | --- |
| Web Application | Connections, authentication, navigation, Scope/View, drafts, caches, extensions, panels and device safe areas |
| Native container (`apps/android`, `apps/ios`) | Packaged document, full-screen WebView, Valdi native sheets/overlays, QR scanner, notifications, in-app Android APK updates, native foreground/background, Android back and external navigation |
| Shared mobile contract | Versioned, runtime-scoped capability messages (`@opencraft/client-product/mobile-container`, `content-source`, `streaming-sha256`); no conversation-state replication |

Native back invokes Web's memory history, not WebView URL back or a second route
stack. Resize/foreground events do not replace the source or remount the app.
Web visualViewport owns keyboard/Composer geometry and the content applies the
device safe area once; native adds neither an inset nor a keyboard-avoidance transform.
`@opencraft/client-product/mobile-container` is a trusted-container contract,
independent of private Bot/account bridges. Browser/Electron clients without a
container retain normal startup, navigation and lifecycle behavior.

Response notifications remain one Web Application feature in both connected and
hostless settings. TurnNotificationController coordinates the existing preference
owner and available delivery adapters; account sign-out revokes persistent consent
through that owner before ending the session. Only Apple Home Screen PwaRuntime
supplies the Web Push device port. Sharing the settings component does not grant
Expo/WebView that capability or claim native background-notification support.

Touch experience is owned by the Web preference runtime in both standalone and
embedded entrypoints. The single `interface.touchFriendly` preference offers
Automatic, On and Off; both entrypoints default to Automatic. It controls touch
targets and touch presentation together. Actual pointer events and container
width retain their own input and layout decisions; the native container does not
introduce another touch preference.

## Build and use

From the core workspace:

```sh
npm ci --no-audit --no-fund
npm run build:packaged-workbench
npm run smoke:mobile-web-workbench
npm run build:android:apk
npm run build:ios:simulator
```

`@opencraft/packaged-workbench` emits `dist/web-bundle/mobile-workbench.html`,
`mobile-resources.json`, and `mobile-resources/*.ocasset`. `apps/android/scripts/stage-web-workbench.mjs`
and `apps/ios/scripts/stage-web-workbench.mjs` stage those outputs alongside
`open-source-notices.json` into ignored native bundle directories.
`apps/android` and `apps/ios` always select the bundled Web Workbench by default,
with an isolated `SelfHosted` WebView partition available for connecting to a
multi-user HTTPS OpenCraft Hub.

Optional `EXPO_PUBLIC_APPSERVER_WS_URL` and `EXPO_PUBLIC_APPSERVER_HOST_ID` seed a
public Host recipe at build time. The URL must be ws/wss without credentials,
query or fragment. Without a seed, use existing Web connection settings.
An unconfigured mobile package does not create an implicit HyperNode at the
synthetic document origin; configure a real connection through Web settings.
Use a reachable TLS endpoint on devices; plain ws/http transport depends on OS
cleartext policy and is not validated by the browser smoke.
Never put secrets in public environment variables or build configuration.

## Packaged code

The compiler reuses canonical Web Vite configuration, aliases, React and browser
compatibility transforms. It packages the module graph, styles, fonts, images
and Workers. Missing modules, unclosed worker resources and static chunk cycles
fail the build. Shared static imports resolve to cached Blob module URLs; dynamic
imports enter the same fixed registry on demand. Computed imports cannot execute
URLs or Blob scripts outside that registry. Normal Web startup budgets are unchanged.
Embedded binary/worker payloads can still occupy optional chunks; total package
size and native transport/parse cost remain separate measurements.

Native accepts opaque SHA-256 resource IDs through the runtime-scoped bridge.
It reads only the matching generated static require entry. IDs never become paths,
URLs or native commands. Retired runtime replies are ignored; failed reads reject
module loading, and startup has bounded recovery. No local HTTP server, custom
native client or remote code fallback is required.

In bundled mode, native admits only the initial local document at the stable synthetic origin
`https://opencraft.invalid/`. No automatic remote executable-page fallback exists. CSP
blocks network scripts/styles/workers; API, WebSocket and media remain network
operations. Subframes are restricted to local documents. Validated
http/https/mailto/tel links open externally. Unknown, oversized, wrong-version
and retired-runtime messages are rejected before native dispatch.

Packaged WASM resources can be fetched through local data/blob URLs and compiled
with the WASM-specific policy permission. JavaScript string evaluation remains
disabled. The built-document smoke exercises both local fetch paths, WASM
compilation and rejection of JavaScript string evaluation in a normal page script.

## Acceptance and remaining limits

The unified entry is not a device-parity or store-review claim:

- Remote browser proxy documents and installed executable extensions are
  restricted by packaged-code policy; they need an approved mobile resource or
  surface adapter. Shared UI alone does not prove these operations work.
- File inputs use WebView's system picker; permissions, cancellation, large
  attachments, recording, clipboard and downloads need device acceptance.
- Native modal/back priority, deep-link/OAuth return, secure credential storage,
  notification delivery and service-worker-dependent operations,
  WebView storage across upgrade/process death and recovery of unsent edits
  require further work. Native SQLite drafts/credentials are not migrated.
- Chinese IME, soft/hardware keyboards, selection, scrolling, panel gestures,
  accessibility and large documents require iOS/Android hardware evidence.

Validate protocol/entry tests, both clients' types, platform boundaries, the
actual packaged-document browser smoke and native bundles. Browser simulation
and Metro output are separate evidence from physical-device behavior. Keep downstream assembly separate and record remaining physical-device acceptance honestly.

## Explicit self-hosted website source

Native settings outside the WebView own the source choice and remain reachable
on network error or content-process termination. The default document is bundled;
the user can explicitly select their own HTTPS OpenCraft website. URL credentials,
query parameters, fragments and non-HTTPS schemes are rejected. This new explicit
choice replaces the previous blanket prohibition on remote main documents only
within self-hosted mode, not the packaged-code policy of the built-in workspace.

Selection is versioned in native SecureStore. Save must succeed before retiring
the current view. Failure preserves the current source; corrupt/unavailable stored
selection offers retry and explicit restoration rather than silently switching.
Each selected remote view uses private ephemeral storage and disables shared and
third-party cookies. No credentials or application state are copied between
sources. Switching back to bundled code restores its own Web storage origin;
remote sign-in must be repeated after a view is retired. The Web validation adapter
uses normal browser iframe storage and cannot prove native cookie isolation.

Self-hosted content has no injected mobile identity and no onMessage native bridge.
Same-origin HTTPS navigation remains in the view. The iOS build can configure one
exact HTTPS site origin and its HTTPS authentication origin with
`EXPO_PUBLIC_SELF_HOSTED_SITE_ORIGIN` and `EXPO_PUBLIC_SELF_HOSTED_AUTH_ORIGIN`.
Only the matching user-selected site can navigate its top-level view to that
authentication origin. Authentication and return share the same private WebKit
data store for the lifetime of the view. Other validated external links open
through the system. Android back uses remote WebView history only for this
mode. Built-in content continues to use the original Web memory navigation.
Retries create a fresh document/runtime, rejecting late messages from retired
views. Failed documents never automatically select another source.

Every source has one presentation. The WebView fills the screen behind the
status bar and home indicator on every platform, and the content reads safe-area
geometry itself (`viewport-fit=cover`, `env(safe-area-inset-*)`). The container
adds no inset of its own and does not branch on source kind or platform.

Built-in content opens source selection from the existing Web Appearance
settings. Until content reports ready (startup, failure, and a self-hosted site,
which never reports it), one native source control floats at the right edge with
its own safe inset. It occupies no space in the WebView layout and remains
available on failure. Saving an unchanged source preserves the document, draft
and appearance. Rotation updates both geometries without replacing the document.

The native source control uses Expo GlassEffect when available and falls back to
shared semantic surfaces. This container material never creates a second
Workbench navigation state or duplicates Web controls. External website mode
is a technical capability for user-operated services, not an App Store acceptance
guarantee or a mechanism for unreviewed native-code updates.

Expo Go previews behind a path proxy preserve the manifest directory when resolving the bundled HTML asset. Only same-origin Metro asset URLs are relocated; root previews, installed local assets and unrelated origins retain their existing resolution. This changes preview transport, not the packaged-code or self-hosted source policy.

## Expo Go runtime compatibility

The mobile host targets Expo SDK 58, React Native 0.88 and the native module
versions shipped in Expo's `bundledNativeModules.json`. Keep the root Expo CLI,
mobile host and native storage/rendering adapters on that SDK together. Run
`expo install --check` from `apps/mobile` after dependency changes. A valid
manifest alone does not certify compatibility with the Expo Go installed on a
physical phone. Workspace React hooks and the native renderer resolve React
from the mobile host; the Web renderer may use its own compatible patch.

## Standalone browser setup and the mobile connection owner

The zero-Host standalone browser shares local-start/server choices with the
welcome surface. An actual mobile container continues to use its existing
connection Settings and explicit server selection. Source `dev:local` binds
loopback and serves the local browser; it does not expose execution to another
device, inject mobile credentials, or change the packaged/remote website policy.
The draft setup hint retains the same Composer and model configuration owner;
embedded products with fixed execution do not acquire a new setup/readiness flow.

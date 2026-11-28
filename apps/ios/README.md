# OpenCraft Native iOS / iPadOS Shell (Swift)

Zero-dependency SwiftUI + `WKWebView` container for iOS and iPadOS (`TARGETED_DEVICE_FAMILY = 1,2`), packaging the canonical OpenCraft Web Workbench without React Native, Hermes, Metro or CocoaPods.

## Quick start on iPad Simulator

From the repository root:

```bash
# Build and launch bundled Web Workbench on iPad Simulator
npm run dev:ios:ipad

# Or open directly against a local dev:local server (DEBUG builds only)
OPENCRAFT_INITIAL_SOURCE_URL=http://127.0.0.1:5187 npm run dev:ios:ipad -- --reuse-built
```

## Build only (CI / sandbox verification)

```bash
npm run build:ios:simulator
```

## Build signed / unsigned IPA

```bash
# Unsigned IPA (AltStore / SideStore / PR check)
OPENCRAFT_IOS_EXPORT_METHOD=unsigned npm run build:ios:ipa

# Development / TestFlight IPA
APPLE_TEAM_ID=YOUR_TEAM_ID npm run build:ios:ipa
```

## Architecture

- **Web Workbench owns** sessions, drafts, connections, safe-area layout (`viewport-fit=cover`, `SafeLayout`), and memory routing.
- **Swift shell owns** `WKWebView` lifecycle, background module reads via `WKScriptMessageHandlerWithReply` (`__opencraftNativeReadResource`), bounded silent recovery when iOS terminates the WebContent process, Keychain storage (`opencraft.mobile.content-source.v1`), ephemeral isolation for self-hosted sites, and the native SwiftUI **Workspace source** sheet.

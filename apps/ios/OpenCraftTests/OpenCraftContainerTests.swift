import UIKit
import WebKit
import XCTest
@testable import OpenCraft

final class OpenCraftContainerTests: XCTestCase {
    private let activeRuntime = "current-document"

    func testContentSourceValidationAndRoundTrip() throws {
        XCTAssertEqual(try MobileContentSource.decode(nil), .bundled)

        let bundledJSON = try MobileContentSource.bundled.encode()
        XCTAssertEqual(try MobileContentSource.decode(bundledJSON), .bundled)

        let https = try MobileContentSource.selfHosted(from: "https://Workbench.Example.org/app", allowDebugLoopback: false)
        XCTAssertEqual(https, .selfHosted(URL(string: "https://workbench.example.org/app")!))
        XCTAssertEqual(try MobileContentSource.decode(try https.encode(), allowDebugLoopback: false), https)

        for invalid in [
            "http://workbench.example.org",
            "https://user:pass@workbench.example.org",
            "https://workbench.example.org?token=secret",
            "https://workbench.example.org#frag",
            "javascript:alert(1)",
        ] {
            XCTAssertThrowsError(try MobileContentSource.selfHosted(from: invalid, allowDebugLoopback: false), invalid)
        }

        let loopback = try MobileContentSource.selfHosted(from: "http://127.0.0.1:5187", allowDebugLoopback: true)
        XCTAssertEqual(loopback, .selfHosted(URL(string: "http://127.0.0.1:5187/")!))
        XCTAssertThrowsError(try MobileContentSource.selfHosted(from: "http://127.0.0.1:5187", allowDebugLoopback: false))

        let keychainStore = SourceKeychainStore(account: "test-content-source-\(UUID().uuidString)")
        XCTAssertEqual(try keychainStore.read(), .bundled)
        try keychainStore.write(https)
        XCTAssertEqual(try keychainStore.read(), https)
        try keychainStore.write(.bundled)
        XCTAssertEqual(try keychainStore.read(), .bundled)
    }

    func testSelfHostedNavigationIsolation() throws {
        let source = try MobileContentSource.selfHosted(from: "https://app.example.org/chat", allowDebugLoopback: false)
        let auth = SelfHostedAuthentication(site: "https://app.example.org", auth: "https://login.example.org")
        XCTAssertNotNil(auth)

        XCTAssertTrue(isSelfHostedNavigation(source: source, targetURL: "https://app.example.org/settings", authentication: auth, allowDebugLoopback: false))
        XCTAssertTrue(isSelfHostedNavigation(source: source, targetURL: "https://login.example.org/oauth/authorize?client_id=1", authentication: auth, allowDebugLoopback: false))
        XCTAssertFalse(isSelfHostedNavigation(source: source, targetURL: "https://evil.example.org", authentication: auth, allowDebugLoopback: false))
        XCTAssertFalse(isSelfHostedNavigation(source: .bundled, targetURL: "https://app.example.org", authentication: auth, allowDebugLoopback: false))
    }

    func testContainerProtocolSecurityBoundaries() {
        XCTAssertEqual(MobileContainerProtocol.navigationDisposition(url: "https://opencraft.invalid/", isTopFrame: true, isInitial: true), .allow)
        XCTAssertEqual(MobileContainerProtocol.navigationDisposition(url: "https://opencraft.invalid/", isTopFrame: true, isInitial: false), .reject)
        XCTAssertEqual(MobileContainerProtocol.navigationDisposition(url: "https://example.org/docs", isTopFrame: true, isInitial: false), .external)
        XCTAssertEqual(MobileContainerProtocol.navigationDisposition(url: "about:srcdoc", isTopFrame: false, isInitial: false), .allow)
        XCTAssertEqual(MobileContainerProtocol.navigationDisposition(url: "javascript:alert(1)", isTopFrame: true, isInitial: true), .reject)

        let validReady = ##"{"version":1,"runtimeId":"current-document","type":"ready"}"##
        XCTAssertEqual(MobileContainerProtocol.parseRequest(validReady, expectedRuntimeId: activeRuntime), .ready)

        let retiredReady = ##"{"version":1,"runtimeId":"retired-document","type":"ready"}"##
        XCTAssertNil(MobileContainerProtocol.parseRequest(retiredReady, expectedRuntimeId: activeRuntime))

        let badResource = ##"{"version":1,"runtimeId":"current-document","type":"resource","requestId":"1","resourceId":"../../etc/passwd"}"##
        XCTAssertNil(MobileContainerProtocol.parseRequest(badResource, expectedRuntimeId: activeRuntime))

        let validAppearance = ##"{"version":1,"runtimeId":"current-document","type":"appearance","resolvedTheme":"dark","edgeBackgroundColor":"#171717"}"##
        XCTAssertEqual(
            MobileContainerProtocol.parseRequest(validAppearance, expectedRuntimeId: activeRuntime),
            .appearance(MobileAppearance(resolvedTheme: .dark, edgeBackgroundColor: "#171717"))
        )

        let validScan = ##"{"version":1,"runtimeId":"current-document","type":"scan-qr"}"##
        XCTAssertEqual(MobileContainerProtocol.parseRequest(validScan, expectedRuntimeId: activeRuntime), .scanQR)

        let validHaptic = ##"{"version":1,"runtimeId":"current-document","type":"haptic","style":"selection"}"##
        XCTAssertEqual(MobileContainerProtocol.parseRequest(validHaptic, expectedRuntimeId: activeRuntime), .haptic(style: "selection"))

        let validConfirm = ##"{"version":1,"runtimeId":"current-document","type":"confirm-dialog","requestId":"12","title":"Delete?","message":"Permanent","confirmLabel":"Delete","cancelLabel":"Cancel","destructive":true}"##
        XCTAssertEqual(
            MobileContainerProtocol.parseRequest(validConfirm, expectedRuntimeId: activeRuntime),
            .confirmDialog(requestId: "12", title: "Delete?", message: "Permanent", confirmLabel: "Delete", cancelLabel: "Cancel", destructive: true)
        )

        let validSheet = ##"{"version":1,"runtimeId":"current-document","type":"action-sheet","requestId":"13","title":"Actions","cancelLabel":"Cancel","actions":[{"id":"pin","label":"Pin"}]}"##
        XCTAssertEqual(
            MobileContainerProtocol.parseRequest(validSheet, expectedRuntimeId: activeRuntime),
            .actionSheet(requestId: "13", title: "Actions", message: nil, cancelLabel: "Cancel", actions: [MobileActionSheetItem(id: "pin", label: "Pin", destructive: false, disabled: false)])
        )

        let anchoredSheet = ##"{"version":1,"runtimeId":"current-document","type":"action-sheet","requestId":"14","title":"Actions","cancelLabel":"Cancel","actions":[{"id":"pin","label":"Pin"}],"anchorRect":{"x":120,"y":240,"width":36,"height":36}}"##
        XCTAssertEqual(
            MobileContainerProtocol.parseRequest(anchoredSheet, expectedRuntimeId: activeRuntime),
            .actionSheet(
                requestId: "14",
                title: "Actions",
                message: nil,
                cancelLabel: "Cancel",
                actions: [MobileActionSheetItem(id: "pin", label: "Pin", destructive: false, disabled: false)],
                anchorRect: MobileAnchorRect(x: 120, y: 240, width: 36, height: 36)
            )
        )

        let invalidAnchoredSheet = ##"{"version":1,"runtimeId":"current-document","type":"action-sheet","requestId":"15","cancelLabel":"Cancel","actions":[{"id":"pin","label":"Pin"}],"anchorRect":{"x":120,"y":240,"width":-1,"height":36}}"##
        XCTAssertNil(MobileContainerProtocol.parseRequest(invalidAnchoredSheet, expectedRuntimeId: activeRuntime))

        let validNotificationPerm = ##"{"version":1,"runtimeId":"current-document","type":"notification-permission","requestId":"16","prompt":true}"##
        XCTAssertEqual(
            MobileContainerProtocol.parseRequest(validNotificationPerm, expectedRuntimeId: activeRuntime),
            .notificationPermission(requestId: "16", prompt: true)
        )

        let invalidNotificationPerm = ##"{"version":1,"runtimeId":"current-document","type":"notification-permission","requestId":"16","prompt":"true"}"##
        XCTAssertNil(MobileContainerProtocol.parseRequest(invalidNotificationPerm, expectedRuntimeId: activeRuntime))

        let validNotify = ##"{"version":1,"runtimeId":"current-document","type":"notify","notificationId":"mac:t1:u1","title":"OpenCraft · Response complete","body":"Tap to open","hostId":"mac","threadId":"t1","turnId":"u1","status":"completed"}"##
        XCTAssertEqual(
            MobileContainerProtocol.parseRequest(validNotify, expectedRuntimeId: activeRuntime),
            .notify(notificationId: "mac:t1:u1", title: "OpenCraft · Response complete", body: "Tap to open", hostId: "mac", threadId: "t1", turnId: "u1", status: "completed")
        )

        let validDismissNotify = ##"{"version":1,"runtimeId":"current-document","type":"dismiss-notifications"}"##
        XCTAssertEqual(MobileContainerProtocol.parseRequest(validDismissNotify, expectedRuntimeId: activeRuntime), .dismissNotifications)

        let clickPayload = MobileNotificationCenter.parseClickPayload(userInfo: [
            "kind": "opencraft-turn",
            "notificationId": "mac:t1:u1",
            "hostId": "mac",
            "threadId": "t1",
            "turnId": "u1",
            "status": "completed",
        ])
        XCTAssertEqual(
            clickPayload,
            MobileNotificationClickPayload(notificationId: "mac:t1:u1", hostId: "mac", threadId: "t1", turnId: "u1", status: "completed")
        )
        XCTAssertNil(MobileNotificationCenter.parseClickPayload(userInfo: ["kind": "other"]))

        let clickEventJSON = MobileContainerEvent.notificationClick(
            notificationId: "mac:t1:u1",
            hostId: "mac",
            threadId: "t1",
            turnId: "u1",
            status: "completed"
        ).serializedPayload(runtimeId: activeRuntime)
        XCTAssertTrue(clickEventJSON?.contains("notification-click") == true)

        let pairPayload = MobileContainerEvent.pair(url: "wss://server.example.org/appserver").serializedPayload(runtimeId: activeRuntime)
        XCTAssertNotNil(pairPayload)
        XCTAssertTrue(pairPayload?.contains("wss:\\/\\/server.example.org\\/appserver") == true || pairPayload?.contains("wss://server.example.org/appserver") == true)

        XCTAssertNotNil(CSSColorParser.parse("#171717"))
        XCTAssertNotNil(CSSColorParser.parse("rgba(24, 24, 28, 0.92)"))
    }

    func testInboundPairingLinksAndMediaDownloadPolicies() throws {
        XCTAssertEqual(
            MobileContainerProtocol.parseInboundLink("https://Server.Example.org", allowDebugLoopback: false),
            .pairServer(url: "wss://server.example.org/appserver")
        )
        XCTAssertEqual(
            MobileContainerProtocol.parseInboundLink("opencraft://pair?url=https%3A%2F%2Fserver.example.org", allowDebugLoopback: false),
            .pairServer(url: "wss://server.example.org/appserver")
        )
        XCTAssertEqual(
            MobileContainerProtocol.parseInboundLink("opencraft://source?url=https%3A%2F%2Fweb.example.org%2Fapp", allowDebugLoopback: false),
            .prefillSelfHostedSource(url: "https://web.example.org/app")
        )
        let desktopRelayQR = "https://my.opencraft.app/pair?m=550e8400-e29b-41d4-a716-446655440000&approval=1#code=AbCdEfGhIjKlMnOpQrStUvWxYz012345"
        XCTAssertEqual(
            MobileContainerProtocol.parseInboundLink(desktopRelayQR, allowDebugLoopback: false),
            .inboundLink(rawUrl: desktopRelayQR)
        )
        let deepRelayQR = "opencraft://pair?relay=https%3A%2F%2Frelay.opencraft.app&m=550e8400-e29b-41d4-a716-446655440000#code=AbCdEfGhIjKlMnOpQrStUvWxYz012345"
        XCTAssertEqual(
            MobileContainerProtocol.parseInboundLink(deepRelayQR, allowDebugLoopback: false),
            .inboundLink(rawUrl: deepRelayQR)
        )
        let claimLink = "https://my.opencraft.app/claim#ticket=" + String(repeating: "a", count: 32)
        XCTAssertEqual(
            MobileContainerProtocol.parseInboundLink(claimLink, allowDebugLoopback: false),
            .pairServer(url: claimLink)
        )
        let shareQR = "https://my.opencraft.app/s/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
        XCTAssertEqual(
            MobileContainerProtocol.parseInboundLink(shareQR, allowDebugLoopback: false),
            .inboundLink(rawUrl: shareQR)
        )
        XCTAssertNil(MobileContainerProtocol.parseInboundLink("opencraft://pair?url=http%3A%2F%2Fserver.example.org", allowDebugLoopback: false))
        XCTAssertNil(MobileContainerProtocol.parseInboundLink("opencraft://pair?url=https%3A%2F%2Fuser%3Apass%40server.example.org", allowDebugLoopback: false))
        XCTAssertNil(MobileContainerProtocol.parseInboundLink("http://my.opencraft.app/pair?m=mac_1234567890ab#code=ABCD12", allowDebugLoopback: false))
        XCTAssertNil(MobileContainerProtocol.parseInboundLink("https://opencraft.invalid/pair?m=mac_1234567890ab#code=ABCD12", allowDebugLoopback: false))

        // Microphone permissions are granted only to the trusted main-frame origin; camera in WebView is denied.
        XCTAssertEqual(
            WorkbenchHostViewController.mediaCaptureDecision(
                source: .bundled,
                originProtocol: "https",
                originHost: "opencraft.invalid",
                originPort: 0,
                isMainFrame: true,
                captureType: .microphone,
                systemRecordGranted: false
            ),
            .prompt
        )
        XCTAssertEqual(
            WorkbenchHostViewController.mediaCaptureDecision(
                source: .bundled,
                originProtocol: "https",
                originHost: "opencraft.invalid",
                originPort: 0,
                isMainFrame: true,
                captureType: .microphone,
                systemRecordGranted: true
            ),
            .grant
        )
        XCTAssertEqual(
            WorkbenchHostViewController.mediaCaptureDecision(
                source: .bundled,
                originProtocol: "https",
                originHost: "opencraft.invalid",
                originPort: 0,
                isMainFrame: true,
                captureType: .camera,
                systemRecordGranted: true
            ),
            .deny
        )
        XCTAssertEqual(
            WorkbenchHostViewController.mediaCaptureDecision(
                source: .bundled,
                originProtocol: "https",
                originHost: "evil.example.org",
                originPort: 443,
                isMainFrame: true,
                captureType: .microphone,
                systemRecordGranted: true
            ),
            .deny
        )

        let selfHosted = try MobileContentSource.selfHosted(from: "https://work.example.org:8443", allowDebugLoopback: false)
        XCTAssertEqual(
            WorkbenchHostViewController.mediaCaptureDecision(
                source: selfHosted,
                originProtocol: "https",
                originHost: "work.example.org",
                originPort: 8443,
                isMainFrame: true,
                captureType: .microphone,
                systemRecordGranted: false
            ),
            .prompt
        )
        XCTAssertEqual(
            WorkbenchHostViewController.mediaCaptureDecision(
                source: selfHosted,
                originProtocol: "https",
                originHost: "work.example.org",
                originPort: 443,
                isMainFrame: true,
                captureType: .microphone,
                systemRecordGranted: true
            ),
            .deny
        )

        XCTAssertEqual(WorkbenchHostViewController.sanitizedDownloadFilename("../../etc/passwd"), "passwd")
        XCTAssertEqual(WorkbenchHostViewController.sanitizedDownloadFilename("..."), "download")
        XCTAssertEqual(WorkbenchHostViewController.sanitizedDownloadFilename("patch-01.diff"), "patch-01.diff")

        let bounds = CGRect(x: 0, y: 0, width: 1194, height: 834)
        let explicitPopover = WorkbenchHostViewController.resolvedPopoverSourceRect(
            explicitAnchor: MobileAnchorRect(x: 180, y: 260, width: 32, height: 32),
            recentTouch: nil,
            isRecentTouchFresh: false,
            containerBounds: bounds
        )
        XCTAssertEqual(explicitPopover.rect, CGRect(x: 180, y: 260, width: 32, height: 32))
        XCTAssertEqual(explicitPopover.permittedDirections, .any)

        let touchPopover = WorkbenchHostViewController.resolvedPopoverSourceRect(
            explicitAnchor: nil,
            recentTouch: CGPoint(x: 240, y: 310),
            isRecentTouchFresh: true,
            containerBounds: bounds
        )
        XCTAssertEqual(touchPopover.rect, CGRect(x: 226, y: 296, width: 28, height: 28))
        XCTAssertEqual(touchPopover.permittedDirections, [.up, .down])

        let staleTouchFallback = WorkbenchHostViewController.resolvedPopoverSourceRect(
            explicitAnchor: nil,
            recentTouch: CGPoint(x: 240, y: 310),
            isRecentTouchFresh: false,
            containerBounds: bounds
        )
        XCTAssertEqual(staleTouchFallback.rect, CGRect(x: 597, y: 417, width: 1, height: 1))
        XCTAssertEqual(staleTouchFallback.permittedDirections, [])
    }

    @MainActor
    func testBundledWebWorkbenchBootsInIPadWKWebView() async throws {
        UserDefaults.standard.removeObject(forKey: "opencraft.valdiShellState.v1")
        defer {
            UserDefaults.standard.removeObject(forKey: "opencraft.valdiShellState.v1")
        }

        let readyExpectation = expectation(description: "Bundled Workbench reports ready")
        var observedAppearance: MobileAppearance?
        var didFulfill = false

        let hostVC = WorkbenchHostViewController(
            source: .bundled,
            authentication: nil,
            onAppearance: { appearance in
                observedAppearance = appearance
            },
            onStateChange: { ready, _, failed in
                XCTAssertFalse(failed, "Bundled Workbench must not fail startup")
                if ready && !didFulfill {
                    didFulfill = true
                    readyExpectation.fulfill()
                }
            },
            onSourceSettings: {}
        )

        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(x: 0, y: 0, width: 1194, height: 834))
        if scene == nil {
            window.frame = CGRect(x: 0, y: 0, width: 1194, height: 834)
        }
        window.rootViewController = hostVC
        window.makeKeyAndVisible()

        await fulfillment(of: [readyExpectation], timeout: 30.0)

        if ProcessInfo.processInfo.environment["OPENCRAFT_EXPECT_VALDI_LINKED"] == "1" {
            XCTAssertTrue(ValdiOverlayView.isRuntimeLinked(), "Expected OpenCraftValdi.xcframework 120Hz runtime to be linked")
            XCTAssertTrue(ValdiNativeShellView.isAvailable(), "Expected ValdiNativeShellView to be available")
        }

        if ValdiNativeShellView.isAvailable() {
            for _ in 0..<25 {
                if hostVC.nativeShellView.hasMountedSidebarView &&
                   hostVC.nativeShellView.hasMountedStageView &&
                   hostVC.nativeShellView.activeStageKind == "mobile-welcome" &&
                   observedAppearance != nil {
                    break
                }
                try await Task.sleep(nanoseconds: 100_000_000)
            }

            XCTAssertTrue(hostVC.nativeShellView.standaloneModeActive, "Expected standalone JSCore Valdi shell mode")
            XCTAssertNil(
                hostVC.view.subviews.compactMap({ $0 as? WKWebView }).first,
                "Hostless Valdi shell + Welcome + Settings must run 100% in SCValdiRuntime without instantiating WKWebView"
            )
            XCTAssertNotNil(observedAppearance, "Standalone Valdi JSCore shell should project theme appearance to Swift host")
            XCTAssertTrue(hostVC.nativeShellView.hasMountedChromeView, "Expected stationary SCValdiRuntime Chrome UIView to mount")
            XCTAssertTrue(hostVC.nativeShellView.hasMountedSidebarView, "Expected native SCValdiRuntime Sidebar UIView to mount")
            XCTAssertTrue(hostVC.nativeShellView.hasMountedStageView, "Expected native SCValdiRuntime Welcome Stage UIView to mount")
            XCTAssertEqual(hostVC.nativeShellView.activeStageKind, "mobile-welcome")

            // Verify the top-left [|] sidebar toggle stays stationary in-place ("原地占位") across SplitView collapse/expand:
            func findView(withAccessibilityId targetId: String, in root: UIView) -> UIView? {
                if root.accessibilityIdentifier == targetId { return root }
                for child in root.subviews {
                    if let found = findView(withAccessibilityId: targetId, in: child) { return found }
                }
                return nil
            }

            hostVC.view.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 150_000_000)
            let chromeExpandedFrame = hostVC.nativeShellView.currentChromeFrame
            let toggleExpandedView = findView(withAccessibilityId: "oc-native-chrome-sidebar-toggle", in: hostVC.nativeShellView)
            XCTAssertNotNil(toggleExpandedView, "Stationary chrome [|] button must exist")
            let toggleExpandedWindowRect = toggleExpandedView?.convert(toggleExpandedView?.bounds ?? .zero, to: window)

            hostVC.nativeShellView.toggleSidebar(animated: false)
            hostVC.view.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 150_000_000)
            XCTAssertFalse(hostVC.nativeShellView.isSidebarVisible, "Sidebar should be collapsed after toggle")
            XCTAssertTrue(hostVC.nativeShellView.hasMountedChromeView, "Stationary chrome must stay mounted when sidebar collapses")
            XCTAssertEqual(hostVC.nativeShellView.currentChromeFrame.origin, chromeExpandedFrame.origin, "Stationary chrome origin must not shift")
            let toggleCollapsedView = findView(withAccessibilityId: "oc-native-chrome-sidebar-toggle", in: hostVC.nativeShellView)
            XCTAssertTrue(toggleCollapsedView === toggleExpandedView, "Exact same UIView instance must remain mounted in-place")
            let toggleCollapsedWindowRect = toggleCollapsedView?.convert(toggleCollapsedView?.bounds ?? .zero, to: window)
            XCTAssertEqual(toggleCollapsedWindowRect, toggleExpandedWindowRect, "[|] toggle button must have 0pt displacement when collapsing/expanding sidebar")

            if let collapsedWelcomePath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_COLLAPSED"] {
                let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
                let img = renderer.image { _ in
                    window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: collapsedWelcomePath))
                }
            }

            hostVC.nativeShellView.toggleSidebar(animated: false)
            hostVC.view.layoutIfNeeded()
            XCTAssertTrue(hostVC.nativeShellView.isSidebarVisible)

            if let welcomePath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_BUNDLED"] {
                try await Task.sleep(nanoseconds: 250_000_000)
                let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
                let img = renderer.image { _ in
                    window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: welcomePath))
                }
            }

            let baseKeyInputs = (hostVC.keyCommands ?? []).compactMap { $0.input }
            XCTAssertTrue(baseKeyInputs.contains("k"))
            XCTAssertTrue(baseKeyInputs.contains("o"))
            XCTAssertTrue(baseKeyInputs.contains(","))
            XCTAssertFalse(baseKeyInputs.contains("["), "Cmd+[ back command should stay disabled at root Welcome route")

            // Verify all 8 Settings pages run purely in SCValdiRuntime JSCore with zero WKWebView:
            let sectionsToVerify: [(slug: String, expectedKind: String)] = [
                ("mobile-connection", "server-connection"),
                ("chat", "chat-settings"),
                ("plugins", "plugins-settings"),
                ("shortcuts", "shortcuts-settings"),
                ("opencraft.token-usage.page", "token-usage-dashboard"),
                ("opencraft.voice-input.web-settings", "voice-input-settings"),
                ("machines", "machines-settings"),
                ("appearance", "appearance-settings"),
            ]
            for entry in sectionsToVerify {
                hostVC.openSettingsSection(entry.slug)
                for _ in 0..<20 {
                    if hostVC.nativeShellView.activeStageKind == entry.expectedKind { break }
                    try await Task.sleep(nanoseconds: 50_000_000)
                }
                XCTAssertEqual(hostVC.nativeShellView.activeStageKind, entry.expectedKind, "Expected JSCore stage \(entry.expectedKind) for \(entry.slug)")
                XCTAssertNil(hostVC.view.subviews.compactMap({ $0 as? WKWebView }).first, "Settings route \(entry.slug) must not spawn WKWebView")
            }

            XCTAssertTrue(hostVC.canNavigateBack, "Settings route in JSCore should project canGoBack=true")
            let subpageKeyInputs = (hostVC.keyCommands ?? []).compactMap { $0.input }
            XCTAssertTrue(subpageKeyInputs.contains("["))

            // Verify bottom dock mutual exclusion: Settings active -> Applications active (Settings deselected) -> Settings active again
            hostVC.view.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 150_000_000)
            let dockTrack = try XCTUnwrap(findView(withAccessibilityId: "oc-sidebar-dock", in: hostVC.nativeShellView))
            let dockThumb = try XCTUnwrap(dockTrack.subviews.first)
            let settingsDockButton = try XCTUnwrap(findView(withAccessibilityId: "oc-sidebar-dock-settings", in: hostVC.nativeShellView))
            XCTAssertGreaterThan(settingsDockButton.backgroundColor?.cgColor.alpha ?? 0, 0, "Settings gear should show active highlight while Settings sidebar is open")
            XCTAssertEqual(dockThumb.alpha, 0, accuracy: 0.01, "Left dock sliding thumb must hide while Settings gear is active")

            hostVC.nativeShellView.sendStandaloneCommand(["type": "sidebar-tab", "tab": "applications"])
            try await Task.sleep(nanoseconds: 250_000_000)
            let dockTrackApps = try XCTUnwrap(findView(withAccessibilityId: "oc-sidebar-dock", in: hostVC.nativeShellView))
            let dockThumbApps = try XCTUnwrap(dockTrackApps.subviews.first)
            let settingsDockUnselected = try XCTUnwrap(findView(withAccessibilityId: "oc-sidebar-dock-settings", in: hostVC.nativeShellView))
            XCTAssertGreaterThan(dockThumbApps.alpha, 0.9, "Left dock sliding thumb should highlight Applications tab")
            XCTAssertEqual(settingsDockUnselected.backgroundColor?.cgColor.alpha ?? 0, 0, accuracy: 0.01, "Settings gear must clear its highlight when Applications tab is active")

            if let appsTabPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_APPS_TAB"] {
                let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
                let img = renderer.image { _ in
                    window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: appsTabPath))
                }
            }

            hostVC.nativeShellView.sendStandaloneCommand(["type": "sidebar-tab", "tab": "context"])
            try await Task.sleep(nanoseconds: 150_000_000)

            if let settingsLightPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_SETTINGS_LIGHT"] {
                try await Task.sleep(nanoseconds: 250_000_000)
                let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
                let img = renderer.image { _ in
                    window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: settingsLightPath))
                }
            }

            // Switch to Longing Dark theme purely in JSCore and capture snapshots!
            hostVC.nativeShellView.sendStandaloneCommand([
                "type": "sync-host-state",
                "persisted": [
                    "themeId": "longing",
                    "themePreference": "dark",
                ],
            ])
            try await Task.sleep(nanoseconds: 300_000_000)
            XCTAssertEqual(observedAppearance?.resolvedTheme, .dark)

            if let settingsPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_SETTINGS"] {
                let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
                let img = renderer.image { _ in
                    window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: settingsPath))
                }
            }

            if let tokenUsagePath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_TOKEN_USAGE"] {
                hostVC.openSettingsSection("opencraft.token-usage.page")
                for _ in 0..<20 {
                    if hostVC.nativeShellView.activeStageKind == "token-usage-dashboard" { break }
                    try await Task.sleep(nanoseconds: 50_000_000)
                }
                try await Task.sleep(nanoseconds: 250_000_000)
                let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
                let img = renderer.image { _ in
                    window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: tokenUsagePath))
                }
            }

            if let compactDrawerPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_COMPACT_DRAWER"] {
                let originalFrame = window.frame
                window.frame = CGRect(x: 0, y: 0, width: 393, height: 852)
                hostVC.view.frame = window.bounds
                hostVC.view.layoutIfNeeded()
                XCTAssertFalse(hostVC.nativeShellView.isWideSplitLayout)
                hostVC.nativeShellView.toggleSidebar(animated: false)
                XCTAssertTrue(hostVC.nativeShellView.isSidebarVisible)
                try await Task.sleep(nanoseconds: 250_000_000)
                let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
                let img = renderer.image { _ in
                    window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: compactDrawerPath))
                }
                hostVC.nativeShellView.dismissCompactDrawer(animated: false)
                window.frame = originalFrame
                hostVC.view.frame = window.bounds
                hostVC.view.layoutIfNeeded()
            }

            // Verify #code= pairing overlay in pure Valdi UIView while WKWebView is still nil:
            let rawRelayLink = "https://127.0.0.1.test/pair?m=550e8400-e29b-41d4-a716-446655440000&approval=1#code=AbCdEfGhIjKlMnOpQrStUvWxYz012345"
            hostVC.deliverPairingURL(rawRelayLink, isRawInboundLink: true)
            let nativeOverlay = try XCTUnwrap(hostVC.view.subviews.compactMap({ $0 as? ValdiOverlayView }).first)
            for _ in 0..<25 {
                if nativeOverlay.mountedValdiView != nil && nativeOverlay.isUserInteractionEnabled { break }
                try await Task.sleep(nanoseconds: 80_000_000)
            }
            XCTAssertNotNil(nativeOverlay.mountedValdiView)
            XCTAssertNil(hostVC.view.subviews.compactMap({ $0 as? WKWebView }).first, "Pairing preview must still run without WKWebView")

            // Finally, connect a direct server endpoint and verify lazy on-demand WKWebView mount for Conversation stage!
            hostVC.deliverPairingURL("wss://demo.opencraft.local:8765", isRawInboundLink: false)
            for _ in 0..<30 {
                if hostVC.view.subviews.compactMap({ $0 as? WKWebView }).first != nil &&
                   hostVC.nativeShellView.activeStageKind == nil {
                    break
                }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            XCTAssertNotNil(
                hostVC.view.subviews.compactMap({ $0 as? WKWebView }).first,
                "Connecting an active server and entering Conversation stage should lazily mount WKWebView on demand"
            )
            return
        }

        try await Task.sleep(nanoseconds: 800_000_000)
        if let webView = hostVC.view.subviews.compactMap({ $0 as? WKWebView }).first {
            let qrCapability = try? await webView.evaluateJavaScript("window.opencraftMobile?.capabilities?.qrScanner === true") as? Bool
            XCTAssertEqual(qrCapability, true, "Swift container should advertise QR scanner capability to bundled Web Workbench")
            let valdiCapability = try? await webView.evaluateJavaScript("window.opencraftMobile?.capabilities?.valdi === true") as? Bool
            XCTAssertEqual(valdiCapability, true, "Swift container should advertise Valdi capability to bundled Web Workbench")
            if ProcessInfo.processInfo.environment["OPENCRAFT_EXPECT_VALDI_LINKED"] == "1" {
                let nativeChatCapability = try? await webView.evaluateJavaScript("window.opencraftMobile?.capabilities?.valdiNativeChat === true") as? Bool
                XCTAssertEqual(nativeChatCapability, true, "Swift container should advertise 120fps Valdi native chat capability when OpenCraftValdi is linked")
            }
            let notificationsCapability = try? await webView.evaluateJavaScript("window.opencraftMobile?.capabilities?.notifications === true") as? Bool
            XCTAssertEqual(notificationsCapability, true, "Swift container should advertise native notification capability to bundled Web Workbench")

            if ProcessInfo.processInfo.environment["OPENCRAFT_EXPECT_VALDI_LINKED"] == "1" {
                XCTAssertTrue(ValdiOverlayView.isRuntimeLinked(), "Expected OpenCraftValdi.xcframework 120Hz runtime to be linked")
            }

            hostVC.beginBackgroundGraceTask()
            XCTAssertNotEqual(hostVC.activeBackgroundTaskId, .invalid, "Ready bundled runtime should acquire background grace task on background transition")
            hostVC.endBackgroundGraceTask()
            XCTAssertEqual(hostVC.activeBackgroundTaskId, .invalid, "Foreground transition should cleanly release background grace task")

            let readRenderedCopyScript = """
            (() => {
              const parts = [document.body?.innerText ?? ''];
              for (const host of document.querySelectorAll('[data-valdi-surface]')) {
                const shadow = host.firstElementChild?.shadowRoot;
                if (shadow?.textContent) parts.push(shadow.textContent);
              }
              return parts.join('\\n');
            })()
            """
            var renderedCopy = ""
            for _ in 0..<25 {
                renderedCopy = (try? await webView.evaluateJavaScript(readRenderedCopyScript) as? String) ?? ""
                if renderedCopy.contains("OpenCraft") || renderedCopy.contains("工作台") {
                    break
                }
                try await Task.sleep(nanoseconds: 250_000_000)
            }
            XCTAssertTrue(renderedCopy.contains("OpenCraft") || renderedCopy.contains("工作台"), "Expected visible Workbench & Valdi Shadow DOM copy, got: \(renderedCopy)")
            let hasValdiWelcome = (try? await webView.evaluateJavaScript("Boolean(document.querySelector('[data-testid=\"valdi-mobile-welcome-surface\"]')?.firstElementChild?.shadowRoot)") as? Bool) ?? false
            XCTAssertEqual(hasValdiWelcome, true, "Expected Valdi MobileWelcomeSurface shadow root to mount")
            let isWideViewport = ((try? await webView.evaluateJavaScript("window.innerWidth > 768") as? Bool) ?? false)
            if isWideViewport {
                var hasValdiSidebar = false
                for _ in 0..<25 {
                    hasValdiSidebar = (try? await webView.evaluateJavaScript("Boolean(document.querySelector('[data-testid=\"valdi-workbench-sidebar-surface\"]')?.firstElementChild?.shadowRoot)") as? Bool) ?? false
                    if hasValdiSidebar { break }
                    try await Task.sleep(nanoseconds: 150_000_000)
                }
                XCTAssertEqual(hasValdiSidebar, true, "Expected unified Valdi WorkbenchSidebarSurface shadow root to mount on wide iPad viewport")
            }

            let baseKeyInputs = (hostVC.keyCommands ?? []).compactMap { $0.input }
            XCTAssertTrue(baseKeyInputs.contains("k"), "Expected Cmd+K search key command")
            XCTAssertTrue(baseKeyInputs.contains("o"), "Expected Shift+Cmd+O new chat key command")
            XCTAssertTrue(baseKeyInputs.contains(","), "Expected Cmd+, settings key command")
            XCTAssertFalse(baseKeyInputs.contains("["), "Cmd+[ back command should stay disabled at root route")

            // Navigate into Appearance settings and verify back navigation round-trip when XCFramework is absent.
            _ = try? await webView.evaluateJavaScript("document.querySelector('[data-testid=\"valdi-mobile-welcome-surface\"]')?.firstElementChild?.shadowRoot?.getElementById('welcome-explore-row')?.click()")
            for _ in 0..<25 {
                if hostVC.canNavigateBack { break }
                try await Task.sleep(nanoseconds: 150_000_000)
            }
            XCTAssertTrue(hostVC.canNavigateBack, "Navigating into Settings should project canGoBack=true to Swift container")
            let subpageKeyInputs = (hostVC.keyCommands ?? []).compactMap { $0.input }
            XCTAssertTrue(subpageKeyInputs.contains("["), "Cmd+[ back command should activate when canNavigateBack is true")

            XCTAssertTrue(hostVC.performBackNavigation(), "performBackNavigation should dispatch .back to bundled Web Workbench")
            for _ in 0..<25 {
                if !hostVC.canNavigateBack { break }
                try await Task.sleep(nanoseconds: 150_000_000)
            }
            XCTAssertFalse(hostVC.canNavigateBack, "Returning from Settings to Welcome should clear canNavigateBack")
            try await Task.sleep(nanoseconds: 350_000_000)

            let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
            let image = renderer.image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            XCTAssertGreaterThan(image.size.width, 300)
            if let png = image.pngData(),
               let artifactPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_BUNDLED"] {
                try? png.write(to: URL(fileURLWithPath: artifactPath))
            }

            // Deliver a Desktop Remote Control `#code=` QR link and verify either the native 120Hz Valdi
            // UIView overlay (when OpenCraftValdi.xcframework is linked) or Web Shadow DOM fallback handles it.
            let rawRelayLink = "https://127.0.0.1.test/pair?m=550e8400-e29b-41d4-a716-446655440000&approval=1#code=AbCdEfGhIjKlMnOpQrStUvWxYz012345"
            hostVC.deliverPairingURL(rawRelayLink, isRawInboundLink: true)
            if ValdiOverlayView.isRuntimeLinked() {
                let nativeOverlay = try XCTUnwrap(hostVC.view.subviews.compactMap({ $0 as? ValdiOverlayView }).first)
                for _ in 0..<25 {
                    if nativeOverlay.mountedValdiView != nil && nativeOverlay.isUserInteractionEnabled { break }
                    try await Task.sleep(nanoseconds: 100_000_000)
                }
                XCTAssertNotNil(nativeOverlay.mountedValdiView, "Expected native ValdiOverlayView to mount pure UIView pairing banner")
                let duplicateWebBanner = (try? await webView.evaluateJavaScript("Boolean(document.querySelector('[data-testid=\"cloud-relay-pairing-overlay\"]'))") as? Bool) ?? false
                XCTAssertFalse(duplicateWebBanner, "Web DOM pairing overlay must stay suppressed when native Valdi overlay owns pairing UI")
            } else {
                var hasRelayBanner = false
                for _ in 0..<25 {
                    hasRelayBanner = (try? await webView.evaluateJavaScript("Boolean(document.querySelector('[data-testid=\"cloud-relay-pairing-overlay\"]'))") as? Bool) ?? false
                    if hasRelayBanner { break }
                    try await Task.sleep(nanoseconds: 150_000_000)
                }
                XCTAssertTrue(hasRelayBanner, "Expected fallback Web CloudRelayPairingOverlay to mount when XCFramework is absent")
            }
        }
    }

    @MainActor
    func testLocalServerSourceRendersLiveWorkbenchWhenConfigured() async throws {
        guard let serverURL = ProcessInfo.processInfo.environment["OPENCRAFT_TEST_LIVE_SERVER_URL"],
              !serverURL.isEmpty
        else {
            return
        }
        let source = try MobileContentSource.selfHosted(from: serverURL, allowDebugLoopback: true)
        let loadedExpectation = expectation(description: "Self-hosted loopback OpenCraft server finishes loading")
        var didFulfill = false

        let hostVC = WorkbenchHostViewController(
            source: source,
            authentication: nil,
            onAppearance: { _ in },
            onStateChange: { _, opening, failed in
                XCTAssertFalse(failed, "Live local OpenCraft server must not fail")
                if !opening && !didFulfill {
                    didFulfill = true
                    loadedExpectation.fulfill()
                }
            },
            onSourceSettings: {}
        )

        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(x: 0, y: 0, width: 1194, height: 834))
        if scene == nil {
            window.frame = CGRect(x: 0, y: 0, width: 1194, height: 834)
        }
        window.rootViewController = hostVC
        window.makeKeyAndVisible()

        await fulfillment(of: [loadedExpectation], timeout: 25.0)

        if let webView = hostVC.view.subviews.compactMap({ $0 as? WKWebView }).first {
            var shellMounted = false
            for _ in 0..<100 {
                if let mounted = try? await webView.evaluateJavaScript("Boolean(document.querySelector('.app-shell-root, .remote-welcome-standalone-stage'))") as? Bool,
                   mounted {
                    shellMounted = true
                    break
                }
                try await Task.sleep(nanoseconds: 500_000_000)
            }
            XCTAssertTrue(shellMounted, "Live 127.0.0.1:5187 server should mount Workbench root inside WKWebView")
            try await Task.sleep(nanoseconds: 1_000_000_000)

            let bridgeInjected = try await webView.evaluateJavaScript("Boolean(window.opencraftMobile)") as? Bool
            XCTAssertEqual(bridgeInjected, false, "Self-hosted mode must never inject bundled privileged identity")
            let image = try await webView.takeSnapshot(configuration: nil)
            if let png = image.pngData(),
               let artifactPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_LIVE"] {
                try? png.write(to: URL(fileURLWithPath: artifactPath))
            }
        }
    }

    @MainActor
    func testLiveRuntimeModelPickerSheetMountsPureValdiUIViews() async throws {
        let validPresent = ##"{"version":1,"runtimeId":"current-document","type":"model-picker-present","sessionId":"7","viewModel":{"dark":false,"touch":true,"layer":"models","reasoningLabel":"Reasoning","activeEffortId":"high","activeEffortDisplayLabel":"High","effortOptions":[{"id":"low","label":"Low"},{"id":"medium","label":"Medium"},{"id":"high","label":"High"},{"id":"max","label":"Max"}],"currentModelLabel":"GPT-5.2","changeModelAriaLabel":"Change model, GPT-5.2","fastModeAvailable":true,"fastModeActive":true,"fastModeLabel":"Fast mode","canResetEffort":true,"resetEffortLabel":"Reset reasoning","machineTabs":[],"agentSectionLabel":"Agent","agentTabs":[{"id":"codex","label":"Codex","icon":"brandCodex","currentConversation":true},{"id":"claude","label":"Claude","icon":"brandClaude"},{"id":"cursor","label":"Cursor","icon":"brandCursor"},{"id":"api","label":"API models","icon":"model"}],"selectedAgentId":"codex","searchLabel":"Search models","query":"","modelsHeading":"Model","families":[{"id":"gpt-5.2","label":"GPT-5.2","selected":true},{"id":"gpt-5.2-codex","label":"GPT-5.2 Codex"},{"id":"o4-mini","label":"o4-mini","backupLabel":"Backup"},{"id":"gpt-4.1","label":"GPT-4.1"}],"configureLabel":"Manage models…"}}"##
        guard case .modelPickerPresent(let sid, let vmJSON) = MobileContainerProtocol.parseRequest(validPresent, expectedRuntimeId: activeRuntime) else {
            XCTFail("Expected model-picker-present request to parse")
            return
        }
        XCTAssertEqual(sid, "7")

        guard ValdiModelPickerSheetController.isAvailable() else {
            if ProcessInfo.processInfo.environment["OPENCRAFT_EXPECT_VALDI_LINKED"] == "1" {
                XCTFail("Expected ValdiModelPickerSheetController to be available when OpenCraftValdi is linked")
            }
            return
        }

        let rawProps = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(vmJSON.utf8)) as? [String: Any])
        let sheetVC = try XCTUnwrap(ValdiModelPickerSheetController(sessionId: sid, rawProps: rawProps))
        var recordedAction: (String, String?)?
        sheetVC.onAction = { action, value in
            recordedAction = (action, value)
        }

        let hostVC = UIViewController()
        hostVC.view.backgroundColor = UIColor(red: 0.969, green: 0.969, blue: 0.969, alpha: 1.0)
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        if scene == nil {
            window.frame = CGRect(x: 0, y: 0, width: 393, height: 852)
        }

        var backdropChatView: ValdiChatView?
        if ValdiChatView.isAvailable() {
            let backdropJSON = ##"{"conversationKey":"thread:mac:sheet-bg","dark":false,"touch":true,"safeAreaTop":50,"safeAreaBottom":34,"header":{"title":"Native UIKit Chat","subtitle":"/workspace/opencraft","showSidebarButton":true,"showSearchButton":true,"showNewChatButton":true,"showRightPanelButton":true},"items":[{"kind":"user-message","key":"u1","id":"msg-u1","blocks":[{"kind":"paragraph","key":"p1","spans":[{"kind":"text","text":"切换推理强度或选择其他 Agent 模型。"}]}],"timestampText":"12:50"},{"kind":"assistant-text","key":"t1","id":"txt-1","blocks":[{"kind":"heading","key":"h1","depth":3,"spans":[{"kind":"text","text":"模型与推理深度面板已对齐"}]},{"kind":"paragraph","key":"p2","spans":[{"kind":"text","text":"支持多机器页签、真实 Agent 品牌图标、无边框搜索与胶囊推理滑块。"}]}]}],"composer":{"visible":true,"presentation":"workbench","value":"","bufferSync":{"seq":1,"text":"","selection":[0,0]},"placeholder":"输入消息…","isStreaming":false,"attachmentsEnabled":true,"addLabel":"Add","modelLabel":"GPT-5.2","effortLabel":"High","fastActive":true,"primaryAction":"send","primaryActionLabel":"Send","primaryDisabled":true},"labels":{"sidebarButton":"Sidebar","newChatButton":"New chat","searchButton":"Search","rightPanelButton":"Panel","loadOlder":"Load earlier","loadingOlder":"Loading…","backToLatest":"Back to latest","copyCode":"Copy","copied":"Copied","copyCommand":"Copy","copyOutput":"Copy","copyResponse":"Copy","copyMessage":"Copy","forkTurn":"Branch","retryTurn":"Retry","hooksLabel":"Hooks","hooksSummary":"Hooks","reviewDiff":"View","showMoreFiles":"More","showFewerFiles":"Fewer","writingPlan":"Writing…","copyPlan":"Copy","expandPlan":"Expand","collapsePlan":"Collapse","denyApproval":"Deny","otherOptionPlaceholder":"Other…","sendAnswer":"Send"}}"##
            if let bgProps = try? JSONSerialization.jsonObject(with: Data(backdropJSON.utf8)) as? [String: Any] {
                let cv = ValdiChatView(frame: window.bounds)
                cv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                hostVC.view.addSubview(cv)
                cv.presentSession("99", rawProps: bgProps, stageRect: window.bounds, hasStageRect: true)
                backdropChatView = cv
            }
        }

        window.rootViewController = hostVC
        window.makeKeyAndVisible()
        try await Task.sleep(nanoseconds: 250_000_000)
        hostVC.present(sheetVC, animated: false)
        try await Task.sleep(nanoseconds: 450_000_000)

        func containsWebView(_ view: UIView) -> Bool {
            if view is WKWebView { return true }
            for sub in view.subviews where containsWebView(sub) { return true }
            return false
        }
        XCTAssertFalse(containsWebView(sheetVC.view), "Native Valdi model picker sheet must inflate pure UIViews with zero WKWebViews")
        XCTAssertGreaterThan(sheetVC.view.subviews.count, 0, "Expected SCValdiRootView subview inside sheet")
        XCTAssertLessThan(sheetVC.view.frame.height, window.bounds.height * 0.78, "Custom detent must fit model list height rather than stretching to full screen")
        XCTAssertNil(recordedAction)

        if let nativeSnapshotPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_NATIVE_VALDI"] {
            let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
            let img = renderer.image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            if let png = img.pngData() {
                try? png.write(to: URL(fileURLWithPath: nativeSnapshotPath))
            }
        }

        if let darkSheetPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_NATIVE_VALDI_DARK"] {
            if let cv = backdropChatView {
                let darkBgJSON = ##"{"conversationKey":"thread:mac:sheet-bg","dark":true,"touch":true,"safeAreaTop":50,"safeAreaBottom":34,"header":{"title":"Native UIKit Chat","subtitle":"/workspace/opencraft","showSidebarButton":true,"showSearchButton":true,"showNewChatButton":true,"showRightPanelButton":true},"items":[{"kind":"user-message","key":"u1","id":"msg-u1","blocks":[{"kind":"paragraph","key":"p1","spans":[{"kind":"text","text":"切换推理强度或选择其他 Agent 模型。"}]}],"timestampText":"12:50"},{"kind":"assistant-text","key":"t1","id":"txt-1","blocks":[{"kind":"heading","key":"h1","depth":3,"spans":[{"kind":"text","text":"模型与推理深度面板已对齐"}]},{"kind":"paragraph","key":"p2","spans":[{"kind":"text","text":"支持多机器页签、真实 Agent 品牌图标、无边框搜索与胶囊推理滑块。"}]}]}],"composer":{"visible":true,"presentation":"workbench","value":"","bufferSync":{"seq":1,"text":"","selection":[0,0]},"placeholder":"输入消息…","isStreaming":false,"attachmentsEnabled":true,"addLabel":"Add","modelLabel":"Claude Opus 4.6","effortLabel":"High","fastActive":false,"primaryAction":"send","primaryActionLabel":"Send","primaryDisabled":true},"labels":{"sidebarButton":"Sidebar","newChatButton":"New chat","searchButton":"Search","rightPanelButton":"Panel","loadOlder":"Load earlier","loadingOlder":"Loading…","backToLatest":"Back to latest","copyCode":"Copy","copied":"Copied","copyCommand":"Copy","copyOutput":"Copy","copyResponse":"Copy","copyMessage":"Copy","forkTurn":"Branch","retryTurn":"Retry","hooksLabel":"Hooks","hooksSummary":"Hooks","reviewDiff":"View","showMoreFiles":"More","showFewerFiles":"Fewer","writingPlan":"Writing…","copyPlan":"Copy","expandPlan":"Expand","collapsePlan":"Collapse","denyApproval":"Deny","otherOptionPlaceholder":"Other…","sendAnswer":"Send"}}"##
                if let darkBgProps = try? JSONSerialization.jsonObject(with: Data(darkBgJSON.utf8)) as? [String: Any] {
                    cv.updateSession("99", rawProps: darkBgProps, stageRect: window.bounds, hasStageRect: true)
                }
            }
            var darkProps = rawProps
            darkProps["dark"] = true
            darkProps["machineTabs"] = [
                ["id": "mac", "label": "MacBook Pro", "badgeLabel": "Local", "icon": "laptop", "activeTarget": true],
                ["id": "cloud", "label": "Cloud Dev", "badgeLabel": "Remote", "icon": "cloud", "activeTarget": false]
            ]
            darkProps["selectedMachineId"] = "mac"
            darkProps["selectedAgentId"] = "claude"
            darkProps["families"] = [
                ["id": "claude-opus-4.6", "label": "Claude Opus 4.6", "selected": true],
                ["id": "claude-sonnet-4.6", "label": "Claude Sonnet 4.6"],
                ["id": "claude-haiku-4.5", "label": "Claude Haiku 4.5", "backupLabel": "Backup"]
            ]
            sheetVC.update(withRawProps: darkProps)
            try await Task.sleep(nanoseconds: 450_000_000)
            let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
            let img = renderer.image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            if let png = img.pngData() {
                try? png.write(to: URL(fileURLWithPath: darkSheetPath))
            }
        }

        if let effortSheetPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_NATIVE_VALDI_EFFORT"] {
            var effortProps = rawProps
            effortProps["dark"] = true
            effortProps["layer"] = "effort"
            sheetVC.update(withRawProps: effortProps)
            try await Task.sleep(nanoseconds: 450_000_000)
            XCTAssertLessThan(sheetVC.view.frame.height, 260, "Effort capsule sheet must shrink to compact custom detent")
            let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
            let img = renderer.image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            if let png = img.pngData() {
                try? png.write(to: URL(fileURLWithPath: effortSheetPath))
            }
        }

        sheetVC.dismiss(animated: false)
        backdropChatView?.dismissSession("99")
    }

    @MainActor
    func testLiveRuntimeValdiChatViewMountsPureUIKitChatSurface() async throws {
        let validPresent = ##"{"version":1,"runtimeId":"current-document","type":"native-chat-present","sessionId":"1","stageRect":{"x":0,"y":0,"width":393,"height":852},"viewModel":{"conversationKey":"thread:mac:demo-1","dark":false,"touch":true,"safeAreaTop":50,"safeAreaBottom":34,"hasOlderHistory":true,"loadingOlderHistory":false,"header":{"title":"Native UIKit Chat","subtitle":"/workspace/opencraft","isStreaming":false,"showSidebarButton":true,"showSearchButton":true,"showNewChatButton":true,"showRightPanelButton":true},"items":[{"kind":"user-message","key":"u1","id":"msg-u1","blocks":[{"kind":"paragraph","key":"p1","spans":[{"kind":"text","text":"请用原生 UIKit 挂载整页 Valdi Chat View，绕开 WKWebView 实现 120fps 聊天体验。"}]}],"timestampText":"10:42","copyText":"请用原生 UIKit 挂载整页 Valdi Chat View"},{"kind":"activity","key":"a1","id":"act-1","showOuterToggle":true,"initialOuterOpen":true,"outerWorking":false,"outerHeaderLabel":"Worked for 8s · 2 tools","preToggleGroups":[],"bodyGroups":[{"id":"g1","standalone":false,"headerText":"Edited 2 files","icon":"patch","running":false,"canExpand":true,"open":true,"rows":[{"kind":"patch","id":"r1","state":"completed","summary":"Edited ValdiChatView.m","files":[{"key":"f1","verb":"Edited","pathLabel":"ValdiChatView.m","targetPath":"apps/ios/OpenCraft/ValdiChatView.m","additions":245,"deletions":0}]}]}],"inlineSubagentRow":null},{"kind":"assistant-text","key":"t1","id":"txt-1","blocks":[{"kind":"heading","key":"h1","depth":3,"spans":[{"kind":"text","text":"120fps 原生 UIKit 聊天引擎已就绪"}]},{"kind":"paragraph","key":"p2","spans":[{"kind":"text","text":"主对话流已直接通过 "},{"kind":"code","text":"SCValdiRuntime"},{"kind":"text","text":" 渲染为纯正的 UIView / UIScrollView / UITextView 层级，完全脱离 WKWebView DOM。"}]},{"kind":"code-fence","key":"c1","language":"objc","code":"[runtime loadViewWithComponentPath:@\"MobileNativeChatSurface@opencraft_design_valdi/src/MobileNativeChatSurface\"];","tokens":[]}]},{"kind":"resource","key":"res1","id":"diff-1","turnId":"turn-1","card":{"kind":"turn-diff","id":"diff-1","headerTitle":"2 files changed","additions":318,"deletions":4,"statsAvailable":true,"canReview":true,"viewChangesLabel":"View changes","files":[{"path":"apps/ios/OpenCraft/ValdiChatView.m","additions":245,"deletions":0},{"path":"packages/design-system-valdi/src/MobileNativeChatSurface.tsx","additions":73,"deletions":4}]}},{"kind":"turn-actions","key":"ta1","id":"frame-1","turnId":"turn-1","visible":true,"canCopy":true,"copyText":"120fps 原生 UIKit 聊天引擎已就绪","showFork":true,"showRetry":false,"showHookStats":false,"timestampText":"10:43"}],"composer":{"visible":true,"presentation":"workbench","value":"","bufferSync":{"seq":1,"text":"","selection":[0,0]},"placeholder":"继续输入消息，体验零回显原生输入…","isStreaming":false,"attachmentsEnabled":true,"addLabel":"Add","attachFilesLabel":"Attach files","modelLabel":"DeepSeek V4","effortLabel":"High","fastActive":true,"showPermissions":true,"permissionsLabel":"Accept edits","stopVisible":false,"primaryAction":"send","primaryActionLabel":"Send message","stopLabel":"Stop response","primaryDisabled":true},"labels":{"sidebarButton":"Sidebar","newChatButton":"New chat","searchButton":"Search","rightPanelButton":"Panel","loadOlder":"Load earlier messages","loadingOlder":"Loading…","backToLatest":"Back to latest","copyCode":"Copy","copied":"Copied","copyCommand":"Copy command","copyOutput":"Copy output","copyResponse":"Copy response","copyMessage":"Copy message","forkTurn":"Branch","retryTurn":"Retry","hooksLabel":"Hooks","hooksSummary":"Hooks","reviewDiff":"View changes","showMoreFiles":"More","showFewerFiles":"Fewer","writingPlan":"Writing…","copyPlan":"Copy plan","expandPlan":"Expand","collapsePlan":"Collapse","denyApproval":"Deny","otherOptionPlaceholder":"Other…","sendAnswer":"Send answer"}}}"##

        guard case .nativeChatPresent(let sid, let rect, let vmJSON) = MobileContainerProtocol.parseRequest(validPresent, expectedRuntimeId: activeRuntime) else {
            XCTFail("Expected native-chat-present request to parse")
            return
        }
        XCTAssertEqual(sid, "1")
        XCTAssertEqual(rect, MobileAnchorRect(x: 0, y: 0, width: 393, height: 852))

        let validDismiss = ##"{"version":1,"runtimeId":"current-document","type":"native-chat-dismiss","sessionId":"1"}"##
        XCTAssertEqual(
            MobileContainerProtocol.parseRequest(validDismiss, expectedRuntimeId: activeRuntime),
            .nativeChatDismiss(sessionId: "1")
        )

        let actionEventJSON = MobileContainerEvent.nativeChatAction(
            sessionId: "1",
            action: "composer-open-model-picker",
            payloadJSON: "{}"
        ).serializedPayload(runtimeId: activeRuntime)
        XCTAssertTrue(actionEventJSON?.contains("native-chat-action") == true)

        guard ValdiChatView.isAvailable() else {
            if ProcessInfo.processInfo.environment["OPENCRAFT_EXPECT_VALDI_LINKED"] == "1" {
                XCTFail("Expected ValdiChatView to be available when OpenCraftValdi is linked")
            }
            return
        }

        let rawProps = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(vmJSON.utf8)) as? [String: Any])
        let hostVC = UIViewController()
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        if scene == nil {
            window.frame = CGRect(x: 0, y: 0, width: 393, height: 852)
        }
        window.rootViewController = hostVC
        window.makeKeyAndVisible()

        let chatView = ValdiChatView(frame: window.bounds)
        chatView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        hostVC.view.addSubview(chatView)

        var emittedActions: [(String, String, String)] = []
        chatView.onAction = { sessionId, action, payload in
            emittedActions.append((sessionId, action, payload))
        }
        chatView.presentSession(sid, rawProps: rawProps, stageRect: window.bounds, hasStageRect: true)
        chatView.setNeedsLayout()
        chatView.layoutIfNeeded()
        try await Task.sleep(nanoseconds: 500_000_000)

        func containsWebView(_ view: UIView) -> Bool {
            if view is WKWebView { return true }
            for sub in view.subviews where containsWebView(sub) { return true }
            return false
        }
        func containsScrollView(_ view: UIView) -> Bool {
            if view is UIScrollView { return true }
            for sub in view.subviews where containsScrollView(sub) { return true }
            return false
        }
        func containsTextView(_ view: UIView) -> Bool {
            if view is UITextView { return true }
            for sub in view.subviews where containsTextView(sub) { return true }
            return false
        }

        func findFirstScrollView(_ view: UIView) -> UIScrollView? {
            if let sv = view as? UIScrollView { return sv }
            for sub in view.subviews {
                if let found = findFirstScrollView(sub) { return found }
            }
            return nil
        }

        func countValdiImageViews(_ view: UIView) -> Int {
            let className = NSStringFromClass(type(of: view))
            var count = (view is UIImageView || className.contains("ImageView")) ? 1 : 0
            for sub in view.subviews {
                count += countValdiImageViews(sub)
            }
            return count
        }

        func collectLabelTexts(_ view: UIView, into out: inout [String]) {
            if let lbl = view as? UILabel, let text = lbl.text {
                out.append(text)
            }
            for sub in view.subviews {
                collectLabelTexts(sub, into: &out)
            }
        }

        XCTAssertEqual(chatView.activeSessionId, sid)
        XCTAssertFalse(chatView.isHidden, "ValdiChatView must become visible after presentSession")
        XCTAssertFalse(containsWebView(chatView), "ValdiChatView must inflate 100% pure UIKit views with zero WKWebViews")
        XCTAssertTrue(containsScrollView(chatView), "ValdiChatView must mount native UIScrollView (SCValdiScrollView)")
        XCTAssertTrue(containsTextView(chatView), "ValdiChatView must mount native UITextView (SCValdiTextView) for composer")
        XCTAssertGreaterThanOrEqual(countValdiImageViews(chatView), 10, "All header, activity, resource, turn-action, and composer icons must render as native SCValdiImageViews via ValdiIconImageLoader")
        var renderedLabels: [String] = []
        collectLabelTexts(chatView, into: &renderedLabels)
        for forbiddenDingbat in ["\u{25A2}", "\u{2315}", "\u{2442}", "\u{29C9}"] {
            XCTAssertFalse(renderedLabels.contains(forbiddenDingbat), "UIKit chat view must never render Unicode fallback dingbat \(forbiddenDingbat)")
        }
        if let primaryScroll = findFirstScrollView(chatView) {
            XCTAssertGreaterThan(primaryScroll.bounds.height, 400, "Primary conversation scroll view must expand to fill viewport")
            XCTAssertGreaterThan(primaryScroll.contentSize.height, 400, "Conversation items must lay out non-empty content height")
            if primaryScroll.contentSize.height <= primaryScroll.bounds.height {
                XCTAssertEqual(primaryScroll.contentOffset.y, 0, accuracy: 1.0, "Short conversations must not overscroll past top before viewport layout")
            }
        }
        XCTAssertTrue(emittedActions.isEmpty)

        if let chatSnapshotPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_NATIVE_CHAT"] {
            let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
            let img = renderer.image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            if let png = img.pngData() {
                try? png.write(to: URL(fileURLWithPath: chatSnapshotPath))
            }
        }

        if let darkSnapshotPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_NATIVE_CHAT_DARK"] {
            var darkProps = rawProps
            darkProps["dark"] = true
            chatView.updateSession(sid, rawProps: darkProps, stageRect: window.bounds, hasStageRect: true)
            try await Task.sleep(nanoseconds: 250_000_000)
            let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
            let img = renderer.image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            if let png = img.pngData() {
                try? png.write(to: URL(fileURLWithPath: darkSnapshotPath))
            }
        }

        // Verify container-level ValdiEnvironment dual-density cascade (touch: true -> touch: false):
        // GlassIconPill ("oc-native-chat-sidebar-btn") inherits 42pt in touch density and shrinks to 34pt in compact density without prop-drilling.
        func findView(withAccessibilityId targetId: String, in root: UIView) -> UIView? {
            if root.accessibilityIdentifier == targetId { return root }
            for sub in root.subviews {
                if let found = findView(withAccessibilityId: targetId, in: sub) { return found }
            }
            return nil
        }

        let sidebarPillTouch = try XCTUnwrap(findView(withAccessibilityId: "oc-native-chat-sidebar-btn", in: chatView))
        XCTAssertEqual(sidebarPillTouch.bounds.height, 42.0, accuracy: 1.0, "Touch container density must render 42pt GlassIconPill header control via ValdiEnvironment")

        var compactProps = rawProps
        compactProps["dark"] = true
        compactProps["touch"] = false
        if var comp = compactProps["composer"] as? [String: Any] {
            comp["value"] = "Inspect @App"
            comp["suggestions"] = [
                "kind": "mention",
                "ariaLabel": "Workspace references",
                "heading": "Files & Conversations",
                "selectedIndex": 0,
                "items": [
                    ["id": "file:apps/ios/OpenCraft/WorkbenchWebView.swift", "kind": "mention", "prefix": "@", "label": "WorkbenchWebView.swift", "detail": "apps/ios/OpenCraft", "icon": "file"],
                    ["id": "file:packages/design-system-valdi/src/Environment.tsx", "kind": "mention", "prefix": "@", "label": "Environment.tsx", "detail": "packages/design-system-valdi/src", "icon": "sparkle"],
                    ["id": "thread:t-arch", "kind": "mention", "prefix": "@", "label": "Valdi 120fps Architecture", "detail": "Recent thread", "icon": "chat"]
                ]
            ]
            compactProps["composer"] = comp
        }
        chatView.updateSession(sid, rawProps: compactProps, stageRect: window.bounds, hasStageRect: true)
        try await Task.sleep(nanoseconds: 280_000_000)

        let sidebarPillCompact = try XCTUnwrap(findView(withAccessibilityId: "oc-native-chat-sidebar-btn", in: chatView))
        XCTAssertEqual(sidebarPillCompact.bounds.height, 34.0, accuracy: 1.0, "Compact container density (touch: false) must cascade through ValdiEnvironment and shrink GlassIconPill to 34pt")
        let suggestionsCard = try XCTUnwrap(findView(withAccessibilityId: "oc-valdi-composer-suggestions", in: chatView), "Inline @ suggestions card must mount in native UIKit hierarchy")
        XCTAssertGreaterThan(suggestionsCard.bounds.height, 80.0, "Native UIKit @ suggestions card must have non-zero interactive frame")

        if let compactSnapshotPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_NATIVE_CHAT_COMPACT"] {
            let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
            let img = renderer.image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            if let png = img.pngData() {
                try? png.write(to: URL(fileURLWithPath: compactSnapshotPath))
            }
        }

        // Verify interactive 1:1 drawer translation & spring cancel reset
        chatView.setInteractiveDrawerTranslation(84.0)
        XCTAssertGreaterThan(chatView.transform.tx, 60.0, "Interactive drawer edge pan must apply rubber-banded horizontal translation")
        chatView.cancelInteractiveDrawerGesture()

        chatView.dismissSession(sid)
        XCTAssertNil(chatView.activeSessionId)
        try await Task.sleep(nanoseconds: 240_000_000)
        XCTAssertTrue(chatView.isHidden, "ValdiChatView must hide cleanly after animated dismissSession")
    }

    func testValdiIconImageLoaderRasterizesCrispVectorSVGs() throws {
        let samples: [(String, String, CGFloat, String)] = [
            (
                "search",
                #"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M17.5 10.75a6.75 6.75 0 1 1-13.5 0 6.75 6.75 0 0 1 13.5 0ZM15.5 15.5l5 5" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>"#,
                20,
                "#303030"
            ),
            (
                "diffFile",
                #"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M13.5 3.5h-6A2.5 2.5 0 0 0 5 6v12a2.5 2.5 0 0 0 2.5 2.5h9A2.5 2.5 0 0 0 19 18V9l-5.5-5.5Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.5 3.5v4A1.5 1.5 0 0 0 15 9h4" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.5 12.5h5m-2.5-2.5v5m-2.5 2.5h5" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>"#,
                16,
                "rgba(48, 48, 48, 0.695)"
            ),
            (
                "panelRight",
                #"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none"><path transform="translate(20 0) scale(-1 1)" d="M4 4h12v12H4z" fill="black"/></svg>"#,
                20,
                "#ededed"
            )
        ]

        for (name, svg, ptSize, color) in samples {
            let img = try XCTUnwrap(
                ValdiIconImageLoader.rasterizeSVG(svg, pointSize: ptSize, colorString: color, scale: 3.0),
                "Expected non-nil @3x bitmap for \(name)"
            )
            XCTAssertEqual(img.size.width, ptSize, accuracy: 0.01)
            XCTAssertEqual(img.size.height, ptSize, accuracy: 0.01)
            XCTAssertEqual(img.scale, 3.0, accuracy: 0.01)
            let cgImg = try XCTUnwrap(img.cgImage)
            XCTAssertEqual(cgImg.width, Int(ptSize * 3))
            XCTAssertEqual(cgImg.height, Int(ptSize * 3))
            let data = try XCTUnwrap(cgImg.dataProvider?.data)
            let ptr = CFDataGetBytePtr(data)!
            let len = CFDataGetLength(data)
            var opaquePixels = 0
            for idx in stride(from: 3, to: len, by: 4) where ptr[idx] > 16 {
                opaquePixels += 1
            }
            XCTAssertGreaterThan(opaquePixels, 20, "SVG icon \(name) must paint visible non-transparent vector strokes")
        }
    }

    func testAppearanceProtocolSupportsOptionalUiDensity() {
        let rid = "runtime-density-test-1"
        let touchPayload = ##"{"version":1,"runtimeId":"runtime-density-test-1","type":"appearance","resolvedTheme":"dark","edgeBackgroundColor":"#181818","uiDensity":"touch"}"##
        let compactPayload = ##"{"version":1,"runtimeId":"runtime-density-test-1","type":"appearance","resolvedTheme":"light","edgeBackgroundColor":"#ffffff","uiDensity":"compact"}"##
        let legacyPayload = ##"{"version":1,"runtimeId":"runtime-density-test-1","type":"appearance","resolvedTheme":"dark","edgeBackgroundColor":"#181818"}"##
        let invalidPayload = ##"{"version":1,"runtimeId":"runtime-density-test-1","type":"appearance","resolvedTheme":"dark","edgeBackgroundColor":"#181818","uiDensity":"bogus"}"##

        XCTAssertEqual(
            MobileContainerProtocol.parseRequest(touchPayload, expectedRuntimeId: rid),
            .appearance(MobileAppearance(resolvedTheme: .dark, edgeBackgroundColor: "#181818", uiDensity: .touch))
        )
        XCTAssertEqual(
            MobileContainerProtocol.parseRequest(compactPayload, expectedRuntimeId: rid),
            .appearance(MobileAppearance(resolvedTheme: .light, edgeBackgroundColor: "#ffffff", uiDensity: .compact))
        )
        XCTAssertEqual(
            MobileContainerProtocol.parseRequest(legacyPayload, expectedRuntimeId: rid),
            .appearance(MobileAppearance(resolvedTheme: .dark, edgeBackgroundColor: "#181818", uiDensity: nil))
        )
        XCTAssertNil(MobileContainerProtocol.parseRequest(invalidPayload, expectedRuntimeId: rid))
    }

    @MainActor
    func testValdiOverlaySourceSettingsRendersBrandMarkAndQrAction() async throws {
        guard ValdiOverlayView.isRuntimeLinked() else {
            if ProcessInfo.processInfo.environment["OPENCRAFT_EXPECT_VALDI_LINKED"] == "1" {
                XCTFail("Expected ValdiOverlayView to be linked")
            }
            return
        }
        let hostVC = UIViewController()
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        if scene == nil {
            window.frame = CGRect(x: 0, y: 0, width: 393, height: 852)
        }
        window.rootViewController = hostVC
        window.makeKeyAndVisible()

        let overlay = ValdiOverlayView(frame: window.bounds)
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        hostVC.view.addSubview(overlay)

        var didTriggerQr = false
        overlay.onScanQR = { didTriggerQr = true }
        XCTAssertNotNil(overlay.onScanQR)
        XCTAssertFalse(didTriggerQr)

        let strings = MobileStrings.current()
        overlay.applyState([
            "mode": "source-settings",
            "dark": true,
            "touch": true,
            "sourceKind": "self-hosted",
            "sourceUrl": "https://craft.internal.example",
            "sourceLabel": strings.source,
            "sourceDescription": strings.description,
            "bundledLabel": strings.bundled,
            "selfHostedLabel": strings.selfHosted,
            "urlLabel": strings.url,
            "urlPlaceholder": "https://opencraft.example.com",
            "clearLabel": strings.clearInput,
            "privacyHint": strings.privacy,
            "scanQrLabel": strings.scanQR,
            "applyLabel": strings.apply,
            "cancelLabel": strings.cancel,
        ], interactiveModal: true, floatingControlVisible: false)
        overlay.setNeedsLayout()
        overlay.layoutIfNeeded()
        try await Task.sleep(nanoseconds: 350_000_000)

        if let sourceSnapshotPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_SOURCE_SETTINGS"] {
            let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
            let img = renderer.image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            if let png = img.pngData() {
                try? png.write(to: URL(fileURLWithPath: sourceSnapshotPath))
            }
        }

        overlay.applyState(["mode": "idle", "dark": true, "touch": true], interactiveModal: false, floatingControlVisible: false)
    }

    @MainActor
    func testPureNativeValdiWorkbenchMountsZeroWKWebViewsOnIPadAndIPhone() async throws {
        guard ValdiNativeWorkbenchViewController.isAvailable() else {
            if ProcessInfo.processInfo.environment["OPENCRAFT_EXPECT_VALDI_LINKED"] == "1" {
                XCTFail("Expected ValdiNativeWorkbenchViewController to be available when OpenCraftValdi is linked")
            }
            return
        }

        func containsAnyWKWebView(_ view: UIView) -> Bool {
            if view is WKWebView { return true }
            return view.subviews.contains(where: containsAnyWKWebView)
        }

        func findByAccessibilityId(_ view: UIView, _ id: String) -> UIView? {
            if view.accessibilityIdentifier == id { return view }
            for sub in view.subviews {
                if let hit = findByAccessibilityId(sub, id) { return hit }
            }
            return nil
        }

        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let ipadWindow = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(x: 0, y: 0, width: 1032, height: 1376))
        ipadWindow.frame = CGRect(x: 0, y: 0, width: 1032, height: 1376)

        let nativeVC = ValdiNativeWorkbenchViewController()
        ipadWindow.rootViewController = nativeVC
        ipadWindow.makeKeyAndVisible()
        nativeVC.view.frame = ipadWindow.bounds
        nativeVC.view.setNeedsLayout()
        nativeVC.view.layoutIfNeeded()

        try await Task.sleep(nanoseconds: 450_000_000)

        XCTAssertFalse(
            containsAnyWKWebView(ipadWindow),
            "Bundled pure native OpenCraft workbench must contain zero WKWebView instances"
        )
        let rootView = try XCTUnwrap(
            findByAccessibilityId(nativeVC.view, "oc-pure-native-workbench-root"),
            "Pure Valdi workbench root must mount on iPad"
        )
        XCTAssertGreaterThanOrEqual(rootView.bounds.width, 1000)

        let splitSidebar = try XCTUnwrap(
            findByAccessibilityId(nativeVC.view, "oc-native-split-sidebar"),
            "Wide iPad viewport must mount persistent 288pt Valdi split sidebar"
        )
        XCTAssertEqual(splitSidebar.bounds.width, 288, accuracy: 1.5)

        let basePlane = try XCTUnwrap(
            findByAccessibilityId(nativeVC.view, "oc-native-shell-base-plane"),
            "Split shell must mount a unified full-window base plane behind both sidebar and stage corner spandrels"
        )
        XCTAssertEqual(basePlane.bounds.width, rootView.bounds.width, accuracy: 1.5)

        let resizeHandle = try XCTUnwrap(
            findByAccessibilityId(nativeVC.view, "oc-sidebar-resize-handle"),
            "Wide split layout must mount interactive horizontal sidebar resize handle"
        )
        XCTAssertEqual(resizeHandle.bounds.width, 22, accuracy: 1.5)

        // Verify Composer <textview> hides SCValdiTextViewPlaceholder immediately on IME markedText and plain typing
        do {
            let composerVC = ValdiNativeWorkbenchViewController()
            composerVC.initialRouteHint = "conversation"
            ipadWindow.rootViewController = composerVC
            composerVC.view.frame = ipadWindow.bounds
            composerVC.view.setNeedsLayout()
            composerVC.view.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 400_000_000)

            let composerInputHost = try XCTUnwrap(
                findByAccessibilityId(composerVC.view, "oc-valdi-composer-input"),
                "Conversation route must mount Valdi composer <textview>"
            )
            let textViews = composerInputHost.subviews.compactMap { $0 as? UITextView }
            let editableTV = try XCTUnwrap(textViews.first(where: { $0.isEditable }))
            let placeholderTV = try XCTUnwrap(textViews.first(where: { !$0.isUserInteractionEnabled }))

            XCTAssertFalse(placeholderTV.isHidden, "Placeholder must be visible when composer is empty")

            editableTV.setMarkedText("....", selectedRange: NSRange(location: 4, length: 0))
            XCTAssertTrue(placeholderTV.isHidden, "Placeholder must hide immediately during IME markedText composition")

            editableTV.unmarkText()
            editableTV.insertText("hello")
            try await Task.sleep(nanoseconds: 120_000_000)
            XCTAssertTrue(placeholderTV.isHidden, "Placeholder must stay hidden while typing with lineHeightAbsolute")

            while editableTV.hasText {
                editableTV.deleteBackward()
            }
            try await Task.sleep(nanoseconds: 80_000_000)
            XCTAssertEqual(editableTV.text, "")
            XCTAssertFalse(placeholderTV.isHidden, "Placeholder must reappear once all text is deleted")

            ipadWindow.rootViewController = nativeVC
        }

        if let chatSnapPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_PURE_NATIVE_CHAT"] {
            let chatVC = ValdiNativeWorkbenchViewController()
            chatVC.initialRouteHint = "conversation"
            ipadWindow.rootViewController = chatVC
            chatVC.view.frame = ipadWindow.bounds
            chatVC.view.setNeedsLayout()
            chatVC.view.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 450_000_000)
            XCTAssertFalse(containsAnyWKWebView(ipadWindow))
            XCTAssertNotNil(findByAccessibilityId(chatVC.view, "oc-mobile-native-chat-root"))
            let renderer = UIGraphicsImageRenderer(bounds: ipadWindow.bounds)
            let img = renderer.image { _ in
                ipadWindow.drawHierarchy(in: ipadWindow.bounds, afterScreenUpdates: true)
            }
            if let png = img.pngData() {
                try? png.write(to: URL(fileURLWithPath: chatSnapPath))
            }
        }

        if let appearanceSnapPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_PURE_NATIVE_APPEARANCE"] {
            let settingsVC = ValdiNativeWorkbenchViewController()
            settingsVC.initialRouteHint = "settings:appearance"
            ipadWindow.rootViewController = settingsVC
            settingsVC.view.frame = ipadWindow.bounds
            settingsVC.view.setNeedsLayout()
            settingsVC.view.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 450_000_000)
            XCTAssertFalse(containsAnyWKWebView(ipadWindow))
            let renderer = UIGraphicsImageRenderer(bounds: ipadWindow.bounds)
            let img = renderer.image { _ in
                ipadWindow.drawHierarchy(in: ipadWindow.bounds, afterScreenUpdates: true)
            }
            if let png = img.pngData() {
                try? png.write(to: URL(fileURLWithPath: appearanceSnapPath))
            }
            ipadWindow.rootViewController = nativeVC
        }

        // Verify SelectMenu ("oc-appearance-language") expands in-flow on UIKit with tappable option rows inside parent bounds
        do {
            let appearanceVC = ValdiNativeWorkbenchViewController()
            appearanceVC.initialRouteHint = "settings:appearance"
            ipadWindow.rootViewController = appearanceVC
            appearanceVC.view.frame = ipadWindow.bounds
            appearanceVC.view.setNeedsLayout()
            appearanceVC.view.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 400_000_000)

            let langTrigger = try XCTUnwrap(
                findByAccessibilityId(appearanceVC.view, "oc-appearance-language"),
                "Appearance settings must mount SelectMenu trigger oc-appearance-language"
            )
            XCTAssertNil(findByAccessibilityId(appearanceVC.view, "oc-appearance-language-option-en-US"))

            // Verify real UIKit UIWindow.hitTest reaches langTrigger (not swallowed by any overlay)
            let triggerCenterInWindow = langTrigger.convert(
                CGPoint(x: langTrigger.bounds.midX, y: langTrigger.bounds.midY),
                to: ipadWindow
            )
            let hitBeforeOpen = try XCTUnwrap(ipadWindow.hitTest(triggerCenterInWindow, with: nil))
            XCTAssertTrue(
                hitBeforeOpen === langTrigger || hitBeforeOpen.isDescendant(of: langTrigger),
                "UIWindow.hitTest must reach SelectMenu trigger oc-appearance-language"
            )

            // Trigger SCValdiTapGestureRecognizer on langTrigger
            XCTAssertTrue(ValdiNativeWorkbenchViewController.simulateValdiTap(on: langTrigger))
            try await Task.sleep(nanoseconds: 350_000_000)
            appearanceVC.view.layoutIfNeeded()

            let enOption = try XCTUnwrap(
                findByAccessibilityId(appearanceVC.view, "oc-appearance-language-option-en-US"),
                "Tapping SelectMenu trigger on iPad UIKit must expand interactive option menu"
            )
            XCTAssertGreaterThan(enOption.bounds.height, 30, "Language menu option must lay out with touch-friendly height")

            // Verify real UIKit UIWindow.hitTest reaches the expanded option (inside parent bounds, not occluded by sibling rows)
            let optionCenterInWindow = enOption.convert(
                CGPoint(x: enOption.bounds.midX, y: enOption.bounds.midY),
                to: ipadWindow
            )
            let hitWhenOpen = try XCTUnwrap(ipadWindow.hitTest(optionCenterInWindow, with: nil))
            XCTAssertTrue(
                hitWhenOpen === enOption || hitWhenOpen.isDescendant(of: enOption),
                "UIWindow.hitTest must reach expanded SelectMenu option oc-appearance-language-option-en-US"
            )

            if let menuSnapPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_LANGUAGE_MENU_OPEN"] {
                let renderer = UIGraphicsImageRenderer(bounds: ipadWindow.bounds)
                let img = renderer.image { _ in
                    ipadWindow.drawHierarchy(in: ipadWindow.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: menuSnapPath))
                }
            }
        }

        // Verify Settings -> Chat renders bidirectional Web <-> Valdi Composer & Timeline engine switches + pure-native shell toggle
        do {
            let parsedSwitch = MobileContainerProtocol.parseRequest(
                #"{"version":1,"runtimeId":"rt-1","type":"switch-bundled-shell","mode":"pure-native"}"#,
                expectedRuntimeId: "rt-1"
            )
            XCTAssertEqual(parsedSwitch, .switchBundledShell(mode: "pure-native"))
            XCTAssertNil(
                MobileContainerProtocol.parseRequest(
                    #"{"version":1,"runtimeId":"rt-1","type":"switch-bundled-shell","mode":"invalid"}"#,
                    expectedRuntimeId: "rt-1"
                )
            )

            let chatSettingsVC = ValdiNativeWorkbenchViewController()
            chatSettingsVC.initialRouteHint = "settings:chat"
            var switchedSelection: (String, String)?
            chatSettingsVC.onSwitchToWebWorkbench = { comp, tl, _ in
                switchedSelection = (comp, tl)
            }
            ipadWindow.rootViewController = chatSettingsVC
            chatSettingsVC.view.frame = ipadWindow.bounds
            chatSettingsVC.view.setNeedsLayout()
            chatSettingsVC.view.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 400_000_000)

            let composerSeg = try XCTUnwrap(
                findByAccessibilityId(chatSettingsVC.view, "oc-chat-composer-engine"),
                "Pure native Chat Settings must expose Composer Engine Web/Valdi switcher"
            )
            let timelineSeg = try XCTUnwrap(
                findByAccessibilityId(chatSettingsVC.view, "oc-chat-timeline-engine"),
                "Pure native Chat Settings must expose Message Timeline Engine Web/Valdi switcher"
            )
            let pureShellToggle = try XCTUnwrap(
                findByAccessibilityId(chatSettingsVC.view, "oc-chat-pure-native-shell-toggle"),
                "Pure native Chat Settings must expose 120fps pure-native shell toggle"
            )
            XCTAssertGreaterThan(composerSeg.bounds.height, 28)
            XCTAssertGreaterThan(timelineSeg.bounds.height, 28)
            XCTAssertGreaterThan(pureShellToggle.bounds.height, 24)
            XCTAssertNil(switchedSelection)

            if let chatSettingsSnapPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_PURE_NATIVE_CHAT_SETTINGS"] {
                let renderer = UIGraphicsImageRenderer(bounds: ipadWindow.bounds)
                let img = renderer.image { _ in
                    ipadWindow.drawHierarchy(in: ipadWindow.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: chatSettingsSnapPath))
                }
            }

            ipadWindow.rootViewController = nativeVC
        }

        // Verify shell top-left Liquid Glass sidebar toggle ("oc-shell-sidebar-toggle"), iPadOS 26 window-controls safe area, & See/Mist atmospheric gradient themes
        do {
            let seeAppearanceVC = ValdiNativeWorkbenchViewController()
            seeAppearanceVC.initialRouteHint = "settings:appearance@see"
            seeAppearanceVC.testSafeHeaderLeftOverride = 72.0
            seeAppearanceVC.testSafeHeaderTopOverride = 50.0
            ipadWindow.rootViewController = seeAppearanceVC
            seeAppearanceVC.view.frame = ipadWindow.bounds
            seeAppearanceVC.view.setNeedsLayout()
            seeAppearanceVC.view.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 450_000_000)

            let shellSidebarToggle = try XCTUnwrap(
                findByAccessibilityId(seeAppearanceVC.view, "oc-shell-sidebar-toggle"),
                "Expanded split sidebar must mount top-left circular Liquid Glass toggle pill"
            )
            XCTAssertEqual(shellSidebarToggle.bounds.height, 42.0, accuracy: 1.5)
            let toggleFrameInWindow = shellSidebarToggle.convert(shellSidebarToggle.bounds, to: ipadWindow)
            XCTAssertGreaterThanOrEqual(
                toggleFrameInWindow.minX,
                74.0,
                "Expanded split sidebar toggle must shift right past iPadOS 26 top-left traffic-light window controls"
            )
            let stageShadowHost = try XCTUnwrap(
                findByAccessibilityId(seeAppearanceVC.view, "oc-native-stage-shadow-host"),
                "Expanded split layout must mount unclipped CALayer shadow caster for main stage seam"
            )
            XCTAssertFalse(stageShadowHost.clipsToBounds, "Stage shadow caster must never set clipsToBounds=true")
            XCTAssertNil(stageShadowHost.layer.mask, "Stage shadow caster must use uniform cornerRadius without CAShapeLayer mask")
            XCTAssertGreaterThan(stageShadowHost.layer.shadowOpacity, 0.05, "Stage shadow caster must apply non-zero CALayer shadowOpacity")
            XCTAssertGreaterThanOrEqual(stageShadowHost.layer.shadowRadius, 12.0, "Stage shadow caster must apply diffuse CALayer shadowRadius")
            XCTAssertNotNil(
                findByAccessibilityId(seeAppearanceVC.view, "oc-theme-card-see"),
                "Appearance palette must include See atmospheric gradient theme"
            )
            XCTAssertNotNil(
                findByAccessibilityId(seeAppearanceVC.view, "oc-theme-card-mist"),
                "Appearance palette must include Mist theme"
            )

            if let seeSnapPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_THEME_SEE_APPEARANCE"] {
                let renderer = UIGraphicsImageRenderer(bounds: ipadWindow.bounds)
                let img = renderer.image { _ in
                    ipadWindow.drawHierarchy(in: ipadWindow.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: seeSnapPath))
                }
            }

            // Tapping oc-shell-sidebar-toggle collapses the split sidebar and reveals oc-subpage-sidebar-btn,
            // which must now inherit the 72pt iPadOS 26 window-controls leading clearance!
            XCTAssertTrue(ValdiNativeWorkbenchViewController.simulateValdiTap(on: shellSidebarToggle))
            try await Task.sleep(nanoseconds: 350_000_000)
            seeAppearanceVC.view.layoutIfNeeded()
            XCTAssertNil(findByAccessibilityId(seeAppearanceVC.view, "oc-native-split-sidebar"))
            let collapsedSidebarBtn = try XCTUnwrap(findByAccessibilityId(seeAppearanceVC.view, "oc-subpage-sidebar-btn"))
            let collapsedBtnFrameInWindow = collapsedSidebarBtn.convert(collapsedSidebarBtn.bounds, to: ipadWindow)
            XCTAssertGreaterThanOrEqual(
                collapsedBtnFrameInWindow.minX,
                74.0,
                "Collapsed-sidebar stage toggle must inherit iPadOS 26 top-left traffic-light clearance"
            )

            if let seeChatSnapPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_THEME_SEE_CHAT"] {
                let seeChatVC = ValdiNativeWorkbenchViewController()
                seeChatVC.initialRouteHint = "conversation@see"
                ipadWindow.rootViewController = seeChatVC
                seeChatVC.view.frame = ipadWindow.bounds
                seeChatVC.view.setNeedsLayout()
                seeChatVC.view.layoutIfNeeded()
                try await Task.sleep(nanoseconds: 450_000_000)
                let renderer = UIGraphicsImageRenderer(bounds: ipadWindow.bounds)
                let img = renderer.image { _ in
                    ipadWindow.drawHierarchy(in: ipadWindow.bounds, afterScreenUpdates: true)
                }
                if let png = img.pngData() {
                    try? png.write(to: URL(fileURLWithPath: seeChatSnapPath))
                }
            }

            ipadWindow.rootViewController = nativeVC
        }

        // Resize to compact iPhone width and verify split sidebar collapses cleanly
        ipadWindow.frame = CGRect(x: 0, y: 0, width: 393, height: 852)
        nativeVC.view.frame = ipadWindow.bounds
        nativeVC.view.setNeedsLayout()
        nativeVC.view.layoutIfNeeded()
        try await Task.sleep(nanoseconds: 300_000_000)

        XCTAssertFalse(containsAnyWKWebView(ipadWindow))
        XCTAssertNil(
            findByAccessibilityId(nativeVC.view, "oc-native-split-sidebar"),
            "Compact iPhone viewport must hide persistent split sidebar in favor of drawer"
        )

        ipadWindow.rootViewController = nil
    }

    @MainActor
    func testNativeValdiOverlayClassifiesQRAndMountsPureUIViewBanner() async throws {
        guard ValdiOverlayView.isRuntimeLinked() else {
            if ProcessInfo.processInfo.environment["OPENCRAFT_EXPECT_VALDI_LINKED"] == "1" {
                XCTFail("Expected ValdiOverlayView runtime to be linked")
            }
            return
        }

        let hostVC = UIViewController()
        hostVC.view.backgroundColor = UIColor(red: 0.96, green: 0.96, blue: 0.97, alpha: 1.0)
        let overlay = ValdiOverlayView(frame: CGRect(x: 0, y: 0, width: 1194, height: 834))
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        hostVC.view.addSubview(overlay)

        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(x: 0, y: 0, width: 1194, height: 834))
        if scene == nil {
            window.frame = CGRect(x: 0, y: 0, width: 1194, height: 834)
        }
        window.rootViewController = hostVC
        window.makeKeyAndVisible()

        let connectExpectation = expectation(description: "Valdi JSCore MobilePairingOverlayPresenter classifies #code= QR link without WKWebView")
        var observedKind: String?
        var observedTarget: String?
        overlay.onConnectInboundLink = { kind, targetUrl in
            if observedKind == nil {
                observedKind = kind
                observedTarget = targetUrl
                connectExpectation.fulfill()
            }
        }

        let qrLink = "https://my.opencraft.app/pair?m=550e8400-e29b-41d4-a716-446655440000&approval=1#code=AbCdEfGhIjKlMnOpQrStUvWxYz012345"
        overlay.presentInboundLink(
            qrLink,
            sequence: 1,
            allowDebugLoopback: false,
            connectingLabel: "正在连接远程工作站…",
            invalidLabel: "未识别到有效链接",
            dismissLabel: "取消",
            dark: false
        )

        await fulfillment(of: [connectExpectation], timeout: 10.0)
        XCTAssertEqual(observedKind, "cloud-relay-pair")
        XCTAssertEqual(observedTarget, qrLink)
        XCTAssertNotNil(overlay.mountedValdiView, "Expected SCValdiRootView mounted inside ValdiOverlayView")

        overlay.applyPairingBannerSync(
            [
                "pairingSyncSequence": 1,
                "pairingBannerVisible": true,
                "pairingBannerTone": "warning",
                "pairingBannerTitle": "请在电脑上确认配对码: 842910",
                "pairingBannerMessage": "在桌面端打开「设置 → 远程访问」并确认此 6 位验证码。",
                "pairingBannerActionLabel": "取消配对",
                "pairingBannerDismissible": false,
                "pairingDismissLabel": "取消",
            ],
            bannerVisible: true,
            dark: false
        )
        try await Task.sleep(nanoseconds: 450_000_000)

        func containsWebView(_ view: UIView) -> Bool {
            if view is WKWebView { return true }
            for sub in view.subviews where containsWebView(sub) { return true }
            return false
        }
        XCTAssertFalse(containsWebView(overlay), "Native Valdi pairing overlay must render pure UIViews with zero WKWebViews")

        if let pairingSnapshotPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_VALDI_PAIRING"] {
            let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
            let img = renderer.image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            if let png = img.pngData() {
                try? png.write(to: URL(fileURLWithPath: pairingSnapshotPath))
            }
        }
    }
}

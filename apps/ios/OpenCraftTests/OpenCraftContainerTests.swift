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
        let validPresent = ##"{"version":1,"runtimeId":"current-document","type":"model-picker-present","sessionId":"7","viewModel":{"dark":false,"touch":true,"layer":"models","reasoningLabel":"Reasoning","effortOptions":[],"currentModelLabel":"DeepSeek V4","changeModelAriaLabel":"Change model","machineTabs":[],"agentSectionLabel":"Agent","agentTabs":[{"id":"dsh","label":"DSH","icon":"sparkle","currentConversation":true}],"selectedAgentId":"dsh","searchLabel":"Search models","query":"","modelsHeading":"Model","families":[{"id":"deepseek-v4","label":"DeepSeek V4","selected":true}]}}"##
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
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        if scene == nil {
            window.frame = CGRect(x: 0, y: 0, width: 393, height: 852)
        }
        window.rootViewController = hostVC
        window.makeKeyAndVisible()
        hostVC.present(sheetVC, animated: false)
        try await Task.sleep(nanoseconds: 450_000_000)

        func containsWebView(_ view: UIView) -> Bool {
            if view is WKWebView { return true }
            for sub in view.subviews where containsWebView(sub) { return true }
            return false
        }
        XCTAssertFalse(containsWebView(sheetVC.view), "Native Valdi model picker sheet must inflate pure UIViews with zero WKWebViews")
        XCTAssertGreaterThan(sheetVC.view.subviews.count, 0, "Expected SCValdiRootView subview inside sheet")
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
        sheetVC.dismiss(animated: false)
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

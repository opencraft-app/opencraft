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
        XCTAssertNil(MobileContainerProtocol.parseInboundLink("opencraft://pair?url=http%3A%2F%2Fserver.example.org", allowDebugLoopback: false))
        XCTAssertNil(MobileContainerProtocol.parseInboundLink("opencraft://pair?url=https%3A%2F%2Fuser%3Apass%40server.example.org", allowDebugLoopback: false))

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
    }

    @MainActor
    func testBundledWebWorkbenchBootsInIPadWKWebView() async throws {
        let readyExpectation = expectation(description: "Bundled Web Workbench reports ready over Swift bridge")
        var observedAppearance: MobileAppearance?
        var didFulfill = false

        let hostVC = WorkbenchHostViewController(
            source: .bundled,
            authentication: nil,
            onAppearance: { appearance in
                observedAppearance = appearance
            },
            onStateChange: { ready, _, failed in
                XCTAssertFalse(failed, "Bundled Web Workbench must not fail startup")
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
        XCTAssertNotNil(observedAppearance, "Web Workbench should project initial theme appearance to Swift host")

        try await Task.sleep(nanoseconds: 800_000_000)
        if let webView = hostVC.view.subviews.compactMap({ $0 as? WKWebView }).first {
            let qrCapability = try? await webView.evaluateJavaScript("window.opencraftMobile?.capabilities?.qrScanner === true") as? Bool
            XCTAssertEqual(qrCapability, true, "Swift container should advertise QR scanner capability to bundled Web Workbench")
            let valdiCapability = try? await webView.evaluateJavaScript("window.opencraftMobile?.capabilities?.valdi === true") as? Bool
            XCTAssertEqual(valdiCapability, true, "Swift container should advertise Valdi capability to bundled Web Workbench")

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
            let hasValdiSidebar = (try? await webView.evaluateJavaScript("Boolean(document.querySelector('[data-testid=\"valdi-sidebar-threads-surface\"]')?.firstElementChild?.shadowRoot)") as? Bool) ?? false
            XCTAssertEqual(hasValdiSidebar, true, "Expected Valdi SidebarThreadsSurface shadow root to mount on iPad")
            let image = try await webView.takeSnapshot(configuration: nil)
            XCTAssertGreaterThan(image.size.width, 700)
            if let png = image.pngData(),
               let artifactPath = ProcessInfo.processInfo.environment["OPENCRAFT_SNAPSHOT_BUNDLED"] {
                try? png.write(to: URL(fileURLWithPath: artifactPath))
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
            for _ in 0..<60 {
                if let mounted = try? await webView.evaluateJavaScript("Boolean(document.querySelector('.app-shell-root'))") as? Bool,
                   mounted {
                    shellMounted = true
                    break
                }
                try await Task.sleep(nanoseconds: 500_000_000)
            }
            XCTAssertTrue(shellMounted, "Live 127.0.0.1:5187 server should mount .app-shell-root inside iPad WKWebView")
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
}

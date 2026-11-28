import AVFAudio
import Foundation
import SwiftUI
import UIKit
import WebKit

private final class WeakBridgeHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(target: WKScriptMessageHandler) {
        self.target = target
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

private final class WeakResourceReplyHandler: NSObject, WKScriptMessageHandlerWithReply {
    weak var target: WKScriptMessageHandlerWithReply?
    init(target: WKScriptMessageHandlerWithReply) {
        self.target = target
    }
    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard let target else {
            replyHandler(nil, "Container disposed")
            return
        }
        target.userContentController(userContentController, didReceive: message, replyHandler: replyHandler)
    }
}

struct PackagedBundleManifest: Sendable {
    let html: String
    let resourceDirectory: URL
    let allowedResourceIds: Set<String>

    static func load(from bundle: Bundle = .main) throws -> PackagedBundleManifest {
        guard let webBundleURL = bundle.url(forResource: "WebBundle", withExtension: nil) else {
            throw ContentSourceError.invalid
        }
        let htmlURL = webBundleURL.appendingPathComponent("mobile-workbench.html")
        let manifestURL = webBundleURL.appendingPathComponent("mobile-resources.json")
        let resourcesDir = webBundleURL.appendingPathComponent("mobile-resources", isDirectory: true)

        let html = try String(contentsOf: htmlURL, encoding: .utf8)
        let manifestData = try Data(contentsOf: manifestURL)
        guard let json = try JSONSerialization.jsonObject(with: manifestData) as? [String: Any],
              let modules = json["modules"] as? [String: [String: Any]]
        else {
            throw ContentSourceError.invalid
        }
        var allowed = Set<String>()
        allowed.reserveCapacity(modules.count)
        for (_, descriptor) in modules {
            if let id = descriptor["resourceId"] as? String, MobileContainerProtocol.isValidResourceId(id) {
                allowed.insert(id)
            }
        }
        return PackagedBundleManifest(html: html, resourceDirectory: resourcesDir, allowedResourceIds: allowed)
    }
}

@MainActor
final class WorkbenchHostViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    private static let bridgeHandlerName = "opencraftBridge"
    private static let resourceHandlerName = "opencraftResource"
    private static let maxProcessRecoveriesPerMinute = 2

    private let source: MobileContentSource
    private let authentication: SelfHostedAuthentication?
    private let onAppearance: (MobileAppearance) -> Void
    private let onStateChange: (_ ready: Bool, _ opening: Bool, _ failed: Bool) -> Void
    private let onSourceSettings: () -> Void
    private let onScanQR: () -> Void

    private let valdiOverlay = ValdiOverlayView(frame: .zero)
    private var webView: WKWebView?
    private var runtimeId: String = ""
    private var isActiveRuntime = false
    private var isReady = false
    private var isDarkAppearance = false
    private var packagedManifest: PackagedBundleManifest?
    private var startupTimer: Timer?
    private var processRecoveryTimestamps: [Date] = []
    private var notificationTokens: [NSObjectProtocol] = []
    private var pendingPairingURL: String?
    private var activeValdiConfirmId: String?
    private var activeValdiSheetId: String?
    private var downloadDestinations: [ObjectIdentifier: URL] = [:]

    var backgroundColor: UIColor = .systemBackground {
        didSet {
            view.backgroundColor = backgroundColor
            webView?.scrollView.backgroundColor = backgroundColor
        }
    }

    init(
        source: MobileContentSource,
        authentication: SelfHostedAuthentication?,
        onAppearance: @escaping (MobileAppearance) -> Void,
        onStateChange: @escaping (_ ready: Bool, _ opening: Bool, _ failed: Bool) -> Void,
        onSourceSettings: @escaping () -> Void,
        onScanQR: @escaping () -> Void = {}
    ) {
        self.source = source
        self.authentication = authentication
        self.onAppearance = onAppearance
        self.onStateChange = onStateChange
        self.onSourceSettings = onSourceSettings
        self.onScanQR = onScanQR
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = backgroundColor
        setupValdiOverlay()
        observeAppLifecycle()
        startFreshRuntime()
    }

    private func setupValdiOverlay() {
        valdiOverlay.frame = view.bounds
        valdiOverlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        valdiOverlay.onOpenSourceSettings = { [weak self] in
            self?.onSourceSettings()
        }
        valdiOverlay.onCloseOverlay = { [weak self] in
            guard let self else { return }
            if let requestId = self.activeValdiConfirmId {
                self.activeValdiConfirmId = nil
                self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance], interactiveModal: false, floatingControlVisible: false)
                self.publishEvent(.confirmDialogResult(requestId: requestId, confirmed: false))
            } else if let requestId = self.activeValdiSheetId {
                self.activeValdiSheetId = nil
                self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance], interactiveModal: false, floatingControlVisible: false)
                self.publishEvent(.actionSheetResult(requestId: requestId, actionId: nil))
            }
        }
        valdiOverlay.onConfirmResult = { [weak self] confirmed in
            guard let self, let requestId = self.activeValdiConfirmId else { return }
            self.activeValdiConfirmId = nil
            self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance], interactiveModal: false, floatingControlVisible: false)
            self.publishEvent(.confirmDialogResult(requestId: requestId, confirmed: confirmed))
        }
        valdiOverlay.onActionSheetResult = { [weak self] actionId in
            guard let self, let requestId = self.activeValdiSheetId else { return }
            self.activeValdiSheetId = nil
            self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance], interactiveModal: false, floatingControlVisible: false)
            self.publishEvent(.actionSheetResult(requestId: requestId, actionId: actionId))
        }
        valdiOverlay.onWelcomeConnect = { [weak self] in
            self?.publishEvent(.navigateSettings(section: "mobile-connection"))
        }
        valdiOverlay.onWelcomeExplore = { [weak self] in
            self?.publishEvent(.navigateSettings(section: "appearance"))
        }
        valdiOverlay.onWelcomeStyleLab = { [weak self] in
            self?.publishEvent(.navigateSettings(section: "valdi-ui-kit"))
        }
        valdiOverlay.onWelcomeThemePref = { [weak self] pref in
            guard ["light", "dark", "system"].contains(pref) else { return }
            self?.publishEvent(.themePreference(preference: pref))
        }
        view.addSubview(valdiOverlay)
    }

    deinit {
        startupTimer?.invalidate()
        for token in notificationTokens {
            NotificationCenter.default.removeObserver(token)
        }
    }

    func retry() {
        processRecoveryTimestamps.removeAll()
        startFreshRuntime()
    }

    func deliverPairingURL(_ url: String) {
        guard case .bundled = source else { return }
        if isActiveRuntime && isReady {
            publishEvent(.pair(url: url))
        } else {
            pendingPairingURL = url
        }
    }

    private func observeAppLifecycle() {
        let center = NotificationCenter.default
        notificationTokens.append(
            center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.publishVisibility(active: true)
                }
            }
        )
        notificationTokens.append(
            center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.publishVisibility(active: false)
                }
            }
        )
    }

    private func teardownWebView() {
        startupTimer?.invalidate()
        startupTimer = nil
        isActiveRuntime = false
        isReady = false
        if let existing = webView {
            existing.configuration.userContentController.removeScriptMessageHandler(forName: Self.bridgeHandlerName)
            existing.configuration.userContentController.removeScriptMessageHandler(forName: Self.resourceHandlerName)
            existing.navigationDelegate = nil
            existing.uiDelegate = nil
            existing.stopLoading()
            existing.removeFromSuperview()
            webView = nil
        }
    }

    private func startFreshRuntime() {
        teardownWebView()
        let nextRuntimeId = UUID().uuidString.lowercased()
        runtimeId = nextRuntimeId
        isActiveRuntime = true
        isReady = false
        onStateChange(false, true, false)

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.defaultWebpagePreferences.allowsContentJavaScript = true

        switch source {
        case .bundled:
            let manifest: PackagedBundleManifest
            do {
                if let cached = packagedManifest {
                    manifest = cached
                } else {
                    let loaded = try PackagedBundleManifest.load()
                    packagedManifest = loaded
                    manifest = loaded
                }
            } catch {
                failCurrentRuntime()
                return
            }

            config.websiteDataStore = .default()
            let controller = WKUserContentController()
            controller.add(WeakBridgeHandler(target: self), name: Self.bridgeHandlerName)
            controller.addScriptMessageHandler(WeakResourceReplyHandler(target: self), contentWorld: .page, name: Self.resourceHandlerName)

            let hasValdiNativeOverlay = ValdiOverlayView.isRuntimeLinked()
            let valdiNativeOverlayLiteral = hasValdiNativeOverlay ? "true" : "false"
            let bridgeBootstrap = """
            (() => {
              const capabilities = Object.freeze({ valdi: true, valdiNativeOverlay: \(valdiNativeOverlayLiteral), qrScanner: true });
              const identity = Object.freeze({ version: \(MobileContainerConstants.version), runtimeId: "\(nextRuntimeId)", capabilities });
              const bridge = Object.freeze({
                postMessage(raw) {
                  window.webkit.messageHandlers.\(Self.bridgeHandlerName).postMessage(String(raw));
                }
              });
              Object.defineProperty(window, "opencraftMobile", { value: identity, configurable: false, enumerable: true, writable: false });
              Object.defineProperty(window, "opencraftMobileHost", { value: bridge, configurable: false, enumerable: false, writable: false });
              Object.defineProperty(window, "ReactNativeWebView", { value: bridge, configurable: false, enumerable: false, writable: false });
              const readResource = (reqRuntimeId, resourceId) => window.webkit.messageHandlers.\(Self.resourceHandlerName).postMessage({ runtimeId: String(reqRuntimeId), resourceId: String(resourceId) });
              Object.defineProperty(window, "__opencraftNativeReadResource", {
                value: readResource,
                configurable: false,
                enumerable: false,
                writable: false
              });
              Object.defineProperty(window, "__opencraftNativeReadAsset", {
                value: (resourceId) => readResource(identity.runtimeId, resourceId),
                configurable: false,
                enumerable: false,
                writable: false
              });
            })();
            """
            controller.addUserScript(WKUserScript(source: bridgeBootstrap, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            config.userContentController = controller

            let wv = makeConfiguredWebView(configuration: config, allowsSwipeHistory: false)
            let identityScript = "window.opencraftMobile={\"version\":\(MobileContainerConstants.version),\"runtimeId\":\"\(nextRuntimeId)\",\"capabilities\":{\"valdi\":true,\"valdiNativeOverlay\":\(valdiNativeOverlayLiteral),\"qrScanner\":true}};"
            let hydratedHTML = manifest.html.replacingOccurrences(of: "/*OPENCRAFT_MOBILE_IDENTITY*/", with: identityScript)
            wv.loadHTMLString(hydratedHTML, baseURL: URL(string: "\(MobileContainerConstants.origin)/"))

            startupTimer = Timer.scheduledTimer(withTimeInterval: 60.0, repeats: false) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.isActiveRuntime, self.runtimeId == nextRuntimeId, !self.isReady else { return }
                    self.failCurrentRuntime()
                }
            }

        case .selfHosted(let url):
            // Remote sites use ephemeral private browsing and never receive bundled identity or bridge.
            config.websiteDataStore = .nonPersistent()
            let wv = makeConfiguredWebView(configuration: config, allowsSwipeHistory: true)
            wv.load(URLRequest(url: url))
        }
    }

    private func makeConfiguredWebView(configuration: WKWebViewConfiguration, allowsSwipeHistory: Bool) -> WKWebView {
        let wv = WKWebView(frame: view.bounds, configuration: configuration)
        wv.translatesAutoresizingMaskIntoConstraints = false
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.isOpaque = false
        wv.backgroundColor = .clear
        wv.scrollView.backgroundColor = backgroundColor
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.scrollView.bounces = false
        wv.allowsBackForwardNavigationGestures = allowsSwipeHistory
        #if DEBUG
        if #available(iOS 16.4, *) {
            wv.isInspectable = true
        }
        #endif
        view.insertSubview(wv, belowSubview: valdiOverlay)
        NSLayoutConstraint.activate([
            wv.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            wv.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            wv.topAnchor.constraint(equalTo: view.topAnchor),
            wv.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        webView = wv
        return wv
    }

    private func failCurrentRuntime() {
        guard isActiveRuntime else { return }
        startupTimer?.invalidate()
        startupTimer = nil
        isActiveRuntime = false
        isReady = false
        onStateChange(false, false, true)
    }

    private func publishEvent(_ event: MobileContainerEvent) {
        guard isActiveRuntime, case .bundled = source,
              let json = event.serializedPayload(runtimeId: runtimeId)
        else {
            return
        }
        webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('opencraft-mobile',{detail:\(json)}));true;", completionHandler: nil)
    }

    private func publishVisibility(active: Bool) {
        guard isReady else { return }
        publishEvent(.visibility(active: active))
    }

    private func openExternal(_ url: URL) {
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard isActiveRuntime, case .bundled = source, message.name == Self.bridgeHandlerName,
              let raw = message.body as? String,
              let request = MobileContainerProtocol.parseRequest(raw, expectedRuntimeId: runtimeId)
        else {
            return
        }

        switch request {
        case .ready:
            startupTimer?.invalidate()
            startupTimer = nil
            isReady = true
            onStateChange(true, false, false)
            publishVisibility(active: UIApplication.shared.applicationState == .active)
            if let queuedPairing = pendingPairingURL {
                pendingPairingURL = nil
                publishEvent(.pair(url: queuedPairing))
            }
        case .navigation:
            break
        case .appearance(let appearance):
            isDarkAppearance = (appearance.resolvedTheme == .dark)
            onAppearance(appearance)
        case .haptic(let style):
            valdiOverlay.triggerHapticStyle(style)
        case .surfaceState:
            break
        case .confirmDialog(let requestId, let title, let message, let confirmLabel, let cancelLabel, let destructive):
            presentConfirmDialog(
                requestId: requestId,
                title: title,
                message: message,
                confirmLabel: confirmLabel,
                cancelLabel: cancelLabel,
                destructive: destructive
            )
        case .actionSheet(let requestId, let title, let message, let cancelLabel, let actions):
            presentActionSheet(
                requestId: requestId,
                title: title,
                message: message,
                cancelLabel: cancelLabel,
                actions: actions
            )
        case .sourceSettings:
            onSourceSettings()
        case .scanQR:
            onScanQR()
        case .reload:
            startFreshRuntime()
        case .startupError:
            failCurrentRuntime()
        case .external(let url):
            openExternal(url)
        case .resource(let requestId, let resourceId):
            // Fallback path if __opencraftNativeReadResource was not taken.
            let acceptedRuntime = runtimeId
            guard let manifest = packagedManifest, manifest.allowedResourceIds.contains(resourceId) else {
                sendLegacyResourceReply(acceptedRuntime: acceptedRuntime, requestId: requestId, resourceId: resourceId, text: nil)
                return
            }
            let fileURL = manifest.resourceDirectory.appendingPathComponent("\(resourceId).ocasset")
            Task.detached(priority: .userInitiated) { [weak self] in
                let contents = try? String(contentsOf: fileURL, encoding: .utf8)
                await MainActor.run {
                    self?.sendLegacyResourceReply(acceptedRuntime: acceptedRuntime, requestId: requestId, resourceId: resourceId, text: contents)
                }
            }
        }
    }

    private func sendLegacyResourceReply(acceptedRuntime: String, requestId: String, resourceId: String, text: String?) {
        guard isActiveRuntime, runtimeId == acceptedRuntime else { return }
        var payload: [String: Any] = [
            "runtimeId": acceptedRuntime,
            "requestId": requestId,
            "resourceId": resourceId,
        ]
        if let text {
            payload["text"] = text
        }
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8)
        else {
            return
        }
        webView?.evaluateJavaScript("window.__opencraftPackagedReceive?.(\(json));true;", completionHandler: nil)
    }

    // MARK: - WKScriptMessageHandlerWithReply

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard isActiveRuntime, case .bundled = source, message.name == Self.resourceHandlerName,
              let body = message.body as? [String: Any],
              let reqRuntimeId = body["runtimeId"] as? String,
              reqRuntimeId == runtimeId,
              let resourceId = body["resourceId"] as? String,
              MobileContainerProtocol.isValidResourceId(resourceId),
              let manifest = packagedManifest,
              manifest.allowedResourceIds.contains(resourceId)
        else {
            replyHandler(nil, "Packaged resource unavailable")
            return
        }

        let acceptedRuntime = runtimeId
        let fileURL = manifest.resourceDirectory.appendingPathComponent("\(resourceId).ocasset")
        nonisolated(unsafe) let sendReply = replyHandler
        Task.detached(priority: .userInitiated) { [weak self] in
            let text = try? String(contentsOf: fileURL, encoding: .utf8)
            await MainActor.run {
                guard let self, self.isActiveRuntime, self.runtimeId == acceptedRuntime, let text else {
                    sendReply(nil, "Packaged resource unavailable")
                    return
                }
                sendReply(text, nil)
            }
        }
    }

    // MARK: - Media Capture & File Download Policies

    nonisolated static func mediaCaptureDecision(
        source: MobileContentSource,
        originProtocol: String,
        originHost: String,
        originPort: Int,
        isMainFrame: Bool,
        captureType: WKMediaCaptureType,
        systemRecordGranted: Bool = false
    ) -> WKPermissionDecision {
        guard isMainFrame, captureType == .microphone else {
            return .deny
        }
        let scheme = originProtocol.lowercased()
        let host = originHost.lowercased()

        switch source {
        case .bundled:
            guard scheme == "https", host == "opencraft.invalid", (originPort == 0 || originPort == 443) else {
                return .deny
            }
            return systemRecordGranted ? .grant : .prompt

        case .selfHosted(let siteURL):
            guard let expectedScheme = siteURL.scheme?.lowercased(),
                  let expectedHost = siteURL.host?.lowercased(),
                  scheme == expectedScheme,
                  host == expectedHost
            else {
                return .deny
            }
            let defaultPort = expectedScheme == "https" ? 443 : 80
            let expectedPort = siteURL.port ?? defaultPort
            let actualPort = originPort == 0 ? defaultPort : originPort
            guard actualPort == expectedPort else {
                return .deny
            }
            return systemRecordGranted ? .grant : .prompt
        }
    }

    nonisolated static func sanitizedDownloadFilename(_ suggested: String) -> String {
        let lastComponent = (suggested as NSString).lastPathComponent
        let cleanedScalars = lastComponent.unicodeScalars.filter { scalar in
            scalar.value >= 32 && scalar != "/" && scalar != "\\" && scalar != ":"
        }
        var name = String(String.UnicodeScalarView(cleanedScalars))
            .trimmingCharacters(in: CharacterSet(charactersIn: ". \t\n\r"))
        if name.isEmpty {
            name = "download"
        }
        if name.count > 180 {
            name = String(name.prefix(180))
        }
        return name
    }

    // MARK: - WKNavigationDelegate, WKUIDelegate & WKDownloadDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard isActiveRuntime else {
            decisionHandler(.cancel)
            return
        }
        guard let targetURL = navigationAction.request.url?.absoluteString else {
            decisionHandler(.cancel)
            return
        }
        let isTopFrame = navigationAction.targetFrame?.isMainFrame ?? false

        if navigationAction.shouldPerformDownload {
            switch source {
            case .bundled:
                if targetURL.hasPrefix("blob:") || targetURL.hasPrefix("data:") || targetURL.hasPrefix("\(MobileContainerConstants.origin)/") {
                    decisionHandler(.download)
                    return
                }
            case .selfHosted:
                if targetURL.hasPrefix("blob:") || targetURL.hasPrefix("data:") || isSelfHostedNavigation(source: source, targetURL: targetURL, authentication: nil) {
                    decisionHandler(.download)
                    return
                }
            }
            decisionHandler(.cancel)
            return
        }

        switch source {
        case .bundled:
            if isTopFrame && targetURL.hasPrefix("blob:\(MobileContainerConstants.origin)") {
                decisionHandler(.download)
                return
            }
            let decision = MobileContainerProtocol.navigationDisposition(
                url: targetURL,
                isTopFrame: isTopFrame,
                isInitial: !isReady
            )
            if decision == .external, let ext = MobileContainerProtocol.externalURL(targetURL) {
                openExternal(ext)
            }
            decisionHandler(decision == .allow ? .allow : .cancel)

        case .selfHosted:
            if !isTopFrame && (targetURL == "about:blank" || targetURL == "about:srcdoc" || targetURL.hasPrefix("blob:") || targetURL.hasPrefix("data:")) {
                decisionHandler(.allow)
                return
            }
            if isTopFrame && targetURL.hasPrefix("blob:") {
                decisionHandler(.download)
                return
            }
            if isSelfHostedNavigation(source: source, targetURL: targetURL, authentication: isTopFrame ? authentication : nil) {
                decisionHandler(.allow)
                return
            }
            if isTopFrame, let ext = MobileContainerProtocol.externalURL(targetURL) {
                openExternal(ext)
            }
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if case .selfHosted = source, isActiveRuntime {
            onStateChange(false, false, false)
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        if case .selfHosted(let siteURL) = source,
           navigationResponse.isForMainFrame,
           let http = navigationResponse.response as? HTTPURLResponse,
           http.statusCode >= 400,
           http.url?.absoluteString == siteURL.absoluteString {
            decisionHandler(.cancel)
            failCurrentRuntime()
            return
        }
        if !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let filename = Self.sanitizedDownloadFilename(suggestedFilename)
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("OpenCraftDownloads", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let destination = folder.appendingPathComponent(filename)
            downloadDestinations[ObjectIdentifier(download)] = destination
            completionHandler(destination)
        } catch {
            completionHandler(nil)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let fileURL = downloadDestinations.removeValue(forKey: ObjectIdentifier(download)),
              FileManager.default.fileExists(atPath: fileURL.path)
        else {
            return
        }
        presentShareSheet(for: fileURL)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let fileURL = downloadDestinations.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
        }
    }

    private func presentShareSheet(for fileURL: URL) {
        var presenter: UIViewController = self
        while let next = presenter.presentedViewController, !next.isBeingDismissed {
            presenter = next
        }
        let activityVC = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
        activityVC.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
        }
        if let popover = activityVC.popoverPresentationController {
            popover.sourceView = presenter.view
            popover.sourceRect = CGRect(
                x: presenter.view.bounds.midX,
                y: presenter.view.bounds.midY,
                width: 1,
                height: 1
            )
            popover.permittedArrowDirections = []
        }
        presenter.present(activityVC, animated: true)
    }

    private func presentConfirmDialog(
        requestId: String,
        title: String,
        message: String?,
        confirmLabel: String,
        cancelLabel: String,
        destructive: Bool
    ) {
        valdiOverlay.triggerHapticStyle("light")
        if ValdiOverlayView.isRuntimeLinked() {
            activeValdiConfirmId = requestId
            var state: [String: Any] = [
                "mode": "confirm-dialog",
                "dark": isDarkAppearance,
                "dialogTitle": title,
                "dialogConfirmLabel": confirmLabel,
                "dialogCancelLabel": cancelLabel,
                "dialogDestructive": destructive,
            ]
            if let message { state["dialogMessage"] = message }
            valdiOverlay.applyState(state, interactiveModal: true, floatingControlVisible: false)
            return
        }

        var presenter: UIViewController = self
        while let next = presenter.presentedViewController, !next.isBeingDismissed {
            presenter = next
        }
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: cancelLabel, style: .cancel) { [weak self] _ in
            self?.publishEvent(.confirmDialogResult(requestId: requestId, confirmed: false))
        })
        alert.addAction(UIAlertAction(title: confirmLabel, style: destructive ? .destructive : .default) { [weak self] _ in
            self?.publishEvent(.confirmDialogResult(requestId: requestId, confirmed: true))
        })
        presenter.present(alert, animated: true)
    }

    private func presentActionSheet(
        requestId: String,
        title: String?,
        message: String?,
        cancelLabel: String,
        actions: [MobileActionSheetItem]
    ) {
        valdiOverlay.triggerHapticStyle("light")
        if ValdiOverlayView.isRuntimeLinked() {
            activeValdiSheetId = requestId
            let rawActions: [[String: Any]] = actions.map { item in
                [
                    "id": item.id,
                    "label": item.label,
                    "destructive": item.destructive,
                    "disabled": item.disabled,
                ]
            }
            var state: [String: Any] = [
                "mode": "action-sheet",
                "dark": isDarkAppearance,
                "sheetCancelLabel": cancelLabel,
                "sheetActions": rawActions,
            ]
            if let title { state["sheetTitle"] = title }
            if let message { state["sheetMessage"] = message }
            valdiOverlay.applyState(state, interactiveModal: true, floatingControlVisible: false)
            return
        }

        var presenter: UIViewController = self
        while let next = presenter.presentedViewController, !next.isBeingDismissed {
            presenter = next
        }
        let sheet = UIAlertController(title: title, message: message, preferredStyle: .actionSheet)
        for item in actions where !item.disabled {
            sheet.addAction(UIAlertAction(title: item.label, style: item.destructive ? .destructive : .default) { [weak self] _ in
                self?.publishEvent(.actionSheetResult(requestId: requestId, actionId: item.id))
            })
        }
        sheet.addAction(UIAlertAction(title: cancelLabel, style: .cancel) { [weak self] _ in
            self?.publishEvent(.actionSheetResult(requestId: requestId, actionId: nil))
        })
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = presenter.view
            popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        presenter.present(sheet, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        let granted = AVAudioApplication.shared.recordPermission == .granted
        let decision = Self.mediaCaptureDecision(
            source: source,
            originProtocol: origin.protocol,
            originHost: origin.host,
            originPort: origin.port,
            isMainFrame: frame.isMainFrame,
            captureType: type,
            systemRecordGranted: granted
        )
        decisionHandler(decision)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
            return
        }
        failCurrentRuntime()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
            return
        }
        failCurrentRuntime()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard isActiveRuntime else { return }
        if case .bundled = source {
            let now = Date()
            processRecoveryTimestamps = processRecoveryTimestamps.filter { now.timeIntervalSince($0) < 60.0 }
            if processRecoveryTimestamps.count < Self.maxProcessRecoveriesPerMinute {
                processRecoveryTimestamps.append(now)
                startFreshRuntime()
                return
            }
        }
        failCurrentRuntime()
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let raw = navigationAction.request.url?.absoluteString,
           let ext = MobileContainerProtocol.externalURL(raw) {
            openExternal(ext)
        }
        return nil
    }
}

struct WorkbenchPairingDelivery: Equatable {
    let sequence: Int
    let url: String
}

struct WorkbenchWebViewContainer: UIViewControllerRepresentable {
    let source: MobileContentSource
    let reloadTrigger: Int
    let pairingDelivery: WorkbenchPairingDelivery?
    let backgroundColor: UIColor
    let onAppearance: (MobileAppearance) -> Void
    let onStateChange: (_ ready: Bool, _ opening: Bool, _ failed: Bool) -> Void
    let onSourceSettings: () -> Void
    let onScanQR: () -> Void

    final class Coordinator {
        var lastReloadTrigger: Int
        var lastPairingSequence: Int
        init(reloadTrigger: Int, pairingSequence: Int) {
            self.lastReloadTrigger = reloadTrigger
            self.lastPairingSequence = pairingSequence
        }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(reloadTrigger: reloadTrigger, pairingSequence: pairingDelivery?.sequence ?? 0)
    }

    func makeUIViewController(context: Context) -> WorkbenchHostViewController {
        let vc = WorkbenchHostViewController(
            source: source,
            authentication: SelfHostedAuthentication.fromBundle(),
            onAppearance: onAppearance,
            onStateChange: onStateChange,
            onSourceSettings: onSourceSettings,
            onScanQR: onScanQR
        )
        vc.backgroundColor = backgroundColor
        if let pairingDelivery {
            vc.deliverPairingURL(pairingDelivery.url)
        }
        return vc
    }

    func updateUIViewController(_ uiViewController: WorkbenchHostViewController, context: Context) {
        uiViewController.backgroundColor = backgroundColor
        if context.coordinator.lastReloadTrigger != reloadTrigger {
            context.coordinator.lastReloadTrigger = reloadTrigger
            uiViewController.retry()
        }
        if let pairingDelivery, context.coordinator.lastPairingSequence != pairingDelivery.sequence {
            context.coordinator.lastPairingSequence = pairingDelivery.sequence
            uiViewController.deliverPairingURL(pairingDelivery.url)
        }
    }
}

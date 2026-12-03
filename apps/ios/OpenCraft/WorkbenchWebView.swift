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
final class WorkbenchHostViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, UIGestureRecognizerDelegate {
    private static let bridgeHandlerName = "opencraftBridge"
    private static let resourceHandlerName = "opencraftResource"
    private static let valdiShellHandlerName = "opencraftValdiShell"
    private static let standaloneStateDefaultsKey = "opencraft.valdiShellState.v1"
    private static let maxProcessRecoveriesPerMinute = 2
    private static let freshTouchAnchorWindowSeconds: TimeInterval = 1.5

    private let source: MobileContentSource
    private let authentication: SelfHostedAuthentication?
    private let strings = MobileStrings.current()
    private let onAppearance: (MobileAppearance) -> Void
    private let onStateChange: (_ ready: Bool, _ opening: Bool, _ failed: Bool) -> Void
    private let onSourceSettings: () -> Void
    private let onScanQR: () -> Void
    private let onCommitSource: ((MobileContentSource) -> Result<Void, ContentSourceError>)?
    var initialWebEngineQuery: String?
    var onSwitchBundledShell: ((String) -> Void)?

    private let valdiChatView = ValdiChatView(frame: .zero)
    private let valdiOverlay = ValdiOverlayView(frame: .zero)
    let nativeShellView = ValdiNativeShellView(frame: .zero)
    private var webView: WKWebView?
    private var webViewLeadingConstraint: NSLayoutConstraint?
    private var runtimeId: String = ""
    private var isActiveRuntime = false
    private var isReady = false
    private(set) var canNavigateBack = false
    private var isDarkAppearance = false
    private var isTouchDensity = true
    private var packagedManifest: PackagedBundleManifest?
    private var startupTimer: Timer?
    private var processRecoveryTimestamps: [Date] = []
    private var notificationTokens: [NSObjectProtocol] = []
    private var notificationClickToken: UUID?
    private(set) var activeBackgroundTaskId: UIBackgroundTaskIdentifier = .invalid
    private var pendingPairingEvent: MobileContainerEvent?
    private var valdiInboundSequence: Int = 0
    private var valdiPairingSyncSequence: Int = 0
    private var activePairingActionKind: String = "dismiss"
    private var activeValdiConfirmId: String?
    private var pendingConfirmRemoveHostId: String?
    private var lastStandalonePersisted: [String: Any] = [:]
    private var webRuntimeReady = false
    private var activeValdiSheetId: String?
    private var activeValdiSourceSettings = false
    private weak var activeModelPickerSheet: ValdiModelPickerSheetController?
    private var downloadDestinations: [ObjectIdentifier: URL] = [:]
    private var lastTouchPoint: CGPoint?
    private var lastTouchTimestamp: TimeInterval = 0

    private lazy var passiveAnchorTapRecognizer: UITapGestureRecognizer = {
        let recognizer = UITapGestureRecognizer(target: self, action: #selector(handlePassiveAnchorTap(_:)))
        recognizer.cancelsTouchesInView = false
        recognizer.delaysTouchesBegan = false
        recognizer.delaysTouchesEnded = false
        recognizer.delegate = self
        return recognizer
    }()

    private lazy var leftEdgeBackGesture: UIScreenEdgePanGestureRecognizer = {
        let recognizer = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(handleLeftEdgeBackPan(_:)))
        recognizer.edges = .left
        recognizer.cancelsTouchesInView = false
        recognizer.delegate = self
        return recognizer
    }()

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
        onScanQR: @escaping () -> Void = {},
        onCommitSource: ((MobileContentSource) -> Result<Void, ContentSourceError>)? = nil
    ) {
        self.source = source
        self.authentication = authentication
        self.onAppearance = onAppearance
        self.onStateChange = onStateChange
        self.onSourceSettings = onSourceSettings
        self.onScanQR = onScanQR
        self.onCommitSource = onCommitSource
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = backgroundColor
        setupNativeShell()
        setupValdiOverlay()
        view.addGestureRecognizer(passiveAnchorTapRecognizer)
        view.addGestureRecognizer(leftEdgeBackGesture)
        observeAppLifecycle()
        notificationClickToken = MobileNotificationCenter.shared.registerClickHandler { [weak self] payload in
            guard let self, self.isActiveRuntime, self.isReady, case .bundled = self.source else {
                return false
            }
            self.publishEvent(
                .notificationClick(
                    notificationId: payload.notificationId,
                    hostId: payload.hostId,
                    threadId: payload.threadId,
                    turnId: payload.turnId,
                    status: payload.status
                )
            )
            return true
        }
        startFreshRuntime()
    }

    private var lastSyncedWebSafeAreaKey: String = ""

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        valdiChatView.relayout(inContainerBounds: view.bounds)
        syncWindowSafeAreaToWebView(force: false)
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        syncWindowSafeAreaToWebView(force: false)
    }

    private func syncWindowSafeAreaToWebView(force: Bool) {
        guard isActiveRuntime, let webView else { return }
        let viewInsets = view.safeAreaInsets
        let winInsets = view.window?.safeAreaInsets ?? viewInsets
        let rootInsets = view.window?.rootViewController?.view.safeAreaInsets ?? viewInsets
        let frameInWindow = view.window.map { view.convert(view.bounds, to: $0) } ?? view.frame
        let consumedTop = max(0, frameInWindow.minY)
        let consumedLeft = max(0, frameInWindow.minX)
        let edgeTop = max(viewInsets.top, max(0, max(winInsets.top, rootInsets.top) - consumedTop))
        let edgeRight = max(viewInsets.right, winInsets.right, rootInsets.right)
        let edgeBottomRaw = max(viewInsets.bottom, winInsets.bottom, rootInsets.bottom)
        let edgeLeft = max(viewInsets.left, max(0, max(winInsets.left, rootInsets.left) - consumedLeft))
        var edgeBottom = edgeBottomRaw
        var headerLeft: CGFloat = 0
        var headerRight: CGFloat = 0
        var headerTop: CGFloat = edgeTop

        if #available(iOS 26.0, *) {
            let horizRegion = UIView.LayoutRegion.safeArea(cornerAdaptation: .horizontal)
            let vertRegion = UIView.LayoutRegion.safeArea(cornerAdaptation: .vertical)
            let horizView = view.edgeInsets(for: horizRegion)
            let vertView = view.edgeInsets(for: vertRegion)
            let horizWin = view.window?.edgeInsets(for: horizRegion) ?? horizView
            let vertWin = view.window?.edgeInsets(for: vertRegion) ?? vertView
            let horizRoot = view.window?.rootViewController?.view.edgeInsets(for: horizRegion) ?? horizView
            let vertRoot = view.window?.rootViewController?.view.edgeInsets(for: vertRegion) ?? vertView
            let totalHorizLeft = max(horizView.left, max(0, max(horizWin.left, horizRoot.left) - consumedLeft))
            let totalHorizRight = max(horizView.right, horizWin.right, horizRoot.right)
            let totalVertTop = max(vertView.top, max(0, max(vertWin.top, vertRoot.top) - consumedTop))
            let totalVertBottom = max(vertView.bottom, vertWin.bottom, vertRoot.bottom)
            headerLeft = max(0, totalHorizLeft - edgeLeft)
            headerRight = max(0, totalHorizRight - edgeRight)
            headerTop = max(edgeTop, totalVertTop)
            edgeBottom = max(edgeBottomRaw, totalVertBottom)
        }

        let topPx = Int(edgeTop.rounded())
        let rightPx = Int(edgeRight.rounded())
        let bottomPx = Int(edgeBottom.rounded())
        let leftPx = Int(edgeLeft.rounded())
        let hdrLeftPx = Int(headerLeft.rounded())
        let hdrRightPx = Int(headerRight.rounded())
        let hdrTopPx = Int(headerTop.rounded())
        let nextKey = "\(topPx):\(rightPx):\(bottomPx):\(leftPx)|\(hdrLeftPx):\(hdrRightPx):\(hdrTopPx)"
        if !force && nextKey == lastSyncedWebSafeAreaKey {
            return
        }
        lastSyncedWebSafeAreaKey = nextKey

        let script = """
        (() => {
          const root = document.documentElement;
          if (!root) return false;
          root.style.setProperty("--safe-layout-inset-top", "\(topPx)px");
          root.style.setProperty("--safe-layout-inset-right", "\(rightPx)px");
          root.style.setProperty("--safe-layout-inset-bottom", "\(bottomPx)px");
          root.style.setProperty("--safe-layout-inset-left", "\(leftPx)px");
          root.dataset.opencraftSafeHeaderLeft = "\(hdrLeftPx)";
          root.dataset.opencraftSafeHeaderRight = "\(hdrRightPx)";
          root.dataset.opencraftSafeHeaderTop = "\(hdrTopPx)";
          return true;
        })()
        """
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    override var canBecomeFirstResponder: Bool {
        true
    }

    var canPerformBackNavigation: Bool {
        switch source {
        case .bundled:
            return isActiveRuntime && isReady && canNavigateBack
        case .selfHosted:
            return isActiveRuntime && (webView?.canGoBack == true)
        }
    }

    @discardableResult
    func performBackNavigation() -> Bool {
        switch source {
        case .bundled:
            guard isActiveRuntime, isReady, canNavigateBack else { return false }
            if nativeShellView.standaloneModeActive {
                nativeShellView.sendStandaloneCommand(["type": "back"])
                return true
            }
            publishEvent(.back)
            return true
        case .selfHosted:
            guard isActiveRuntime, let webView, webView.canGoBack else { return false }
            webView.goBack()
            return true
        }
    }

    override func accessibilityPerformEscape() -> Bool {
        if performBackNavigation() {
            valdiOverlay.triggerHapticStyle("light")
            return true
        }
        return super.accessibilityPerformEscape()
    }

    override var keyCommands: [UIKeyCommand]? {
        var commands: [UIKeyCommand] = []

        let newChat = UIKeyCommand(
            title: strings.shortcutNewChat,
            action: #selector(handleNewChatShortcut),
            input: "o",
            modifierFlags: [.command, .shift]
        )
        commands.append(newChat)

        let search = UIKeyCommand(
            title: strings.shortcutSearch,
            action: #selector(handleSearchShortcut),
            input: "k",
            modifierFlags: .command
        )
        commands.append(search)

        let toggleSidebar = UIKeyCommand(
            title: strings.shortcutToggleSidebar,
            action: #selector(handleToggleSidebarShortcut),
            input: "b",
            modifierFlags: .command
        )
        commands.append(toggleSidebar)

        let settings = UIKeyCommand(
            title: strings.shortcutSettings,
            action: #selector(handleSettingsShortcut),
            input: ",",
            modifierFlags: .command
        )
        commands.append(settings)

        if canPerformBackNavigation {
            let back = UIKeyCommand(
                title: strings.shortcutBack,
                action: #selector(handleBackShortcut),
                input: "[",
                modifierFlags: .command
            )
            commands.append(back)
        }

        let reload = UIKeyCommand(
            title: strings.shortcutReload,
            action: #selector(handleReloadShortcut),
            input: "r",
            modifierFlags: .command
        )
        commands.append(reload)

        let sourceCmd = UIKeyCommand(
            title: strings.source,
            action: #selector(handleSourceSettingsShortcut),
            input: "s",
            modifierFlags: [.command, .shift]
        )
        commands.append(sourceCmd)

        return commands
    }

    @objc private func handleNewChatShortcut() {
        if nativeShellView.standaloneModeActive {
            nativeShellView.sendStandaloneCommand(["type": "new-chat"])
            if webView != nil {
                dispatchWebShortcut(key: "O", code: "KeyO", shiftKey: true)
            }
            return
        }
        dispatchWebShortcut(key: "O", code: "KeyO", shiftKey: true)
    }

    @objc private func handleSearchShortcut() {
        if nativeShellView.standaloneModeActive {
            nativeShellView.sendStandaloneCommand(["type": "open-search"])
            return
        }
        dispatchWebShortcut(key: "k", code: "KeyK", shiftKey: false)
    }

    @objc private func handleToggleSidebarShortcut() {
        if case .bundled = source, ValdiNativeShellView.isAvailable() {
            nativeShellView.toggleSidebar(animated: true)
            return
        }
        dispatchWebShortcut(key: "b", code: "KeyB", shiftKey: false)
    }

    @objc private func handleSettingsShortcut() {
        if nativeShellView.standaloneModeActive {
            nativeShellView.sendStandaloneCommand(["type": "navigate-settings", "section": "appearance"])
            return
        }
        dispatchWebShortcut(key: ",", code: "Comma", shiftKey: false) { [weak self] handled in
            guard let self, !handled, case .bundled = self.source, self.isReady else { return }
            self.publishEvent(.navigateSettings(section: "appearance"))
        }
    }

    @objc private func handleBackShortcut() {
        if performBackNavigation() {
            valdiOverlay.triggerHapticStyle("light")
        }
    }

    @objc private func handleReloadShortcut() {
        retry()
    }

    @objc private func handleSourceSettingsShortcut() {
        presentWorkspaceSourceSettings(prefillURL: nil)
    }

    private func dispatchWebShortcut(
        key: String,
        code: String,
        shiftKey: Bool,
        completion: ((Bool) -> Void)? = nil
    ) {
        guard isActiveRuntime, let webView else {
            completion?(false)
            return
        }
        let escapedKey = key.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
        let escapedCode = code.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
        let shiftLiteral = shiftKey ? "true" : "false"
        let script = """
        (() => {
          const target = document.activeElement || document.body || window;
          const ev = new KeyboardEvent("keydown", {
            key: "\(escapedKey)",
            code: "\(escapedCode)",
            metaKey: true,
            shiftKey: \(shiftLiteral),
            bubbles: true,
            cancelable: true
          });
          target.dispatchEvent(ev);
          return ev.defaultPrevented;
        })()
        """
        webView.evaluateJavaScript(script) { result, _ in
            let handled = (result as? Bool) == true
            completion?(handled)
        }
    }

    func recordTouchPoint(_ point: CGPoint, at timestamp: TimeInterval = ProcessInfo.processInfo.systemUptime) {
        lastTouchPoint = point
        lastTouchTimestamp = timestamp
    }

    @objc private func handlePassiveAnchorTap(_ recognizer: UITapGestureRecognizer) {
        guard recognizer.state == .ended else { return }
        recordTouchPoint(recognizer.location(in: view))
    }

    private var edgePanCommittedHaptic = false

    @objc private func handleLeftEdgeBackPan(_ recognizer: UIScreenEdgePanGestureRecognizer) {
        let translation = recognizer.translation(in: view)
        let velocity = recognizer.velocity(in: view)
        let isNativeChatDrawerPan = !valdiChatView.isHidden && view.bounds.width <= 768.0 && valdiChatView.activeSessionId != nil

        if isNativeChatDrawerPan {
            switch recognizer.state {
            case .began:
                edgePanCommittedHaptic = false
                valdiChatView.setInteractiveDrawerTranslation(max(0.0, translation.x))
            case .changed:
                let tx = max(0.0, translation.x)
                valdiChatView.setInteractiveDrawerTranslation(tx)
                if !edgePanCommittedHaptic && tx >= 72.0 {
                    edgePanCommittedHaptic = true
                    valdiOverlay.triggerHapticStyle("selection")
                } else if edgePanCommittedHaptic && tx < 56.0 {
                    edgePanCommittedHaptic = false
                }
            case .ended:
                edgePanCommittedHaptic = false
                if (translation.x >= 64.0 || velocity.x >= 480.0), let sessionId = valdiChatView.activeSessionId {
                    valdiOverlay.triggerHapticStyle("light")
                    valdiChatView.completeInteractiveDrawerDismiss()
                    publishEvent(.nativeChatAction(sessionId: sessionId, action: "open-sidebar", payloadJSON: "{}"))
                } else {
                    valdiChatView.cancelInteractiveDrawerGesture()
                }
            case .cancelled, .failed:
                edgePanCommittedHaptic = false
                valdiChatView.cancelInteractiveDrawerGesture()
            default:
                break
            }
            return
        }

        guard recognizer.state == .ended else { return }
        guard translation.x >= 56.0 || velocity.x >= 500.0 else { return }
        if performBackNavigation() {
            valdiOverlay.triggerHapticStyle("light")
        }
    }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        if gestureRecognizer === leftEdgeBackGesture {
            if !valdiChatView.isHidden && source == .bundled && isReady && view.bounds.width <= 768.0 {
                return true
            }
            // Narrow viewports (<= 768pt) delegate interactive 120fps edge drag directly
            // to Web's useMobileSidebarGesture; wide iPad / landscape viewports use native edge back.
            return source == .bundled && isReady && canNavigateBack && view.bounds.width > 768.0
        }
        return true
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        gestureRecognizer === passiveAnchorTapRecognizer || gestureRecognizer === leftEdgeBackGesture
    }

    private func setupNativeShell() {
        nativeShellView.frame = view.bounds
        nativeShellView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        nativeShellView.sidebarAccessibilityLabel = strings.shortcutToggleSidebar
        nativeShellView.backAccessibilityLabel = strings.shortcutBack
        nativeShellView.isHidden = (source != .bundled || !ValdiNativeShellView.isAvailable())
        nativeShellView.onStageFrameChanged = { [weak self] stageFrame in
            guard let self else { return }
            let leading = (self.source == .bundled && ValdiNativeShellView.isAvailable()) ? stageFrame.origin.x : 0.0
            if self.webViewLeadingConstraint?.constant != leading {
                self.webViewLeadingConstraint?.constant = leading
                self.view.layoutIfNeeded()
            }
        }
        nativeShellView.onStandaloneShellEvent = { [weak self] event in
            self?.handleStandaloneShellEvent(event)
        }
        nativeShellView.onNavigateBack = { [weak self] in
            _ = self?.performBackNavigation()
        }
        view.addSubview(nativeShellView)
    }

    private func setupValdiOverlay() {
        valdiOverlay.frame = view.bounds
        valdiOverlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        valdiOverlay.onOpenSourceSettings = { [weak self] in
            self?.presentWorkspaceSourceSettings(prefillURL: nil)
        }
        valdiOverlay.onScanQR = { [weak self] in
            guard let self else { return }
            if self.activeValdiSourceSettings {
                self.activeValdiSourceSettings = false
                self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance, "touch": self.isTouchDensity], interactiveModal: false, floatingControlVisible: false)
            }
            self.onScanQR()
        }
        valdiOverlay.onCloseOverlay = { [weak self] in
            guard let self else { return }
            if self.activeValdiSourceSettings {
                self.activeValdiSourceSettings = false
                self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance, "touch": self.isTouchDensity], interactiveModal: false, floatingControlVisible: false)
            } else if let requestId = self.activeValdiConfirmId {
                self.activeValdiConfirmId = nil
                self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance, "touch": self.isTouchDensity], interactiveModal: false, floatingControlVisible: false)
                self.publishEvent(.confirmDialogResult(requestId: requestId, confirmed: false))
            } else if let requestId = self.activeValdiSheetId {
                self.activeValdiSheetId = nil
                self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance, "touch": self.isTouchDensity], interactiveModal: false, floatingControlVisible: false)
                self.publishEvent(.actionSheetResult(requestId: requestId, actionId: nil))
            }
        }
        valdiOverlay.onSaveSource = { [weak self] kind, rawURL in
            guard let self, let onCommitSource = self.onCommitSource else { return }
            let next: MobileContentSource
            if kind == "self-hosted" {
                do {
                    next = try MobileContentSource.selfHosted(from: rawURL)
                } catch {
                    self.valdiOverlay.triggerHapticStyle("warning")
                    self.presentValdiGlassSourceSheet(prefillURL: rawURL, errorMessage: self.strings.invalid)
                    return
                }
            } else {
                next = .bundled
            }
            switch onCommitSource(next) {
            case .success:
                self.activeValdiSourceSettings = false
                self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance, "touch": self.isTouchDensity], interactiveModal: false, floatingControlVisible: false)
            case .failure:
                self.valdiOverlay.triggerHapticStyle("warning")
                self.presentValdiGlassSourceSheet(prefillURL: rawURL, errorMessage: self.strings.saveFailed)
            }
        }
        valdiOverlay.onConfirmResult = { [weak self] confirmed in
            guard let self else { return }
            if let removeHostId = self.pendingConfirmRemoveHostId {
                self.pendingConfirmRemoveHostId = nil
                self.activeValdiConfirmId = nil
                self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance], interactiveModal: false, floatingControlVisible: false)
                self.nativeShellView.sendStandaloneCommand([
                    "type": "confirm-remove-host-result",
                    "hostId": removeHostId,
                    "confirmed": confirmed,
                ])
                return
            }
            guard let requestId = self.activeValdiConfirmId else { return }
            self.activeValdiConfirmId = nil
            self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance, "touch": self.isTouchDensity], interactiveModal: false, floatingControlVisible: false)
            self.publishEvent(.confirmDialogResult(requestId: requestId, confirmed: confirmed))
        }
        valdiOverlay.onActionSheetResult = { [weak self] actionId in
            guard let self, let requestId = self.activeValdiSheetId else { return }
            self.activeValdiSheetId = nil
            self.valdiOverlay.applyState(["mode": "idle", "dark": self.isDarkAppearance, "touch": self.isTouchDensity], interactiveModal: false, floatingControlVisible: false)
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
        valdiChatView.frame = view.bounds
        valdiChatView.onAction = { [weak self] sessionId, action, payloadJSON in
            self?.publishEvent(.nativeChatAction(sessionId: sessionId, action: action, payloadJSON: payloadJSON))
        }
        view.insertSubview(valdiChatView, belowSubview: nativeShellView)

        valdiOverlay.onConnectInboundLink = { [weak self] kind, targetUrl in
            guard let self else { return }
            if self.nativeShellView.standaloneModeActive {
                if kind == "appserver-ws" {
                    self.nativeShellView.sendStandaloneCommand(["type": "pair-url", "url": targetUrl])
                    return
                }
                self.ensureBundledWebViewMountedIfNeeded()
                self.enqueueOrPublishPairingEvent(.inboundLink(rawUrl: targetUrl))
                return
            }
            let event: MobileContainerEvent = (kind == "appserver-ws") ? .pair(url: targetUrl) : .inboundLink(rawUrl: targetUrl)
            self.enqueueOrPublishPairingEvent(event)
        }
        valdiOverlay.onPrefillSourceUrl = { [weak self] sourceUrl in
            self?.presentWorkspaceSourceSettings(prefillURL: sourceUrl)
        }
        valdiOverlay.onPairingBannerAction = { [weak self] in
            guard let self else { return }
            let action = self.activePairingActionKind
            self.activePairingActionKind = "dismiss"
            self.publishEvent(.pairingBannerAction(action: action))
        }
        valdiOverlay.onPairingBannerDismiss = { [weak self] in
            guard let self else { return }
            self.activePairingActionKind = "dismiss"
            self.publishEvent(.pairingBannerAction(action: "dismiss"))
        }
        view.addSubview(valdiOverlay)
    }

    deinit {
        startupTimer?.invalidate()
        let bgTaskId = activeBackgroundTaskId
        if bgTaskId != .invalid {
            Task { @MainActor in
                UIApplication.shared.endBackgroundTask(bgTaskId)
            }
        }
        if let clickToken = notificationClickToken {
            Task { @MainActor in
                MobileNotificationCenter.shared.unregisterClickHandler(clickToken)
            }
        }
        for token in notificationTokens {
            NotificationCenter.default.removeObserver(token)
        }
    }

    func beginBackgroundGraceTask() {
        guard isActiveRuntime, isReady else { return }
        endBackgroundGraceTask()
        let taskId = UIApplication.shared.beginBackgroundTask(withName: "OpenCraftTurnStreamGrace") { [weak self] in
            MainActor.assumeIsolated {
                self?.endBackgroundGraceTask()
            }
        }
        activeBackgroundTaskId = taskId
    }

    func endBackgroundGraceTask() {
        guard activeBackgroundTaskId != .invalid else { return }
        let taskId = activeBackgroundTaskId
        activeBackgroundTaskId = .invalid
        UIApplication.shared.endBackgroundTask(taskId)
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if previousTraitCollection?.userInterfaceStyle != traitCollection.userInterfaceStyle,
           nativeShellView.standaloneModeActive {
            nativeShellView.sendStandaloneCommand([
                "type": "sync-host-state",
                "systemDark": traitCollection.userInterfaceStyle == .dark,
            ])
        }
    }

    func retry() {
        processRecoveryTimestamps.removeAll()
        startFreshRuntime()
    }

    func openSettingsSection(_ section: String) {
        if nativeShellView.standaloneModeActive {
            nativeShellView.sendStandaloneCommand(["type": "navigate-settings", "section": section])
            return
        }
        publishEvent(.navigateSettings(section: section))
    }

    func applyThemePreference(_ preference: String) {
        guard ["light", "dark", "system"].contains(preference) else { return }
        if nativeShellView.standaloneModeActive {
            nativeShellView.sendStandaloneCommand(["type": "theme-preference", "preference": preference])
            return
        }
        publishEvent(.themePreference(preference: preference))
    }

    func deliverPairingURL(_ url: String, isRawInboundLink: Bool = false) {
        guard case .bundled = source else { return }
        if isRawInboundLink && ValdiOverlayView.isRuntimeLinked() {
            valdiInboundSequence &+= 1
            valdiOverlay.presentInboundLink(
                url,
                sequence: valdiInboundSequence,
                allowDebugLoopback: MobileContentSource.defaultAllowDebugLoopback,
                connectingLabel: strings.connectingWorkstation,
                invalidLabel: strings.invalidQR,
                dismissLabel: strings.cancel,
                dark: isDarkAppearance
            )
            return
        }
        if !isRawInboundLink && nativeShellView.standaloneModeActive {
            nativeShellView.sendStandaloneCommand(["type": "pair-url", "url": url])
            return
        }
        let event: MobileContainerEvent = isRawInboundLink ? .inboundLink(rawUrl: url) : .pair(url: url)
        enqueueOrPublishPairingEvent(event)
    }

    private func enqueueOrPublishPairingEvent(_ event: MobileContainerEvent) {
        if isActiveRuntime && webRuntimeReady && webView != nil {
            publishEvent(event)
        } else {
            pendingPairingEvent = event
        }
    }

    private func observeAppLifecycle() {
        let center = NotificationCenter.default
        notificationTokens.append(
            center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.endBackgroundGraceTask()
                    self?.publishVisibility(active: true)
                }
            }
        )
        notificationTokens.append(
            center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.endBackgroundGraceTask()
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
        notificationTokens.append(
            center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.beginBackgroundGraceTask()
                }
            }
        )
    }

    private func teardownOnlyWebView() {
        startupTimer?.invalidate()
        startupTimer = nil
        webRuntimeReady = false
        if let existing = webView {
            existing.configuration.userContentController.removeScriptMessageHandler(forName: Self.bridgeHandlerName)
            existing.configuration.userContentController.removeScriptMessageHandler(forName: Self.resourceHandlerName)
            existing.configuration.userContentController.removeScriptMessageHandler(forName: Self.valdiShellHandlerName)
            existing.navigationDelegate = nil
            existing.uiDelegate = nil
            existing.stopLoading()
            existing.removeFromSuperview()
            webView = nil
        }
    }

    private func teardownWebView() {
        endBackgroundGraceTask()
        if let sheet = activeModelPickerSheet {
            activeModelPickerSheet = nil
            sheet.dismiss(animated: false)
        }
        valdiChatView.dismissSession(nil)
        isActiveRuntime = false
        isReady = false
        canNavigateBack = false
        nativeShellView.canNavigateBack = false
        nativeShellView.resetForFreshRuntime()
        teardownOnlyWebView()
    }

    private func loadPersistedStandaloneState() -> [String: Any] {
        guard let data = UserDefaults.standard.data(forKey: Self.standaloneStateDefaultsKey),
              let dict = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        else {
            return [:]
        }
        return dict
    }

    private func savePersistedStandaloneState(_ state: [String: Any]) {
        lastStandalonePersisted = state
        if let data = try? JSONSerialization.data(withJSONObject: state) {
            UserDefaults.standard.set(data, forKey: Self.standaloneStateDefaultsKey)
        }
    }

    private func persistedStateHasEnabledHost(_ state: [String: Any]) -> Bool {
        guard let hosts = state["hosts"] as? [[String: Any]] else { return false }
        return hosts.contains { ($0["enabled"] as? Bool) ?? true }
    }

    private func handleStandaloneShellEvent(_ event: [String: Any]) {
        guard let type = event["type"] as? String else { return }
        switch type {
        case "shell-state":
            let resolved = (event["resolvedTheme"] as? String) == "dark" ? MobileAppearance.Theme.dark : .light
            isDarkAppearance = (resolved == .dark)
            let tokens = event["themeTokens"] as? [String: Any]
            let edgeBg = (tokens?["canvas"] as? String) ?? (isDarkAppearance ? "#181818" : "#f7f7f7")
            onAppearance(MobileAppearance(resolvedTheme: resolved, edgeBackgroundColor: edgeBg))

            canNavigateBack = (event["canGoBack"] as? Bool) ?? false
            if let persisted = event["persisted"] as? [String: Any] {
                savePersistedStandaloneState(persisted)
                syncPersistedAppearanceIntoWebViewIfMounted(persisted)
            }
            let needsWeb = (event["needsWebRuntime"] as? Bool) ?? false
            if needsWeb {
                ensureBundledWebViewMountedIfNeeded()
                if let hosts = lastStandalonePersisted["hosts"] as? [[String: Any]],
                   let firstUrl = hosts.first(where: { ($0["enabled"] as? Bool) ?? true })?["url"] as? String,
                   !firstUrl.isEmpty {
                    enqueueOrPublishPairingEvent(.pair(url: firstUrl))
                }
            } else if webView != nil {
                teardownOnlyWebView()
            }

        case "scan-qr":
            onScanQR()

        case "open-source-settings":
            presentWorkspaceSourceSettings(prefillURL: nil)

        case "redeem-relay-link":
            if let rawUrl = event["rawUrl"] as? String, !rawUrl.isEmpty {
                deliverPairingURL(rawUrl, isRawInboundLink: true)
            }

        case "toggle-notifications":
            let enabled = (event["enabled"] as? Bool) ?? false
            Task { @MainActor [weak self] in
                let permission = await MobileNotificationCenter.shared.queryPermission(prompt: enabled)
                guard let self, self.nativeShellView.standaloneModeActive else { return }
                self.nativeShellView.sendStandaloneCommand([
                    "type": "sync-host-state",
                    "notificationsDenied": permission == "denied",
                ])
            }

        case "test-notification":
            Task { @MainActor in
                await MobileNotificationCenter.shared.scheduleTurnNotification(
                    notificationId: "valdi-test-\(UUID().uuidString.prefix(8))",
                    title: "OpenCraft",
                    body: "✓",
                    hostId: "",
                    threadId: "",
                    turnId: "",
                    status: "completed"
                )
            }

        case "confirm-remove-host":
            guard let hostId = event["hostId"] as? String, !hostId.isEmpty else { break }
            let title = (event["title"] as? String) ?? strings.source
            let message = (event["message"] as? String) ?? ""
            let confirmLabel = (event["confirmLabel"] as? String) ?? "OK"
            let cancelLabel = (event["cancelLabel"] as? String) ?? strings.cancel
            pendingConfirmRemoveHostId = hostId
            presentConfirmDialog(
                requestId: "remove-host:\(hostId)",
                title: title,
                message: message,
                confirmLabel: confirmLabel,
                cancelLabel: cancelLabel,
                destructive: true
            )

        default:
            break
        }
    }

    private func syncPersistedAppearanceIntoWebViewIfMounted(_ persisted: [String: Any]) {
        guard let webView else { return }
        let pref = (persisted["themePreference"] as? String) ?? "system"
        let themeId = (persisted["themeId"] as? String) ?? "porcelain"
        let safePref = pref.replacingOccurrences(of: "\"", with: "")
        let safeTheme = themeId.replacingOccurrences(of: "\"", with: "")
        let script = """
        (() => {
          try {
            localStorage.setItem('opencraft.appearance-theme', "\(safePref)");
            localStorage.setItem('opencraft.appearance-theme-id', "\(safeTheme)");
          } catch {}
        })();
        """
        webView.evaluateJavaScript(script, completionHandler: nil)
        publishEvent(.themePreference(preference: safePref))
    }

    private func ensureBundledWebViewMountedIfNeeded() {
        guard case .bundled = source, isActiveRuntime, webView == nil else { return }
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

        let currentRuntimeId = runtimeId
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.websiteDataStore = .default()

        let controller = WKUserContentController()
        controller.add(WeakBridgeHandler(target: self), name: Self.bridgeHandlerName)
        controller.add(WeakBridgeHandler(target: self), name: Self.valdiShellHandlerName)
        controller.addScriptMessageHandler(WeakResourceReplyHandler(target: self), contentWorld: .page, name: Self.resourceHandlerName)

        let hasValdiNativeShell = ValdiNativeShellView.isAvailable()
        let valdiNativeShellLiteral = hasValdiNativeShell ? "true" : "false"
        let hasValdiPairingOverlay = ValdiOverlayView.isRuntimeLinked()
        let valdiPairingOverlayLiteral = hasValdiPairingOverlay ? "true" : "false"
        let hasValdiModelSheet = ValdiModelPickerSheetController.isAvailable()
        let valdiModelSheetLiteral = hasValdiModelSheet ? "true" : "false"
        let hasValdiNativeChat = ValdiChatView.isAvailable()
        let valdiNativeChatLiteral = hasValdiNativeChat ? "true" : "false"
        let valdiPureNativeLiteral = ValdiNativeWorkbenchViewController.isAvailable() ? "true" : "false"
        let initialPref = ((lastStandalonePersisted["themePreference"] as? String) ?? "system").replacingOccurrences(of: "\"", with: "")
        let initialTheme = ((lastStandalonePersisted["themeId"] as? String) ?? "porcelain").replacingOccurrences(of: "\"", with: "")

        let bridgeBootstrap = """
        (() => {
          try {
            localStorage.setItem("opencraft.appearance-theme", "\(initialPref)");
            localStorage.setItem("opencraft.appearance-theme-id", "\(initialTheme)");
          } catch {}
          const capabilities = Object.freeze({ valdi: true, valdiNativeOverlay: false, valdiNativeShell: \(valdiNativeShellLiteral), valdiPairingOverlay: \(valdiPairingOverlayLiteral), valdiModelSheet: \(valdiModelSheetLiteral), valdiNativeChat: \(valdiNativeChatLiteral), valdiPureNativeShell: \(valdiPureNativeLiteral), qrScanner: true, notifications: true });
          const identity = Object.freeze({ version: \(MobileContainerConstants.version), runtimeId: "\(currentRuntimeId)", capabilities });
          const bridge = Object.freeze({
            postMessage(raw) {
              window.webkit.messageHandlers.\(Self.bridgeHandlerName).postMessage(String(raw));
            }
          });
          Object.defineProperty(window, "opencraftMobile", { value: identity, configurable: false, enumerable: true, writable: false });
          Object.defineProperty(window, "opencraftMobileHost", { value: bridge, configurable: false, enumerable: false, writable: false });
          Object.defineProperty(window, "ReactNativeWebView", { value: bridge, configurable: false, enumerable: false, writable: false });
          Object.defineProperty(window, "__opencraftNativeShellPost", {
            value: (raw) => window.webkit.messageHandlers.\(Self.valdiShellHandlerName).postMessage(String(raw)),
            configurable: false,
            enumerable: false,
            writable: false
          });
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
        if let query = initialWebEngineQuery, !query.isEmpty {
            let escapedQuery = query
                .replacingOccurrences(of: "\\", with: "\\\\")
                .replacingOccurrences(of: "\"", with: "\\\"")
            let queryScript = "try { window.history.replaceState(null, \"\", \"/?\(escapedQuery)\"); } catch {}"
            controller.addUserScript(WKUserScript(source: queryScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        config.userContentController = controller

        let wv = makeConfiguredWebView(configuration: config, allowsSwipeHistory: false)
        let identityScript = "window.opencraftMobile={\"version\":\(MobileContainerConstants.version),\"runtimeId\":\"\(currentRuntimeId)\",\"capabilities\":{\"valdi\":true,\"valdiNativeOverlay\":false,\"valdiNativeShell\":\(valdiNativeShellLiteral),\"valdiPairingOverlay\":\(valdiPairingOverlayLiteral),\"valdiModelSheet\":\(valdiModelSheetLiteral),\"valdiNativeChat\":\(valdiNativeChatLiteral),\"valdiPureNativeShell\":\(valdiPureNativeLiteral),\"qrScanner\":true,\"notifications\":true}};"
        let hydratedHTML = manifest.html.replacingOccurrences(of: "/*OPENCRAFT_MOBILE_IDENTITY*/", with: identityScript)
        wv.loadHTMLString(hydratedHTML, baseURL: URL(string: "\(MobileContainerConstants.origin)/"))

        if !nativeShellView.standaloneModeActive {
            startupTimer = Timer.scheduledTimer(withTimeInterval: 60.0, repeats: false) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.isActiveRuntime, self.runtimeId == currentRuntimeId, !self.isReady else { return }
                    self.failCurrentRuntime()
                }
            }
        }
    }

    private func startFreshRuntime() {
        teardownWebView()
        let nextRuntimeId = UUID().uuidString.lowercased()
        runtimeId = nextRuntimeId
        isActiveRuntime = true
        isReady = false

        switch source {
        case .bundled:
            if ValdiNativeShellView.isAvailable() {
                let persisted = loadPersistedStandaloneState()
                lastStandalonePersisted = persisted
                let sysLocale = Locale.preferredLanguages.first ?? Locale.current.identifier
                let sysDark = traitCollection.userInterfaceStyle == .dark
                nativeShellView.isHidden = false
                nativeShellView.bootstrapStandalone(withPayload: [
                    "systemDark": sysDark,
                    "systemLocale": sysLocale,
                    "qrAvailable": true,
                    "notificationsSupported": true,
                    "persisted": persisted,
                ])
                isReady = true
                onStateChange(true, false, false)
                if persistedStateHasEnabledHost(persisted) {
                    ensureBundledWebViewMountedIfNeeded()
                }
                return
            }

            onStateChange(false, true, false)
            ensureBundledWebViewMountedIfNeeded()

        case .selfHosted(let url):
            onStateChange(false, true, false)
            let config = WKWebViewConfiguration()
            config.allowsInlineMediaPlayback = true
            config.mediaTypesRequiringUserActionForPlayback = []
            config.defaultWebpagePreferences.allowsContentJavaScript = true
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
        view.insertSubview(wv, belowSubview: valdiChatView)
        let initialLeading = (source == .bundled && ValdiNativeShellView.isAvailable() && initialWebEngineQuery == nil) ? nativeShellView.currentStageFrame.origin.x : 0.0
        let leading = wv.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: initialLeading)
        webViewLeadingConstraint = leading
        NSLayoutConstraint.activate([
            leading,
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
              let json = event.serializedPayload(
                  runtimeId: runtimeId,
                  hasValdiNativeShell: ValdiNativeShellView.isAvailable(),
                  hasValdiPairingOverlay: ValdiOverlayView.isRuntimeLinked(),
                  hasValdiModelSheet: ValdiModelPickerSheetController.isAvailable()
              )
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
        guard isActiveRuntime, case .bundled = source else {
            return
        }
        if message.name == Self.valdiShellHandlerName {
            if let raw = message.body as? String {
                nativeShellView.handleShellMessageJSON(raw, expectedRuntimeId: runtimeId)
            }
            return
        }
        guard message.name == Self.bridgeHandlerName,
              let raw = message.body as? String,
              let request = MobileContainerProtocol.parseRequest(raw, expectedRuntimeId: runtimeId)
        else {
            return
        }

        switch request {
        case .ready:
            startupTimer?.invalidate()
            startupTimer = nil
            webRuntimeReady = true
            isReady = true
            syncWindowSafeAreaToWebView(force: true)
            onStateChange(true, false, false)
            publishVisibility(active: UIApplication.shared.applicationState == .active)
            if let queuedEvent = pendingPairingEvent {
                pendingPairingEvent = nil
                publishEvent(queuedEvent)
            }
            if initialWebEngineQuery != nil {
                publishEvent(.navigateSettings(section: "chat"))
            }
            MobileNotificationCenter.shared.flushPendingClickIfNeeded()
        case .navigation(let canGoBack):
            if !nativeShellView.standaloneModeActive {
                canNavigateBack = canGoBack
                nativeShellView.canNavigateBack = canGoBack
            }
        case .appearance(let appearance):
            if let density = appearance.uiDensity {
                isTouchDensity = (density == .touch)
            }
            if !nativeShellView.standaloneModeActive {
                isDarkAppearance = (appearance.resolvedTheme == .dark)
                onAppearance(appearance)
            }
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
        case .actionSheet(let requestId, let title, let message, let cancelLabel, let actions, let anchorRect):
            presentActionSheet(
                requestId: requestId,
                title: title,
                message: message,
                cancelLabel: cancelLabel,
                actions: actions,
                anchorRect: anchorRect
            )
        case .notificationPermission(let requestId, let prompt):
            let acceptedRuntime = runtimeId
            Task { @MainActor [weak self] in
                let permission = await MobileNotificationCenter.shared.queryPermission(prompt: prompt)
                guard let self, self.isActiveRuntime, self.runtimeId == acceptedRuntime else { return }
                self.publishEvent(.notificationPermissionResult(requestId: requestId, permission: permission))
            }
        case .notify(let notificationId, let title, let body, let hostId, let threadId, let turnId, let status):
            Task { @MainActor in
                await MobileNotificationCenter.shared.scheduleTurnNotification(
                    notificationId: notificationId,
                    title: title,
                    body: body,
                    hostId: hostId,
                    threadId: threadId,
                    turnId: turnId,
                    status: status
                )
            }
        case .dismissNotifications:
            MobileNotificationCenter.shared.dismissDelivered()
        case .modelPickerPresent(let sessionId, let viewModelJSON):
            presentNativeModelPickerSheet(sessionId: sessionId, viewModelJSON: viewModelJSON)
        case .modelPickerUpdate(let sessionId, let viewModelJSON):
            updateNativeModelPickerSheet(sessionId: sessionId, viewModelJSON: viewModelJSON)
        case .modelPickerDismiss(let sessionId):
            dismissNativeModelPickerSheet(sessionId: sessionId)
        case .nativeChatPresent(let sessionId, let stageRect, let viewModelJSON):
            presentOrUpdateNativeChat(sessionId: sessionId, stageRect: stageRect, viewModelJSON: viewModelJSON, isPresent: true)
        case .nativeChatUpdate(let sessionId, let stageRect, let viewModelJSON):
            presentOrUpdateNativeChat(sessionId: sessionId, stageRect: stageRect, viewModelJSON: viewModelJSON, isPresent: false)
        case .nativeChatDismiss(let sessionId):
            valdiChatView.dismissSession(sessionId)
        case .switchBundledShell(let mode):
            onSwitchBundledShell?(mode)
        case .pairingBannerSync(let visible, let tone, let title, let message, let actionLabel, let actionKind, let dismissible):
            guard ValdiOverlayView.isRuntimeLinked() else { break }
            valdiPairingSyncSequence &+= 1
            activePairingActionKind = actionKind ?? "dismiss"
            var props: [String: Any] = [
                "pairingSyncSequence": valdiPairingSyncSequence,
                "pairingBannerVisible": visible,
                "pairingBannerTone": tone ?? "info",
                "pairingBannerTitle": title ?? "",
                "pairingBannerMessage": message ?? "",
                "pairingBannerActionLabel": actionLabel ?? "",
                "pairingBannerDismissible": dismissible,
                "pairingDismissLabel": strings.cancel,
            ]
            if !visible {
                props["pairingBannerTitle"] = ""
            }
            valdiOverlay.applyPairingBannerSync(props, bannerVisible: visible, dark: isDarkAppearance)
        case .sourceSettings:
            presentWorkspaceSourceSettings(prefillURL: nil)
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
        syncWindowSafeAreaToWebView(force: true)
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

    func presentWorkspaceSourceSettings(prefillURL: String?) {
        guard ValdiOverlayView.isRuntimeLinked(), onCommitSource != nil else {
            onSourceSettings()
            return
        }
        presentValdiGlassSourceSheet(prefillURL: prefillURL, errorMessage: nil)
    }

    private func presentValdiGlassSourceSheet(prefillURL: String?, errorMessage: String?) {
        activeValdiSourceSettings = true
        let currentURL: String
        let currentKind: String
        switch source {
        case .bundled:
            currentKind = prefillURL != nil ? "self-hosted" : "bundled"
            currentURL = prefillURL ?? ""
        case .selfHosted(let url):
            currentKind = "self-hosted"
            currentURL = prefillURL ?? url.absoluteString
        }
        var state: [String: Any] = [
            "mode": "source-settings",
            "dark": isDarkAppearance,
            "touch": isTouchDensity,
            "sourceKind": currentKind,
            "sourceUrl": currentURL,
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
        ]
        if let errorMessage {
            state["sourceError"] = errorMessage
        }
        valdiOverlay.applyState(state, interactiveModal: true, floatingControlVisible: false)
    }

    private func presentNativeModelPickerSheet(sessionId: String, viewModelJSON: String) {
        guard ValdiModelPickerSheetController.isAvailable(),
              let data = viewModelJSON.data(using: .utf8),
              let rawProps = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else {
            return
        }
        if let existing = activeModelPickerSheet {
            if existing.sessionId == sessionId {
                existing.update(withRawProps: rawProps)
                return
            }
            activeModelPickerSheet = nil
            existing.dismiss(animated: false)
        }
        guard let sheetVC = ValdiModelPickerSheetController(sessionId: sessionId, rawProps: rawProps) else {
            return
        }
        sheetVC.onAction = { [weak self] action, value in
            self?.publishEvent(.modelPickerAction(sessionId: sessionId, action: action, value: value))
        }
        sheetVC.onInteractiveDismiss = { [weak self] in
            guard let self else { return }
            if self.activeModelPickerSheet?.sessionId == sessionId {
                self.activeModelPickerSheet = nil
            }
            self.publishEvent(.modelPickerDismissed(sessionId: sessionId))
        }
        activeModelPickerSheet = sheetVC
        var presenter: UIViewController = self
        while let next = presenter.presentedViewController, !next.isBeingDismissed {
            presenter = next
        }
        presenter.present(sheetVC, animated: true)
    }

    private func updateNativeModelPickerSheet(sessionId: String, viewModelJSON: String) {
        guard let sheet = activeModelPickerSheet, sheet.sessionId == sessionId,
              let data = viewModelJSON.data(using: .utf8),
              let rawProps = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else {
            return
        }
        sheet.update(withRawProps: rawProps)
    }

    private func dismissNativeModelPickerSheet(sessionId: String) {
        guard let sheet = activeModelPickerSheet, sheet.sessionId == sessionId else { return }
        activeModelPickerSheet = nil
        sheet.dismiss(animated: true)
    }

    private func presentOrUpdateNativeChat(
        sessionId: String,
        stageRect: MobileAnchorRect?,
        viewModelJSON: String,
        isPresent: Bool
    ) {
        guard ValdiChatView.isAvailable(),
              let data = viewModelJSON.data(using: .utf8),
              let rawProps = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else {
            return
        }
        let rect: CGRect
        let hasRect: Bool
        if let stageRect, stageRect.width > 1.0, stageRect.height > 1.0 {
            rect = CGRect(x: stageRect.x, y: stageRect.y, width: stageRect.width, height: stageRect.height)
            hasRect = true
        } else {
            rect = .zero
            hasRect = false
        }
        if isPresent || valdiChatView.activeSessionId != sessionId {
            valdiChatView.presentSession(sessionId, rawProps: rawProps, stageRect: rect, hasStageRect: hasRect)
        } else {
            valdiChatView.updateSession(sessionId, rawProps: rawProps, stageRect: rect, hasStageRect: hasRect)
        }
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
                "touch": isTouchDensity,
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

    nonisolated static func resolvedPopoverSourceRect(
        explicitAnchor: MobileAnchorRect?,
        recentTouch: CGPoint?,
        isRecentTouchFresh: Bool,
        containerBounds: CGRect
    ) -> (rect: CGRect, permittedDirections: UIPopoverArrowDirection) {
        let safeBounds = containerBounds.insetBy(dx: 8, dy: 8)
        let clampX = { (x: CGFloat) -> CGFloat in
            guard safeBounds.width > 0 else { return containerBounds.midX }
            return min(max(x, safeBounds.minX), safeBounds.maxX)
        }
        let clampY = { (y: CGFloat) -> CGFloat in
            guard safeBounds.height > 0 else { return containerBounds.midY }
            return min(max(y, safeBounds.minY), safeBounds.maxY)
        }

        if let explicitAnchor {
            let w = max(1.0, min(CGFloat(explicitAnchor.width), max(1.0, safeBounds.width)))
            let h = max(1.0, min(CGFloat(explicitAnchor.height), max(1.0, safeBounds.height)))
            let x = clampX(CGFloat(explicitAnchor.x))
            let y = clampY(CGFloat(explicitAnchor.y))
            return (CGRect(x: x, y: y, width: w, height: h), .any)
        }

        if isRecentTouchFresh, let recentTouch {
            let x = clampX(recentTouch.x)
            let y = clampY(recentTouch.y)
            return (CGRect(x: x - 14.0, y: y - 14.0, width: 28.0, height: 28.0), [.up, .down])
        }

        return (CGRect(x: containerBounds.midX, y: containerBounds.midY, width: 1.0, height: 1.0), [])
    }

    private func presentActionSheet(
        requestId: String,
        title: String?,
        message: String?,
        cancelLabel: String,
        actions: [MobileActionSheetItem],
        anchorRect: MobileAnchorRect? = nil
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
                "touch": isTouchDensity,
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
            let now = ProcessInfo.processInfo.systemUptime
            let isFresh = lastTouchPoint != nil && (now - lastTouchTimestamp) <= Self.freshTouchAnchorWindowSeconds
            let touchInPresenter = lastTouchPoint.map { view.convert($0, to: presenter.view) }
            let resolved = Self.resolvedPopoverSourceRect(
                explicitAnchor: anchorRect,
                recentTouch: touchInPresenter,
                isRecentTouchFresh: isFresh,
                containerBounds: presenter.view.bounds
            )
            popover.sourceRect = resolved.rect
            popover.permittedArrowDirections = resolved.permittedDirections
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
    var isRawInboundLink: Bool = false
}

struct WorkbenchWebViewContainer: UIViewControllerRepresentable {
    let source: MobileContentSource
    let reloadTrigger: Int
    let pairingDelivery: WorkbenchPairingDelivery?
    let prefillSourceDelivery: WorkbenchPairingDelivery?
    let backgroundColor: UIColor
    var initialWebEngineQuery: String? = nil
    let onAppearance: (MobileAppearance) -> Void
    let onStateChange: (_ ready: Bool, _ opening: Bool, _ failed: Bool) -> Void
    let onSourceSettings: () -> Void
    let onScanQR: () -> Void
    let onCommitSource: (MobileContentSource) -> Result<Void, ContentSourceError>
    var onSwitchBundledShell: ((String) -> Void)? = nil

    final class Coordinator {
        var lastReloadTrigger: Int
        var lastPairingSequence: Int
        var lastPrefillSequence: Int
        init(reloadTrigger: Int, pairingSequence: Int, prefillSequence: Int) {
            self.lastReloadTrigger = reloadTrigger
            self.lastPairingSequence = pairingSequence
            self.lastPrefillSequence = prefillSequence
        }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(
            reloadTrigger: reloadTrigger,
            pairingSequence: pairingDelivery?.sequence ?? 0,
            prefillSequence: prefillSourceDelivery?.sequence ?? 0
        )
    }

    func makeUIViewController(context: Context) -> WorkbenchHostViewController {
        let vc = WorkbenchHostViewController(
            source: source,
            authentication: SelfHostedAuthentication.fromBundle(),
            onAppearance: onAppearance,
            onStateChange: onStateChange,
            onSourceSettings: onSourceSettings,
            onScanQR: onScanQR,
            onCommitSource: onCommitSource
        )
        vc.backgroundColor = backgroundColor
        vc.initialWebEngineQuery = initialWebEngineQuery
        vc.onSwitchBundledShell = onSwitchBundledShell
        if let pairingDelivery {
            vc.deliverPairingURL(pairingDelivery.url, isRawInboundLink: pairingDelivery.isRawInboundLink)
        }
        if let prefillSourceDelivery {
            vc.presentWorkspaceSourceSettings(prefillURL: prefillSourceDelivery.url)
        }
        return vc
    }

    func updateUIViewController(_ uiViewController: WorkbenchHostViewController, context: Context) {
        uiViewController.backgroundColor = backgroundColor
        uiViewController.onSwitchBundledShell = onSwitchBundledShell
        if context.coordinator.lastReloadTrigger != reloadTrigger {
            context.coordinator.lastReloadTrigger = reloadTrigger
            uiViewController.retry()
        }
        if let pairingDelivery, context.coordinator.lastPairingSequence != pairingDelivery.sequence {
            context.coordinator.lastPairingSequence = pairingDelivery.sequence
            uiViewController.deliverPairingURL(pairingDelivery.url, isRawInboundLink: pairingDelivery.isRawInboundLink)
        }
        if let prefillSourceDelivery, context.coordinator.lastPrefillSequence != prefillSourceDelivery.sequence {
            context.coordinator.lastPrefillSequence = prefillSourceDelivery.sequence
            uiViewController.presentWorkspaceSourceSettings(prefillURL: prefillSourceDelivery.url)
        }
    }
}

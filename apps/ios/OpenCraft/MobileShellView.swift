import SwiftUI
import UIKit

/// Self-drawn chain-link glyph matching OpenCraft's action-artwork geometry (no third-party icon pack).
private struct ChainLinkIcon: View {
    var body: some View {
        Canvas { context, size in
            let scale = min(size.width, size.height) / 24.0
            var transform = CGAffineTransform(scaleX: scale, y: scale)
            let stroke = StrokeStyle(lineWidth: 1.8 * scale, lineCap: .round, lineJoin: .round)

            var upper = Path()
            upper.move(to: CGPoint(x: 9.5, y: 14.5))
            upper.addLine(to: CGPoint(x: 14.5, y: 9.5))

            var leftLoop = Path()
            leftLoop.move(to: CGPoint(x: 11, y: 16))
            leftLoop.addLine(to: CGPoint(x: 8.5, y: 18.5))
            leftLoop.addArc(
                center: CGPoint(x: 6.0, y: 16.0),
                radius: 3.535,
                startAngle: .degrees(45),
                endAngle: .degrees(225),
                clockwise: false
            )
            leftLoop.addLine(to: CGPoint(x: 6.0, y: 10.0))

            var rightLoop = Path()
            rightLoop.move(to: CGPoint(x: 13, y: 8))
            rightLoop.addLine(to: CGPoint(x: 15.5, y: 5.5))
            rightLoop.addArc(
                center: CGPoint(x: 18.0, y: 8.0),
                radius: 3.535,
                startAngle: .degrees(-135),
                endAngle: .degrees(45),
                clockwise: false
            )
            rightLoop.addLine(to: CGPoint(x: 18.0, y: 14.0))

            context.stroke(Path(upper.cgPath.copy(using: &transform)!), with: .foreground, style: stroke)
            context.stroke(Path(leftLoop.cgPath.copy(using: &transform)!), with: .foreground, style: stroke)
            context.stroke(Path(rightLoop.cgPath.copy(using: &transform)!), with: .foreground, style: stroke)
        }
        .frame(width: 19, height: 19)
        .accessibilityHidden(true)
    }
}

struct MobileShellView: View {
    @Environment(\.colorScheme) private var systemColorScheme

    private enum ActiveSheet: Identifiable {
        case sourceSettings(prefill: String?)
        case qrScanner(forSelfHostedSource: Bool)

        var id: String {
            switch self {
            case .sourceSettings(let prefill):
                return "source:\(prefill ?? "")"
            case .qrScanner(let forSelfHosted):
                return "qr:\(forSelfHosted)"
            }
        }
    }

    private let store = SourceKeychainStore()
    private let strings = MobileStrings.current()

    @State private var source: MobileContentSource?
    @State private var appearance: MobileAppearance?
    @State private var ready = false
    @State private var opening = true
    @State private var failed = false
    @State private var readError = false
    @State private var activeSheet: ActiveSheet?
    @State private var reloadTrigger = 0
    @State private var pairingDelivery: WorkbenchPairingDelivery?
    @State private var prefillSourceDelivery: WorkbenchPairingDelivery?
    @State private var bundledShellMode: String = UserDefaults.standard.string(forKey: "opencraft.bundled.shellMode.v1") ?? "pure-native"
    @State private var initialWebEngineQuery: String? = nil
    @State private var nativeRouteHint: String? = nil

    private var isDark: Bool {
        if let appearance {
            return appearance.resolvedTheme == .dark
        }
        return systemColorScheme == .dark
    }

    private var edgeUIColor: UIColor {
        if let custom = appearance?.uiColor {
            return custom
        }
        return isDark
            ? UIColor(red: 24.0 / 255.0, green: 24.0 / 255.0, blue: 24.0 / 255.0, alpha: 1.0)
            : UIColor.white
    }

    private var isPureNativeBundled: Bool {
        source == .bundled && bundledShellMode != "web" && ValdiNativeWorkbenchViewController.isAvailable()
    }

    var body: some View {
        ZStack {
            Color(uiColor: edgeUIColor)
                .ignoresSafeArea()

            if let source {
                if isPureNativeBundled {
                    ValdiNativeWorkbenchContainer(
                        pairingDelivery: pairingDelivery,
                        initialRouteHint: nativeRouteHint,
                        onAppearance: { next in
                            DispatchQueue.main.async {
                                appearance = next
                            }
                        },
                        onSourceSettings: {
                            activeSheet = .sourceSettings(prefill: nil)
                        },
                        onScanQR: {
                            activeSheet = .qrScanner(forSelfHostedSource: false)
                        },
                        onSwitchToWebWorkbench: { composerEngine, timelineEngine, activeServerUrl in
                            let c = (composerEngine == "valdi") ? "valdi" : "web"
                            let t = (timelineEngine == "valdi") ? "valdi" : "web"
                            initialWebEngineQuery = "composer=\(c)&timeline=\(t)&nativeChat=0"
                            if !activeServerUrl.isEmpty {
                                let nextSeq = (pairingDelivery?.sequence ?? 0) &+ 1
                                pairingDelivery = WorkbenchPairingDelivery(sequence: nextSeq, url: activeServerUrl)
                            }
                            ready = false
                            opening = true
                            failed = false
                            UserDefaults.standard.set("web", forKey: "opencraft.bundled.shellMode.v1")
                            bundledShellMode = "web"
                        }
                    )
                    .id("pure-native-bundled")
                    .ignoresSafeArea(.container, edges: [.top, .bottom, .horizontal])
                } else {
                    WorkbenchWebViewContainer(
                        source: source,
                        reloadTrigger: reloadTrigger,
                        pairingDelivery: pairingDelivery,
                        prefillSourceDelivery: prefillSourceDelivery,
                        backgroundColor: edgeUIColor,
                        initialWebEngineQuery: initialWebEngineQuery,
                        onAppearance: { next in
                            DispatchQueue.main.async {
                                appearance = next
                            }
                        },
                        onStateChange: { nextReady, nextOpening, nextFailed in
                            DispatchQueue.main.async {
                                ready = nextReady
                                opening = nextOpening
                                failed = nextFailed
                            }
                        },
                        onSourceSettings: {
                            activeSheet = .sourceSettings(prefill: nil)
                        },
                        onScanQR: {
                            activeSheet = .qrScanner(forSelfHostedSource: false)
                        },
                        onCommitSource: commitSource,
                        onSwitchBundledShell: { mode in
                            guard mode == "pure-native" else { return }
                            nativeRouteHint = "settings:chat"
                            UserDefaults.standard.set("pure-native", forKey: "opencraft.bundled.shellMode.v1")
                            bundledShellMode = "pure-native"
                        }
                    )
                    .id("\(source.identity):\(bundledShellMode):\(initialWebEngineQuery ?? "")")
                    .ignoresSafeArea(.container, edges: source == .bundled ? .all : [.bottom, .horizontal])

                    if failed {
                        statusOverlay(
                            message: strings.failed,
                            showSpinner: false,
                            primaryActionTitle: strings.retry,
                            primaryAction: { reloadTrigger &+= 1 }
                        )
                    } else if source == .bundled && opening {
                        statusOverlay(
                            message: strings.loading,
                            showSpinner: true,
                            primaryActionTitle: nil,
                            primaryAction: nil
                        )
                    }
                }
            } else if readError {
                statusOverlay(
                    message: strings.readFailed,
                    showSpinner: false,
                    primaryActionTitle: strings.retry,
                    primaryAction: loadStoredSource,
                    secondaryActionTitle: strings.restore,
                    secondaryAction: {
                        _ = commitSource(.bundled)
                    }
                )
            } else {
                ProgressView()
                    .controlSize(.regular)
            }

            if !ready && !isPureNativeBundled {
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        Button {
                            if ValdiOverlayView.isRuntimeLinked() && source != nil {
                                let nextSeq = (prefillSourceDelivery?.sequence ?? 0) &+ 1
                                prefillSourceDelivery = WorkbenchPairingDelivery(sequence: nextSeq, url: "")
                            } else {
                                activeSheet = .sourceSettings(prefill: nil)
                            }
                        } label: {
                            ChainLinkIcon()
                                .foregroundStyle(.primary.opacity(0.85))
                                .frame(width: 38, height: 38)
                                .background(.ultraThinMaterial, in: Circle())
                                .overlay(
                                    Circle()
                                        .strokeBorder(Color.primary.opacity(0.10), lineWidth: 0.5)
                                )
                                .shadow(color: .black.opacity(isDark ? 0.28 : 0.08), radius: 10, y: 3)
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                        .accessibilityLabel(strings.source)
                        .padding(.trailing, 10)
                        .padding(.bottom, 10)
                    }
                }
            }
        }
        .preferredColorScheme(appearance.map { $0.resolvedTheme == .dark ? .dark : .light })
        .sheet(item: $activeSheet) { sheet in
            switch sheet {
            case .sourceSettings(let prefill):
                SourceSettingsSheet(
                    currentSource: source ?? .bundled,
                    prefillRemoteURL: prefill,
                    strings: strings,
                    onClose: { activeSheet = nil },
                    onScanQR: { activeSheet = .qrScanner(forSelfHostedSource: true) },
                    onSave: commitSource
                )
            case .qrScanner(let forSelfHostedSource):
                QRScannerSheet(
                    strings: strings,
                    forSelfHostedSource: forSelfHostedSource,
                    onClose: {
                        activeSheet = forSelfHostedSource ? .sourceSettings(prefill: nil) : nil
                    },
                    onMatchedLink: { link in
                        activeSheet = nil
                        applyInboundLink(link)
                    }
                )
            }
        }
        .onOpenURL { incomingURL in
            let raw = incomingURL.absoluteString.trimmingCharacters(in: .whitespacesAndNewlines)
            if ValdiOverlayView.isRuntimeLinked(), !raw.isEmpty, raw.utf8.count <= MobileBridgeGeneratedContract.maxInboundUrlBytes {
                if source == nil {
                    loadStoredSource()
                }
                if (source ?? .bundled) == .bundled {
                    let nextSeq = (pairingDelivery?.sequence ?? 0) &+ 1
                    pairingDelivery = WorkbenchPairingDelivery(sequence: nextSeq, url: raw, isRawInboundLink: true)
                    return
                }
            }
            if let link = MobileContainerProtocol.parseInboundLink(raw) {
                applyInboundLink(link)
            }
        }
        .task {
            if source == nil && !readError {
                loadStoredSource()
            }
        }
    }

    @ViewBuilder
    private func statusOverlay(
        message: String,
        showSpinner: Bool,
        primaryActionTitle: String?,
        primaryAction: (() -> Void)?,
        secondaryActionTitle: String? = nil,
        secondaryAction: (() -> Void)? = nil
    ) -> some View {
        ZStack {
            Color(uiColor: edgeUIColor)
                .ignoresSafeArea()
            VStack(spacing: 16) {
                if showSpinner {
                    ProgressView()
                }
                Text(message)
                    .font(.body)
                    .foregroundStyle(isDark ? Color.white.opacity(0.88) : Color.black.opacity(0.85))
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 420)
                if let primaryActionTitle, let primaryAction {
                    Button(primaryActionTitle, action: primaryAction)
                        .buttonStyle(.bordered)
                        .controlSize(.regular)
                }
                if let secondaryActionTitle, let secondaryAction {
                    Button(secondaryActionTitle, action: secondaryAction)
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                        .padding(.top, 4)
                }
            }
            .padding(24)
        }
    }

    private func loadStoredSource() {
        readError = false
        do {
            source = try store.read()
        } catch {
            readError = true
        }
    }

    private func applyInboundLink(_ link: MobileInboundLink) {
        switch link {
        case .pairServer(let wsURL):
            if source == nil {
                loadStoredSource()
            }
            // Only the trusted built-in workspace owns the pairing bridge; remote sites remain isolated.
            guard (source ?? .bundled) == .bundled else {
                return
            }
            let nextSeq = (pairingDelivery?.sequence ?? 0) &+ 1
            pairingDelivery = WorkbenchPairingDelivery(sequence: nextSeq, url: wsURL, isRawInboundLink: false)
        case .inboundLink(let rawUrl):
            if source == nil {
                loadStoredSource()
            }
            guard (source ?? .bundled) == .bundled else {
                return
            }
            let nextSeq = (pairingDelivery?.sequence ?? 0) &+ 1
            pairingDelivery = WorkbenchPairingDelivery(sequence: nextSeq, url: rawUrl, isRawInboundLink: true)
        case .prefillSelfHostedSource(let remoteURL):
            if !isPureNativeBundled && ValdiOverlayView.isRuntimeLinked() && source != nil {
                let nextSeq = (prefillSourceDelivery?.sequence ?? 0) &+ 1
                prefillSourceDelivery = WorkbenchPairingDelivery(sequence: nextSeq, url: remoteURL)
            } else {
                activeSheet = .sourceSettings(prefill: remoteURL)
            }
        }
    }

    private func commitSource(_ next: MobileContentSource) -> Result<Void, ContentSourceError> {
        do {
            try store.write(next)
            if source == next {
                activeSheet = nil
                return .success(())
            }
            source = next
            appearance = nil
            readError = false
            ready = false
            opening = true
            failed = false
            activeSheet = nil
            return .success(())
        } catch {
            return .failure(.storageFailed)
        }
    }
}

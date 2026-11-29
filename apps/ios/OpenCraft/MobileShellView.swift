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
    @State private var prefillSourceTrigger: (sequence: Int, url: String)?

    private var usesNativeValdiShell: Bool {
        source == .bundled && ValdiNativeShellNavigationController.isAvailable()
    }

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
            ? UIColor(red: 0.11, green: 0.11, blue: 0.118, alpha: 1.0)
            : UIColor.white
    }

    var body: some View {
        ZStack {
            Color(uiColor: edgeUIColor)
                .ignoresSafeArea()

            if let source {
                if usesNativeValdiShell {
                    ValdiNativeShellContainer(
                        source: source,
                        pairingDelivery: pairingDelivery,
                        prefillSourceTrigger: prefillSourceTrigger,
                        onAppearance: { next in
                            appearance = next
                        },
                        onSourceSettingsFallback: {
                            activeSheet = .sourceSettings(prefill: nil)
                        },
                        onScanQR: { forSelfHosted in
                            activeSheet = .qrScanner(forSelfHostedSource: forSelfHosted)
                        },
                        onCommitSource: commitSource
                    )
                    .ignoresSafeArea()
                } else {
                    WorkbenchWebViewContainer(
                        source: source,
                        reloadTrigger: reloadTrigger,
                        pairingDelivery: pairingDelivery,
                        backgroundColor: edgeUIColor,
                        onAppearance: { next in
                            appearance = next
                        },
                        onStateChange: { nextReady, nextOpening, nextFailed in
                            ready = nextReady
                            opening = nextOpening
                            failed = nextFailed
                        },
                        onSourceSettings: {
                            activeSheet = .sourceSettings(prefill: nil)
                        },
                        onScanQR: {
                            activeSheet = .qrScanner(forSelfHostedSource: false)
                        }
                    )
                    .id(source.identity)
                    .ignoresSafeArea(.container, edges: [.bottom, .horizontal])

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

            if !ready && !usesNativeValdiShell {
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        Button {
                            activeSheet = .sourceSettings(prefill: nil)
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
            if let link = MobileContainerProtocol.parseInboundLink(incomingURL.absoluteString) {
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
            pairingDelivery = WorkbenchPairingDelivery(sequence: nextSeq, url: wsURL)
        case .prefillSelfHostedSource(let remoteURL):
            if usesNativeValdiShell {
                let nextSeq = (prefillSourceTrigger?.sequence ?? 0) &+ 1
                prefillSourceTrigger = (sequence: nextSeq, url: remoteURL)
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

private struct ValdiNativeShellContainer: UIViewControllerRepresentable {
    let source: MobileContentSource
    let pairingDelivery: WorkbenchPairingDelivery?
    let prefillSourceTrigger: (sequence: Int, url: String)?
    let onAppearance: (MobileAppearance) -> Void
    let onSourceSettingsFallback: () -> Void
    let onScanQR: (_ forSelfHostedSource: Bool) -> Void
    let onCommitSource: (MobileContentSource) -> Result<Void, ContentSourceError>

    final class Coordinator {
        var lastPairingSequence: Int
        var lastPrefillSequence: Int
        init(pairingSequence: Int, prefillSequence: Int) {
            self.lastPairingSequence = pairingSequence
            self.lastPrefillSequence = prefillSequence
        }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(
            pairingSequence: pairingDelivery?.sequence ?? 0,
            prefillSequence: prefillSourceTrigger?.sequence ?? 0
        )
    }

    private var sourceParts: (kind: String, url: String) {
        switch source {
        case .bundled:
            return ("bundled", "")
        case .selfHosted(let url):
            return ("self-hosted", url.absoluteString)
        }
    }

    func makeUIViewController(context: Context) -> ValdiNativeShellNavigationController {
        let parts = sourceParts
        let strings = MobileStrings.current()
        let nav = ValdiNativeShellNavigationController(initialSourceKind: parts.kind, sourceURL: parts.url)
        nav.onThemeResolved = { isDark, edgeColor in
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 1
            edgeColor.getRed(&r, green: &g, blue: &b, alpha: &a)
            let hex = String(format: "#%02X%02X%02X", Int(round(r * 255)), Int(round(g * 255)), Int(round(b * 255)))
            onAppearance(MobileAppearance(resolvedTheme: isDark ? .dark : .light, edgeBackgroundColor: hex))
        }
        nav.onRequestScanQR = { forSelfHosted in
            onScanQR(forSelfHosted)
        }
        nav.onCommitSource = { kind, rawURL, errorOut in
            let candidate: MobileContentSource
            if kind == "self-hosted" {
                do {
                    candidate = try MobileContentSource.selfHosted(from: rawURL)
                } catch {
                    errorOut.pointee = strings.invalid as NSString
                    return false
                }
            } else {
                candidate = .bundled
            }
            switch onCommitSource(candidate) {
            case .success:
                return true
            case .failure:
                errorOut.pointee = strings.saveFailed as NSString
                return false
            }
        }
        nav.makeWorkbenchViewController = { pairingURL in
            let vc = WorkbenchHostViewController(
                source: .bundled,
                authentication: SelfHostedAuthentication.fromBundle(),
                onAppearance: onAppearance,
                onStateChange: { _, _, _ in },
                onSourceSettings: onSourceSettingsFallback,
                onScanQR: { onScanQR(false) }
            )
            if let pairingURL, !pairingURL.isEmpty {
                vc.deliverPairingURL(pairingURL)
            }
            return vc
        }
        if let pairingDelivery {
            nav.deliverScannedPairingServerURL(pairingDelivery.url)
        }
        return nav
    }

    func updateUIViewController(_ uiViewController: ValdiNativeShellNavigationController, context: Context) {
        let parts = sourceParts
        uiViewController.updateCurrentSourceKind(parts.kind, sourceURL: parts.url)
        if let pairingDelivery, context.coordinator.lastPairingSequence != pairingDelivery.sequence {
            context.coordinator.lastPairingSequence = pairingDelivery.sequence
            uiViewController.deliverScannedPairingServerURL(pairingDelivery.url)
        }
        if let prefill = prefillSourceTrigger, context.coordinator.lastPrefillSequence != prefill.sequence {
            context.coordinator.lastPrefillSequence = prefill.sequence
            uiViewController.presentSourceSettings(withPrefillURL: prefill.url)
        }
    }
}

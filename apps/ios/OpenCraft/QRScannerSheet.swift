import AVFoundation
import SwiftUI
import UIKit

/// Self-drawn corner viewfinder brackets (no external icon library).
private struct QRViewfinderFrame: View {
    var body: some View {
        Canvas { context, size in
            let arm: CGFloat = 28
            let inset: CGFloat = 2
            let stroke = StrokeStyle(lineWidth: 3.5, lineCap: .round, lineJoin: .round)
            var path = Path()

            // Top-left
            path.move(to: CGPoint(x: inset, y: inset + arm))
            path.addLine(to: CGPoint(x: inset, y: inset))
            path.addLine(to: CGPoint(x: inset + arm, y: inset))

            // Top-right
            path.move(to: CGPoint(x: size.width - inset - arm, y: inset))
            path.addLine(to: CGPoint(x: size.width - inset, y: inset))
            path.addLine(to: CGPoint(x: size.width - inset, y: inset + arm))

            // Bottom-left
            path.move(to: CGPoint(x: inset, y: size.height - inset - arm))
            path.addLine(to: CGPoint(x: inset, y: size.height - inset))
            path.addLine(to: CGPoint(x: inset + arm, y: size.height - inset))

            // Bottom-right
            path.move(to: CGPoint(x: size.width - inset - arm, y: size.height - inset))
            path.addLine(to: CGPoint(x: size.width - inset, y: size.height - inset))
            path.addLine(to: CGPoint(x: size.width - inset, y: size.height - inset - arm))

            context.stroke(path, with: .color(.white.opacity(0.92)), style: stroke)
        }
        .accessibilityHidden(true)
    }
}

private final class QRCameraViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var onScanned: ((String) -> Void)?
    var onAvailabilityChange: ((Bool) -> Void)?

    private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "dev.opencraft.qr-camera")
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var isConfigured = false
    private var didDeliverScan = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        checkPermissionAndConfigure()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
        if let connection = previewLayer?.connection, connection.isVideoRotationAngleSupported(90) {
            // Keep natural camera orientation on iPad/iPhone rotations.
            if let windowScene = view.window?.windowScene {
                let angle: CGFloat
                switch windowScene.interfaceOrientation {
                case .landscapeLeft:
                    angle = 180
                case .landscapeRight:
                    angle = 0
                case .portraitUpsideDown:
                    angle = 270
                default:
                    angle = 90
                }
                if connection.isVideoRotationAngleSupported(angle) {
                    connection.videoRotationAngle = angle
                }
            }
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        let captureSession = session
        sessionQueue.async {
            if captureSession.isRunning {
                captureSession.stopRunning()
            }
        }
    }

    func resetScanLock() {
        didDeliverScan = false
    }

    private func checkPermissionAndConfigure() {
        guard AVCaptureDevice.default(for: .video) != nil else {
            onAvailabilityChange?(false)
            return
        }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            setupCaptureSession()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    guard let self else { return }
                    if granted {
                        self.setupCaptureSession()
                    } else {
                        self.onAvailabilityChange?(false)
                    }
                }
            }
        case .denied, .restricted:
            onAvailabilityChange?(false)
        @unknown default:
            onAvailabilityChange?(false)
        }
    }

    private func setupCaptureSession() {
        guard !isConfigured else {
            let captureSession = session
            sessionQueue.async {
                if !captureSession.isRunning {
                    captureSession.startRunning()
                }
            }
            return
        }
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input)
        else {
            onAvailabilityChange?(false)
            return
        }

        session.beginConfiguration()
        session.addInput(input)

        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else {
            session.commitConfiguration()
            onAvailabilityChange?(false)
            return
        }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        if output.availableMetadataObjectTypes.contains(.qr) {
            output.metadataObjectTypes = [.qr]
        }
        session.commitConfiguration()

        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        layer.frame = view.bounds
        view.layer.addSublayer(layer)
        previewLayer = layer
        isConfigured = true
        onAvailabilityChange?(true)

        let captureSession = session
        sessionQueue.async {
            captureSession.startRunning()
        }
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard !didDeliverScan,
              let readable = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
              readable.type == .qr,
              let payload = readable.stringValue,
              !payload.isEmpty
        else {
            return
        }
        didDeliverScan = true
        onScanned?(payload)
    }
}

private struct QRCameraPreview: UIViewControllerRepresentable {
    let retryToken: Int
    let onScanned: (String) -> Void
    let onAvailabilityChange: (Bool) -> Void

    final class Coordinator {
        var lastRetryToken: Int
        init(retryToken: Int) {
            self.lastRetryToken = retryToken
        }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(retryToken: retryToken)
    }

    func makeUIViewController(context: Context) -> QRCameraViewController {
        let vc = QRCameraViewController()
        vc.onScanned = onScanned
        vc.onAvailabilityChange = onAvailabilityChange
        return vc
    }

    func updateUIViewController(_ uiViewController: QRCameraViewController, context: Context) {
        uiViewController.onScanned = onScanned
        uiViewController.onAvailabilityChange = onAvailabilityChange
        if context.coordinator.lastRetryToken != retryToken {
            context.coordinator.lastRetryToken = retryToken
            uiViewController.resetScanLock()
        }
    }
}

struct QRScannerSheet: View {
    let strings: MobileStrings
    let forSelfHostedSource: Bool
    let onClose: () -> Void
    let onMatchedLink: (MobileInboundLink) -> Void

    @State private var cameraAvailable = true
    @State private var showInvalidError = false
    @State private var retryToken = 0

    var body: some View {
        NavigationStack {
            VStack(spacing: 20) {
                ZStack {
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .fill(Color.black.opacity(0.92))

                    if cameraAvailable {
                        QRCameraPreview(
                            retryToken: retryToken,
                            onScanned: { raw in
                                handleCandidate(raw)
                            },
                            onAvailabilityChange: { available in
                                cameraAvailable = available
                            }
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))

                        QRViewfinderFrame()
                            .frame(width: 210, height: 210)
                    } else {
                        VStack(spacing: 12) {
                            QRViewfinderFrame()
                                .frame(width: 96, height: 96)
                                .opacity(0.65)
                            Text(strings.cameraUnavailable)
                                .font(.subheadline)
                                .foregroundStyle(.white.opacity(0.86))
                                .multilineTextAlignment(.center)
                                .padding(.horizontal, 24)
                        }
                    }
                }
                .frame(maxWidth: 420)
                .frame(height: 290)

                Text(strings.scanInstructions)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 420)

                if showInvalidError {
                    Text(strings.invalidQR)
                        .font(.footnote)
                        .foregroundStyle(.red)
                        .multilineTextAlignment(.center)
                }

                VStack(spacing: 12) {
                    Button {
                        if let pasted = UIPasteboard.general.string {
                            handleCandidate(pasted)
                        } else {
                            showInvalidError = true
                        }
                    } label: {
                        Text(strings.pasteLink)
                            .fontWeight(.semibold)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)

                    Button(role: .cancel) {
                        onClose()
                    } label: {
                        Text(strings.cancel)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                }
                .frame(maxWidth: 420)

                Spacer(minLength: 0)
            }
            .padding(24)
            .navigationTitle(strings.scanQR)
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }

    private func handleCandidate(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if forSelfHostedSource {
            if let parsed = MobileContainerProtocol.parseInboundLink(trimmed),
               case .prefillSelfHostedSource = parsed {
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                onMatchedLink(parsed)
                return
            }
            if let source = try? MobileContentSource.selfHosted(from: trimmed),
               case .selfHosted(let url) = source {
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                onMatchedLink(.prefillSelfHostedSource(url: url.absoluteString))
                return
            }
        } else if let parsed = MobileContainerProtocol.parseInboundLink(trimmed) {
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            onMatchedLink(parsed)
            return
        }

        UINotificationFeedbackGenerator().notificationOccurred(.error)
        showInvalidError = true
        retryToken &+= 1
    }
}

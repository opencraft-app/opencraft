import Foundation
import SwiftUI
import UIKit

struct ValdiNativeWorkbenchContainer: UIViewControllerRepresentable {
    let pairingDelivery: WorkbenchPairingDelivery?
    let initialRouteHint: String?
    let onAppearance: (MobileAppearance) -> Void
    let onSourceSettings: () -> Void
    let onScanQR: () -> Void
    let onSwitchToWebWorkbench: (_ composerEngine: String, _ timelineEngine: String, _ activeServerUrl: String) -> Void

    final class Coordinator {
        var lastPairingSequence: Int
        init(pairingSequence: Int) {
            self.lastPairingSequence = pairingSequence
        }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(pairingSequence: pairingDelivery?.sequence ?? 0)
    }

    func makeUIViewController(context: Context) -> ValdiNativeWorkbenchViewController {
        let vc = ValdiNativeWorkbenchViewController()
        vc.initialRouteHint = initialRouteHint
        vc.onOpenSourceSettings = {
            onSourceSettings()
        }
        vc.onOpenQRScanner = {
            onScanQR()
        }
        vc.onSwitchToWebWorkbench = { composerEngine, timelineEngine, activeServerUrl in
            onSwitchToWebWorkbench(composerEngine, timelineEngine, activeServerUrl)
        }
        vc.onNotifyAppearance = { resolvedTheme, edgeHex, uiDensity in
            let theme: MobileAppearance.Theme = (resolvedTheme == "dark") ? .dark : .light
            let density = MobileAppearance.UiDensity(rawValue: uiDensity)
            onAppearance(
                MobileAppearance(
                    resolvedTheme: theme,
                    edgeBackgroundColor: edgeHex,
                    uiDensity: density
                )
            )
        }
        vc.onTestNotification = { title, body in
            Task { @MainActor in
                _ = await MobileNotificationCenter.shared.queryPermission(prompt: true)
                await MobileNotificationCenter.shared.scheduleTurnNotification(
                    notificationId: UUID().uuidString,
                    title: title,
                    body: body,
                    hostId: "local",
                    threadId: "test",
                    turnId: "test",
                    status: "completed"
                )
            }
        }
        if let pairingDelivery, !pairingDelivery.url.isEmpty {
            vc.deliverPairingServerURL(pairingDelivery.url, displayName: nil)
        }
        return vc
    }

    func updateUIViewController(_ uiViewController: ValdiNativeWorkbenchViewController, context: Context) {
        if let pairingDelivery, context.coordinator.lastPairingSequence != pairingDelivery.sequence {
            context.coordinator.lastPairingSequence = pairingDelivery.sequence
            if !pairingDelivery.url.isEmpty {
                uiViewController.deliverPairingServerURL(pairingDelivery.url, displayName: nil)
            }
        }
    }
}

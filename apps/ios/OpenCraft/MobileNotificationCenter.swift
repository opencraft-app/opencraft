import Foundation
import UserNotifications

public struct MobileNotificationClickPayload: Equatable, Sendable {
    public let notificationId: String
    public let hostId: String
    public let threadId: String
    public let turnId: String
    public let status: String

    public init(notificationId: String, hostId: String, threadId: String, turnId: String, status: String) {
        self.notificationId = notificationId
        self.hostId = hostId
        self.threadId = threadId
        self.turnId = turnId
        self.status = status
    }
}

@MainActor
final class MobileNotificationCenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = MobileNotificationCenter()

    private static let turnKind = "opencraft-turn"
    private static let idPrefix = "opencraft-turn:"

    private var installed = false
    private var clickHandlers: [UUID: (MobileNotificationClickPayload) -> Bool] = [:]
    private var pendingClick: MobileNotificationClickPayload?

    func install() {
        guard !installed else { return }
        installed = true
        UNUserNotificationCenter.current().delegate = self
    }

    @discardableResult
    func registerClickHandler(_ handler: @escaping (MobileNotificationClickPayload) -> Bool) -> UUID {
        let token = UUID()
        clickHandlers[token] = handler
        return token
    }

    func unregisterClickHandler(_ token: UUID) {
        clickHandlers.removeValue(forKey: token)
    }

    func flushPendingClickIfNeeded() {
        guard let pending = pendingClick else { return }
        for handler in clickHandlers.values {
            if handler(pending) {
                pendingClick = nil
                return
            }
        }
    }

    nonisolated static func mapAuthorizationStatus(_ status: UNAuthorizationStatus) -> String {
        switch status {
        case .authorized, .provisional, .ephemeral:
            return "granted"
        case .denied:
            return "denied"
        case .notDetermined:
            return "default"
        @unknown default:
            return "denied"
        }
    }

    func queryPermission(prompt: Bool) async -> String {
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        if settings.authorizationStatus == .notDetermined && prompt {
            let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
            return granted ? "granted" : "denied"
        }
        return Self.mapAuthorizationStatus(settings.authorizationStatus)
    }

    func scheduleTurnNotification(
        notificationId: String,
        title: String,
        body: String,
        hostId: String,
        threadId: String,
        turnId: String,
        status: String
    ) async {
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        guard Self.mapAuthorizationStatus(settings.authorizationStatus) == "granted" else {
            return
        }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.threadIdentifier = "\(hostId):\(threadId)"
        content.userInfo = [
            "kind": Self.turnKind,
            "notificationId": notificationId,
            "hostId": hostId,
            "threadId": threadId,
            "turnId": turnId,
            "status": status,
        ]
        let identifier = "\(Self.idPrefix)\(notificationId)"
        let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
        try? await center.add(request)
    }

    func dismissDelivered() {
        let center = UNUserNotificationCenter.current()
        let prefix = Self.idPrefix
        center.getDeliveredNotifications { notifications in
            let ids = notifications.map(\.request.identifier).filter { $0.hasPrefix(prefix) }
            if !ids.isEmpty {
                center.removeDeliveredNotifications(withIdentifiers: ids)
            }
        }
        center.getPendingNotificationRequests { requests in
            let ids = requests.map(\.identifier).filter { $0.hasPrefix(prefix) }
            if !ids.isEmpty {
                center.removePendingNotificationRequests(withIdentifiers: ids)
            }
        }
    }

    nonisolated static func parseClickPayload(userInfo: [AnyHashable: Any]) -> MobileNotificationClickPayload? {
        guard let kind = userInfo["kind"] as? String, kind == turnKind,
              let notificationId = userInfo["notificationId"] as? String, !notificationId.isEmpty, notificationId.count <= 180,
              let hostId = userInfo["hostId"] as? String, !hostId.isEmpty, hostId.count <= 180,
              let threadId = userInfo["threadId"] as? String, !threadId.isEmpty, threadId.count <= 180,
              let turnId = userInfo["turnId"] as? String, !turnId.isEmpty, turnId.count <= 180,
              let status = userInfo["status"] as? String,
              ["completed", "failed", "interrupted"].contains(status)
        else {
            return nil
        }
        return MobileNotificationClickPayload(
            notificationId: notificationId,
            hostId: hostId,
            threadId: threadId,
            turnId: turnId,
            status: status
        )
    }

    private func handleIncomingClick(_ payload: MobileNotificationClickPayload) {
        for handler in clickHandlers.values {
            if handler(payload) {
                pendingClick = nil
                return
            }
        }
        pendingClick = payload
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let payload = Self.parseClickPayload(userInfo: response.notification.request.content.userInfo)
        if let payload {
            Task { @MainActor in
                MobileNotificationCenter.shared.handleIncomingClick(payload)
            }
        }
        completionHandler()
    }
}

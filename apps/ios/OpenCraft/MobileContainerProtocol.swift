import Foundation
import UIKit

public enum MobileContainerConstants {
    public static let version = MobileBridgeGeneratedContract.version
    public static let origin = MobileBridgeGeneratedContract.origin
}

public enum MobileNavigationDisposition: Equatable, Sendable {
    case allow
    case external
    case reject
}

public struct MobileAppearance: Equatable, Sendable {
    public enum Theme: String, Equatable, Sendable {
        case light
        case dark
    }

    public enum UiDensity: String, Equatable, Sendable {
        case touch
        case compact
    }

    public let resolvedTheme: Theme
    public let edgeBackgroundColor: String
    public let uiDensity: UiDensity?

    public init(resolvedTheme: Theme, edgeBackgroundColor: String, uiDensity: UiDensity? = nil) {
        self.resolvedTheme = resolvedTheme
        self.edgeBackgroundColor = edgeBackgroundColor
        self.uiDensity = uiDensity
    }

    public var uiColor: UIColor? {
        CSSColorParser.parse(edgeBackgroundColor)
    }
}

public struct MobileActionSheetItem: Equatable, Sendable {
    public let id: String
    public let label: String
    public let destructive: Bool
    public let disabled: Bool

    public init(id: String, label: String, destructive: Bool = false, disabled: Bool = false) {
        self.id = id
        self.label = label
        self.destructive = destructive
        self.disabled = disabled
    }
}

public struct MobileAnchorRect: Equatable, Sendable {
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

public enum MobileContainerRequest: Equatable, Sendable {
    case ready
    case sourceSettings
    case scanQR
    case startupError
    case reload
    case resource(requestId: String, resourceId: String)
    case navigation(canGoBack: Bool)
    case external(url: URL)
    case appearance(MobileAppearance)
    case haptic(style: String)
    case surfaceState(surface: String)
    case confirmDialog(requestId: String, title: String, message: String?, confirmLabel: String, cancelLabel: String, destructive: Bool)
    case actionSheet(requestId: String, title: String?, message: String?, cancelLabel: String, actions: [MobileActionSheetItem], anchorRect: MobileAnchorRect? = nil)
    case notificationPermission(requestId: String, prompt: Bool)
    case notify(notificationId: String, title: String, body: String, hostId: String, threadId: String, turnId: String, status: String)
    case dismissNotifications
    case modelPickerPresent(sessionId: String, viewModelJSON: String)
    case modelPickerUpdate(sessionId: String, viewModelJSON: String)
    case modelPickerDismiss(sessionId: String)
    case nativeChatPresent(sessionId: String, stageRect: MobileAnchorRect?, viewModelJSON: String)
    case nativeChatUpdate(sessionId: String, stageRect: MobileAnchorRect?, viewModelJSON: String)
    case nativeChatDismiss(sessionId: String)
    case switchBundledShell(mode: String)
    case pairingBannerSync(visible: Bool, tone: String?, title: String?, message: String?, actionLabel: String?, actionKind: String?, dismissible: Bool)
}

public enum MobileInboundLink: Equatable, Sendable {
    case pairServer(url: String)
    case inboundLink(rawUrl: String)
    case prefillSelfHostedSource(url: String)
}

public enum MobileContainerEvent: Equatable, Sendable {
    case back
    case visibility(active: Bool)
    case pair(url: String)
    case inboundLink(rawUrl: String)
    case navigateSettings(section: String)
    case themePreference(preference: String)
    case confirmDialogResult(requestId: String, confirmed: Bool)
    case actionSheetResult(requestId: String, actionId: String?)
    case notificationPermissionResult(requestId: String, permission: String)
    case notificationClick(notificationId: String, hostId: String, threadId: String, turnId: String, status: String)
    case modelPickerAction(sessionId: String, action: String, value: String?)
    case modelPickerDismissed(sessionId: String)
    case nativeChatAction(sessionId: String, action: String, payloadJSON: String)
    case pairingBannerAction(action: String)

    public func serializedPayload(runtimeId: String, hasValdiNativeShell: Bool = false, hasValdiPairingOverlay: Bool = false, hasValdiModelSheet: Bool = false, hasValdiNativeChat: Bool = false, hasValdiPureNativeShell: Bool = false) -> String? {
        var dict: [String: Any] = [
            "version": MobileContainerConstants.version,
            "runtimeId": runtimeId,
            "capabilities": [
                "valdi": true,
                "valdiNativeOverlay": false,
                "valdiNativeShell": hasValdiNativeShell,
                "valdiPairingOverlay": hasValdiPairingOverlay,
                "valdiModelSheet": hasValdiModelSheet,
                "valdiNativeChat": hasValdiNativeChat,
                "valdiPureNativeShell": hasValdiPureNativeShell,
                "qrScanner": true,
                "notifications": true,
            ],
        ]
        switch self {
        case .back:
            dict["type"] = "back"
        case .visibility(let active):
            dict["type"] = "visibility"
            dict["active"] = active
        case .pair(let url):
            dict["type"] = "pair"
            dict["url"] = url
        case .inboundLink(let rawUrl):
            dict["type"] = "inbound-link"
            dict["rawUrl"] = rawUrl
        case .navigateSettings(let section):
            dict["type"] = "navigate-settings"
            dict["section"] = section
        case .themePreference(let preference):
            dict["type"] = "theme-preference"
            dict["preference"] = preference
        case .confirmDialogResult(let requestId, let confirmed):
            dict["type"] = "confirm-dialog-result"
            dict["requestId"] = requestId
            dict["confirmed"] = confirmed
        case .actionSheetResult(let requestId, let actionId):
            dict["type"] = "action-sheet-result"
            dict["requestId"] = requestId
            dict["actionId"] = actionId as Any? ?? NSNull()
        case .notificationPermissionResult(let requestId, let permission):
            dict["type"] = "notification-permission-result"
            dict["requestId"] = requestId
            dict["permission"] = permission
        case .notificationClick(let notificationId, let hostId, let threadId, let turnId, let status):
            dict["type"] = "notification-click"
            dict["notificationId"] = notificationId
            dict["hostId"] = hostId
            dict["threadId"] = threadId
            dict["turnId"] = turnId
            dict["status"] = status
        case .modelPickerAction(let sessionId, let action, let value):
            dict["type"] = "model-picker-action"
            dict["sessionId"] = sessionId
            dict["action"] = action
            if let value {
                dict["value"] = value
            }
        case .modelPickerDismissed(let sessionId):
            dict["type"] = "model-picker-dismissed"
            dict["sessionId"] = sessionId
        case .nativeChatAction(let sessionId, let action, let payloadJSON):
            dict["type"] = "native-chat-action"
            dict["sessionId"] = sessionId
            dict["action"] = action
            dict["payloadJson"] = payloadJSON
        case .pairingBannerAction(let action):
            dict["type"] = "pairing-banner-action"
            dict["action"] = action
        }
        guard let data = try? JSONSerialization.data(withJSONObject: dict) else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }
}

public enum MobileContainerProtocol {
    private static let runtimeIdPattern = MobileBridgeGeneratedContract.runtimeIdPattern
    private static let requestIdPattern = MobileBridgeGeneratedContract.requestIdPattern
    private static let resourceIdPattern = MobileBridgeGeneratedContract.resourceIdPattern
    private static let cssColorPattern = MobileBridgeGeneratedContract.cssColorPattern

    public static func isValidRuntimeId(_ value: String) -> Bool {
        value.range(of: runtimeIdPattern, options: .regularExpression) != nil
    }

    public static func isValidResourceId(_ value: String) -> Bool {
        value.range(of: resourceIdPattern, options: .regularExpression) != nil
    }

    public static func externalURL(_ raw: String) -> URL? {
        guard !raw.isEmpty, raw.utf8.count <= 8192,
              let components = URLComponents(string: raw),
              let scheme = components.scheme?.lowercased(),
              ["https", "http", "mailto", "tel"].contains(scheme),
              components.user == nil,
              components.password == nil,
              let url = components.url
        else {
            return nil
        }
        if (scheme == "https" || scheme == "http") {
            guard let host = components.host?.lowercased(), !host.isEmpty else {
                return nil
            }
            let origin: String
            if let port = components.port, port != (scheme == "https" ? 443 : 80) {
                origin = "\(scheme)://\(host):\(port)"
            } else {
                origin = "\(scheme)://\(host)"
            }
            if origin == MobileContainerConstants.origin {
                return nil
            }
            let authorityPrefix = raw.components(separatedBy: "/").prefix(3).joined(separator: "/")
            if authorityPrefix.contains("@") {
                return nil
            }
        }
        return url
    }

    public static func navigationDisposition(url: String, isTopFrame: Bool, isInitial: Bool) -> MobileNavigationDisposition {
        if !isTopFrame {
            if url == "about:blank" || url == "about:srcdoc" || url.hasPrefix("blob:") || url.hasPrefix("data:") {
                return .allow
            }
            return .reject
        }
        if isInitial && (url == "about:blank" || url == "\(MobileContainerConstants.origin)/") {
            return .allow
        }
        return externalURL(url) != nil ? .external : .reject
    }

    public static func pairingServerURL(_ raw: String, allowDebugLoopback: Bool = false) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.utf8.count <= 2048 else {
            return nil
        }
        let authorityPrefix = trimmed.components(separatedBy: "/").prefix(3).joined(separator: "/")
        guard !authorityPrefix.contains("@"),
              var components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              let host = components.host?.lowercased(),
              !host.isEmpty,
              host != "opencraft.invalid",
              components.user == nil,
              components.password == nil,
              components.query == nil,
              components.fragment == nil
        else {
            return nil
        }

        let isLoopback = host == "127.0.0.1" || host == "localhost" || host == "::1"
        let allowLoopback = allowDebugLoopback && isLoopback

        switch scheme {
        case "wss":
            components.scheme = "wss"
            components.host = host
            if components.path.isEmpty {
                components.path = "/"
            }
            return components.url?.absoluteString
        case "https":
            components.scheme = "wss"
            components.host = host
            if components.path.isEmpty || components.path == "/" {
                components.path = "/appserver"
            }
            return components.url?.absoluteString
        case "ws" where allowLoopback:
            components.scheme = "ws"
            components.host = host
            if components.path.isEmpty {
                components.path = "/"
            }
            return components.url?.absoluteString
        case "http" where allowLoopback:
            components.scheme = "ws"
            components.host = host
            if components.path.isEmpty || components.path == "/" {
                components.path = "/appserver"
            }
            return components.url?.absoluteString
        default:
            return nil
        }
    }

    private static let relayMachineIdPattern = #"^[A-Za-z0-9_-]{8,128}$"#
    private static let relayPairCodePattern = #"^[A-Za-z0-9-]{4,32}$"#
    private static let relayClaimTicketPattern = #"^[A-Za-z0-9_-]{16,1536}$"#
    private static let relaySharePathPattern = #"^/s/[A-Za-z0-9_-]{38,160}$"#

    private static func isAllowedRelayOrigin(_ raw: String, allowDebugLoopback: Bool) -> Bool {
        let authorityPrefix = raw.components(separatedBy: "/").prefix(3).joined(separator: "/")
        guard !authorityPrefix.contains("@"),
              let components = URLComponents(string: raw),
              components.user == nil,
              components.password == nil,
              components.query == nil,
              components.fragment == nil,
              let scheme = components.scheme?.lowercased(),
              let host = components.host?.lowercased(),
              !host.isEmpty,
              host != "opencraft.invalid"
        else {
            return false
        }
        if scheme == "https" {
            return true
        }
        let isLoopback = host == "127.0.0.1" || host == "localhost" || host == "::1"
        return scheme == "http" && allowDebugLoopback && isLoopback
    }

    private static func fragmentParams(_ fragment: String?) -> [String: String] {
        guard let fragment, !fragment.isEmpty else { return [:] }
        var parser = URLComponents()
        parser.query = fragment
        var map: [String: String] = [:]
        for item in parser.queryItems ?? [] {
            map[item.name] = item.value ?? ""
        }
        return map
    }

    public static func parseInboundLink(_ raw: String, allowDebugLoopback: Bool = MobileContentSource.defaultAllowDebugLoopback) -> MobileInboundLink? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              trimmed.utf8.count <= MobileBridgeGeneratedContract.maxInboundUrlBytes,
              trimmed.unicodeScalars.allSatisfy({ $0.value >= 0x20 && $0.value != 0x7f })
        else {
            return nil
        }
        if trimmed.lowercased().hasPrefix("opencraft:") {
            guard let components = URLComponents(string: trimmed),
                  components.scheme?.lowercased() == "opencraft",
                  components.user == nil,
                  components.password == nil
            else {
                return nil
            }
            let hostAction = (components.host ?? "").lowercased()
            let pathAction = components.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
            if !hostAction.isEmpty && !pathAction.isEmpty {
                return nil
            }
            let action = hostAction.isEmpty ? pathAction : hostAction
            let items = components.queryItems ?? []

            if action == "pair", items.contains(where: { $0.name == "m" }) {
                let machineId = items.first(where: { $0.name == "m" })?.value ?? ""
                let relay = items.first(where: { $0.name == "relay" })?.value ?? ""
                let code = fragmentParams(components.fragment)["code"] ?? ""
                guard machineId.range(of: relayMachineIdPattern, options: .regularExpression) != nil,
                      code.range(of: relayPairCodePattern, options: .regularExpression) != nil,
                      !relay.isEmpty,
                      isAllowedRelayOrigin(relay, allowDebugLoopback: allowDebugLoopback)
                else {
                    return nil
                }
                return .inboundLink(rawUrl: trimmed)
            }

            guard components.fragment == nil,
                  items.count == 1,
                  items[0].name == "url",
                  let nestedRaw = items[0].value?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !nestedRaw.isEmpty,
                  !nestedRaw.lowercased().hasPrefix("opencraft:")
            else {
                return nil
            }
            switch action {
            case "source":
                guard let selfHosted = try? MobileContentSource.selfHosted(from: nestedRaw, allowDebugLoopback: allowDebugLoopback),
                      case .selfHosted(let url) = selfHosted
                else {
                    return nil
                }
                return .prefillSelfHostedSource(url: url.absoluteString)
            case "pair", "connect":
                guard let wsURL = pairingServerURL(nestedRaw, allowDebugLoopback: false) else {
                    return nil
                }
                return .pairServer(url: wsURL)
            default:
                return nil
            }
        }

        // Cloud Relay HTTPS QR pairing (`/pair?m=...#code=...`), Personal Hub claim (`/claim#ticket=...`),
        // and collaborator share (`/s/<token>`) links:
        let authorityPrefix = trimmed.components(separatedBy: "/").prefix(3).joined(separator: "/")
        if !authorityPrefix.contains("@"),
           let components = URLComponents(string: trimmed),
           components.user == nil,
           components.password == nil,
           let scheme = components.scheme?.lowercased(),
           let host = components.host?.lowercased(),
           !host.isEmpty,
           host != "opencraft.invalid" {
            let isLoopback = host == "127.0.0.1" || host == "localhost" || host == "::1" || host.hasSuffix(".test")
            let allowedScheme = scheme == "https" || (scheme == "http" && allowDebugLoopback && isLoopback)
            if allowedScheme {
                let trimmedPath = components.path.replacingOccurrences(of: #"/+$"#, with: "", options: .regularExpression)
                let pathname = trimmedPath.isEmpty ? "/" : trimmedPath
                let queryItems = components.queryItems ?? []
                let hash = fragmentParams(components.fragment)

                if pathname == "/pair" {
                    let machineId = queryItems.first(where: { $0.name == "m" })?.value ?? ""
                    let code = hash["code"] ?? ""
                    let validKeys = queryItems.allSatisfy { ["m", "relay", "approval"].contains($0.name) }
                    let validRelay: Bool = {
                        guard let relay = queryItems.first(where: { $0.name == "relay" })?.value else { return true }
                        return isAllowedRelayOrigin(relay, allowDebugLoopback: allowDebugLoopback)
                    }()
                    if validKeys,
                       validRelay,
                       machineId.range(of: relayMachineIdPattern, options: .regularExpression) != nil,
                       code.range(of: relayPairCodePattern, options: .regularExpression) != nil {
                        return .inboundLink(rawUrl: trimmed)
                    }
                    return nil
                }

                if pathname == "/claim" {
                    let ticket = hash["ticket"] ?? ""
                    if components.query == nil,
                       ticket.range(of: relayClaimTicketPattern, options: .regularExpression) != nil {
                        return .pairServer(url: trimmed)
                    }
                    return nil
                }

                if pathname.range(of: relaySharePathPattern, options: .regularExpression) != nil {
                    let validKeys = queryItems.allSatisfy { $0.name == "relay" }
                    let validRelay: Bool = {
                        guard let relay = queryItems.first(where: { $0.name == "relay" })?.value else { return true }
                        return isAllowedRelayOrigin(relay, allowDebugLoopback: allowDebugLoopback)
                    }()
                    if validKeys && validRelay && components.fragment == nil {
                        return .inboundLink(rawUrl: trimmed)
                    }
                    return nil
                }
            }
        }

        if let wsURL = pairingServerURL(trimmed, allowDebugLoopback: false) {
            return .pairServer(url: wsURL)
        }

        return nil
    }

    public static func parseRequest(_ raw: String, expectedRuntimeId: String) -> MobileContainerRequest? {
        guard raw.utf8.count <= 4_194_304,
              isValidRuntimeId(expectedRuntimeId),
              let data = raw.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let version = object["version"] as? Int,
              version == MobileContainerConstants.version,
              let runtimeId = object["runtimeId"] as? String,
              runtimeId == expectedRuntimeId,
              let type = object["type"] as? String
        else {
            return nil
        }
        let isLargePayloadAllowed = (type == "native-chat-present" || type == "native-chat-update")
        if !isLargePayloadAllowed && raw.utf8.count > 65536 {
            return nil
        }

        switch type {
        case "ready":
            return .ready
        case "source-settings":
            return .sourceSettings
        case "scan-qr":
            return .scanQR
        case "startup-error":
            return .startupError
        case "reload":
            return .reload
        case "resource":
            guard let requestId = object["requestId"] as? String,
                  let resourceId = object["resourceId"] as? String,
                  requestId.range(of: requestIdPattern, options: .regularExpression) != nil,
                  isValidResourceId(resourceId)
            else {
                return nil
            }
            return .resource(requestId: requestId, resourceId: resourceId)
        case "navigation":
            guard let canGoBackValue = object["canGoBack"],
                  CFGetTypeID(canGoBackValue as CFTypeRef) == CFBooleanGetTypeID(),
                  let canGoBack = canGoBackValue as? Bool
            else {
                return nil
            }
            return .navigation(canGoBack: canGoBack)
        case "external":
            guard let urlString = object["url"] as? String,
                  let url = externalURL(urlString)
            else {
                return nil
            }
            return .external(url: url)
        case "appearance":
            guard let themeRaw = object["resolvedTheme"] as? String,
                  let theme = MobileAppearance.Theme(rawValue: themeRaw),
                  let edgeColor = object["edgeBackgroundColor"] as? String,
                  edgeColor.utf8.count <= 100,
                  edgeColor.range(of: cssColorPattern, options: .regularExpression) != nil
            else {
                return nil
            }
            var parsedDensity: MobileAppearance.UiDensity?
            if let densityRaw = object["uiDensity"] {
                guard let densityStr = densityRaw as? String,
                      let density = MobileAppearance.UiDensity(rawValue: densityStr)
                else {
                    return nil
                }
                parsedDensity = density
            }
            return .appearance(MobileAppearance(resolvedTheme: theme, edgeBackgroundColor: edgeColor, uiDensity: parsedDensity))
        case "haptic":
            guard let style = object["style"] as? String,
                  ["selection", "light", "warning"].contains(style)
            else {
                return nil
            }
            return .haptic(style: style)
        case "surface-state":
            guard let surface = object["surface"] as? String,
                  ["welcome", "workbench"].contains(surface)
            else {
                return nil
            }
            return .surfaceState(surface: surface)
        case "confirm-dialog":
            guard let requestId = object["requestId"] as? String,
                  requestId.range(of: requestIdPattern, options: .regularExpression) != nil,
                  let title = object["title"] as? String, !title.isEmpty, title.count <= 240,
                  let confirmLabel = object["confirmLabel"] as? String, !confirmLabel.isEmpty, confirmLabel.count <= 80,
                  let cancelLabel = object["cancelLabel"] as? String, !cancelLabel.isEmpty, cancelLabel.count <= 80
            else {
                return nil
            }
            let message = object["message"] as? String
            if let message, message.count > 600 { return nil }
            var destructive = false
            if let destructiveRaw = object["destructive"] {
                guard CFGetTypeID(destructiveRaw as CFTypeRef) == CFBooleanGetTypeID(),
                      let flag = destructiveRaw as? Bool else { return nil }
                destructive = flag
            }
            return .confirmDialog(
                requestId: requestId,
                title: title,
                message: message,
                confirmLabel: confirmLabel,
                cancelLabel: cancelLabel,
                destructive: destructive
            )
        case "action-sheet":
            guard let requestId = object["requestId"] as? String,
                  requestId.range(of: requestIdPattern, options: .regularExpression) != nil,
                  let cancelLabel = object["cancelLabel"] as? String, !cancelLabel.isEmpty, cancelLabel.count <= 80,
                  let rawActions = object["actions"] as? [[String: Any]],
                  !rawActions.isEmpty, rawActions.count <= 16
            else {
                return nil
            }
            let title = object["title"] as? String
            if let title, title.count > 240 { return nil }
            let message = object["message"] as? String
            if let message, message.count > 600 { return nil }
            var parsedActions: [MobileActionSheetItem] = []
            parsedActions.reserveCapacity(rawActions.count)
            for item in rawActions {
                guard let id = item["id"] as? String, !id.isEmpty, id.count <= 80,
                      let label = item["label"] as? String, !label.isEmpty, label.count <= 120
                else {
                    return nil
                }
                var destructive = false
                if let d = item["destructive"] {
                    guard CFGetTypeID(d as CFTypeRef) == CFBooleanGetTypeID(), let flag = d as? Bool else { return nil }
                    destructive = flag
                }
                var disabled = false
                if let dis = item["disabled"] {
                    guard CFGetTypeID(dis as CFTypeRef) == CFBooleanGetTypeID(), let flag = dis as? Bool else { return nil }
                    disabled = flag
                }
                parsedActions.append(MobileActionSheetItem(id: id, label: label, destructive: destructive, disabled: disabled))
            }
            var parsedAnchor: MobileAnchorRect?
            if let anchorRaw = object["anchorRect"] {
                guard let dict = anchorRaw as? [String: Any],
                      let x = (dict["x"] as? NSNumber)?.doubleValue, x.isFinite,
                      let y = (dict["y"] as? NSNumber)?.doubleValue, y.isFinite,
                      let width = (dict["width"] as? NSNumber)?.doubleValue, width.isFinite, width > 0,
                      let height = (dict["height"] as? NSNumber)?.doubleValue, height.isFinite, height > 0
                else {
                    return nil
                }
                parsedAnchor = MobileAnchorRect(x: x, y: y, width: width, height: height)
            }
            return .actionSheet(requestId: requestId, title: title, message: message, cancelLabel: cancelLabel, actions: parsedActions, anchorRect: parsedAnchor)
        case "notification-permission":
            guard let requestId = object["requestId"] as? String,
                  requestId.range(of: requestIdPattern, options: .regularExpression) != nil,
                  let promptRaw = object["prompt"],
                  CFGetTypeID(promptRaw as CFTypeRef) == CFBooleanGetTypeID(),
                  let prompt = promptRaw as? Bool
            else {
                return nil
            }
            return .notificationPermission(requestId: requestId, prompt: prompt)
        case "notify":
            guard let notificationId = object["notificationId"] as? String, !notificationId.isEmpty, notificationId.count <= 180,
                  let title = object["title"] as? String, !title.isEmpty, title.count <= 240,
                  let body = object["body"] as? String, body.count <= 600,
                  let hostId = object["hostId"] as? String, !hostId.isEmpty, hostId.count <= 180,
                  let threadId = object["threadId"] as? String, !threadId.isEmpty, threadId.count <= 180,
                  let turnId = object["turnId"] as? String, !turnId.isEmpty, turnId.count <= 180,
                  let status = object["status"] as? String,
                  ["completed", "failed", "interrupted"].contains(status)
            else {
                return nil
            }
            return .notify(
                notificationId: notificationId,
                title: title,
                body: body,
                hostId: hostId,
                threadId: threadId,
                turnId: turnId,
                status: status
            )
        case "dismiss-notifications":
            return .dismissNotifications
        case "model-picker-present", "model-picker-update":
            guard let sessionId = object["sessionId"] as? String,
                  sessionId.range(of: requestIdPattern, options: .regularExpression) != nil,
                  let vmDict = object["viewModel"] as? [String: Any],
                  let vmData = try? JSONSerialization.data(withJSONObject: vmDict),
                  let vmJSON = String(data: vmData, encoding: .utf8)
            else {
                return nil
            }
            return type == "model-picker-present"
                ? .modelPickerPresent(sessionId: sessionId, viewModelJSON: vmJSON)
                : .modelPickerUpdate(sessionId: sessionId, viewModelJSON: vmJSON)
        case "model-picker-dismiss":
            guard let sessionId = object["sessionId"] as? String,
                  sessionId.range(of: requestIdPattern, options: .regularExpression) != nil
            else {
                return nil
            }
            return .modelPickerDismiss(sessionId: sessionId)
        case "native-chat-present", "native-chat-update":
            guard let sessionId = object["sessionId"] as? String,
                  sessionId.range(of: requestIdPattern, options: .regularExpression) != nil,
                  let vmDict = object["viewModel"] as? [String: Any],
                  let vmData = try? JSONSerialization.data(withJSONObject: vmDict),
                  let vmJSON = String(data: vmData, encoding: .utf8)
            else {
                return nil
            }
            var parsedStageRect: MobileAnchorRect?
            if let stageRaw = object["stageRect"] {
                guard let dict = stageRaw as? [String: Any],
                      let x = (dict["x"] as? NSNumber)?.doubleValue, x.isFinite,
                      let y = (dict["y"] as? NSNumber)?.doubleValue, y.isFinite,
                      let width = (dict["width"] as? NSNumber)?.doubleValue, width.isFinite, width > 0,
                      let height = (dict["height"] as? NSNumber)?.doubleValue, height.isFinite, height > 0
                else {
                    return nil
                }
                parsedStageRect = MobileAnchorRect(x: x, y: y, width: width, height: height)
            }
            return type == "native-chat-present"
                ? .nativeChatPresent(sessionId: sessionId, stageRect: parsedStageRect, viewModelJSON: vmJSON)
                : .nativeChatUpdate(sessionId: sessionId, stageRect: parsedStageRect, viewModelJSON: vmJSON)
        case "native-chat-dismiss":
            guard let sessionId = object["sessionId"] as? String,
                  sessionId.range(of: requestIdPattern, options: .regularExpression) != nil
            else {
                return nil
            }
            return .nativeChatDismiss(sessionId: sessionId)
        case "switch-bundled-shell":
            guard let mode = object["mode"] as? String,
                  mode == "pure-native" || mode == "web"
            else {
                return nil
            }
            return .switchBundledShell(mode: mode)
        case "pairing-banner-sync":
            guard let visibleRaw = object["visible"],
                  CFGetTypeID(visibleRaw as CFTypeRef) == CFBooleanGetTypeID(),
                  let visible = visibleRaw as? Bool
            else {
                return nil
            }
            if !visible {
                return .pairingBannerSync(visible: false, tone: nil, title: nil, message: nil, actionLabel: nil, actionKind: nil, dismissible: false)
            }
            guard let title = object["title"] as? String, !title.isEmpty, title.count <= 240 else {
                return nil
            }
            let tone = object["tone"] as? String
            if let tone, !["info", "success", "warning", "danger"].contains(tone) {
                return nil
            }
            let message = object["message"] as? String
            if let message, message.count > 600 {
                return nil
            }
            let actionLabel = object["actionLabel"] as? String
            if let actionLabel, actionLabel.count > 80 {
                return nil
            }
            let actionKind = object["actionKind"] as? String
            if let actionKind, !["dismiss", "switch-computer"].contains(actionKind) {
                return nil
            }
            var dismissible = false
            if let disRaw = object["dismissible"] {
                guard CFGetTypeID(disRaw as CFTypeRef) == CFBooleanGetTypeID(), let disFlag = disRaw as? Bool else {
                    return nil
                }
                dismissible = disFlag
            }
            return .pairingBannerSync(
                visible: true,
                tone: tone,
                title: title,
                message: message,
                actionLabel: actionLabel,
                actionKind: actionKind,
                dismissible: dismissible
            )
        default:
            return nil
        }
    }
}

public enum CSSColorParser {
    public static func parse(_ raw: String) -> UIColor? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("#") {
            return parseHex(String(trimmed.dropFirst()))
        }
        if trimmed.lowercased().hasPrefix("rgb") {
            return parseRGBFunction(trimmed)
        }
        return nil
    }

    private static func parseHex(_ hex: String) -> UIColor? {
        let chars = Array(hex)
        let expanded: String
        switch chars.count {
        case 3:
            expanded = chars.map { "\($0)\($0)" }.joined() + "ff"
        case 4:
            expanded = chars.map { "\($0)\($0)" }.joined()
        case 6:
            expanded = hex + "ff"
        case 8:
            expanded = hex
        default:
            return nil
        }
        guard let rgba = UInt64(expanded, radix: 16) else {
            return nil
        }
        let r = CGFloat((rgba >> 24) & 0xff) / 255.0
        let g = CGFloat((rgba >> 16) & 0xff) / 255.0
        let b = CGFloat((rgba >> 8) & 0xff) / 255.0
        let a = CGFloat(rgba & 0xff) / 255.0
        return UIColor(red: r, green: g, blue: b, alpha: a)
    }

    private static func parseRGBFunction(_ text: String) -> UIColor? {
        guard let openIndex = text.firstIndex(of: "("),
              let closeIndex = text.lastIndex(of: ")"),
              openIndex < closeIndex
        else {
            return nil
        }
        let body = text[text.index(after: openIndex)..<closeIndex]
            .replacingOccurrences(of: "/", with: " ")
            .replacingOccurrences(of: ",", with: " ")
        let tokens = body.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        guard tokens.count == 3 || tokens.count == 4 else {
            return nil
        }
        func channel(_ token: String) -> CGFloat? {
            if token.hasSuffix("%"), let pct = Double(token.dropLast()) {
                return CGFloat(max(0, min(100, pct)) / 100.0)
            }
            if let num = Double(token) {
                return CGFloat(max(0, min(255, num)) / 255.0)
            }
            return nil
        }
        func alpha(_ token: String) -> CGFloat? {
            if token.hasSuffix("%"), let pct = Double(token.dropLast()) {
                return CGFloat(max(0, min(100, pct)) / 100.0)
            }
            if let num = Double(token) {
                return CGFloat(max(0, min(1, num)))
            }
            return nil
        }
        guard let r = channel(tokens[0]),
              let g = channel(tokens[1]),
              let b = channel(tokens[2])
        else {
            return nil
        }
        let a = tokens.count == 4 ? (alpha(tokens[3]) ?? 1.0) : 1.0
        return UIColor(red: r, green: g, blue: b, alpha: a)
    }
}

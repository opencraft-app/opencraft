// GENERATED FILE - DO NOT EDIT. Run `npm run generate:mobile-bridge` to update.
import Foundation

public enum MobileBridgeGeneratedContract {
    public static let version: Int = 1
    public static let origin: String = "https://opencraft.invalid"
    public static let contentSourceKey: String = "opencraft.mobile.content-source.v1"
    public static let maxMessageBytes: Int = 65536
    public static let maxInboundUrlBytes: Int = 4096
    public static let maxExternalUrlBytes: Int = 8192
    public static let maxContentSourceUrlBytes: Int = 2048
    public static let maxShortTextLength: Int = 240
    public static let maxOptionalTextLength: Int = 600
    public static let maxLabelLength: Int = 80
    public static let maxActionItems: Int = 16

    public static let runtimeIdPattern: String = #"^[a-zA-Z0-9-]{1,80}$"#
    public static let requestIdPattern: String = #"^[1-9][0-9]{0,8}$"#
    public static let resourceIdPattern: String = #"^[a-f0-9]{64}$"#
    public static let apkFileNamePattern: String = #"^[A-Za-z0-9._-]{1,120}\\.apk$"#
    public static let cssColorPattern: String = #"^(?:#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})|rgba?\\([\\d\\s.,%]+\\))$"#

    public static let requestTypes: Set<String> = ["ready", "source-settings", "scan-qr", "startup-error", "reload", "resource", "navigation", "external", "appearance", "surface-state", "haptic", "confirm-dialog", "action-sheet", "notification-permission", "notify", "dismiss-notifications", "model-picker-present", "model-picker-update", "model-picker-dismiss", "native-chat-present", "native-chat-update", "native-chat-dismiss", "switch-bundled-shell", "pairing-banner-sync", "apk-update-download", "apk-update-cancel", "apk-update-install"]
    public static let eventTypes: Set<String> = ["back", "visibility", "pair", "inbound-link", "navigate-settings", "theme-preference", "confirm-dialog-result", "action-sheet-result", "notification-permission-result", "notification-click", "model-picker-action", "model-picker-dismissed", "pairing-banner-action", "native-chat-action", "apk-update-progress", "apk-update-result"]
    public static let hapticStyles: Set<String> = ["selection", "light", "warning"]
    public static let surfaceStates: Set<String> = ["welcome", "workbench"]
    public static let resolvedThemes: Set<String> = ["light", "dark"]
    public static let themePreferences: Set<String> = ["light", "dark", "system"]
    public static let turnStatuses: Set<String> = ["completed", "failed", "interrupted"]
    public static let notificationPermissions: Set<String> = ["default", "granted", "denied"]
    public static let externalAllowedSchemes: Set<String> = ["https", "http", "mailto", "tel"]
    public static let inboundAllowedSchemes: Set<String> = ["opencraft", "https", "wss"]
    public static let inboundLoopbackSchemes: Set<String> = ["http", "ws"]
}

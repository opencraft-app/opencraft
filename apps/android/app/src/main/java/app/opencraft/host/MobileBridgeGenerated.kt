// GENERATED FILE - DO NOT EDIT. Run `npm run generate:mobile-bridge` to update.
package app.opencraft.host

object MobileBridgeGenerated {
    const val VERSION: Int = 1
    const val ORIGIN: String = "https://opencraft.invalid"
    const val CONTENT_SOURCE_KEY: String = "opencraft.mobile.content-source.v1"
    const val MAX_MESSAGE_BYTES: Int = 65536
    const val MAX_INBOUND_URL_BYTES: Int = 4096
    const val MAX_EXTERNAL_URL_BYTES: Int = 8192
    const val MAX_CONTENT_SOURCE_URL_BYTES: Int = 2048
    const val MAX_SHORT_TEXT_LENGTH: Int = 240
    const val MAX_OPTIONAL_TEXT_LENGTH: Int = 600
    const val MAX_LABEL_LENGTH: Int = 80
    const val MAX_ACTION_ITEMS: Int = 16

    val RUNTIME_ID_REGEX = Regex("^[a-zA-Z0-9-]{1,80}$")
    val REQUEST_ID_REGEX = Regex("^[1-9][0-9]{0,8}$")
    val RESOURCE_ID_REGEX = Regex("^[a-f0-9]{64}$")
    val APK_FILE_NAME_REGEX = Regex("^[A-Za-z0-9._-]{1,120}\\.apk$", RegexOption.IGNORE_CASE)
    val CSS_COLOR_REGEX = Regex("^(?:#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})|rgba?\\([\\d\\s.,%]+\\))$")

    val REQUEST_TYPES: Set<String> = setOf("ready", "source-settings", "scan-qr", "startup-error", "reload", "resource", "navigation", "external", "appearance", "surface-state", "haptic", "confirm-dialog", "action-sheet", "notification-permission", "notify", "dismiss-notifications", "model-picker-present", "model-picker-update", "model-picker-dismiss", "native-chat-present", "native-chat-update", "native-chat-dismiss", "switch-bundled-shell", "pairing-banner-sync", "apk-update-download", "apk-update-cancel", "apk-update-install")
    val EVENT_TYPES: Set<String> = setOf("back", "visibility", "pair", "inbound-link", "navigate-settings", "theme-preference", "confirm-dialog-result", "action-sheet-result", "notification-permission-result", "notification-click", "model-picker-action", "model-picker-dismissed", "pairing-banner-action", "native-chat-action", "apk-update-progress", "apk-update-result")
    val HAPTIC_STYLES: Set<String> = setOf("selection", "light", "warning")
    val SURFACE_STATES: Set<String> = setOf("welcome", "workbench")
    val RESOLVED_THEMES: Set<String> = setOf("light", "dark")
    val THEME_PREFERENCES: Set<String> = setOf("light", "dark", "system")
    val TURN_STATUSES: Set<String> = setOf("completed", "failed", "interrupted")
    val NOTIFICATION_PERMISSIONS: Set<String> = setOf("default", "granted", "denied")
    val APK_UPDATE_PHASES: Set<String> = setOf("downloaded", "installing", "cancelled", "error")
    val APK_UPDATE_ERROR_CODES: Set<String> = setOf("download-failed", "checksum-mismatch", "install-failed")
    val EXTERNAL_ALLOWED_SCHEMES: Set<String> = setOf("https", "http", "mailto", "tel")
    val INBOUND_ALLOWED_SCHEMES: Set<String> = setOf("opencraft", "https", "wss")
    val INBOUND_LOOPBACK_SCHEMES: Set<String> = setOf("http", "ws")
}

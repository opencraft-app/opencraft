package app.opencraft.host

import android.graphics.Color
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

object MobileContainerConstants {
    const val VERSION = 1
    const val ORIGIN = "https://opencraft.invalid"
}

enum class MobileNavigationDisposition {
    ALLOW,
    EXTERNAL,
    REJECT,
}

data class MobileAppearance(
    val resolvedTheme: Theme,
    val edgeBackgroundColor: String,
) {
    enum class Theme(val wire: String) {
        LIGHT("light"),
        DARK("dark");

        companion object {
            fun fromWire(raw: String): Theme? = entries.firstOrNull { it.wire == raw }
        }
    }

    val colorInt: Int?
        get() = CssColorParser.parse(edgeBackgroundColor)
}

data class MobileActionSheetItem(
    val id: String,
    val label: String,
    val destructive: Boolean = false,
    val disabled: Boolean = false,
)

data class MobileStageRect(
    val x: Double,
    val y: Double,
    val width: Double,
    val height: Double,
)

sealed interface MobileInboundLink {
    data class PairServer(val url: String) : MobileInboundLink
    data class PrefillSelfHostedSource(val url: String) : MobileInboundLink
}

sealed interface MobileContainerRequest {
    data object Ready : MobileContainerRequest
    data object SourceSettings : MobileContainerRequest
    data object ScanQR : MobileContainerRequest
    data object StartupError : MobileContainerRequest
    data object Reload : MobileContainerRequest
    data class Resource(val requestId: String, val resourceId: String) : MobileContainerRequest
    data class Navigation(val canGoBack: Boolean) : MobileContainerRequest
    data class External(val url: String) : MobileContainerRequest
    data class Appearance(val appearance: MobileAppearance) : MobileContainerRequest
    data class Haptic(val style: String) : MobileContainerRequest
    data class SurfaceState(val surface: String) : MobileContainerRequest
    data class ConfirmDialog(
        val requestId: String,
        val title: String,
        val message: String?,
        val confirmLabel: String,
        val cancelLabel: String,
        val destructive: Boolean,
    ) : MobileContainerRequest

    data class ActionSheet(
        val requestId: String,
        val title: String?,
        val message: String?,
        val cancelLabel: String,
        val actions: List<MobileActionSheetItem>,
    ) : MobileContainerRequest

    data class NotificationPermission(val requestId: String, val prompt: Boolean) : MobileContainerRequest
    data class Notify(
        val notificationId: String,
        val title: String,
        val body: String,
        val hostId: String,
        val threadId: String,
        val turnId: String,
        val status: String,
    ) : MobileContainerRequest

    data object DismissNotifications : MobileContainerRequest
    data class ModelPickerPresent(val sessionId: String, val viewModelJson: String) : MobileContainerRequest
    data class ModelPickerUpdate(val sessionId: String, val viewModelJson: String) : MobileContainerRequest
    data class ModelPickerDismiss(val sessionId: String) : MobileContainerRequest

    data class NativeChatPresent(
        val sessionId: String,
        val stageRect: MobileStageRect?,
        val viewModelJson: String,
    ) : MobileContainerRequest

    data class NativeChatUpdate(
        val sessionId: String,
        val stageRect: MobileStageRect?,
        val viewModelJson: String,
    ) : MobileContainerRequest

    data class NativeChatDismiss(val sessionId: String) : MobileContainerRequest
    data class SwitchBundledShell(val mode: String) : MobileContainerRequest
    data class PairingBannerSync(
        val visible: Boolean,
        val tone: String? = null,
        val title: String? = null,
        val message: String? = null,
        val actionLabel: String? = null,
        val actionKind: String? = null,
        val dismissible: Boolean? = null,
    ) : MobileContainerRequest

    data class ApkUpdateDownload(
        val requestId: String,
        val url: String,
        val sha256: String,
        val size: Long,
        val fileName: String,
    ) : MobileContainerRequest

    data class ApkUpdateCancel(val requestId: String) : MobileContainerRequest
    data class ApkUpdateInstall(
        val requestId: String,
        val fileName: String,
        val sha256: String,
        val size: Long,
    ) : MobileContainerRequest
}

sealed interface MobileContainerEvent {
    data object Back : MobileContainerEvent
    data class Visibility(val active: Boolean) : MobileContainerEvent
    data class Pair(val url: String) : MobileContainerEvent
    data class InboundLink(val rawUrl: String) : MobileContainerEvent
    data class NavigateSettings(val section: String) : MobileContainerEvent
    data class ThemePreference(val preference: String) : MobileContainerEvent
    data class ConfirmDialogResult(val requestId: String, val confirmed: Boolean) : MobileContainerEvent
    data class ActionSheetResult(val requestId: String, val actionId: String?) : MobileContainerEvent
    data class NotificationPermissionResult(val requestId: String, val permission: String) : MobileContainerEvent
    data class NotificationClick(
        val notificationId: String,
        val hostId: String,
        val threadId: String,
        val turnId: String,
        val status: String,
    ) : MobileContainerEvent

    data class ModelPickerAction(val sessionId: String, val action: String, val value: String?) : MobileContainerEvent
    data class ModelPickerDismissed(val sessionId: String) : MobileContainerEvent
    data class PairingBannerAction(val action: String) : MobileContainerEvent
    data class NativeChatAction(
        val sessionId: String,
        val action: String,
        val payloadJson: String,
    ) : MobileContainerEvent
    data class ApkUpdateProgress(
        val requestId: String,
        val bytesDownloaded: Long,
        val totalBytes: Long,
    ) : MobileContainerEvent

    data class ApkUpdateResult(
        val requestId: String,
        val phase: String,
        val errorCode: String? = null,
        val errorMessage: String? = null,
    ) : MobileContainerEvent

    fun serializedPayload(runtimeId: String): String {
        val obj = JSONObject()
        obj.put("version", MobileContainerConstants.VERSION)
        obj.put("runtimeId", runtimeId)
        obj.put(
            "capabilities",
            JSONObject()
                .put("valdi", true)
                .put("valdiNativeOverlay", false)
                .put("valdiPairingOverlay", true)
                .put("valdiModelSheet", true)
                .put("valdiNativeChat", true)
                .put("valdiPureNativeShell", true)
                .put("qrScanner", true)
                .put("notifications", true),
        )
        when (this) {
            is Back -> obj.put("type", "back")
            is Visibility -> {
                obj.put("type", "visibility")
                obj.put("active", active)
            }
            is Pair -> {
                obj.put("type", "pair")
                obj.put("url", url)
            }
            is InboundLink -> {
                obj.put("type", "inbound-link")
                obj.put("rawUrl", rawUrl)
            }
            is NavigateSettings -> {
                obj.put("type", "navigate-settings")
                obj.put("section", section)
            }
            is ThemePreference -> {
                obj.put("type", "theme-preference")
                obj.put("preference", preference)
            }
            is ConfirmDialogResult -> {
                obj.put("type", "confirm-dialog-result")
                obj.put("requestId", requestId)
                obj.put("confirmed", confirmed)
            }
            is ActionSheetResult -> {
                obj.put("type", "action-sheet-result")
                obj.put("requestId", requestId)
                obj.put("actionId", actionId ?: JSONObject.NULL)
            }
            is NotificationPermissionResult -> {
                obj.put("type", "notification-permission-result")
                obj.put("requestId", requestId)
                obj.put("permission", permission)
            }
            is NotificationClick -> {
                obj.put("type", "notification-click")
                obj.put("notificationId", notificationId)
                obj.put("hostId", hostId)
                obj.put("threadId", threadId)
                obj.put("turnId", turnId)
                obj.put("status", status)
            }
            is ModelPickerAction -> {
                obj.put("type", "model-picker-action")
                obj.put("sessionId", sessionId)
                obj.put("action", action)
                if (value != null) obj.put("value", value)
            }
            is ModelPickerDismissed -> {
                obj.put("type", "model-picker-dismissed")
                obj.put("sessionId", sessionId)
            }
            is PairingBannerAction -> {
                obj.put("type", "pairing-banner-action")
                obj.put("action", action)
            }
            is NativeChatAction -> {
                obj.put("type", "native-chat-action")
                obj.put("sessionId", sessionId)
                obj.put("action", action)
                obj.put("payloadJson", payloadJson)
            }
            is ApkUpdateProgress -> {
                obj.put("type", "apk-update-progress")
                obj.put("requestId", requestId)
                obj.put("bytesDownloaded", bytesDownloaded)
                obj.put("totalBytes", totalBytes)
            }
            is ApkUpdateResult -> {
                obj.put("type", "apk-update-result")
                obj.put("requestId", requestId)
                obj.put("phase", phase)
                if (errorCode != null) obj.put("errorCode", errorCode)
                if (errorMessage != null) obj.put("errorMessage", errorMessage)
            }
        }
        return obj.toString()
    }
}

object MobileContainerProtocol {
    private val runtimeIdRegex = Regex("^[a-zA-Z0-9-]{1,80}$")
    private val requestIdRegex = Regex("^[1-9][0-9]{0,8}$")
    private val resourceIdRegex = Regex("^[a-f0-9]{64}$")
    private val sha256Regex = Regex("^[a-f0-9]{64}$")
    private val apkFileNameRegex = Regex("^[A-Za-z0-9._-]{1,120}\\.apk$", RegexOption.IGNORE_CASE)
    private val cssColorRegex = Regex("^(?:#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})|rgba?\\([\\d\\s.,%]+\\))$")
    private val relayMachineIdRegex = Regex("^[A-Za-z0-9_-]{8,128}$")
    private val relayPairCodeRegex = Regex("^[A-Za-z0-9-]{4,32}$")
    private val relayClaimTicketRegex = Regex("^[A-Za-z0-9_-]{16,1536}$")
    private val relaySharePathRegex = Regex("^/s/[A-Za-z0-9_-]{38,160}$")

    fun isValidRuntimeId(value: String): Boolean = runtimeIdRegex.matches(value)
    fun isValidResourceId(value: String): Boolean = resourceIdRegex.matches(value)

    fun externalUrl(raw: String): String? {
        if (raw.isEmpty() || raw.toByteArray(Charsets.UTF_8).size > 8192) return null
        val uri = try {
            URI(raw)
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
        if (scheme !in setOf("https", "http", "mailto", "tel") || uri.rawUserInfo != null) return null
        if (scheme == "https" || scheme == "http") {
            val host = uri.host?.lowercase(Locale.ROOT) ?: return null
            if (host.isEmpty()) return null
            val authorityPrefix = raw.split("/", limit = 4).take(3).joinToString("/")
            if (authorityPrefix.contains("@")) return null
            val defaultPort = if (scheme == "https") 443 else 80
            val origin = if (uri.port > 0 && uri.port != defaultPort) "$scheme://$host:${uri.port}" else "$scheme://$host"
            if (origin == MobileContainerConstants.ORIGIN) return null
        }
        return uri.toString()
    }

    fun navigationDisposition(url: String, isTopFrame: Boolean, isInitial: Boolean): MobileNavigationDisposition {
        if (!isTopFrame) {
            return if (url == "about:blank" || url == "about:srcdoc" || url.startsWith("blob:") || url.startsWith("data:")) {
                MobileNavigationDisposition.ALLOW
            } else {
                MobileNavigationDisposition.REJECT
            }
        }
        if (isInitial && (url == "about:blank" || url == "${MobileContainerConstants.ORIGIN}/")) {
            return MobileNavigationDisposition.ALLOW
        }
        return if (externalUrl(url) != null) MobileNavigationDisposition.EXTERNAL else MobileNavigationDisposition.REJECT
    }

    fun pairingServerUrl(raw: String, allowDebugLoopback: Boolean = false): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed.toByteArray(Charsets.UTF_8).size > 2048) return null
        val authorityPrefix = trimmed.split("/", limit = 4).take(3).joinToString("/")
        if (authorityPrefix.contains("@")) return null
        val uri = try {
            URI(trimmed)
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
        val host = uri.host?.lowercase(Locale.ROOT) ?: return null
        if (host.isEmpty() || host == "opencraft.invalid" || uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null) {
            return null
        }
        val isLoopback = host == "127.0.0.1" || host == "localhost" || host == "10.0.2.2" || host == "[::1]" || host == "::1"
        val allowLoopback = allowDebugLoopback && isLoopback
        val hostPart = if (host.contains(":") && !host.startsWith("[")) "[$host]" else host

        return when {
            scheme == "wss" -> {
                val portPart = if (uri.port > 0 && uri.port != 443) ":${uri.port}" else ""
                val path = uri.rawPath?.takeIf { it.isNotEmpty() } ?: "/"
                "wss://$hostPart$portPart$path"
            }
            scheme == "https" -> {
                val portPart = if (uri.port > 0 && uri.port != 443) ":${uri.port}" else ""
                val rawPath = uri.rawPath ?: ""
                val path = if (rawPath.isEmpty() || rawPath == "/") "/appserver" else rawPath
                "wss://$hostPart$portPart$path"
            }
            scheme == "ws" && allowLoopback -> {
                val portPart = if (uri.port > 0 && uri.port != 80) ":${uri.port}" else ""
                val path = uri.rawPath?.takeIf { it.isNotEmpty() } ?: "/"
                "ws://$hostPart$portPart$path"
            }
            scheme == "http" && allowLoopback -> {
                val portPart = if (uri.port > 0 && uri.port != 80) ":${uri.port}" else ""
                val rawPath = uri.rawPath ?: ""
                val path = if (rawPath.isEmpty() || rawPath == "/") "/appserver" else rawPath
                "ws://$hostPart$portPart$path"
            }
            else -> null
        }
    }

    private fun parseUrlEncodedPairs(raw: String?): List<Pair<String, String>> {
        if (raw.isNullOrEmpty()) return emptyList()
        return raw.split("&").filter { it.isNotEmpty() }.map { pair ->
            val eq = pair.indexOf('=')
            if (eq < 0) {
                URLDecoder.decode(pair, "UTF-8") to ""
            } else {
                URLDecoder.decode(pair.substring(0, eq), "UTF-8") to URLDecoder.decode(pair.substring(eq + 1), "UTF-8")
            }
        }
    }

    private fun isAllowedRelayOrigin(raw: String, allowDebugLoopback: Boolean): Boolean {
        val authorityPrefix = raw.split("/", limit = 4).take(3).joinToString("/")
        if (authorityPrefix.contains("@")) return false
        val uri = try {
            URI(raw)
        } catch (_: Exception) {
            return false
        }
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return false
        val host = uri.host?.lowercase(Locale.ROOT) ?: return false
        if (host.isEmpty() || host == "opencraft.invalid" || uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null) {
            return false
        }
        if (scheme == "https") return true
        val isLoopback = host == "127.0.0.1" || host == "localhost" || host == "10.0.2.2" || host == "[::1]" || host == "::1"
        return scheme == "http" && allowDebugLoopback && isLoopback
    }

    fun parseInboundLink(
        raw: String,
        allowDebugLoopback: Boolean = MobileContentSource.defaultAllowDebugLoopback,
    ): MobileInboundLink? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed.toByteArray(Charsets.UTF_8).size > 2048) return null

        if (trimmed.lowercase(Locale.ROOT).startsWith("opencraft:")) {
            val uri = try {
                URI(trimmed)
            } catch (_: Exception) {
                return null
            }
            if (uri.scheme?.lowercase(Locale.ROOT) != "opencraft" || uri.rawUserInfo != null) return null
            val hostAction = (uri.host ?: "").lowercase(Locale.ROOT)
            val pathAction = (uri.rawPath ?: "").trim('/').lowercase(Locale.ROOT)
            if (hostAction.isNotEmpty() && pathAction.isNotEmpty()) return null
            val action = hostAction.ifEmpty { pathAction }
            val queryItems = parseUrlEncodedPairs(uri.rawQuery)

            if (action == "pair" && queryItems.any { it.first == "m" }) {
                val machineId = queryItems.firstOrNull { it.first == "m" }?.second ?: ""
                val relay = queryItems.firstOrNull { it.first == "relay" }?.second ?: ""
                val code = parseUrlEncodedPairs(uri.rawFragment).firstOrNull { it.first == "code" }?.second ?: ""
                if (!relayMachineIdRegex.matches(machineId) || !relayPairCodeRegex.matches(code) || relay.isEmpty()) {
                    return null
                }
                if (!isAllowedRelayOrigin(relay, allowDebugLoopback = false)) return null
                return MobileInboundLink.PairServer(trimmed)
            }

            if (uri.rawFragment != null || queryItems.size != 1 || queryItems[0].first != "url") return null
            val nestedRaw = queryItems[0].second.trim()
            if (nestedRaw.isEmpty() || nestedRaw.lowercase(Locale.ROOT).startsWith("opencraft:")) return null
            return when (action) {
                "pair", "connect" -> pairingServerUrl(nestedRaw, allowDebugLoopback = false)?.let { MobileInboundLink.PairServer(it) }
                "source" -> try {
                    val src = MobileContentSource.selfHosted(nestedRaw, allowDebugLoopback = allowDebugLoopback)
                    if (src is MobileContentSource.SelfHosted) MobileInboundLink.PrefillSelfHostedSource(src.url) else null
                } catch (_: Exception) {
                    null
                }
                else -> null
            }
        }

        val authorityPrefix = trimmed.split("/", limit = 4).take(3).joinToString("/")
        if (!authorityPrefix.contains("@")) {
            val uri = try {
                URI(trimmed)
            } catch (_: Exception) {
                null
            }
            val scheme = uri?.scheme?.lowercase(Locale.ROOT)
            val host = uri?.host?.lowercase(Locale.ROOT)
            if (uri != null && uri.rawUserInfo == null && scheme == "https" && !host.isNullOrEmpty() && host != "opencraft.invalid") {
                val pathname = (uri.rawPath ?: "").trimEnd('/').ifEmpty { "/" }
                val queryItems = parseUrlEncodedPairs(uri.rawQuery)
                val fragmentItems = parseUrlEncodedPairs(uri.rawFragment).toMap()

                if (pathname == "/pair") {
                    val machineId = queryItems.firstOrNull { it.first == "m" }?.second ?: ""
                    val code = fragmentItems["code"] ?: ""
                    val relay = queryItems.firstOrNull { it.first == "relay" }?.second
                    val validKeys = queryItems.all { it.first in setOf("m", "relay", "approval") }
                    val validRelay = relay == null || isAllowedRelayOrigin(relay, allowDebugLoopback = false)
                    return if (validKeys && validRelay && relayMachineIdRegex.matches(machineId) && relayPairCodeRegex.matches(code)) {
                        MobileInboundLink.PairServer(trimmed)
                    } else {
                        null
                    }
                }
                if (pathname == "/claim") {
                    val ticket = fragmentItems["ticket"] ?: ""
                    return if (uri.rawQuery == null && relayClaimTicketRegex.matches(ticket)) {
                        MobileInboundLink.PairServer(trimmed)
                    } else {
                        null
                    }
                }
                if (relaySharePathRegex.matches(pathname)) {
                    val relay = queryItems.firstOrNull { it.first == "relay" }?.second
                    val validKeys = queryItems.all { it.first == "relay" }
                    val validRelay = relay == null || isAllowedRelayOrigin(relay, allowDebugLoopback = false)
                    return if (validKeys && validRelay && uri.rawFragment == null) {
                        MobileInboundLink.PairServer(trimmed)
                    } else {
                        null
                    }
                }
            }
        }

        return pairingServerUrl(trimmed, allowDebugLoopback = false)?.let { MobileInboundLink.PairServer(it) }
    }

    private fun optStrictBoolean(obj: JSONObject, key: String): Boolean? {
        if (!obj.has(key) || obj.isNull(key)) return null
        val raw = obj.opt(key)
        return raw as? Boolean
    }

    private fun optStrictString(obj: JSONObject, key: String): String? {
        if (!obj.has(key) || obj.isNull(key)) return null
        val raw = obj.opt(key)
        return raw as? String
    }

    private fun optPositiveLong(obj: JSONObject, key: String): Long? {
        if (!obj.has(key) || obj.isNull(key)) return null
        return when (val raw = obj.opt(key)) {
            is Int -> if (raw > 0) raw.toLong() else null
            is Long -> if (raw > 0L) raw else null
            is Double -> if (raw.isFinite() && raw > 0.0 && raw % 1.0 == 0.0 && raw <= 9_007_199_254_740_991.0) raw.toLong() else null
            else -> null
        }
    }

    fun parseRequest(raw: String, expectedRuntimeId: String): MobileContainerRequest? {
        val rawByteCount = raw.toByteArray(Charsets.UTF_8).size
        if (rawByteCount > 4_194_304 || !isValidRuntimeId(expectedRuntimeId)) return null
        val obj = try {
            JSONObject(raw)
        } catch (_: Exception) {
            return null
        }
        if (obj.optInt("version", -1) != MobileContainerConstants.VERSION) return null
        if (optStrictString(obj, "runtimeId") != expectedRuntimeId) return null
        val type = optStrictString(obj, "type") ?: return null
        val allowsLargePayload = type == "native-chat-present" || type == "native-chat-update"
        if (!allowsLargePayload && rawByteCount > 65536) return null

        return when (type) {
            "ready" -> MobileContainerRequest.Ready
            "source-settings" -> MobileContainerRequest.SourceSettings
            "scan-qr" -> MobileContainerRequest.ScanQR
            "startup-error" -> MobileContainerRequest.StartupError
            "reload" -> MobileContainerRequest.Reload
            "resource" -> {
                val reqId = optStrictString(obj, "requestId") ?: return null
                val resId = optStrictString(obj, "resourceId") ?: return null
                if (!requestIdRegex.matches(reqId) || !isValidResourceId(resId)) return null
                MobileContainerRequest.Resource(reqId, resId)
            }
            "navigation" -> {
                val canGoBack = optStrictBoolean(obj, "canGoBack") ?: return null
                MobileContainerRequest.Navigation(canGoBack)
            }
            "external" -> {
                val urlStr = optStrictString(obj, "url") ?: return null
                val validated = externalUrl(urlStr) ?: return null
                MobileContainerRequest.External(validated)
            }
            "appearance" -> {
                val themeRaw = optStrictString(obj, "resolvedTheme") ?: return null
                val theme = MobileAppearance.Theme.fromWire(themeRaw) ?: return null
                val edge = optStrictString(obj, "edgeBackgroundColor") ?: return null
                if (edge.length > 100 || !cssColorRegex.matches(edge)) return null
                MobileContainerRequest.Appearance(MobileAppearance(theme, edge))
            }
            "haptic" -> {
                val style = optStrictString(obj, "style") ?: return null
                if (style !in setOf("selection", "light", "warning")) return null
                MobileContainerRequest.Haptic(style)
            }
            "surface-state" -> {
                val surface = optStrictString(obj, "surface") ?: return null
                if (surface !in setOf("welcome", "workbench")) return null
                MobileContainerRequest.SurfaceState(surface)
            }
            "confirm-dialog" -> {
                val reqId = optStrictString(obj, "requestId") ?: return null
                val title = optStrictString(obj, "title") ?: return null
                val confirmLabel = optStrictString(obj, "confirmLabel") ?: return null
                val cancelLabel = optStrictString(obj, "cancelLabel") ?: return null
                if (!requestIdRegex.matches(reqId) ||
                    title.isEmpty() || title.length > 240 ||
                    confirmLabel.isEmpty() || confirmLabel.length > 80 ||
                    cancelLabel.isEmpty() || cancelLabel.length > 80
                ) {
                    return null
                }
                val message = if (obj.has("message") && !obj.isNull("message")) {
                    val m = optStrictString(obj, "message") ?: return null
                    if (m.length > 600) return null
                    m
                } else {
                    null
                }
                val destructive = if (obj.has("destructive") && !obj.isNull("destructive")) {
                    optStrictBoolean(obj, "destructive") ?: return null
                } else {
                    false
                }
                MobileContainerRequest.ConfirmDialog(reqId, title, message, confirmLabel, cancelLabel, destructive)
            }
            "action-sheet" -> {
                val reqId = optStrictString(obj, "requestId") ?: return null
                val cancelLabel = optStrictString(obj, "cancelLabel") ?: return null
                val rawActions = obj.optJSONArray("actions") ?: return null
                if (!requestIdRegex.matches(reqId) ||
                    cancelLabel.isEmpty() || cancelLabel.length > 80 ||
                    rawActions.length() < 1 || rawActions.length() > 16
                ) {
                    return null
                }
                val title = if (obj.has("title") && !obj.isNull("title")) {
                    val t = optStrictString(obj, "title") ?: return null
                    if (t.length > 240) return null
                    t
                } else {
                    null
                }
                val message = if (obj.has("message") && !obj.isNull("message")) {
                    val m = optStrictString(obj, "message") ?: return null
                    if (m.length > 600) return null
                    m
                } else {
                    null
                }
                val parsed = ArrayList<MobileActionSheetItem>(rawActions.length())
                for (i in 0 until rawActions.length()) {
                    val item = rawActions.optJSONObject(i) ?: return null
                    val id = optStrictString(item, "id") ?: return null
                    val label = optStrictString(item, "label") ?: return null
                    if (id.isEmpty() || id.length > 80 || label.isEmpty() || label.length > 120) return null
                    val destructive = if (item.has("destructive") && !item.isNull("destructive")) {
                        optStrictBoolean(item, "destructive") ?: return null
                    } else {
                        false
                    }
                    val disabled = if (item.has("disabled") && !item.isNull("disabled")) {
                        optStrictBoolean(item, "disabled") ?: return null
                    } else {
                        false
                    }
                    parsed.add(MobileActionSheetItem(id, label, destructive, disabled))
                }
                MobileContainerRequest.ActionSheet(reqId, title, message, cancelLabel, parsed)
            }
            "notification-permission" -> {
                val reqId = optStrictString(obj, "requestId") ?: return null
                val prompt = optStrictBoolean(obj, "prompt") ?: return null
                if (!requestIdRegex.matches(reqId)) return null
                MobileContainerRequest.NotificationPermission(reqId, prompt)
            }
            "notify" -> {
                val notificationId = optStrictString(obj, "notificationId") ?: return null
                val title = optStrictString(obj, "title") ?: return null
                val body = optStrictString(obj, "body") ?: return null
                val hostId = optStrictString(obj, "hostId") ?: return null
                val threadId = optStrictString(obj, "threadId") ?: return null
                val turnId = optStrictString(obj, "turnId") ?: return null
                val status = optStrictString(obj, "status") ?: return null
                if (notificationId.isEmpty() || notificationId.length > 180 ||
                    title.isEmpty() || title.length > 240 ||
                    body.length > 600 ||
                    hostId.isEmpty() || hostId.length > 180 ||
                    threadId.isEmpty() || threadId.length > 180 ||
                    turnId.isEmpty() || turnId.length > 180 ||
                    status !in setOf("completed", "failed", "interrupted")
                ) {
                    return null
                }
                MobileContainerRequest.Notify(notificationId, title, body, hostId, threadId, turnId, status)
            }
            "dismiss-notifications" -> MobileContainerRequest.DismissNotifications
            "model-picker-present", "model-picker-update" -> {
                val sessionId = optStrictString(obj, "sessionId") ?: return null
                val vmObj = obj.optJSONObject("viewModel") ?: return null
                if (!requestIdRegex.matches(sessionId)) return null
                if (type == "model-picker-present") {
                    MobileContainerRequest.ModelPickerPresent(sessionId, vmObj.toString())
                } else {
                    MobileContainerRequest.ModelPickerUpdate(sessionId, vmObj.toString())
                }
            }
            "model-picker-dismiss" -> {
                val sessionId = optStrictString(obj, "sessionId") ?: return null
                if (!requestIdRegex.matches(sessionId)) return null
                MobileContainerRequest.ModelPickerDismiss(sessionId)
            }
            "native-chat-present", "native-chat-update" -> {
                val sessionId = optStrictString(obj, "sessionId") ?: return null
                val vmObj = obj.optJSONObject("viewModel") ?: return null
                if (!requestIdRegex.matches(sessionId)) return null
                val stageRect = if (obj.has("stageRect") && !obj.isNull("stageRect")) {
                    val sr = obj.optJSONObject("stageRect") ?: return null
                    val sx = sr.optDouble("x", Double.NaN)
                    val sy = sr.optDouble("y", Double.NaN)
                    val sw = sr.optDouble("width", Double.NaN)
                    val sh = sr.optDouble("height", Double.NaN)
                    if (!sx.isFinite() || !sy.isFinite() || !sw.isFinite() || sw <= 0.0 || !sh.isFinite() || sh <= 0.0) {
                        return null
                    }
                    MobileStageRect(x = sx, y = sy, width = sw, height = sh)
                } else {
                    null
                }
                if (type == "native-chat-present") {
                    MobileContainerRequest.NativeChatPresent(sessionId, stageRect, vmObj.toString())
                } else {
                    MobileContainerRequest.NativeChatUpdate(sessionId, stageRect, vmObj.toString())
                }
            }
            "native-chat-dismiss" -> {
                val sessionId = optStrictString(obj, "sessionId") ?: return null
                if (!requestIdRegex.matches(sessionId)) return null
                MobileContainerRequest.NativeChatDismiss(sessionId)
            }
            "switch-bundled-shell" -> {
                val mode = optStrictString(obj, "mode") ?: return null
                if (mode != "pure-native" && mode != "web") return null
                MobileContainerRequest.SwitchBundledShell(mode)
            }
            "pairing-banner-sync" -> {
                val visible = optStrictBoolean(obj, "visible") ?: return null
                if (!visible) {
                    MobileContainerRequest.PairingBannerSync(visible = false)
                } else {
                    val title = optStrictString(obj, "title") ?: return null
                    if (title.isEmpty() || title.length > 240) return null
                    val tone = optStrictString(obj, "tone")
                    if (tone != null && tone !in setOf("info", "success", "warning", "danger")) return null
                    val message = optStrictString(obj, "message")?.also { if (it.length > 600) return null }
                    val actionLabel = optStrictString(obj, "actionLabel")?.also { if (it.isEmpty() || it.length > 80) return null }
                    val actionKind = optStrictString(obj, "actionKind")
                    if (actionKind != null && actionKind !in setOf("dismiss", "switch-computer")) return null
                    val dismissible = if (obj.has("dismissible") && !obj.isNull("dismissible")) {
                        optStrictBoolean(obj, "dismissible") ?: return null
                    } else {
                        null
                    }
                    MobileContainerRequest.PairingBannerSync(
                        visible = true,
                        tone = tone,
                        title = title,
                        message = message,
                        actionLabel = actionLabel,
                        actionKind = actionKind,
                        dismissible = dismissible,
                    )
                }
            }
            "apk-update-download" -> {
                val reqId = optStrictString(obj, "requestId") ?: return null
                val url = optStrictString(obj, "url") ?: return null
                val sha256 = optStrictString(obj, "sha256") ?: return null
                val size = optPositiveLong(obj, "size") ?: return null
                val fileName = optStrictString(obj, "fileName") ?: return null
                if (!requestIdRegex.matches(reqId) ||
                    !url.startsWith("https://") ||
                    externalUrl(url) == null ||
                    !sha256Regex.matches(sha256) ||
                    !apkFileNameRegex.matches(fileName)
                ) {
                    return null
                }
                MobileContainerRequest.ApkUpdateDownload(reqId, url, sha256, size, fileName)
            }
            "apk-update-cancel" -> {
                val reqId = optStrictString(obj, "requestId") ?: return null
                if (!requestIdRegex.matches(reqId)) return null
                MobileContainerRequest.ApkUpdateCancel(reqId)
            }
            "apk-update-install" -> {
                val reqId = optStrictString(obj, "requestId") ?: return null
                val fileName = optStrictString(obj, "fileName") ?: return null
                val sha256 = optStrictString(obj, "sha256") ?: return null
                val size = optPositiveLong(obj, "size") ?: return null
                if (!requestIdRegex.matches(reqId) ||
                    !apkFileNameRegex.matches(fileName) ||
                    !sha256Regex.matches(sha256)
                ) {
                    return null
                }
                MobileContainerRequest.ApkUpdateInstall(reqId, fileName, sha256, size)
            }
            else -> null
        }
    }
}

object CssColorParser {
    fun parse(raw: String): Int? {
        val trimmed = raw.trim()
        if (trimmed.startsWith("#")) return parseHex(trimmed.substring(1))
        if (trimmed.lowercase(Locale.ROOT).startsWith("rgb")) return parseRgbFunction(trimmed)
        return null
    }

    private fun parseHex(hex: String): Int? {
        val expanded = when (hex.length) {
            3 -> "${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}ff"
            4 -> "${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}"
            6 -> "${hex}ff"
            8 -> hex
            else -> return null
        }
        val rgba = expanded.toULongOrNull(16) ?: return null
        val r = ((rgba shr 24) and 0xffu).toInt()
        val g = ((rgba shr 16) and 0xffu).toInt()
        val b = ((rgba shr 8) and 0xffu).toInt()
        val a = (rgba and 0xffu).toInt()
        return Color.argb(a, r, g, b)
    }

    private fun parseRgbFunction(text: String): Int? {
        val open = text.indexOf('(')
        val close = text.lastIndexOf(')')
        if (open < 0 || close <= open) return null
        val tokens = text.substring(open + 1, close)
            .replace('/', ' ')
            .replace(',', ' ')
            .trim()
            .split(Regex("\\s+"))
            .filter { it.isNotEmpty() }
        if (tokens.size != 3 && tokens.size != 4) return null

        fun channel(token: String): Int? {
            if (token.endsWith("%")) {
                val pct = token.dropLast(1).toDoubleOrNull() ?: return null
                return (max(0.0, min(100.0, pct)) / 100.0 * 255.0).roundToInt()
            }
            val num = token.toDoubleOrNull() ?: return null
            return max(0.0, min(255.0, num)).roundToInt()
        }

        fun alpha(token: String): Int {
            if (token.endsWith("%")) {
                val pct = token.dropLast(1).toDoubleOrNull() ?: return 255
                return (max(0.0, min(100.0, pct)) / 100.0 * 255.0).roundToInt()
            }
            val num = token.toDoubleOrNull() ?: return 255
            return (max(0.0, min(1.0, num)) * 255.0).roundToInt()
        }

        val r = channel(tokens[0]) ?: return null
        val g = channel(tokens[1]) ?: return null
        val b = channel(tokens[2]) ?: return null
        val a = if (tokens.size == 4) alpha(tokens[3]) else 255
        return Color.argb(a, r, g, b)
    }
}

fun JSONObject.toUntypedMap(): Map<String, Any?> {
    val map = LinkedHashMap<String, Any?>(length())
    val keysIter = keys()
    while (keysIter.hasNext()) {
        val k = keysIter.next()
        map[k] = opt(k).toUntypedValue()
    }
    return map
}

fun JSONArray.toUntypedList(): List<Any?> {
    val list = ArrayList<Any?>(length())
    for (i in 0 until length()) {
        list.add(opt(i).toUntypedValue())
    }
    return list
}

private fun Any?.toUntypedValue(): Any? = when (this) {
    null, JSONObject.NULL -> null
    is JSONObject -> toUntypedMap()
    is JSONArray -> toUntypedList()
    is Int -> toDouble()
    is Long -> toDouble()
    is Float -> toDouble()
    else -> this
}

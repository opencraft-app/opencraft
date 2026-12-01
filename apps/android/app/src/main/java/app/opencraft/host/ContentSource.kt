package app.opencraft.host

import android.net.Uri
import org.json.JSONObject
import java.net.URI
import java.util.Locale

class ContentSourceException(val reason: Reason, cause: Throwable? = null) : Exception(reason.name, cause) {
    enum class Reason {
        INVALID,
        STORAGE_FAILED,
    }
}

sealed interface MobileContentSource {
    data object Bundled : MobileContentSource
    data class SelfHosted(val url: String) : MobileContentSource

    val identity: String
        get() = when (this) {
            is Bundled -> "bundled"
            is SelfHosted -> "self-hosted:$url"
        }

    fun encode(): String {
        val obj = JSONObject()
        obj.put("version", 1)
        when (this) {
            is Bundled -> obj.put("kind", "bundled")
            is SelfHosted -> {
                obj.put("kind", "self-hosted")
                obj.put("url", url)
            }
        }
        return obj.toString()
    }

    companion object {
        const val STORAGE_KEY = "opencraft.mobile.content-source.v1"

        val defaultAllowDebugLoopback: Boolean
            get() = BuildConfig.DEBUG

        fun selfHosted(rawInput: String, allowDebugLoopback: Boolean = defaultAllowDebugLoopback): MobileContentSource {
            if (rawInput.length > 2048) throw ContentSourceException(ContentSourceException.Reason.INVALID)
            val trimmed = rawInput.trim()
            if (trimmed.isEmpty()) throw ContentSourceException(ContentSourceException.Reason.INVALID)
            val authorityPrefix = trimmed.split("/", limit = 4).take(3).joinToString("/")
            if (authorityPrefix.contains("@") || authorityPrefix.contains("\\")) {
                throw ContentSourceException(ContentSourceException.Reason.INVALID)
            }
            val parsed = try {
                URI(trimmed)
            } catch (e: Exception) {
                throw ContentSourceException(ContentSourceException.Reason.INVALID, e)
            }
            val scheme = parsed.scheme?.lowercase(Locale.ROOT)
                ?: throw ContentSourceException(ContentSourceException.Reason.INVALID)
            val host = parsed.host?.lowercase(Locale.ROOT)
                ?: throw ContentSourceException(ContentSourceException.Reason.INVALID)
            if (host.isEmpty() || host == "opencraft.invalid" || parsed.rawUserInfo != null || parsed.rawQuery != null || parsed.rawFragment != null) {
                throw ContentSourceException(ContentSourceException.Reason.INVALID)
            }
            val isLoopback = host == "127.0.0.1" || host == "localhost" || host == "10.0.2.2" || host == "[::1]" || host == "::1"
            if (scheme != "https" && !(scheme == "http" && allowDebugLoopback && isLoopback)) {
                throw ContentSourceException(ContentSourceException.Reason.INVALID)
            }
            val defaultPort = if (scheme == "https") 443 else 80
            val normalizedPort = if (parsed.port > 0 && parsed.port != defaultPort) ":${parsed.port}" else ""
            val normalizedPath = parsed.rawPath?.takeIf { it.isNotEmpty() } ?: "/"
            val normalizedHost = if (host.contains(":") && !host.startsWith("[")) "[$host]" else host
            return SelfHosted("$scheme://$normalizedHost$normalizedPort$normalizedPath")
        }

        fun decode(raw: String?, allowDebugLoopback: Boolean = defaultAllowDebugLoopback): MobileContentSource {
            if (raw == null) return Bundled
            val json = try {
                JSONObject(raw)
            } catch (e: Exception) {
                throw ContentSourceException(ContentSourceException.Reason.INVALID, e)
            }
            if (!json.has("version") || json.optInt("version", -1) != 1) {
                throw ContentSourceException(ContentSourceException.Reason.INVALID)
            }
            return when (json.optString("kind", "")) {
                "bundled" -> Bundled
                "self-hosted" -> {
                    if (!json.has("url") || json.isNull("url")) {
                        throw ContentSourceException(ContentSourceException.Reason.INVALID)
                    }
                    selfHosted(json.getString("url"), allowDebugLoopback = allowDebugLoopback)
                }
                else -> throw ContentSourceException(ContentSourceException.Reason.INVALID)
            }
        }
    }
}

data class SelfHostedAuthentication(
    val siteOrigin: String,
    val authOrigin: String,
) {
    companion object {
        private val originOnlyRegex = Regex("^https?://[^/?#\\\\@\\s]+/?$", RegexOption.IGNORE_CASE)

        fun fromOrigins(
            site: String?,
            auth: String?,
            allowDebugLoopback: Boolean = MobileContentSource.defaultAllowDebugLoopback,
        ): SelfHostedAuthentication? {
            val s = site?.trim()?.takeIf { originOnlyRegex.matches(it) } ?: return null
            val a = auth?.trim()?.takeIf { originOnlyRegex.matches(it) } ?: return null
            val siteOrigin = navigationOrigin(s, allowDebugLoopback) ?: return null
            val authOrigin = navigationOrigin(a, allowDebugLoopback) ?: return null
            if (siteOrigin == authOrigin) return null
            return SelfHostedAuthentication(siteOrigin = siteOrigin, authOrigin = authOrigin)
        }

        fun navigationOrigin(
            input: String,
            allowDebugLoopback: Boolean = MobileContentSource.defaultAllowDebugLoopback,
        ): String? {
            val match = Regex("^(https?)://([^/?#\\\\@\\s]+)(?:[/?#]|$)", RegexOption.IGNORE_CASE).find(input)
                ?: return null
            val scheme = match.groupValues[1].lowercase(Locale.ROOT)
            val authority = match.groupValues[2].lowercase(Locale.ROOT)
            return try {
                val uri = URI("$scheme://$authority/")
                val host = uri.host?.lowercase(Locale.ROOT) ?: return null
                if (host.isEmpty() || host == "opencraft.invalid" || uri.rawUserInfo != null) return null
                val isLoopback = host == "127.0.0.1" || host == "localhost" || host == "10.0.2.2" || host == "[::1]" || host == "::1"
                if (scheme != "https" && !(scheme == "http" && allowDebugLoopback && isLoopback)) return null
                val defaultPort = if (scheme == "https") 443 else 80
                val portPart = if (uri.port > 0 && uri.port != defaultPort) ":${uri.port}" else ""
                val hostPart = if (host.contains(":") && !host.startsWith("[")) "[$host]" else host
                "$scheme://$hostPart$portPart"
            } catch (_: Exception) {
                null
            }
        }
    }
}

fun isSelfHostedNavigation(
    source: MobileContentSource,
    targetUrl: String,
    authentication: SelfHostedAuthentication? = null,
    allowDebugLoopback: Boolean = MobileContentSource.defaultAllowDebugLoopback,
): Boolean {
    if (source !is MobileContentSource.SelfHosted) return false
    val targetOrigin = SelfHostedAuthentication.navigationOrigin(targetUrl, allowDebugLoopback) ?: return false
    val sourceOrigin = SelfHostedAuthentication.navigationOrigin(source.url, allowDebugLoopback) ?: return false
    if (targetOrigin == sourceOrigin) return true
    if (authentication != null && authentication.siteOrigin == sourceOrigin && targetOrigin == authentication.authOrigin) {
        return true
    }
    return false
}

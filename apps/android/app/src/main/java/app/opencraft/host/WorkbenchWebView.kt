package app.opencraft.host

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.res.AssetManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.UUID

data class PackagedBundleManifest(
    val html: String,
    val allowedResourceIds: Set<String>,
) {
    companion object {
        fun load(assets: AssetManager): PackagedBundleManifest {
            val html = assets.open("WebBundle/mobile-workbench.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
            val manifestRaw = assets.open("WebBundle/mobile-resources.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
            val json = JSONObject(manifestRaw)
            val modules = json.optJSONObject("modules")
                ?: throw ContentSourceException(ContentSourceException.Reason.INVALID)
            val allowed = HashSet<String>(modules.length())
            val keysIter = modules.keys()
            while (keysIter.hasNext()) {
                val modName = keysIter.next()
                val descriptor = modules.optJSONObject(modName) ?: continue
                val resId = descriptor.optString("resourceId", "")
                if (MobileContainerProtocol.isValidResourceId(resId)) {
                    allowed.add(resId)
                }
            }
            return PackagedBundleManifest(html = html, allowedResourceIds = allowed)
        }
    }
}

class WorkbenchWebViewController(
    context: Context,
    private val onRequest: (MobileContainerRequest) -> Unit,
    private val onStateChange: (ready: Boolean, opening: Boolean, failed: Boolean) -> Unit,
    private val onExternalUrl: (String) -> Unit,
    private val onRequestAudioPermission: (PermissionRequest) -> Unit,
    private val onShowFileChooser: (ValueCallback<Array<Uri>>, WebChromeClient.FileChooserParams) -> Boolean,
    private val onNativeShellMessage: (String) -> Unit = {},
) {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val authentication = SelfHostedAuthentication.fromOrigins(
        BuildConfig.SELF_HOSTED_SITE_ORIGIN,
        BuildConfig.SELF_HOSTED_AUTH_ORIGIN,
    )

    private var cachedManifest: PackagedBundleManifest? = null
    private var webView: WebView? = null

    @Volatile
    var runtimeId: String = ""
        private set

    @Volatile
    var isActiveRuntime: Boolean = false
        private set

    @Volatile
    var isReady: Boolean = false
        private set

    var canNavigateBackInBundled: Boolean = false
    var initialWebEngineQuery: String? = null
    private var activeSource: MobileContentSource = MobileContentSource.Bundled
    private var pendingPairingUrl: String? = null
    private var pendingInboundRawUrl: String? = null
    private var pendingNotificationClick: MobileNotificationClickPayload? = null
    private var startupTimeoutRunnable: Runnable? = null

    val canPerformBack: Boolean
        get() = when (activeSource) {
            is MobileContentSource.Bundled -> isActiveRuntime && isReady && canNavigateBackInBundled
            is MobileContentSource.SelfHosted -> isActiveRuntime && (webView?.canGoBack() == true)
        }

    fun performBack(): Boolean {
        return when (activeSource) {
            is MobileContentSource.Bundled -> {
                if (!isActiveRuntime || !isReady || !canNavigateBackInBundled) return false
                publishEvent(MobileContainerEvent.Back)
                true
            }
            is MobileContentSource.SelfHosted -> {
                val wv = webView ?: return false
                if (!isActiveRuntime || !wv.canGoBack()) return false
                wv.goBack()
                true
            }
        }
    }

    fun deliverPairingUrl(url: String) {
        if (activeSource !is MobileContentSource.Bundled) return
        if (isActiveRuntime && isReady) {
            publishEvent(MobileContainerEvent.Pair(url))
        } else {
            pendingPairingUrl = url
        }
    }

    fun deliverNotificationClick(payload: MobileNotificationClickPayload) {
        if (activeSource !is MobileContentSource.Bundled) return
        if (isActiveRuntime && isReady) {
            publishEvent(
                MobileContainerEvent.NotificationClick(
                    notificationId = payload.notificationId,
                    hostId = payload.hostId,
                    threadId = payload.threadId,
                    turnId = payload.turnId,
                    status = payload.status,
                ),
            )
        } else {
            pendingNotificationClick = payload
        }
    }

    fun publishVisibility(active: Boolean) {
        if (isReady && activeSource is MobileContentSource.Bundled) {
            publishEvent(MobileContainerEvent.Visibility(active))
        }
    }

    fun publishEvent(event: MobileContainerEvent) {
        if (!isActiveRuntime || activeSource !is MobileContentSource.Bundled) return
        val payloadJson = event.serializedPayload(runtimeId)
        mainHandler.post {
            webView?.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('opencraft-mobile',{detail:$payloadJson}));true;",
                null,
            )
        }
    }

    fun deliverInboundRawUrl(rawUrl: String) {
        if (activeSource !is MobileContentSource.Bundled) return
        if (isActiveRuntime && isReady) {
            publishEvent(MobileContainerEvent.InboundLink(rawUrl))
        } else {
            pendingInboundRawUrl = rawUrl
        }
    }

    fun markReadyAndFlushPending() {
        if (!isActiveRuntime) return
        cancelStartupTimeout()
        isReady = true
        onStateChange(true, false, false)
        pendingInboundRawUrl?.let { queuedRaw ->
            pendingInboundRawUrl = null
            publishEvent(MobileContainerEvent.InboundLink(queuedRaw))
        }
        pendingPairingUrl?.let { queued ->
            pendingPairingUrl = null
            publishEvent(MobileContainerEvent.Pair(queued))
        }
        pendingNotificationClick?.let { click ->
            pendingNotificationClick = null
            publishEvent(
                MobileContainerEvent.NotificationClick(
                    notificationId = click.notificationId,
                    hostId = click.hostId,
                    threadId = click.threadId,
                    turnId = click.turnId,
                    status = click.status,
                ),
            )
        }
    }

    fun failCurrentRuntime() {
        if (!isActiveRuntime) return
        cancelStartupTimeout()
        isActiveRuntime = false
        isReady = false
        onStateChange(false, false, true)
    }

    private fun cancelStartupTimeout() {
        startupTimeoutRunnable?.let { mainHandler.removeCallbacks(it) }
        startupTimeoutRunnable = null
    }

    private inner class BundledJavascriptBridge(
        private val boundRuntimeId: String,
        private val allowedResourceIds: Set<String>,
    ) {
        @JavascriptInterface
        fun postMessage(raw: String?) {
            if (raw == null || !isActiveRuntime || runtimeId != boundRuntimeId) return
            val parsed = MobileContainerProtocol.parseRequest(raw, boundRuntimeId) ?: return
            mainHandler.post {
                if (!isActiveRuntime || runtimeId != boundRuntimeId) return@post
                if (parsed is MobileContainerRequest.Resource) {
                    // Fallback resource path if invoked via postMessage
                    val text = readResource(boundRuntimeId, parsed.resourceId)
                    val reply = JSONObject()
                        .put("runtimeId", boundRuntimeId)
                        .put("requestId", parsed.requestId)
                        .put("resourceId", parsed.resourceId)
                        .apply { if (text != null) put("text", text) }
                        .toString()
                    webView?.evaluateJavascript("window.__opencraftPackagedReceive?.($reply);true;", null)
                    return@post
                }
                onRequest(parsed)
            }
        }

        @JavascriptInterface
        fun postShellMessage(raw: String?) {
            if (raw == null || !isActiveRuntime || runtimeId != boundRuntimeId) return
            mainHandler.post {
                if (!isActiveRuntime || runtimeId != boundRuntimeId) return@post
                onNativeShellMessage(raw)
            }
        }

        @JavascriptInterface
        fun readResource(reqRuntimeId: String?, resourceId: String?): String? {
            if (reqRuntimeId == null || resourceId == null) return null
            if (!isActiveRuntime || runtimeId != boundRuntimeId || reqRuntimeId != boundRuntimeId) return null
            if (!allowedResourceIds.contains(resourceId)) return null
            return try {
                appContext.assets.open("WebBundle/mobile-resources/$resourceId.ocasset")
                    .bufferedReader(Charsets.UTF_8)
                    .use { it.readText() }
            } catch (_: Exception) {
                null
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun createOrResetWebView(source: MobileContentSource, backgroundColorInt: Int): WebView {
        activeSource = source
        cancelStartupTimeout()
        val existing = webView
        if (existing != null) {
            existing.stopLoading()
            existing.removeJavascriptInterface(JS_BRIDGE_NAME)
        }

        val nextRuntimeId = UUID.randomUUID().toString().lowercase()
        runtimeId = nextRuntimeId
        isActiveRuntime = true
        isReady = false
        canNavigateBackInBundled = false
        onStateChange(false, true, false)

        val wv = existing ?: WebView(appContext).also { created ->
            if (BuildConfig.DEBUG) {
                WebView.setWebContentsDebuggingEnabled(true)
            }
            webView = created
        }

        wv.setBackgroundColor(backgroundColorInt)
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }

        wv.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val reqOrigin = "${request.origin.scheme ?: ""}://${request.origin.host ?: ""}" +
                    if (request.origin.port > 0 && request.origin.port !in setOf(80, 443)) ":${request.origin.port}" else ""
                val allowedOrigin = when (val src = activeSource) {
                    is MobileContentSource.Bundled -> reqOrigin.equals(MobileContainerConstants.ORIGIN, ignoreCase = true)
                    is MobileContentSource.SelfHosted -> SelfHostedAuthentication.navigationOrigin(src.url) == reqOrigin.lowercase()
                }
                val resources = request.resources ?: emptyArray()
                // Camera inside WebView is always denied (native CameraX owns QR scanning); only microphone may be granted.
                if (!allowedOrigin || !resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) || resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                    request.deny()
                    return
                }
                val hasMicPerm = ContextCompat.checkSelfPermission(
                    appContext,
                    Manifest.permission.RECORD_AUDIO,
                ) == PackageManager.PERMISSION_GRANTED
                if (hasMicPerm) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else {
                    onRequestAudioPermission(request)
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                if (filePathCallback == null || fileChooserParams == null) return false
                return this@WorkbenchWebViewController.onShowFileChooser(filePathCallback, fileChooserParams)
            }
        }

        wv.setDownloadListener(
            DownloadListener { url, _, _, _, _ ->
                if (url != null) {
                    MobileContainerProtocol.externalUrl(url)?.let(onExternalUrl)
                }
            },
        )

        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                if (!isActiveRuntime || request == null) return true
                val targetUrl = request.url?.toString() ?: return true
                val isTopFrame = request.isForMainFrame

                return when (val src = activeSource) {
                    is MobileContentSource.Bundled -> {
                        val decision = MobileContainerProtocol.navigationDisposition(
                            url = targetUrl,
                            isTopFrame = isTopFrame,
                            isInitial = !isReady,
                        )
                        if (decision == MobileNavigationDisposition.EXTERNAL) {
                            MobileContainerProtocol.externalUrl(targetUrl)?.let(onExternalUrl)
                        }
                        decision != MobileNavigationDisposition.ALLOW
                    }
                    is MobileContentSource.SelfHosted -> {
                        if (!isTopFrame && (targetUrl == "about:blank" || targetUrl == "about:srcdoc" || targetUrl.startsWith("blob:") || targetUrl.startsWith("data:"))) {
                            return false
                        }
                        if (isSelfHostedNavigation(src, targetUrl, if (isTopFrame) authentication else null)) {
                            return false
                        }
                        if (isTopFrame) {
                            MobileContainerProtocol.externalUrl(targetUrl)?.let(onExternalUrl)
                        }
                        true
                    }
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                if (activeSource is MobileContentSource.SelfHosted && isActiveRuntime) {
                    onStateChange(false, false, false)
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?,
            ) {
                val src = activeSource
                if (src is MobileContentSource.SelfHosted &&
                    request?.isForMainFrame == true &&
                    (errorResponse?.statusCode ?: 200) >= 400 &&
                    request.url?.toString() == src.url
                ) {
                    failCurrentRuntime()
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                if (activeSource is MobileContentSource.SelfHosted && request?.isForMainFrame == true) {
                    failCurrentRuntime()
                }
            }
        }

        when (source) {
            is MobileContentSource.Bundled -> {
                val manifest = try {
                    cachedManifest ?: PackagedBundleManifest.load(appContext.assets).also { cachedManifest = it }
                } catch (_: Exception) {
                    failCurrentRuntime()
                    return wv
                }

                CookieManager.getInstance().setAcceptCookie(true)
                wv.addJavascriptInterface(
                    BundledJavascriptBridge(nextRuntimeId, manifest.allowedResourceIds),
                    JS_BRIDGE_NAME,
                )

                val pkgInfo: PackageInfo? = runCatching {
                    appContext.packageManager.getPackageInfo(appContext.packageName, 0)
                }.getOrNull()
                val versionCodeLong = if (pkgInfo != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) pkgInfo.longVersionCode else @Suppress("DEPRECATION") pkgInfo.versionCode.toLong()
                } else {
                    1L
                }

                val appUpdateJson = JSONObject()
                    .put("platform", "android")
                    .put("applicationId", appContext.packageName)
                    .put("appVersion", BuildConfig.RELEASE_VERSION)
                    .put("androidVersionCode", versionCodeLong)
                    .put("inAppApkInstallSupported", BuildConfig.DIRECT_RELEASE_APK)

                val identityJson = JSONObject()
                    .put("version", MobileContainerConstants.VERSION)
                    .put("runtimeId", nextRuntimeId)
                    .put(
                        "capabilities",
                        JSONObject()
                            .put("valdi", true)
                            .put("valdiNativeOverlay", false)
                            .put("valdiNativeShell", initialWebEngineQuery == null)
                            .put("valdiPairingOverlay", true)
                            .put("valdiModelSheet", true)
                            .put("valdiNativeChat", true)
                            .put("valdiPureNativeShell", true)
                            .put("qrScanner", true)
                            .put("notifications", true),
                    )
                    .put("appUpdate", appUpdateJson)
                    .toString()

                val baseOriginUrl = initialWebEngineQuery?.takeIf { it.isNotEmpty() }?.let { query ->
                    "${MobileContainerConstants.ORIGIN}/?$query"
                } ?: "${MobileContainerConstants.ORIGIN}/"

                val bootstrapScript = """
                    (() => {
                      const identity = Object.freeze($identityJson);
                      Object.freeze(identity.capabilities);
                      Object.freeze(identity.appUpdate);
                      const rawHost = window.$JS_BRIDGE_NAME;
                      try { delete window.$JS_BRIDGE_NAME; } catch {}
                      const bridge = Object.freeze({
                        postMessage(raw) {
                          rawHost.postMessage(String(raw));
                        }
                      });
                      const readResource = (reqRuntimeId, resourceId) => Promise.resolve().then(() => {
                        const text = rawHost.readResource(String(reqRuntimeId), String(resourceId));
                        if (typeof text !== "string") throw new Error("Packaged resource unavailable");
                        return text;
                      });
                      Object.defineProperty(window, "opencraftMobile", { value: identity, configurable: false, enumerable: true, writable: false });
                      Object.defineProperty(window, "opencraftMobileHost", { value: bridge, configurable: false, enumerable: false, writable: false });
                      Object.defineProperty(window, "__opencraftNativeShellPost", { value: (raw) => rawHost.postShellMessage(String(raw)), configurable: false, enumerable: false, writable: false });
                      Object.defineProperty(window, "__opencraftNativeReadResource", { value: readResource, configurable: false, enumerable: false, writable: false });
                    })();
                """.trimIndent()

                val hydratedHtml = manifest.html.replace("/*OPENCRAFT_MOBILE_IDENTITY*/", bootstrapScript)
                wv.loadDataWithBaseURL(
                    baseOriginUrl,
                    hydratedHtml,
                    "text/html",
                    "UTF-8",
                    null,
                )

                val timeoutRunnable = Runnable {
                    if (isActiveRuntime && runtimeId == nextRuntimeId && !isReady) {
                        failCurrentRuntime()
                    }
                }
                startupTimeoutRunnable = timeoutRunnable
                mainHandler.postDelayed(timeoutRunnable, 60_000L)
            }
            is MobileContentSource.SelfHosted -> {
                // Self-hosted multi-user Hubs never receive bundled identity or JavascriptInterface.
                CookieManager.getInstance().apply {
                    setAcceptCookie(true)
                    setAcceptThirdPartyCookies(wv, false)
                }
                wv.loadUrl(source.url)
            }
        }

        return wv
    }

    fun updateBackgroundColor(colorInt: Int) {
        webView?.setBackgroundColor(colorInt)
    }

    fun destroy() {
        cancelStartupTimeout()
        isActiveRuntime = false
        isReady = false
        webView?.let { wv ->
            wv.stopLoading()
            wv.removeJavascriptInterface(JS_BRIDGE_NAME)
            wv.destroy()
        }
        webView = null
    }

    companion object {
        private const val JS_BRIDGE_NAME = "__opencraftAndroidBridge"
    }
}

@Composable
fun WorkbenchWebViewComposable(
    controller: WorkbenchWebViewController,
    source: MobileContentSource,
    reloadToken: Int,
    backgroundColorInt: Int,
    modifier: Modifier = Modifier,
) {
    LaunchedEffect(backgroundColorInt) {
        controller.updateBackgroundColor(backgroundColorInt)
    }

    DisposableEffect(controller) {
        onDispose {
            controller.destroy()
        }
    }

    AndroidView(
        modifier = modifier,
        factory = {
            controller.createOrResetWebView(source, backgroundColorInt)
        },
        update = {
            // Re-run only when source identity or explicit reloadToken changes via key() at caller.
            controller.updateBackgroundColor(backgroundColorInt)
        },
    )
}

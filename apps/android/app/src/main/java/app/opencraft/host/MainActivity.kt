package app.opencraft.host

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    private val inboundIntents = mutableStateOf<Intent?>(null)
    private var intentSequence = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(AndroidColor.TRANSPARENT, AndroidColor.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(AndroidColor.TRANSPARENT, AndroidColor.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        OpenCraftValdiRuntime.ensureInitialized(applicationContext)
        inboundIntents.value = intent

        setContent {
            OpenCraftHostScreen(
                activity = this,
                latestIntent = inboundIntents.value,
                intentSequence = intentSequence,
            )
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intentSequence += 1
        inboundIntents.value = intent
    }
}

/** Self-drawn chain-link glyph matching OpenCraft's action-artwork geometry (zero Lucide/icon packs). */
@Composable
private fun ChainLinkIcon(tint: Color, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(19.dp)) {
        val scale = minOf(size.width, size.height) / 24f
        val stroke = Stroke(width = 1.8f * scale, cap = StrokeCap.Round, join = StrokeJoin.Round)

        drawLine(
            color = tint,
            start = Offset(9.5f * scale, 14.5f * scale),
            end = Offset(14.5f * scale, 9.5f * scale),
            strokeWidth = stroke.width,
            cap = StrokeCap.Round,
        )

        val leftPath = Path().apply {
            moveTo(11f * scale, 16f * scale)
            lineTo(8.5f * scale, 18.5f * scale)
            val r = 3.535f * scale
            arcTo(
                rect = Rect(6f * scale - r, 16f * scale - r, 6f * scale + r, 16f * scale + r),
                startAngleDegrees = 45f,
                sweepAngleDegrees = 180f,
                forceMoveTo = false,
            )
            lineTo(6f * scale, 10f * scale)
        }
        drawPath(leftPath, color = tint, style = stroke)

        val rightPath = Path().apply {
            moveTo(13f * scale, 8f * scale)
            lineTo(15.5f * scale, 5.5f * scale)
            val r = 3.535f * scale
            arcTo(
                rect = Rect(18f * scale - r, 8f * scale - r, 18f * scale + r, 8f * scale + r),
                startAngleDegrees = -135f,
                sweepAngleDegrees = 180f,
                forceMoveTo = false,
            )
            lineTo(18f * scale, 14f * scale)
        }
        drawPath(rightPath, color = tint, style = stroke)
    }
}

private data class ActiveModelPickerSession(
    val sessionId: String,
    val rawProps: Map<String, Any?>,
)

private data class ActiveNativeChatSession(
    val sessionId: String,
    val stageRect: MobileStageRect?,
    val rawProps: Map<String, Any?>,
)

private const val BUNDLED_SHELL_PREFS_NAME = "opencraft_host_shell_prefs"
private const val BUNDLED_SHELL_MODE_KEY = "opencraft.bundled.shellMode.v1"

@Composable
private fun OpenCraftHostScreen(
    activity: ComponentActivity,
    latestIntent: Intent?,
    intentSequence: Int,
) {
    val systemDark = isSystemInDarkTheme()
    val strings = remember { MobileStrings.current() }
    val sourceStore = remember { SourcePreferencesStore(activity) }
    val shellPrefs = remember { activity.getSharedPreferences(BUNDLED_SHELL_PREFS_NAME, android.content.Context.MODE_PRIVATE) }
    val notificationHelper = remember { MobileNotificationHelper(activity) }
    val coroutineScope = rememberCoroutineScope()
    val hostView = LocalView.current

    var source by remember { mutableStateOf<MobileContentSource?>(null) }
    var bundledShellMode by remember { mutableStateOf(shellPrefs.getString(BUNDLED_SHELL_MODE_KEY, "web") ?: "web") }
    var initialWebEngineQuery by remember { mutableStateOf<String?>(null) }
    var nativeRouteHint by remember { mutableStateOf<String?>(null) }
    var pureNativePairingUrl by remember { mutableStateOf<String?>(null) }
    var pureNativePairingSeq by remember { mutableIntStateOf(0) }
    var readError by remember { mutableStateOf(false) }
    var appearance by remember { mutableStateOf<MobileAppearance?>(null) }
    var ready by remember { mutableStateOf(false) }
    var opening by remember { mutableStateOf(true) }
    var failed by remember { mutableStateOf(false) }
    var canGoBack by remember { mutableStateOf(false) }
    var reloadToken by remember { mutableIntStateOf(0) }

    var valdiOverlayState by remember { mutableStateOf<Map<String, Any?>>(mapOf("mode" to "idle")) }
    var valdiInteractiveModal by remember { mutableStateOf(false) }
    var pairingBannerVisible by remember { mutableStateOf(false) }
    var activePairingActionKind by remember { mutableStateOf("dismiss") }
    var activeConfirmRequestId by remember { mutableStateOf<String?>(null) }
    var activeActionSheetRequestId by remember { mutableStateOf<String?>(null) }
    var modelPickerSession by remember { mutableStateOf<ActiveModelPickerSession?>(null) }
    var nativeChatSession by remember { mutableStateOf<ActiveNativeChatSession?>(null) }
    var nativeShellCommandSeq by remember { mutableIntStateOf(0) }
    var nativeShellCommandJson by remember { mutableStateOf<String?>(null) }
    var nativeShellStageInsetDp by remember { mutableIntStateOf(0) }
    var nativeShellCanGoBack by remember { mutableStateOf(false) }
    var qrScannerMode by remember { mutableStateOf<Boolean?>(null) } // null = closed, false = pair, true = source

    var pendingAudioPermission by remember { mutableStateOf<PermissionRequest?>(null) }
    var pendingNotificationPermissionReqId by remember { mutableStateOf<String?>(null) }
    var promptedNotificationsOnce by remember { mutableStateOf(false) }
    var pendingFileChooserCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }

    val isDark = appearance?.let { it.resolvedTheme == MobileAppearance.Theme.DARK } ?: systemDark
    val edgeColorInt = appearance?.colorInt ?: if (isDark) AndroidColor.rgb(28, 28, 30) else AndroidColor.WHITE
    val edgeColor = Color(edgeColorInt)

    SideEffect {
        val window = activity.window
        val insetsController = WindowCompat.getInsetsController(window, hostView)
        insetsController.isAppearanceLightStatusBars = !isDark
        insetsController.isAppearanceLightNavigationBars = !isDark
    }

    var webControllerRef by remember { mutableStateOf<WorkbenchWebViewController?>(null) }

    val installPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult(),
    ) {
        // Resumed in ON_RESUME observer as well
    }

    val apkUpdater = remember(coroutineScope) {
        AndroidApkUpdater(
            context = activity,
            scope = coroutineScope,
            onEvent = { ev -> webControllerRef?.publishEvent(ev) },
            onRequireInstallPermission = { settingsIntent ->
                runCatching { installPermLauncher.launch(settingsIntent) }
            },
        )
    }

    val audioPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        val req = pendingAudioPermission
        pendingAudioPermission = null
        if (req != null) {
            if (granted) req.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else req.deny()
        }
    }

    val notificationPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) {
        promptedNotificationsOnce = true
        val reqId = pendingNotificationPermissionReqId
        pendingNotificationPermissionReqId = null
        if (reqId != null) {
            val status = notificationHelper.currentPermissionState(hasPromptedOnce = true)
            webControllerRef?.publishEvent(MobileContainerEvent.NotificationPermissionResult(reqId, status))
        }
    }

    val fileChooserLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val cb = pendingFileChooserCallback
        pendingFileChooserCallback = null
        if (cb != null) {
            val uris: Array<Uri>? = if (result.resultCode == Activity.RESULT_OK) {
                val data = result.data
                val clip = data?.clipData
                when {
                    clip != null && clip.itemCount > 0 -> Array(clip.itemCount) { i -> clip.getItemAt(i).uri }
                    data?.data != null -> arrayOf(data.data!!)
                    else -> null
                }
            } else {
                null
            }
            cb.onReceiveValue(uris)
        }
    }

    fun loadStoredSource() {
        readError = false
        try {
            source = sourceStore.read()
        } catch (_: Exception) {
            readError = true
        }
    }

    fun presentValdiSourceSheet(prefillUrl: String?, errorMessage: String?) {
        val currentSrc = source ?: MobileContentSource.Bundled
        val currentKind = when (currentSrc) {
            is MobileContentSource.Bundled -> if (!prefillUrl.isNullOrEmpty()) "self-hosted" else "bundled"
            is MobileContentSource.SelfHosted -> "self-hosted"
        }
        val currentUrl = when (currentSrc) {
            is MobileContentSource.Bundled -> prefillUrl ?: ""
            is MobileContentSource.SelfHosted -> prefillUrl ?: currentSrc.url
        }
        val map = LinkedHashMap<String, Any?>().apply {
            put("mode", "source-settings")
            put("dark", isDark)
            put("sourceKind", currentKind)
            put("sourceUrl", currentUrl)
            put("sourceLabel", strings.source)
            put("sourceDescription", strings.description)
            put("bundledLabel", strings.bundled)
            put("selfHostedLabel", "HTTPS")
            put("urlLabel", strings.url)
            put("urlPlaceholder", "https://opencraft.example.com")
            put("clearLabel", "×")
            put("applyLabel", strings.apply)
            put("cancelLabel", strings.cancel)
            if (errorMessage != null) put("sourceError", errorMessage)
        }
        valdiOverlayState = map
        valdiInteractiveModal = true
    }

    fun closeValdiModal() {
        valdiInteractiveModal = false
        pairingBannerVisible = false
        valdiOverlayState = mapOf("mode" to "idle", "dark" to isDark)
    }

    fun commitSource(next: MobileContentSource): Result<Unit> {
        return try {
            sourceStore.write(next)
            closeValdiModal()
            if (source != next) {
                source = next
                nativeChatSession = null
                modelPickerSession = null
                appearance = null
                readError = false
                ready = false
                opening = true
                failed = false
                canGoBack = false
                webControllerRef?.canNavigateBackInBundled = false
            }
            Result.success(Unit)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    val webController = remember {
        WorkbenchWebViewController(
            context = activity,
            onRequest = { req ->
                when (req) {
                    is MobileContainerRequest.Ready -> webControllerRef?.markReadyAndFlushPending()
                    is MobileContainerRequest.SourceSettings -> presentValdiSourceSheet(prefillUrl = null, errorMessage = null)
                    is MobileContainerRequest.ScanQR -> qrScannerMode = false
                    is MobileContainerRequest.StartupError -> webControllerRef?.failCurrentRuntime()
                    is MobileContainerRequest.Reload -> reloadToken += 1
                    is MobileContainerRequest.Resource -> Unit
                    is MobileContainerRequest.Navigation -> {
                        canGoBack = req.canGoBack
                        webControllerRef?.canNavigateBackInBundled = req.canGoBack
                    }
                    is MobileContainerRequest.External -> {
                        runCatching {
                            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(req.url)))
                        }
                    }
                    is MobileContainerRequest.Appearance -> appearance = req.appearance
                    is MobileContainerRequest.Haptic -> performSystemHaptic(hostView, req.style)
                    is MobileContainerRequest.SurfaceState -> Unit
                    is MobileContainerRequest.ConfirmDialog -> {
                        performSystemHaptic(hostView, "light")
                        activeConfirmRequestId = req.requestId
                        val map = LinkedHashMap<String, Any?>().apply {
                            put("mode", "confirm-dialog")
                            put("dark", isDark)
                            put("dialogTitle", req.title)
                            put("dialogConfirmLabel", req.confirmLabel)
                            put("dialogCancelLabel", req.cancelLabel)
                            put("dialogDestructive", req.destructive)
                            if (req.message != null) put("dialogMessage", req.message)
                        }
                        valdiOverlayState = map
                        valdiInteractiveModal = true
                    }
                    is MobileContainerRequest.ActionSheet -> {
                        performSystemHaptic(hostView, "light")
                        activeActionSheetRequestId = req.requestId
                        val rawActions = req.actions.map { item ->
                            mapOf(
                                "id" to item.id,
                                "label" to item.label,
                                "destructive" to item.destructive,
                                "disabled" to item.disabled,
                            )
                        }
                        val map = LinkedHashMap<String, Any?>().apply {
                            put("mode", "action-sheet")
                            put("dark", isDark)
                            put("sheetCancelLabel", req.cancelLabel)
                            put("sheetActions", rawActions)
                            if (req.title != null) put("sheetTitle", req.title)
                            if (req.message != null) put("sheetMessage", req.message)
                        }
                        valdiOverlayState = map
                        valdiInteractiveModal = true
                    }
                    is MobileContainerRequest.NotificationPermission -> {
                        val currentPerm = notificationHelper.currentPermissionState(promptedNotificationsOnce)
                        if (req.prompt && currentPerm == "default" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            pendingNotificationPermissionReqId = req.requestId
                            notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                        } else {
                            webControllerRef?.publishEvent(
                                MobileContainerEvent.NotificationPermissionResult(req.requestId, currentPerm),
                            )
                        }
                    }
                    is MobileContainerRequest.Notify -> {
                        notificationHelper.postTurnNotification(
                            notificationId = req.notificationId,
                            title = req.title,
                            body = req.body,
                            hostId = req.hostId,
                            threadId = req.threadId,
                            turnId = req.turnId,
                            status = req.status,
                        )
                    }
                    is MobileContainerRequest.DismissNotifications -> notificationHelper.dismissAll()
                    is MobileContainerRequest.ModelPickerPresent -> {
                        val parsedProps = runCatching { JSONObject(req.viewModelJson).toUntypedMap() }.getOrNull()
                        if (parsedProps != null) {
                            modelPickerSession = ActiveModelPickerSession(req.sessionId, parsedProps)
                        }
                    }
                    is MobileContainerRequest.ModelPickerUpdate -> {
                        val currentSession = modelPickerSession
                        if (currentSession != null && currentSession.sessionId == req.sessionId) {
                            val parsedProps = runCatching { JSONObject(req.viewModelJson).toUntypedMap() }.getOrNull()
                            if (parsedProps != null) {
                                modelPickerSession = ActiveModelPickerSession(req.sessionId, parsedProps)
                            }
                        }
                    }
                    is MobileContainerRequest.ModelPickerDismiss -> {
                        if (modelPickerSession?.sessionId == req.sessionId) {
                            modelPickerSession = null
                        }
                    }
                    is MobileContainerRequest.NativeChatPresent -> {
                        val parsedProps = runCatching { JSONObject(req.viewModelJson).toUntypedMap() }.getOrNull()
                        if (parsedProps != null) {
                            nativeChatSession = ActiveNativeChatSession(req.sessionId, req.stageRect, parsedProps)
                        }
                    }
                    is MobileContainerRequest.NativeChatUpdate -> {
                        val currentChat = nativeChatSession
                        if (currentChat != null && currentChat.sessionId == req.sessionId) {
                            val parsedProps = runCatching { JSONObject(req.viewModelJson).toUntypedMap() }.getOrNull()
                            if (parsedProps != null) {
                                nativeChatSession = ActiveNativeChatSession(req.sessionId, req.stageRect, parsedProps)
                            }
                        }
                    }
                    is MobileContainerRequest.NativeChatDismiss -> {
                        if (nativeChatSession?.sessionId == req.sessionId) {
                            nativeChatSession = null
                        }
                    }
                    is MobileContainerRequest.SwitchBundledShell -> {
                        if (req.mode == "pure-native") {
                            nativeChatSession = null
                            modelPickerSession = null
                            nativeRouteHint = "settings:chat"
                            shellPrefs.edit().putString(BUNDLED_SHELL_MODE_KEY, "pure-native").apply()
                            bundledShellMode = "pure-native"
                        }
                    }
                    is MobileContainerRequest.PairingBannerSync -> {
                        if (!req.visible) {
                            if (pairingBannerVisible && !valdiInteractiveModal) {
                                pairingBannerVisible = false
                                valdiOverlayState = mapOf("mode" to "idle", "dark" to isDark)
                            }
                        } else if (!valdiInteractiveModal) {
                            activePairingActionKind = req.actionKind ?: "dismiss"
                            val map = LinkedHashMap<String, Any?>().apply {
                                put("mode", "pairing-banner")
                                put("dark", isDark)
                                put("bannerTone", req.tone ?: "info")
                                put("bannerTitle", req.title ?: "")
                                if (req.message != null) put("bannerMessage", req.message)
                                if (req.actionLabel != null) put("bannerActionLabel", req.actionLabel)
                                put("bannerDismissible", req.dismissible ?: true)
                            }
                            valdiOverlayState = map
                            pairingBannerVisible = true
                        }
                    }
                    is MobileContainerRequest.ApkUpdateDownload -> {
                        apkUpdater.download(req.requestId, req.url, req.sha256, req.size, req.fileName)
                    }
                    is MobileContainerRequest.ApkUpdateCancel -> apkUpdater.cancel(req.requestId)
                    is MobileContainerRequest.ApkUpdateInstall -> {
                        apkUpdater.install(req.requestId, req.fileName, req.sha256, req.size)
                    }
                }
            },
            onStateChange = { nextReady, nextOpening, nextFailed ->
                ready = nextReady
                opening = nextOpening
                failed = nextFailed
            },
            onExternalUrl = { url ->
                runCatching {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                }
            },
            onRequestAudioPermission = { permReq ->
                pendingAudioPermission?.deny()
                pendingAudioPermission = permReq
                audioPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
            },
            onShowFileChooser = { callback, params ->
                pendingFileChooserCallback?.onReceiveValue(null)
                pendingFileChooserCallback = callback
                return@WorkbenchWebViewController try {
                    fileChooserLauncher.launch(params.createIntent())
                    true
                } catch (_: Exception) {
                    pendingFileChooserCallback = null
                    callback.onReceiveValue(null)
                    false
                }
            },
            onNativeShellMessage = { raw ->
                val parsed = runCatching { org.json.JSONObject(raw) }.getOrNull()
                val msgType = parsed?.optString("type", "") ?: ""
                if (msgType == "toggle-sidebar" || msgType == "dismiss-drawer") {
                    nativeShellCommandSeq += 1
                    nativeShellCommandJson = org.json.JSONObject().put("type", msgType).toString()
                }
            },
        ).also { webControllerRef = it }
    }

    DisposableEffect(Unit) {
        onDispose {
            apkUpdater.cancelAll()
        }
    }

    LaunchedEffect(Unit) {
        if (source == null && !readError) {
            loadStoredSource()
        }
    }

    val isPureNativeBundled = (source is MobileContentSource.Bundled) && bundledShellMode == "pure-native"

    fun applyInboundLink(link: MobileInboundLink) {
        when (link) {
            is MobileInboundLink.PairServer -> {
                if (source == null) loadStoredSource()
                if ((source ?: MobileContentSource.Bundled) is MobileContentSource.Bundled) {
                    if (bundledShellMode == "pure-native") {
                        pureNativePairingUrl = link.url
                        pureNativePairingSeq += 1
                    } else {
                        webController.deliverPairingUrl(link.url)
                    }
                }
            }
            is MobileInboundLink.PrefillSelfHostedSource -> {
                presentValdiSourceSheet(prefillUrl = link.url, errorMessage = null)
            }
        }
    }

    LaunchedEffect(intentSequence, latestIntent) {
        val intent = latestIntent ?: return@LaunchedEffect
        val clickPayload = MobileNotificationHelper.parseClickPayload(intent)
        if (clickPayload != null) {
            webController.deliverNotificationClick(clickPayload)
            return@LaunchedEffect
        }
        val dataStr = intent.dataString?.trim()
        if (!dataStr.isNullOrBlank()) {
            if (dataStr.toByteArray(Charsets.UTF_8).size <= MobileBridgeGenerated.MAX_INBOUND_URL_BYTES) {
                if (source == null) loadStoredSource()
                if ((source ?: MobileContentSource.Bundled) is MobileContentSource.Bundled && bundledShellMode != "pure-native") {
                    webController.deliverInboundRawUrl(dataStr)
                    return@LaunchedEffect
                }
            }
            MobileContainerProtocol.parseInboundLink(dataStr)?.let(::applyInboundLink)
        }
    }

    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> webController.publishVisibility(true)
                Lifecycle.Event.ON_RESUME -> apkUpdater.resumePendingInstallIfPermitted()
                Lifecycle.Event.ON_STOP -> webController.publishVisibility(false)
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    val interceptBack = valdiInteractiveModal ||
        (!isPureNativeBundled && source is MobileContentSource.Bundled && ready && canGoBack) ||
        (source is MobileContentSource.SelfHosted && webController.canPerformBack)

    BackHandler(enabled = interceptBack) {
        if (valdiInteractiveModal) {
            activeConfirmRequestId?.let { reqId ->
                activeConfirmRequestId = null
                closeValdiModal()
                webController.publishEvent(MobileContainerEvent.ConfirmDialogResult(reqId, false))
                return@BackHandler
            }
            activeActionSheetRequestId?.let { reqId ->
                activeActionSheetRequestId = null
                closeValdiModal()
                webController.publishEvent(MobileContainerEvent.ActionSheetResult(reqId, null))
                return@BackHandler
            }
            closeValdiModal()
            return@BackHandler
        }
        webController.performBack()
    }

    MaterialTheme(colorScheme = if (isDark) darkColorScheme() else lightColorScheme()) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(edgeColor),
        ) {
            val activeSrc = source
            if (activeSrc != null) {
                if (isPureNativeBundled) {
                    ValdiNativeWorkbenchComposable(
                        systemDark = systemDark,
                        initialRouteHint = nativeRouteHint,
                        pairingServerUrl = pureNativePairingUrl,
                        pairingSequence = pureNativePairingSeq,
                        onOpenSourceSettings = { presentValdiSourceSheet(prefillUrl = null, errorMessage = null) },
                        onOpenQrScanner = { qrScannerMode = false },
                        onOpenExternalUrl = { url ->
                            runCatching {
                                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                            }
                        },
                        onNotifyAppearance = { next -> appearance = next },
                        onSwitchToWebWorkbench = { composerEngine, timelineEngine, activeServerUrl ->
                            val c = if (composerEngine == "valdi") "valdi" else "web"
                            val t = if (timelineEngine == "valdi") "valdi" else "web"
                            val query = "composer=$c&timeline=$t&nativeChat=0"
                            initialWebEngineQuery = query
                            webController.initialWebEngineQuery = query
                            if (activeServerUrl.isNotBlank()) {
                                webController.deliverPairingUrl(activeServerUrl)
                            }
                            ready = false
                            opening = true
                            failed = false
                            shellPrefs.edit().putString(BUNDLED_SHELL_MODE_KEY, "web").apply()
                            bundledShellMode = "web"
                        },
                        onTestNotification = { title, body ->
                            notificationHelper.postTurnNotification(
                                notificationId = "test-notify",
                                title = title,
                                body = body,
                                hostId = "local",
                                threadId = "test",
                                turnId = "test",
                                status = "completed",
                            )
                        },
                    )
                } else {
                    val hybridShellEnabled = activeSrc is MobileContentSource.Bundled && initialWebEngineQuery == null
                    val stageLeadingInsetDp = if (hybridShellEnabled) nativeShellStageInsetDp else 0
                    webController.initialWebEngineQuery = initialWebEngineQuery
                    key(activeSrc.identity, bundledShellMode, initialWebEngineQuery, reloadToken) {
                        WorkbenchWebViewComposable(
                            controller = webController,
                            source = activeSrc,
                            reloadToken = reloadToken,
                            backgroundColorInt = edgeColorInt,
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(start = stageLeadingInsetDp.dp)
                                .imePadding(),
                        )
                    }

                    if (activeSrc is MobileContentSource.Bundled && ready && !failed) {
                        nativeChatSession?.let { chatSession ->
                            ValdiNativeChatComposable(
                                sessionId = chatSession.sessionId,
                                stageRect = chatSession.stageRect,
                                rawProps = chatSession.rawProps,
                                onAction = { sid, action, payloadJson ->
                                    webController.publishEvent(
                                        MobileContainerEvent.NativeChatAction(sid, action, payloadJson),
                                    )
                                },
                            )
                        }
                    }

                    if (hybridShellEnabled && !failed) {
                        ValdiNativeShellComposable(
                            systemDark = systemDark,
                            webCanGoBack = canGoBack,
                            hostCommandSeq = nativeShellCommandSeq,
                            hostCommandJson = nativeShellCommandJson,
                            onStageInsetChanged = { inset -> nativeShellStageInsetDp = inset },
                            onCanGoBackChanged = { shellBack -> nativeShellCanGoBack = shellBack },
                            onNotifyAppearance = { next -> appearance = next },
                            onOpenQrScanner = { qrScannerMode = false },
                            onOpenSourceSettings = { presentValdiSourceSheet(prefillUrl = null, errorMessage = null) },
                            onRedeemRelayLink = { rawUrl -> webController.deliverInboundRawUrl(rawUrl) },
                            onTestNotification = {
                                notificationHelper.postTurnNotification(
                                    notificationId = "test-notify",
                                    title = "OpenCraft",
                                    body = "Notifications active",
                                    hostId = "local",
                                    threadId = "test",
                                    turnId = "test",
                                    status = "completed",
                                )
                            },
                        )
                    }

                    if (failed) {
                        StatusOverlay(
                            message = strings.failed,
                            isDark = isDark,
                            backgroundColor = edgeColor,
                            showSpinner = false,
                            primaryLabel = strings.retry,
                            onPrimary = { reloadToken += 1 },
                        )
                    } else if (activeSrc is MobileContentSource.Bundled && opening) {
                        StatusOverlay(
                            message = strings.loading,
                            isDark = isDark,
                            backgroundColor = edgeColor,
                            showSpinner = true,
                        )
                    }
                }
            } else if (readError) {
                StatusOverlay(
                    message = strings.readFailed,
                    isDark = isDark,
                    backgroundColor = edgeColor,
                    showSpinner = false,
                    primaryLabel = strings.retry,
                    onPrimary = ::loadStoredSource,
                    secondaryLabel = strings.restore,
                    onSecondary = { commitSource(MobileContentSource.Bundled) },
                )
            } else {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            }

            if (!ready && !isPureNativeBundled) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .navigationBarsPadding()
                        .padding(end = 12.dp, bottom = 12.dp)
                        .size(44.dp)
                        .semantics {
                            contentDescription = strings.source
                            role = Role.Button
                        }
                        .clip(CircleShape)
                        .clickable { presentValdiSourceSheet(prefillUrl = null, errorMessage = null) },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        modifier = Modifier
                            .size(38.dp)
                            .shadow(elevation = 6.dp, shape = CircleShape)
                            .clip(CircleShape)
                            .background(if (isDark) Color(0xE626262A) else Color(0xF2FFFFFF))
                            .border(0.5.dp, if (isDark) Color.White.copy(alpha = 0.12f) else Color.Black.copy(alpha = 0.10f), CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        ChainLinkIcon(tint = if (isDark) Color.White.copy(alpha = 0.88f) else Color(0xFF1A1A1E))
                    }
                }
            }

            val overlayCallbacks = remember(strings, isDark, activePairingActionKind) {
                ValdiOverlayCallbacks(
                    onOpenSourceSettings = { presentValdiSourceSheet(prefillUrl = null, errorMessage = null) },
                    onCloseOverlay = {
                        activeConfirmRequestId?.let { reqId ->
                            activeConfirmRequestId = null
                            closeValdiModal()
                            webController.publishEvent(MobileContainerEvent.ConfirmDialogResult(reqId, false))
                            return@ValdiOverlayCallbacks
                        }
                        activeActionSheetRequestId?.let { reqId ->
                            activeActionSheetRequestId = null
                            closeValdiModal()
                            webController.publishEvent(MobileContainerEvent.ActionSheetResult(reqId, null))
                            return@ValdiOverlayCallbacks
                        }
                        closeValdiModal()
                    },
                    onSaveSource = { kind, rawUrl ->
                        if (kind == "bundled") {
                            if (commitSource(MobileContentSource.Bundled).isFailure) {
                                presentValdiSourceSheet(prefillUrl = null, errorMessage = strings.saveFailed)
                            }
                        } else {
                            val parsed = runCatching { MobileContentSource.selfHosted(rawUrl) }.getOrNull()
                            if (parsed == null) {
                                presentValdiSourceSheet(prefillUrl = rawUrl, errorMessage = strings.invalid)
                            } else if (commitSource(parsed).isFailure) {
                                presentValdiSourceSheet(prefillUrl = rawUrl, errorMessage = strings.saveFailed)
                            }
                        }
                    },
                    onConfirmResult = { confirmed ->
                        val reqId = activeConfirmRequestId ?: return@ValdiOverlayCallbacks
                        activeConfirmRequestId = null
                        closeValdiModal()
                        webController.publishEvent(MobileContainerEvent.ConfirmDialogResult(reqId, confirmed))
                    },
                    onActionSheetResult = { actionId ->
                        val reqId = activeActionSheetRequestId ?: return@ValdiOverlayCallbacks
                        activeActionSheetRequestId = null
                        closeValdiModal()
                        webController.publishEvent(MobileContainerEvent.ActionSheetResult(reqId, actionId))
                    },
                    onPairingBannerAction = { rawAction ->
                        val resolvedAction = if (rawAction == "switch-computer" || activePairingActionKind == "switch-computer") {
                            "switch-computer"
                        } else {
                            "dismiss"
                        }
                        if (resolvedAction == "dismiss") {
                            pairingBannerVisible = false
                            valdiOverlayState = mapOf("mode" to "idle", "dark" to isDark)
                        }
                        webController.publishEvent(MobileContainerEvent.PairingBannerAction(resolvedAction))
                    },
                    onWelcomeConnect = { webController.publishEvent(MobileContainerEvent.NavigateSettings("mobile-connection")) },
                    onWelcomeExplore = { webController.publishEvent(MobileContainerEvent.NavigateSettings("appearance")) },
                    onWelcomeStyleLab = { webController.publishEvent(MobileContainerEvent.NavigateSettings("valdi-ui-kit")) },
                    onWelcomeThemePref = { pref ->
                        if (pref in setOf("light", "dark", "system")) {
                            webController.publishEvent(MobileContainerEvent.ThemePreference(pref))
                        }
                    },
                )
            }

            ValdiOverlayComposable(
                stateMap = valdiOverlayState,
                interactiveModal = valdiInteractiveModal,
                floatingControlVisible = false,
                pairingBannerVisible = pairingBannerVisible,
                callbacks = overlayCallbacks,
            )

            modelPickerSession?.let { activePicker ->
                ValdiModelPickerBottomSheet(
                    sessionId = activePicker.sessionId,
                    rawProps = activePicker.rawProps,
                    onAction = { action, value ->
                        webController.publishEvent(
                            MobileContainerEvent.ModelPickerAction(activePicker.sessionId, action, value),
                        )
                    },
                    onDismissed = {
                        val dismissedId = activePicker.sessionId
                        modelPickerSession = null
                        webController.publishEvent(MobileContainerEvent.ModelPickerDismissed(dismissedId))
                    },
                )
            }

            qrScannerMode?.let { forSelfHosted ->
                QrScannerSheet(
                    strings = strings,
                    forSelfHostedSource = forSelfHosted,
                    isDark = isDark,
                    onClose = { qrScannerMode = null },
                    onMatchedLink = { link ->
                        qrScannerMode = null
                        applyInboundLink(link)
                    },
                )
            }
        }
    }
}

@Composable
private fun StatusOverlay(
    message: String,
    isDark: Boolean,
    backgroundColor: Color,
    showSpinner: Boolean,
    primaryLabel: String? = null,
    onPrimary: (() -> Unit)? = null,
    secondaryLabel: String? = null,
    onSecondary: (() -> Unit)? = null,
) {
    val textColor = if (isDark) Color.White.copy(alpha = 0.88f) else Color.Black.copy(alpha = 0.85f)
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(backgroundColor)
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier.widthIn(max = 420.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            if (showSpinner) {
                CircularProgressIndicator()
            }
            Text(
                text = message,
                style = MaterialTheme.typography.bodyLarge,
                color = textColor,
                textAlign = TextAlign.Center,
            )
            if (primaryLabel != null && onPrimary != null) {
                OutlinedButton(onClick = onPrimary) {
                    Text(text = primaryLabel, color = textColor)
                }
            }
            if (secondaryLabel != null && onSecondary != null) {
                TextButton(onClick = onSecondary) {
                    Text(text = secondaryLabel)
                }
            }
        }
    }
}

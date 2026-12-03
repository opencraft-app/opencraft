package app.opencraft.host

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.snap.valdi.ValdiRuntime
import com.snap.valdi.ValdiRuntimeManager
import com.snap.valdi.callable.ValdiFunction
import com.snap.valdi.support.SupportValdiRuntimeManager
import com.snap.valdi.utils.ValdiMarshaller
import com.snap.valdi.views.ValdiRootView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.SSLSocketFactory
import kotlin.math.max

private inline fun valdiFunction(crossinline block: (ValdiMarshaller) -> Boolean): ValdiFunction =
    object : ValdiFunction {
        override fun perform(marshaller: ValdiMarshaller): Boolean = block(marshaller)
    }

object OpenCraftValdiRuntime {
    private const val NATIVE_LIB_NAME = "OpenCraftValdi"

    @Volatile
    private var manager: ValdiRuntimeManager? = null

    @Volatile
    private var mainRuntimeInstance: ValdiRuntime? = null

    @Synchronized
    fun ensureInitialized(context: Context): ValdiRuntime {
        mainRuntimeInstance?.let { return it }
        System.loadLibrary(NATIVE_LIB_NAME)
        val createdManager = SupportValdiRuntimeManager.createWithSupportLibs(context.applicationContext)
        val createdRuntime = createdManager.mainRuntime
        manager = createdManager
        mainRuntimeInstance = createdRuntime
        return createdRuntime
    }
}

fun performSystemHaptic(view: View?, style: String) {
    val target = view ?: return
    val constant = when (style) {
        "warning" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            HapticFeedbackConstants.REJECT
        } else {
            HapticFeedbackConstants.LONG_PRESS
        }
        "light", "medium" -> HapticFeedbackConstants.KEYBOARD_TAP
        else -> HapticFeedbackConstants.CLOCK_TICK
    }
    target.post {
        target.performHapticFeedback(constant)
    }
}

private fun copyPlainTextToSystemClipboard(context: Context, text: String) {
    if (text.isEmpty()) return
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    clipboard.setPrimaryClip(ClipData.newPlainText("OpenCraft", text))
}

/**
 * Mirrors iOS `ValdiOverlayView` hit-testing: passes touches straight through to the underlying
 * surface when idle, intercepts top pairing banners or right-edge source pills when visible, and
 * captures full modal interactions when `interactiveModal` is active.
 */
class PassThroughValdiRootView(context: Context) : ValdiRootView(context) {
    var interactiveModal: Boolean = false
    var floatingControlVisible: Boolean = false
    var pairingBannerVisible: Boolean = false
    var safeRightPx: Float = 0f
    var safeTopPx: Float = 0f

    override fun dispatchTouchEvent(event: MotionEvent?): Boolean {
        if (event == null) {
            return false
        }
        if (!interactiveModal && !floatingControlVisible && !pairingBannerVisible) {
            return false
        }
        if (!interactiveModal) {
            val density = resources.displayMetrics.density
            if (pairingBannerVisible) {
                val bannerBottom = safeTopPx + 116f * density
                if (event.y <= bannerBottom) {
                    return super.dispatchTouchEvent(event)
                }
            }
            if (floatingControlVisible) {
                val pillSizePx = 56f * density
                val marginPx = 10f * density
                val left = max(0f, width - safeRightPx - marginPx - pillSizePx)
                val top = (height - pillSizePx) * 0.5f
                val right = left + pillSizePx + marginPx
                val bottom = top + pillSizePx
                if (event.x >= left && event.x <= right && event.y >= top && event.y <= bottom) {
                    return super.dispatchTouchEvent(event)
                }
            }
            return false
        }
        return super.dispatchTouchEvent(event)
    }
}

data class ValdiOverlayCallbacks(
    val onOpenSourceSettings: () -> Unit,
    val onCloseOverlay: () -> Unit,
    val onSaveSource: (kind: String, url: String) -> Unit,
    val onConfirmResult: (confirmed: Boolean) -> Unit,
    val onActionSheetResult: (actionId: String?) -> Unit,
    val onPairingBannerAction: (action: String) -> Unit = {},
    val onWelcomeConnect: () -> Unit,
    val onWelcomeExplore: () -> Unit,
    val onWelcomeStyleLab: () -> Unit,
    val onWelcomeThemePref: (preference: String) -> Unit,
)

@Composable
fun ValdiOverlayComposable(
    stateMap: Map<String, Any?>,
    interactiveModal: Boolean,
    floatingControlVisible: Boolean,
    pairingBannerVisible: Boolean = false,
    callbacks: ValdiOverlayCallbacks,
    modifier: Modifier = Modifier,
) {
    val hostView = LocalView.current
    val density = LocalDensity.current
    val safeTopPx = WindowInsets.statusBars.getTop(density).toFloat()
    val safeTopDp = with(density) { safeTopPx.toDp().value.toDouble() }
    val safeBottomDp = with(density) { WindowInsets.navigationBars.getBottom(density).toDp().value.toDouble() }
    val keyboardHeightDp = with(density) { WindowInsets.ime.getBottom(density).toDp().value.toDouble() }

    val currentCallbacks = rememberUpdatedState(callbacks)
    val mainHandler = remember { Handler(Looper.getMainLooper()) }

    fun buildMergedViewModel(base: Map<String, Any?>): Map<String, Any?> {
        val vm = LinkedHashMap<String, Any?>(base)
        vm["safeAreaTop"] = safeTopDp
        vm["safeAreaBottom"] = safeBottomDp
        vm["keyboardHeight"] = keyboardHeightDp
        vm["onHaptic"] = valdiFunction { marshaller ->
            val style = if (marshaller.size >= 1) marshaller.getOptionalString(0) ?: "selection" else "selection"
            performSystemHaptic(hostView, style)
            true
        }
        vm["onOpenSourceSettings"] = valdiFunction { _ ->
            mainHandler.post { currentCallbacks.value.onOpenSourceSettings() }
            true
        }
        vm["onCloseOverlay"] = valdiFunction { _ ->
            mainHandler.post { currentCallbacks.value.onCloseOverlay() }
            true
        }
        vm["onSaveSource"] = valdiFunction { marshaller ->
            val kind = if (marshaller.size >= 1) marshaller.getOptionalString(0) ?: "bundled" else "bundled"
            val url = if (marshaller.size >= 2) marshaller.getOptionalString(1) ?: "" else ""
            mainHandler.post { currentCallbacks.value.onSaveSource(kind, url) }
            true
        }
        vm["onConfirmResult"] = valdiFunction { marshaller ->
            val confirmed = if (marshaller.size >= 1) marshaller.getOptionalBoolean(0) ?: false else false
            mainHandler.post { currentCallbacks.value.onConfirmResult(confirmed) }
            true
        }
        vm["onActionSheetResult"] = valdiFunction { marshaller ->
            val raw = if (marshaller.size >= 1) marshaller.getOptionalString(0) else null
            val resolved = raw?.takeIf { it.isNotEmpty() }
            mainHandler.post { currentCallbacks.value.onActionSheetResult(resolved) }
            true
        }
        vm["onPairingBannerAction"] = valdiFunction { marshaller ->
            val action = if (marshaller.size >= 1) marshaller.getOptionalString(0) ?: "dismiss" else "dismiss"
            mainHandler.post { currentCallbacks.value.onPairingBannerAction(action) }
            true
        }
        vm["onWelcomeConnect"] = valdiFunction { _ ->
            mainHandler.post { currentCallbacks.value.onWelcomeConnect() }
            true
        }
        vm["onWelcomeExplore"] = valdiFunction { _ ->
            mainHandler.post { currentCallbacks.value.onWelcomeExplore() }
            true
        }
        vm["onWelcomeStyleLab"] = valdiFunction { _ ->
            mainHandler.post { currentCallbacks.value.onWelcomeStyleLab() }
            true
        }
        vm["onWelcomeThemePref"] = valdiFunction { marshaller ->
            val pref = if (marshaller.size >= 1) marshaller.getOptionalString(0) ?: "system" else "system"
            mainHandler.post { currentCallbacks.value.onWelcomeThemePref(pref) }
            true
        }
        return vm
    }

    val mergedVm = buildMergedViewModel(stateMap)
    val needsDisplay = interactiveModal || floatingControlVisible || pairingBannerVisible

    AndroidView(
        modifier = modifier.fillMaxSize(),
        factory = { ctx ->
            val runtime = OpenCraftValdiRuntime.ensureInitialized(ctx)
            PassThroughValdiRootView(ctx).apply {
                setRetainsLayoutSpecsOnInvalidateLayout(true)
                this.interactiveModal = interactiveModal
                this.floatingControlVisible = floatingControlVisible
                this.pairingBannerVisible = pairingBannerVisible
                this.safeTopPx = safeTopPx
                visibility = if (needsDisplay) View.VISIBLE else View.INVISIBLE
                runtime.inflateViewAsync(
                    this,
                    "MobileNativeOverlay@opencraft_design_valdi/src/MobileNativeOverlay",
                    mergedVm,
                    null,
                    null,
                    null,
                    null,
                )
            }
        },
        update = { view ->
            view.interactiveModal = interactiveModal
            view.floatingControlVisible = floatingControlVisible
            view.pairingBannerVisible = pairingBannerVisible
            view.safeTopPx = safeTopPx
            view.visibility = if (needsDisplay) View.VISIBLE else View.INVISIBLE
            view.getValdiContext { valdiContext ->
                valdiContext.viewModel = mergedVm
            }
        },
        onRelease = { view ->
            view.destroy()
        },
    )
}

/**
 * 120Hz Native Android Valdi Conversation Stage (`MobileNativeChatSurface`),
 * peer-aligned with iOS `ValdiChatView.m`.
 */
@Composable
fun ValdiNativeChatComposable(
    sessionId: String,
    stageRect: MobileStageRect?,
    rawProps: Map<String, Any?>,
    onAction: (sessionId: String, action: String, payloadJson: String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val hostView = LocalView.current
    val density = LocalDensity.current
    val rawTopDp = with(density) { WindowInsets.statusBars.getTop(density).toDp().value.toDouble() }
    val rawBottomDp = with(density) { WindowInsets.navigationBars.getBottom(density).toDp().value.toDouble() }
    val keyboardHeightDp = with(density) { WindowInsets.ime.getBottom(density).toDp().value.toDouble() }

    val currentSessionId = rememberUpdatedState(sessionId)
    val currentOnAction = rememberUpdatedState(onAction)
    val mainHandler = remember { Handler(Looper.getMainLooper()) }

    val dark = rawProps["dark"] == true
    val bgColor = if (dark) Color(0xFF181818) else Color.White

    val stageOriginY = stageRect?.y ?: 0.0
    val safeTop = if (stageOriginY > 1.0) 0.0 else rawTopDp
    val headerTop = safeTop

    val mergedVm = remember(rawProps, safeTop, rawBottomDp, keyboardHeightDp, hostView) {
        LinkedHashMap<String, Any?>(rawProps).apply {
            put("safeAreaTop", safeTop)
            put("safeAreaRight", 0.0)
            put("safeAreaBottom", rawBottomDp)
            put("safeAreaLeft", 0.0)
            put("safeHeaderLeft", 0.0)
            put("safeHeaderRight", 0.0)
            put("safeHeaderTop", headerTop)
            put("keyboardHeight", keyboardHeightDp)
            put("onHaptic", valdiFunction { marshaller ->
                val style = if (marshaller.size >= 1) marshaller.getOptionalString(0) ?: "selection" else "selection"
                performSystemHaptic(hostView, style)
                true
            })
            put("onAction", valdiFunction { marshaller ->
                val action = if (marshaller.size >= 1) marshaller.getOptionalString(0) ?: "" else ""
                val payloadJson = if (marshaller.size >= 2) marshaller.getOptionalString(1) ?: "{}" else "{}"
                if (action.isNotEmpty()) {
                    mainHandler.post {
                        if (action == "copy-text" || action == "turn-copy") {
                            val copiedText = runCatching { JSONObject(payloadJson).optString("text", "") }.getOrDefault("")
                            copyPlainTextToSystemClipboard(context, copiedText)
                        }
                        currentOnAction.value(currentSessionId.value, action, payloadJson)
                    }
                }
                true
            })
        }
    }

    val stageModifier = if (stageRect != null && stageRect.width > 1.0 && stageRect.height > 1.0) {
        modifier
            .offset(x = stageRect.x.dp, y = stageRect.y.dp)
            .size(width = stageRect.width.dp, height = stageRect.height.dp)
            .background(bgColor)
    } else {
        modifier
            .fillMaxSize()
            .background(bgColor)
    }

    Box(modifier = stageModifier) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                val runtime = OpenCraftValdiRuntime.ensureInitialized(ctx)
                ValdiRootView(ctx).apply {
                    setRetainsLayoutSpecsOnInvalidateLayout(true)
                    runtime.inflateViewAsync(
                        this,
                        "MobileNativeChatSurface@opencraft_design_valdi/src/MobileNativeChatSurface",
                        mergedVm,
                        null,
                        null,
                        null,
                        null,
                    )
                }
            },
            update = { view ->
                view.getValdiContext { valdiContext ->
                    valdiContext.viewModel = mergedVm
                }
            },
            onRelease = { view ->
                view.destroy()
            },
        )
    }
}

/**
 * Lightweight RFC 6455 WebSocket multiplexer for Android standalone pure-native Valdi mode
 * (`MobileNativeWorkbenchApp`), requiring zero external HTTP libraries beyond Android's JDK/TLS stack.
 */
private class AndroidRfc6455WebSocketHub(
    private val scope: CoroutineScope,
    private val mainHandler: Handler,
    private val onEvent: (Map<String, Any?>) -> Unit,
) {
    private class ActiveConn(
        val connId: String,
        @Volatile var socket: Socket? = null,
        @Volatile var output: OutputStream? = null,
        val writeLock: Any = Any(),
        var job: Job? = null,
        @Volatile var closed: Boolean = false,
    )

    private val conns = ConcurrentHashMap<String, ActiveConn>()
    private val secureRandom = SecureRandom()

    fun connect(connId: String, urlString: String) {
        if (connId.isEmpty() || urlString.isEmpty()) return
        close(connId)
        val uri = runCatching { URI(urlString) }.getOrNull()
        val scheme = uri?.scheme?.lowercase(Locale.ROOT)
        val host = uri?.host
        if (uri == null || host.isNullOrEmpty() || (scheme != "ws" && scheme != "wss")) {
            postEvent(mapOf("type" to "ws-error", "connId" to connId, "message" to "Invalid WebSocket URL"))
            return
        }
        val useTls = scheme == "wss"
        val port = if (uri.port > 0) uri.port else if (useTls) 443 else 80
        val pathPart = (uri.rawPath?.takeIf { it.isNotEmpty() } ?: "/") +
            (uri.rawQuery?.let { "?$it" } ?: "")

        val active = ActiveConn(connId = connId)
        conns[connId] = active
        active.job = scope.launch(Dispatchers.IO) {
            try {
                val rawSocket = if (useTls) {
                    SSLSocketFactory.getDefault().createSocket()
                } else {
                    Socket()
                }
                active.socket = rawSocket
                rawSocket.tcpNoDelay = true
                rawSocket.connect(InetSocketAddress(host, port), 15_000)

                val keyBytes = ByteArray(16).also(secureRandom::nextBytes)
                val wsKey = Base64.encodeToString(keyBytes, Base64.NO_WRAP)
                val hostHeader = if ((useTls && port == 443) || (!useTls && port == 80)) host else "$host:$port"
                val handshake = buildString {
                    append("GET $pathPart HTTP/1.1\r\n")
                    append("Host: $hostHeader\r\n")
                    append("Upgrade: websocket\r\n")
                    append("Connection: Upgrade\r\n")
                    append("Sec-WebSocket-Key: $wsKey\r\n")
                    append("Sec-WebSocket-Version: 13\r\n\r\n")
                }

                val out = BufferedOutputStream(rawSocket.getOutputStream())
                val input = BufferedInputStream(rawSocket.getInputStream())
                active.output = out
                synchronized(active.writeLock) {
                    out.write(handshake.toByteArray(Charsets.US_ASCII))
                    out.flush()
                }

                val statusLine = readAsciiHeaderLine(input)
                if (!statusLine.startsWith("HTTP/1.1 101")) {
                    throw IllegalStateException("WebSocket upgrade rejected: $statusLine")
                }
                while (true) {
                    val hdr = readAsciiHeaderLine(input)
                    if (hdr.isEmpty()) break
                }

                if (active.closed || conns[connId] !== active) return@launch
                postEvent(mapOf("type" to "ws-open", "connId" to connId))

                readFramesLoop(connId, active, input)
            } catch (e: Exception) {
                if (!active.closed && conns[connId] === active) {
                    postEvent(
                        mapOf(
                            "type" to "ws-error",
                            "connId" to connId,
                            "message" to (e.message ?: "Connection failed"),
                        ),
                    )
                }
            } finally {
                runCatching { active.socket?.close() }
                if (conns.remove(connId, active) && !active.closed) {
                    postEvent(mapOf("type" to "ws-close", "connId" to connId, "reason" to "closed"))
                }
            }
        }
    }

    fun send(connId: String, textPayload: String) {
        val active = conns[connId] ?: return
        scope.launch(Dispatchers.IO) {
            try {
                writeMaskedFrame(active, opcode = 0x1, payload = textPayload.toByteArray(Charsets.UTF_8))
            } catch (e: Exception) {
                if (!active.closed) {
                    postEvent(mapOf("type" to "ws-error", "connId" to connId, "message" to (e.message ?: "Send failed")))
                }
            }
        }
    }

    fun close(connId: String) {
        val removed = conns.remove(connId) ?: return
        removed.closed = true
        scope.launch(Dispatchers.IO) {
            runCatching { writeMaskedFrame(removed, opcode = 0x8, payload = ByteArray(0)) }
            runCatching { removed.socket?.close() }
            removed.job?.cancel()
        }
    }

    fun closeAll() {
        for (id in conns.keys().toList()) {
            close(id)
        }
    }

    private fun postEvent(payload: Map<String, Any?>) {
        mainHandler.post { onEvent(payload) }
    }

    private fun readAsciiHeaderLine(input: InputStream): String {
        val sb = StringBuilder()
        while (true) {
            val b = input.read()
            if (b < 0) throw EOFException("Unexpected EOF during WebSocket handshake")
            if (b == '\n'.code) break
            if (b != '\r'.code) sb.append(b.toChar())
            if (sb.length > 8192) throw IllegalStateException("Oversized HTTP header line")
        }
        return sb.toString()
    }

    private fun readExact(input: InputStream, buf: ByteArray) {
        var offset = 0
        while (offset < buf.size) {
            val n = input.read(buf, offset, buf.size - offset)
            if (n < 0) throw EOFException("WebSocket stream closed")
            offset += n
        }
    }

    private fun writeMaskedFrame(active: ActiveConn, opcode: Int, payload: ByteArray) {
        val out = active.output ?: return
        val maskKey = ByteArray(4).also(secureRandom::nextBytes)
        synchronized(active.writeLock) {
            out.write(0x80 or (opcode and 0x0F))
            val len = payload.size
            when {
                len <= 125 -> out.write(0x80 or len)
                len <= 65535 -> {
                    out.write(0x80 or 126)
                    out.write((len ushr 8) and 0xFF)
                    out.write(len and 0xFF)
                }
                else -> {
                    out.write(0x80 or 127)
                    val l = len.toLong()
                    for (shift in 56 downTo 0 step 8) {
                        out.write(((l ushr shift) and 0xFFL).toInt())
                    }
                }
            }
            out.write(maskKey)
            val masked = ByteArray(len)
            for (i in 0 until len) {
                masked[i] = (payload[i].toInt() xor maskKey[i and 3].toInt()).toByte()
            }
            out.write(masked)
            out.flush()
        }
    }

    private fun readFramesLoop(connId: String, active: ActiveConn, input: InputStream) {
        var textFragments: java.io.ByteArrayOutputStream? = null
        while (!active.closed) {
            val b0 = input.read()
            if (b0 < 0) break
            val b1 = input.read()
            if (b1 < 0) break
            val fin = (b0 and 0x80) != 0
            val opcode = b0 and 0x0F
            val masked = (b1 and 0x80) != 0
            var payloadLen = (b1 and 0x7F).toLong()
            if (payloadLen == 126L) {
                val ext = ByteArray(2).also { readExact(input, it) }
                payloadLen = (((ext[0].toInt() and 0xFF) shl 8) or (ext[1].toInt() and 0xFF)).toLong()
            } else if (payloadLen == 127L) {
                val ext = ByteArray(8).also { readExact(input, it) }
                payloadLen = 0L
                for (i in 0 until 8) {
                    payloadLen = (payloadLen shl 8) or (ext[i].toLong() and 0xFFL)
                }
            }
            if (payloadLen < 0L || payloadLen > 16_777_216L) {
                throw IllegalStateException("WebSocket frame exceeds 16 MiB cap")
            }
            val maskKey = if (masked) ByteArray(4).also { readExact(input, it) } else null
            val data = ByteArray(payloadLen.toInt()).also { readExact(input, it) }
            if (maskKey != null) {
                for (i in data.indices) {
                    data[i] = (data[i].toInt() xor maskKey[i and 3].toInt()).toByte()
                }
            }
            when (opcode) {
                0x1 -> {
                    if (fin) {
                        postEvent(mapOf("type" to "ws-message", "connId" to connId, "data" to String(data, Charsets.UTF_8)))
                    } else {
                        textFragments = java.io.ByteArrayOutputStream().apply { write(data) }
                    }
                }
                0x0 -> {
                    val frag = textFragments
                    if (frag != null) {
                        frag.write(data)
                        if (fin) {
                            textFragments = null
                            postEvent(
                                mapOf(
                                    "type" to "ws-message",
                                    "connId" to connId,
                                    "data" to String(frag.toByteArray(), Charsets.UTF_8),
                                ),
                            )
                        }
                    }
                }
                0x8 -> {
                    active.closed = true
                    postEvent(mapOf("type" to "ws-close", "connId" to connId, "reason" to "remote-close"))
                    break
                }
                0x9 -> writeMaskedFrame(active, opcode = 0xA, payload = data)
            }
        }
    }
}

private const val NATIVE_WORKBENCH_PREFS_NAME = "opencraft_native_workbench_prefs"
private const val NATIVE_WORKBENCH_STATE_KEY = "opencraft.native.workbench.v1"
private const val STANDALONE_SHELL_PREFS_NAME = "opencraft_standalone_shell_prefs"
private const val STANDALONE_SHELL_STATE_KEY = "opencraft.standalone.shell.v1"

/**
 * Hybrid-mode Android Valdi Native Shell (`MobileNativeShell`),
 * peer-aligned with iOS `ValdiNativeShellView.m`.
 * Mounts native Valdi Sidebar (docked tablet split-view >= 768dp or phone slide-over drawer),
 * native Settings/Welcome Stage, Floating Chrome, and ConversationSearch Modal over WebView.
 */
@Composable
fun ValdiNativeShellComposable(
    systemDark: Boolean,
    webCanGoBack: Boolean,
    hostCommandSeq: Int,
    hostCommandJson: String?,
    onStageInsetChanged: (Int) -> Unit,
    onCanGoBackChanged: (Boolean) -> Unit,
    onNotifyAppearance: (MobileAppearance) -> Unit,
    onOpenQrScanner: () -> Unit,
    onOpenSourceSettings: () -> Unit,
    onRedeemRelayLink: (String) -> Unit,
    onTestNotification: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val hostView = LocalView.current
    val density = LocalDensity.current
    val mainHandler = remember { Handler(Looper.getMainLooper()) }
    val prefs = remember(context) { context.getSharedPreferences(STANDALONE_SHELL_PREFS_NAME, Context.MODE_PRIVATE) }
    val preferredLocale = remember { Locale.getDefault().toLanguageTag() }

    var internalCmdSeq by remember { mutableIntStateOf(1) }
    var internalCmdJson by remember {
        val savedPersistedRaw = prefs.getString(STANDALONE_SHELL_STATE_KEY, null)
        val persistedObj = runCatching { if (savedPersistedRaw != null) JSONObject(savedPersistedRaw) else null }.getOrNull()
        val initPayload = JSONObject()
            .put("type", "bootstrap")
            .put("systemDark", systemDark)
            .put("systemLocale", preferredLocale)
            .put("qrAvailable", true)
            .put("notificationsSupported", true)
            .apply { if (persistedObj != null) put("persisted", persistedObj) }
            .toString()
        mutableStateOf(initPayload)
    }

    var tabletSidebarOpen by remember { mutableStateOf(true) }
    var phoneDrawerOpen by remember { mutableStateOf(false) }
    var nativeStageActive by remember { mutableStateOf(false) }
    var modalActive by remember { mutableStateOf(false) }
    var shellCanGoBack by remember { mutableStateOf(false) }

    fun pushShellCommand(cmdObj: JSONObject) {
        internalCmdSeq += 1
        internalCmdJson = cmdObj.toString()
    }

    LaunchedEffect(systemDark) {
        pushShellCommand(
            JSONObject()
                .put("type", "sync-host-state")
                .put("systemDark", systemDark),
        )
    }

    LaunchedEffect(hostCommandSeq, hostCommandJson) {
        if (hostCommandSeq <= 0 || hostCommandJson.isNullOrBlank()) return@LaunchedEffect
        val parsed = runCatching { JSONObject(hostCommandJson) }.getOrNull() ?: return@LaunchedEffect
        when (parsed.optString("type")) {
            "toggle-sidebar" -> {
                phoneDrawerOpen = !phoneDrawerOpen
                tabletSidebarOpen = !tabletSidebarOpen
            }
            "dismiss-drawer" -> {
                phoneDrawerOpen = false
            }
            else -> pushShellCommand(parsed)
        }
    }

    val safeTopDp = with(density) { WindowInsets.statusBars.getTop(density).toDp().value.toDouble() }
    val safeBottomDp = with(density) { WindowInsets.navigationBars.getBottom(density).toDp().value.toDouble() }
    val keyboardHeightDp = with(density) { WindowInsets.ime.getBottom(density).toDp().value.toDouble() }

    val hapticFn = remember(hostView) {
        valdiFunction { m ->
            val style = if (m.size >= 1) m.getOptionalString(0) ?: "selection" else "selection"
            performSystemHaptic(hostView, style)
            true
        }
    }

    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        val isTabletSplit = maxWidth >= 768.dp
        val dockedInsetDp = if (isTabletSplit && tabletSidebarOpen) 288 else 0

        LaunchedEffect(dockedInsetDp) {
            onStageInsetChanged(dockedInsetDp)
        }

        LaunchedEffect(shellCanGoBack) {
            onCanGoBackChanged(shellCanGoBack)
        }

        val sidebarVm = remember(internalCmdSeq, internalCmdJson, safeTopDp, safeBottomDp) {
            LinkedHashMap<String, Any?>().apply {
                put("commandSeq", internalCmdSeq)
                put("commandJson", internalCmdJson)
                put("safeAreaTop", safeTopDp)
                put("safeAreaBottom", safeBottomDp)
                put("safeAreaLeft", 0.0)
                put("onHaptic", hapticFn)
                put("onShellEvent", valdiFunction { m ->
                    val raw = if (m.size >= 1) m.getOptionalString(0) ?: "" else ""
                    val ev = runCatching { JSONObject(raw) }.getOrNull() ?: return@valdiFunction true
                    mainHandler.post {
                        when (ev.optString("type")) {
                            "shell-state" -> {
                                nativeStageActive = ev.optBoolean("nativeStageActive", false)
                                modalActive = ev.optBoolean("modalActive", false)
                                shellCanGoBack = ev.optBoolean("canGoBack", false)
                                val resolvedThemeStr = ev.optString("resolvedTheme", "light")
                                val tokensObj = ev.optJSONObject("themeTokens")
                                val canvasHex = tokensObj?.optString("canvas", "")?.takeIf { it.startsWith("#") }
                                    ?: if (resolvedThemeStr == "dark") "#1C1C1E" else "#FFFFFF"
                                val resolvedTheme = MobileAppearance.Theme.fromWire(resolvedThemeStr)
                                    ?: MobileAppearance.Theme.LIGHT
                                onNotifyAppearance(MobileAppearance(resolvedTheme, canvasHex))
                                ev.optJSONObject("persisted")?.let { persistedObj ->
                                    prefs.edit().putString(STANDALONE_SHELL_STATE_KEY, persistedObj.toString()).apply()
                                }
                            }
                            "toggle-sidebar" -> {
                                if (isTabletSplit) {
                                    tabletSidebarOpen = !tabletSidebarOpen
                                } else {
                                    phoneDrawerOpen = !phoneDrawerOpen
                                }
                            }
                            "dismiss-drawer" -> {
                                phoneDrawerOpen = false
                            }
                            "scan-qr" -> onOpenQrScanner()
                            "open-source-settings" -> onOpenSourceSettings()
                            "redeem-relay-link" -> {
                                val rawUrl = ev.optString("rawUrl", "")
                                if (rawUrl.isNotBlank()) onRedeemRelayLink(rawUrl)
                            }
                            "test-notification" -> onTestNotification()
                            "confirm-remove-host" -> {
                                val hostId = ev.optString("hostId", "")
                                if (hostId.isNotBlank()) {
                                    pushShellCommand(
                                        JSONObject()
                                            .put("type", "confirm-remove-host-result")
                                            .put("hostId", hostId),
                                    )
                                }
                            }
                        }
                    }
                    true
                })
            }
        }

        // 1. Native Stage Host (Welcome & all 9 Settings surfaces) when active
        if (nativeStageActive) {
            val stageVm = remember(safeTopDp, safeBottomDp, keyboardHeightDp, isTabletSplit) {
                mapOf(
                    "safeAreaTop" to safeTopDp,
                    "safeAreaBottom" to safeBottomDp,
                    "safeAreaLeft" to 0.0,
                    "safeAreaRight" to 0.0,
                    "keyboardHeight" to keyboardHeightDp,
                    "compactLayout" to !isTabletSplit,
                    "onHaptic" to hapticFn,
                )
            }
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(start = dockedInsetDp.dp),
            ) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { ctx ->
                        val runtime = OpenCraftValdiRuntime.ensureInitialized(ctx)
                        ValdiRootView(ctx).apply {
                            setRetainsLayoutSpecsOnInvalidateLayout(true)
                            runtime.inflateViewAsync(
                                this,
                                "MobileNativeStageHost@opencraft_design_valdi/src/MobileNativeShell",
                                stageVm,
                                null,
                                null,
                                null,
                                null,
                            )
                        }
                    },
                    update = { view ->
                        view.getValdiContext { valdiContext ->
                            valdiContext.viewModel = stageVm
                        }
                    },
                    onRelease = { view -> view.destroy() },
                )
            }
        }

        // 2. Phone drawer scrim when open on compact viewport
        if (!isTabletSplit && phoneDrawerOpen) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.36f))
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                    ) { phoneDrawerOpen = false },
            )
        }

        // 3. Always-mounted Sidebar Host (docked on >= 768dp when open; offscreen or slide-over on phone)
        val sidebarVisible = if (isTabletSplit) tabletSidebarOpen else phoneDrawerOpen
        Box(
            modifier = Modifier
                .width(288.dp)
                .fillMaxHeight()
                .offset(x = if (sidebarVisible) 0.dp else (-320).dp),
        ) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    val runtime = OpenCraftValdiRuntime.ensureInitialized(ctx)
                    ValdiRootView(ctx).apply {
                        setRetainsLayoutSpecsOnInvalidateLayout(true)
                        runtime.inflateViewAsync(
                            this,
                            "MobileNativeSidebarHost@opencraft_design_valdi/src/MobileNativeShell",
                            sidebarVm,
                            null,
                            null,
                            null,
                            null,
                        )
                    }
                },
                update = { view ->
                    view.getValdiContext { valdiContext ->
                        valdiContext.viewModel = sidebarVm
                    }
                },
                onRelease = { view -> view.destroy() },
            )
        }

        // 4. Floating Chrome Host (when native stage is active or sidebar toggle needed)
        if (nativeStageActive) {
            val chromeVm = remember(sidebarVisible, shellCanGoBack, webCanGoBack, safeTopDp) {
                mapOf(
                    "sidebarOpen" to sidebarVisible,
                    "showBackButton" to (shellCanGoBack || webCanGoBack),
                    "safeAreaTop" to safeTopDp,
                    "safeAreaLeft" to 0.0,
                    "onHaptic" to hapticFn,
                    "onToggleSidebar" to valdiFunction { _ ->
                        mainHandler.post {
                            if (isTabletSplit) tabletSidebarOpen = !tabletSidebarOpen
                            else phoneDrawerOpen = !phoneDrawerOpen
                        }
                        true
                    },
                )
            }
            Box(
                modifier = Modifier
                    .padding(start = dockedInsetDp.dp)
                    .size(width = 120.dp, height = (safeTopDp + 54.0).dp),
            ) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { ctx ->
                        val runtime = OpenCraftValdiRuntime.ensureInitialized(ctx)
                        ValdiRootView(ctx).apply {
                            setRetainsLayoutSpecsOnInvalidateLayout(true)
                            runtime.inflateViewAsync(
                                this,
                                "MobileNativeChromeHost@opencraft_design_valdi/src/MobileNativeShell",
                                chromeVm,
                                null,
                                null,
                                null,
                                null,
                            )
                        }
                    },
                    update = { view ->
                        view.getValdiContext { valdiContext ->
                            valdiContext.viewModel = chromeVm
                        }
                    },
                    onRelease = { view -> view.destroy() },
                )
            }
        }

        // 5. Native Modal Host (Conversation Search overlay)
        if (modalActive) {
            val modalVm = remember(safeTopDp, safeBottomDp, keyboardHeightDp) {
                mapOf(
                    "safeAreaTop" to safeTopDp,
                    "safeAreaBottom" to safeBottomDp,
                    "keyboardHeight" to keyboardHeightDp,
                    "onHaptic" to hapticFn,
                )
            }
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    val runtime = OpenCraftValdiRuntime.ensureInitialized(ctx)
                    ValdiRootView(ctx).apply {
                        setRetainsLayoutSpecsOnInvalidateLayout(true)
                        runtime.inflateViewAsync(
                            this,
                            "MobileNativeModalHost@opencraft_design_valdi/src/MobileNativeShell",
                            modalVm,
                            null,
                            null,
                            null,
                            null,
                        )
                    }
                },
                update = { view ->
                    view.getValdiContext { valdiContext ->
                        valdiContext.viewModel = modalVm
                    }
                },
                onRelease = { view -> view.destroy() },
            )
        }
    }
}

/**
 * Pure-Native Android Valdi Workbench (`MobileNativeWorkbenchApp`),
 * peer-aligned with iOS `ValdiNativeWorkbenchViewController.m`.
 */
@Composable
fun ValdiNativeWorkbenchComposable(
    systemDark: Boolean,
    initialRouteHint: String?,
    pairingServerUrl: String?,
    pairingSequence: Int,
    onOpenSourceSettings: () -> Unit,
    onOpenQrScanner: () -> Unit,
    onOpenExternalUrl: (String) -> Unit,
    onNotifyAppearance: (MobileAppearance) -> Unit,
    onSwitchToWebWorkbench: (composerEngine: String, timelineEngine: String, activeServerUrl: String) -> Unit,
    onTestNotification: (title: String, body: String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val hostView = LocalView.current
    val density = LocalDensity.current
    val coroutineScope = rememberCoroutineScope()
    val mainHandler = remember { Handler(Looper.getMainLooper()) }
    val prefs = remember(context) { context.getSharedPreferences(NATIVE_WORKBENCH_PREFS_NAME, Context.MODE_PRIVATE) }

    var persistedJson by remember { mutableStateOf(prefs.getString(NATIVE_WORKBENCH_STATE_KEY, "") ?: "") }
    var nextSeq by remember { mutableIntStateOf(1) }
    val pendingEvents = remember { mutableStateListOf<Map<String, Any?>>() }
    var pickerSession by remember { mutableStateOf<Pair<String, Map<String, Any?>>?>(null) }

    fun enqueueEvent(base: Map<String, Any?>) {
        val seq = nextSeq
        nextSeq += 1
        val item = LinkedHashMap<String, Any?>(base)
        item["seq"] = seq
        pendingEvents.add(item)
    }

    val wsHub = remember(coroutineScope) {
        AndroidRfc6455WebSocketHub(
            scope = coroutineScope,
            mainHandler = mainHandler,
            onEvent = { ev -> enqueueEvent(ev) },
        )
    }

    DisposableEffect(wsHub) {
        onDispose {
            wsHub.closeAll()
        }
    }

    LaunchedEffect(pairingSequence, pairingServerUrl) {
        if (!pairingServerUrl.isNullOrBlank()) {
            enqueueEvent(mapOf("type" to "pair-server", "url" to pairingServerUrl))
        }
    }

    val safeTopDp = with(density) { WindowInsets.statusBars.getTop(density).toDp().value.toDouble() }
    val safeBottomDp = with(density) { WindowInsets.navigationBars.getBottom(density).toDp().value.toDouble() }
    val keyboardHeightDp = with(density) { WindowInsets.ime.getBottom(density).toDp().value.toDouble() }
    val preferredLocale = remember { Locale.getDefault().toLanguageTag() }

    val eventsJson = remember(pendingEvents.size, nextSeq) {
        if (pendingEvents.isEmpty()) {
            ""
        } else {
            val arr = JSONArray()
            for (ev in pendingEvents) {
                val obj = JSONObject()
                for ((k, v) in ev) {
                    obj.put(k, v ?: JSONObject.NULL)
                }
                arr.put(obj)
            }
            arr.toString()
        }
    }

    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        val viewportWidthDp = maxWidth.value.toDouble()
        val viewportHeightDp = maxHeight.value.toDouble()

        val workbenchVm = remember(
            systemDark,
            preferredLocale,
            viewportWidthDp,
            viewportHeightDp,
            safeTopDp,
            safeBottomDp,
            keyboardHeightDp,
            persistedJson,
            initialRouteHint,
            eventsJson,
        ) {
            LinkedHashMap<String, Any?>().apply {
                put("systemDark", systemDark)
                put("deviceTouchCapable", true)
                put("systemLocale", preferredLocale)
                put("viewportWidth", viewportWidthDp)
                put("viewportHeight", viewportHeightDp)
                put("safeAreaTop", safeTopDp)
                put("safeAreaRight", 0.0)
                put("safeAreaBottom", safeBottomDp)
                put("safeAreaLeft", 0.0)
                put("safeHeaderLeft", 0.0)
                put("safeHeaderRight", 0.0)
                put("safeHeaderTop", safeTopDp)
                put("keyboardHeight", keyboardHeightDp)
                put("initialPersistedJson", persistedJson)
                put("initialRouteHint", initialRouteHint ?: "")
                put("pendingEventsJson", eventsJson)
                put("shortcutSeq", 0)
                put("shortcutCommand", "")

                put("onHaptic", valdiFunction { m ->
                    val style = if (m.size >= 1) m.getOptionalString(0) ?: "selection" else "selection"
                    performSystemHaptic(hostView, style)
                    true
                })
                put("onAckEvents", valdiFunction { m ->
                    val ackSeq = if (m.size >= 1) m.getDouble(0).toInt() else 0
                    mainHandler.post {
                        pendingEvents.removeAll { (it["seq"] as? Int ?: 0) <= ackSeq }
                    }
                    true
                })
                put("onSavePersistedState", valdiFunction { m ->
                    val json = if (m.size >= 1) m.getOptionalString(0) ?: "" else ""
                    mainHandler.post {
                        persistedJson = json
                        prefs.edit().putString(NATIVE_WORKBENCH_STATE_KEY, json).apply()
                    }
                    true
                })
                put("onWsConnect", valdiFunction { m ->
                    val connId = if (m.size >= 1) m.getOptionalString(0) ?: "" else ""
                    val urlStr = if (m.size >= 2) m.getOptionalString(1) ?: "" else ""
                    mainHandler.post { wsHub.connect(connId, urlStr) }
                    true
                })
                put("onWsSend", valdiFunction { m ->
                    val connId = if (m.size >= 1) m.getOptionalString(0) ?: "" else ""
                    val payload = if (m.size >= 2) m.getOptionalString(1) ?: "" else ""
                    mainHandler.post { wsHub.send(connId, payload) }
                    true
                })
                put("onWsClose", valdiFunction { m ->
                    val connId = if (m.size >= 1) m.getOptionalString(0) ?: "" else ""
                    mainHandler.post { wsHub.close(connId) }
                    true
                })
                put("onPresentModelPicker", valdiFunction { m ->
                    val sid = if (m.size >= 1) m.getOptionalString(0) ?: "picker" else "picker"
                    val propsJson = if (m.size >= 2) m.getOptionalString(1) ?: "{}" else "{}"
                    mainHandler.post {
                        val parsed = runCatching { JSONObject(propsJson).toUntypedMap() }.getOrNull()
                        if (parsed != null) pickerSession = sid to parsed
                    }
                    true
                })
                put("onUpdateModelPicker", valdiFunction { m ->
                    val propsJson = if (m.size >= 2) m.getOptionalString(1) ?: "{}" else "{}"
                    mainHandler.post {
                        val current = pickerSession
                        val parsed = runCatching { JSONObject(propsJson).toUntypedMap() }.getOrNull()
                        if (current != null && parsed != null) pickerSession = current.first to parsed
                    }
                    true
                })
                put("onDismissModelPicker", valdiFunction { _ ->
                    mainHandler.post { pickerSession = null }
                    true
                })
                put("onOpenSourceSettings", valdiFunction { _ ->
                    mainHandler.post { onOpenSourceSettings() }
                    true
                })
                put("onOpenQrScanner", valdiFunction { _ ->
                    mainHandler.post { onOpenQrScanner() }
                    true
                })
                put("onOpenExternalUrl", valdiFunction { m ->
                    val rawUrl = if (m.size >= 1) m.getOptionalString(0) ?: "" else ""
                    mainHandler.post {
                        MobileContainerProtocol.externalUrl(rawUrl)?.let(onOpenExternalUrl)
                    }
                    true
                })
                put("onCopyText", valdiFunction { m ->
                    val text = if (m.size >= 1) m.getOptionalString(0) ?: "" else ""
                    mainHandler.post { copyPlainTextToSystemClipboard(context, text) }
                    true
                })
                put("onNotifyAppearance", valdiFunction { m ->
                    val resolvedTheme = if (m.size >= 1) m.getOptionalString(0) ?: "light" else "light"
                    val edgeHex = if (m.size >= 2) m.getOptionalString(1) ?: "#ffffff" else "#ffffff"
                    mainHandler.post {
                        val theme = MobileAppearance.Theme.fromWire(resolvedTheme) ?: MobileAppearance.Theme.LIGHT
                        onNotifyAppearance(MobileAppearance(theme, edgeHex))
                    }
                    true
                })
                put("onSwitchToWebWorkbench", valdiFunction { m ->
                    val composerEngine = if (m.size >= 1) m.getOptionalString(0) ?: "web" else "web"
                    val timelineEngine = if (m.size >= 2) m.getOptionalString(1) ?: "web" else "web"
                    val activeServerUrl = if (m.size >= 3) m.getOptionalString(2) ?: "" else ""
                    mainHandler.post {
                        onSwitchToWebWorkbench(composerEngine, timelineEngine, activeServerUrl)
                    }
                    true
                })
                put("onTestNotification", valdiFunction { m ->
                    val title = if (m.size >= 1) m.getOptionalString(0) ?: "OpenCraft" else "OpenCraft"
                    val body = if (m.size >= 2) m.getOptionalString(1) ?: "" else ""
                    mainHandler.post { onTestNotification(title, body) }
                    true
                })
            }
        }

        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                val runtime = OpenCraftValdiRuntime.ensureInitialized(ctx)
                ValdiRootView(ctx).apply {
                    setRetainsLayoutSpecsOnInvalidateLayout(true)
                    runtime.inflateViewAsync(
                        this,
                        "MobileNativeWorkbenchApp@opencraft_design_valdi/src/MobileNativeWorkbenchApp",
                        workbenchVm,
                        null,
                        null,
                        null,
                        null,
                    )
                }
            },
            update = { view ->
                view.getValdiContext { valdiContext ->
                    valdiContext.viewModel = workbenchVm
                }
            },
            onRelease = { view ->
                view.destroy()
            },
        )

        pickerSession?.let { (sid, rawProps) ->
            ValdiModelPickerBottomSheet(
                sessionId = sid,
                rawProps = rawProps,
                onAction = { action, value ->
                    enqueueEvent(
                        mapOf(
                            "type" to "picker-action",
                            "sessionId" to sid,
                            "action" to action,
                            "value" to value,
                        ),
                    )
                },
                onDismissed = {
                    pickerSession = null
                    enqueueEvent(mapOf("type" to "picker-dismissed", "sessionId" to sid))
                },
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ValdiModelPickerBottomSheet(
    sessionId: String,
    rawProps: Map<String, Any?>,
    onAction: (action: String, value: String?) -> Unit,
    onDismissed: () -> Unit,
) {
    val hostView = LocalView.current
    val density = LocalDensity.current
    val safeBottomDp = max(16.0, with(density) { WindowInsets.navigationBars.getBottom(density).toDp().value.toDouble() })
    val keyboardHeightDp = with(density) { WindowInsets.ime.getBottom(density).toDp().value.toDouble() }
    val currentOnAction = rememberUpdatedState(onAction)
    val mainHandler = remember { Handler(Looper.getMainLooper()) }

    val dark = rawProps["dark"] == true
    val touch = rawProps["touch"] as? Boolean ?: true
    val layer = rawProps["layer"] as? String ?: "models"
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = layer != "effort")

    LaunchedEffect(sessionId, layer) {
        if (layer != "effort" && sheetState.hasPartiallyExpandedState) {
            runCatching { sheetState.expand() }
        }
    }

    val hapticFn = remember(hostView) {
        valdiFunction { marshaller ->
            val style = if (marshaller.size >= 1) marshaller.getOptionalString(0) ?: "selection" else "selection"
            performSystemHaptic(hostView, style)
            true
        }
    }

    fun emit(action: String, value: String?) {
        mainHandler.post { currentOnAction.value(action, value) }
    }

    val pickerProps = LinkedHashMap<String, Any?>(rawProps).apply {
        put("onHaptic", hapticFn)
        put("onSwitchToModels", valdiFunction { _ -> emit("switch-to-models", null); true })
        put("onSelectEffort", valdiFunction { m ->
            emit("select-effort", if (m.size >= 1) m.getOptionalString(0) ?: "" else "")
            true
        })
        put("onToggleFastMode", valdiFunction { _ -> emit("toggle-fast-mode", null); true })
        put("onResetEffort", valdiFunction { _ -> emit("reset-effort", null); true })
        put("onSelectMachine", valdiFunction { m ->
            emit("select-machine", if (m.size >= 1) m.getOptionalString(0) ?: "" else "")
            true
        })
        put("onSelectAgent", valdiFunction { m ->
            emit("select-agent", if (m.size >= 1) m.getOptionalString(0) ?: "" else "")
            true
        })
        put("onQueryChange", valdiFunction { m ->
            emit("query-change", if (m.size >= 1) m.getOptionalString(0) ?: "" else "")
            true
        })
        put("onSelectFamily", valdiFunction { m ->
            emit("select-family", if (m.size >= 1) m.getOptionalString(0) ?: "" else "")
            true
        })
        if (rawProps["retryLabel"] != null) {
            put("onRetry", valdiFunction { _ -> emit("retry", null); true })
        }
        if (rawProps["configureLabel"] != null) {
            put("onConfigure", valdiFunction { _ -> emit("configure", null); true })
        }
    }

    val shellVm = mapOf(
        "page" to "model-picker",
        "dark" to dark,
        "touch" to touch,
        "safeAreaTop" to 6.0,
        "safeAreaBottom" to safeBottomDp,
        "keyboardHeight" to keyboardHeightDp,
        "modelPickerProps" to pickerProps,
        "onHaptic" to hapticFn,
    )

    val containerBg = if (dark) Color(0xFF212126) else Color.White
    val sheetMinHeight = if (layer == "effort") 340.dp else 560.dp

    ModalBottomSheet(
        onDismissRequest = onDismissed,
        sheetState = sheetState,
        containerColor = containerBg,
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = sheetMinHeight, max = 760.dp),
        ) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    val runtime = OpenCraftValdiRuntime.ensureInitialized(ctx)
                    ValdiRootView(ctx).apply {
                        setRetainsLayoutSpecsOnInvalidateLayout(true)
                        runtime.inflateViewAsync(
                            this,
                            "MobileNativePageShell@opencraft_design_valdi/src/MobileNativePageShell",
                            shellVm,
                            null,
                            null,
                            null,
                            null,
                        )
                    }
                },
                update = { view ->
                    view.getValdiContext { valdiContext ->
                        valdiContext.viewModel = shellVm
                    }
                },
                onRelease = { view ->
                    view.destroy()
                },
            )
        }
    }
}

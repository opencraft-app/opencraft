package app.opencraft.host

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.statusBars
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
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
        "light" -> HapticFeedbackConstants.KEYBOARD_TAP
        else -> HapticFeedbackConstants.CLOCK_TICK
    }
    target.post {
        target.performHapticFeedback(constant)
    }
}

/**
 * Mirrors iOS `ValdiOverlayView` hit-testing: passes touches straight through to the underlying
 * WebView when idle, intercepts only the floating source pill when `floatingControlVisible`, and
 * captures full modal interactions when `interactiveModal` is active.
 */
class PassThroughValdiRootView(context: Context) : ValdiRootView(context) {
    var interactiveModal: Boolean = false
    var floatingControlVisible: Boolean = false
    var safeRightPx: Float = 0f

    override fun dispatchTouchEvent(event: MotionEvent?): Boolean {
        if (event == null) {
            return false
        }
        if (!interactiveModal && !floatingControlVisible) {
            return false
        }
        if (!interactiveModal && floatingControlVisible) {
            val density = resources.displayMetrics.density
            val pillSizePx = 56f * density
            val marginPx = 10f * density
            val left = max(0f, width - safeRightPx - marginPx - pillSizePx)
            val top = (height - pillSizePx) * 0.5f
            val right = left + pillSizePx + marginPx
            val bottom = top + pillSizePx
            if (event.x < left || event.x > right || event.y < top || event.y > bottom) {
                return false
            }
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
    callbacks: ValdiOverlayCallbacks,
    modifier: Modifier = Modifier,
) {
    val hostView = LocalView.current
    val density = LocalDensity.current
    val safeTopDp = with(density) { WindowInsets.statusBars.getTop(density).toDp().value.toDouble() }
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
    val needsDisplay = interactiveModal || floatingControlVisible

    AndroidView(
        modifier = modifier.fillMaxSize(),
        factory = { ctx ->
            val runtime = OpenCraftValdiRuntime.ensureInitialized(ctx)
            PassThroughValdiRootView(ctx).apply {
                setRetainsLayoutSpecsOnInvalidateLayout(true)
                this.interactiveModal = interactiveModal
                this.floatingControlVisible = floatingControlVisible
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

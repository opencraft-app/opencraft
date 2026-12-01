package app.opencraft.host

import android.Manifest
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

@Composable
private fun QrViewfinderFrame(modifier: Modifier = Modifier) {
    Canvas(modifier = modifier) {
        val arm = 28.dp.toPx()
        val inset = 2.dp.toPx()
        val path = Path().apply {
            // Top-left
            moveTo(inset, inset + arm)
            lineTo(inset, inset)
            lineTo(inset + arm, inset)
            // Top-right
            moveTo(size.width - inset - arm, inset)
            lineTo(size.width - inset, inset)
            lineTo(size.width - inset, inset + arm)
            // Bottom-left
            moveTo(inset, size.height - inset - arm)
            lineTo(inset, size.height - inset)
            lineTo(inset + arm, size.height - inset)
            // Bottom-right
            moveTo(size.width - inset - arm, size.height - inset)
            lineTo(size.width - inset, size.height - inset)
            lineTo(size.width - inset, size.height - inset - arm)
        }
        drawPath(
            path = path,
            color = Color.White.copy(alpha = 0.92f),
            style = Stroke(width = 3.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
        )
    }
}

@androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class)
@Composable
private fun QrCameraPreview(
    retryToken: Int,
    onScanned: (String) -> Unit,
    onAvailabilityChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val currentOnScanned = rememberUpdatedState(onScanned)
    val currentOnAvail = rememberUpdatedState(onAvailabilityChange)
    val scanLock = remember { AtomicBoolean(false) }
    val analysisExecutor = remember { Executors.newSingleThreadExecutor() }
    val scanner = remember {
        BarcodeScanning.getClient(
            BarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                .build(),
        )
    }

    LaunchedEffect(retryToken) {
        scanLock.set(false)
    }

    DisposableEffect(Unit) {
        onDispose {
            scanner.close()
            analysisExecutor.shutdown()
        }
    }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            val previewView = PreviewView(ctx).apply {
                implementationMode = PreviewView.ImplementationMode.COMPATIBLE
                scaleType = PreviewView.ScaleType.FILL_CENTER
            }
            val providerFuture = ProcessCameraProvider.getInstance(ctx)
            providerFuture.addListener(
                {
                    try {
                        val cameraProvider = providerFuture.get()
                        val preview = Preview.Builder().build().also {
                            it.surfaceProvider = previewView.surfaceProvider
                        }
                        val analysis = ImageAnalysis.Builder()
                            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                            .build()
                        analysis.setAnalyzer(analysisExecutor) { imageProxy ->
                            val mediaImage = imageProxy.image
                            if (mediaImage == null || scanLock.get()) {
                                imageProxy.close()
                                return@setAnalyzer
                            }
                            val inputImage = InputImage.fromMediaImage(mediaImage, imageProxy.imageInfo.rotationDegrees)
                            scanner.process(inputImage)
                                .addOnSuccessListener { barcodes ->
                                    val candidate = barcodes.firstOrNull { !it.rawValue.isNullOrBlank() }?.rawValue
                                    if (candidate != null && scanLock.compareAndSet(false, true)) {
                                        previewView.post { currentOnScanned.value(candidate) }
                                    }
                                }
                                .addOnCompleteListener {
                                    imageProxy.close()
                                }
                        }
                        cameraProvider.unbindAll()
                        cameraProvider.bindToLifecycle(
                            lifecycleOwner,
                            CameraSelector.DEFAULT_BACK_CAMERA,
                            preview,
                            analysis,
                        )
                        currentOnAvail.value(true)
                    } catch (_: Exception) {
                        currentOnAvail.value(false)
                    }
                },
                ContextCompat.getMainExecutor(ctx),
            )
            previewView
        },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun QrScannerSheet(
    strings: MobileStrings,
    forSelfHostedSource: Boolean,
    isDark: Boolean,
    onClose: () -> Unit,
    onMatchedLink: (MobileInboundLink) -> Unit,
) {
    val context = LocalContext.current
    val hostView = LocalView.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var hasCameraPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED,
        )
    }
    var cameraAvailable by remember { mutableStateOf(true) }
    var showInvalidError by remember { mutableStateOf(false) }
    var retryToken by remember { mutableIntStateOf(0) }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        hasCameraPermission = granted
        if (!granted) cameraAvailable = false
    }

    LaunchedEffect(Unit) {
        if (!hasCameraPermission) {
            permissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    fun handleCandidate(raw: String) {
        val trimmed = raw.trim()
        if (forSelfHostedSource) {
            val parsed = MobileContainerProtocol.parseInboundLink(trimmed)
            if (parsed is MobileInboundLink.PrefillSelfHostedSource) {
                performSystemHaptic(hostView, "light")
                onMatchedLink(parsed)
                return
            }
            val direct = runCatching { MobileContentSource.selfHosted(trimmed) }.getOrNull()
            if (direct is MobileContentSource.SelfHosted) {
                performSystemHaptic(hostView, "light")
                onMatchedLink(MobileInboundLink.PrefillSelfHostedSource(direct.url))
                return
            }
        } else {
            val parsed = MobileContainerProtocol.parseInboundLink(trimmed)
            if (parsed != null) {
                performSystemHaptic(hostView, "light")
                onMatchedLink(parsed)
                return
            }
        }
        performSystemHaptic(hostView, "warning")
        showInvalidError = true
        retryToken += 1
    }

    val containerBg = if (isDark) Color(0xFF1E1E22) else Color.White
    val primaryText = if (isDark) Color.White else Color(0xFF141416)
    val secondaryText = if (isDark) Color.White.copy(alpha = 0.68f) else Color(0xFF5A5A64)

    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = sheetState,
        containerColor = containerBg,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 24.dp, vertical = 12.dp)
                .padding(bottom = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Text(
                text = strings.scanQR,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = primaryText,
            )

            Box(
                modifier = Modifier
                    .widthIn(max = 420.dp)
                    .fillMaxWidth()
                    .height(280.dp)
                    .clip(RoundedCornerShape(20.dp))
                    .background(Color(0xFF0E0E10)),
                contentAlignment = Alignment.Center,
            ) {
                if (hasCameraPermission && cameraAvailable) {
                    QrCameraPreview(
                        retryToken = retryToken,
                        onScanned = ::handleCandidate,
                        onAvailabilityChange = { available -> cameraAvailable = available },
                        modifier = Modifier.fillMaxSize(),
                    )
                    QrViewfinderFrame(modifier = Modifier.size(204.dp))
                } else {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.padding(horizontal = 24.dp),
                    ) {
                        QrViewfinderFrame(modifier = Modifier.size(92.dp))
                        Text(
                            text = strings.cameraUnavailable,
                            style = MaterialTheme.typography.bodyMedium,
                            color = Color.White.copy(alpha = 0.86f),
                            textAlign = TextAlign.Center,
                        )
                    }
                }
            }

            Text(
                text = strings.scanInstructions,
                style = MaterialTheme.typography.bodyMedium,
                color = secondaryText,
                textAlign = TextAlign.Center,
                modifier = Modifier.widthIn(max = 420.dp),
            )

            if (showInvalidError) {
                Text(
                    text = strings.invalidQR,
                    style = MaterialTheme.typography.bodySmall,
                    color = Color(0xFFE5484D),
                    textAlign = TextAlign.Center,
                )
            }

            Column(
                modifier = Modifier
                    .widthIn(max = 420.dp)
                    .fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Button(
                    onClick = {
                        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                        val pasted = clipboard?.primaryClip?.takeIf { it.itemCount > 0 }
                            ?.getItemAt(0)
                            ?.coerceToText(context)
                            ?.toString()
                        if (!pasted.isNullOrBlank()) {
                            handleCandidate(pasted)
                        } else {
                            showInvalidError = true
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(text = strings.pasteLink, fontWeight = FontWeight.SemiBold)
                }

                OutlinedButton(
                    onClick = onClose,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(text = strings.cancel, color = primaryText)
                }
            }

            Spacer(modifier = Modifier.height(4.dp))
        }
    }
}

package app.opencraft.host

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/**
 * Verifies downloaded APK updates in 256 KiB streaming chunks against expected size
 * and SHA-256 digest before handing off to Android's system PackageInstaller via FileProvider.
 */
class AndroidApkUpdater(
    context: Context,
    private val scope: CoroutineScope,
    private val onEvent: (MobileContainerEvent) -> Unit,
    private val onRequireInstallPermission: (Intent) -> Unit,
) {
    private val appContext = context.applicationContext
    private val updatesDir = File(appContext.cacheDir, "apk-updates")
    private val activeJobs = ConcurrentHashMap<String, Job>()

    data class PendingInstall(
        val requestId: String,
        val apkFile: File,
    )

    @Volatile
    private var pendingPermissionInstall: PendingInstall? = null

    fun download(
        requestId: String,
        url: String,
        expectedSha256: String,
        expectedSize: Long,
        fileName: String,
    ) {
        activeJobs.remove(requestId)?.cancel()
        val sanitizedName = sanitizeApkFileName(fileName)
        if (sanitizedName == null) {
            onEvent(
                MobileContainerEvent.ApkUpdateResult(
                    requestId = requestId,
                    phase = "error",
                    errorCode = "download-failed",
                    errorMessage = "Invalid APK file name",
                ),
            )
            return
        }

        val job = scope.launch(Dispatchers.IO) {
            val targetFile = File(updatesDir, sanitizedName)
            val partFile = File(updatesDir, "$sanitizedName.$requestId.part")
            try {
                updatesDir.mkdirs()
                if (targetFile.isFile && targetFile.length() == expectedSize && sha256OfFile(targetFile) == expectedSha256) {
                    withContext(Dispatchers.Main) {
                        onEvent(MobileContainerEvent.ApkUpdateProgress(requestId, expectedSize, expectedSize))
                        onEvent(MobileContainerEvent.ApkUpdateResult(requestId = requestId, phase = "downloaded"))
                    }
                    return@launch
                }

                partFile.delete()
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 20_000
                    readTimeout = 30_000
                    instanceFollowRedirects = true
                    requestMethod = "GET"
                }

                try {
                    val code = conn.responseCode
                    if (code !in 200..299) {
                        throw IllegalStateException("HTTP $code")
                    }
                    val digest = MessageDigest.getInstance("SHA-256")
                    val buffer = ByteArray(256 * 1024)
                    var downloaded = 0L
                    var lastProgressTime = 0L

                    conn.inputStream.use { input ->
                        FileOutputStream(partFile).use { output ->
                            while (true) {
                                ensureActive()
                                val read = input.read(buffer)
                                if (read < 0) break
                                if (read == 0) continue
                                downloaded += read
                                if (downloaded > expectedSize) {
                                    throw SecurityException("APK exceeded declared byte length")
                                }
                                digest.update(buffer, 0, read)
                                output.write(buffer, 0, read)

                                val now = System.currentTimeMillis()
                                if (now - lastProgressTime >= 150L || downloaded == expectedSize) {
                                    lastProgressTime = now
                                    val snap = downloaded
                                    withContext(Dispatchers.Main) {
                                        onEvent(MobileContainerEvent.ApkUpdateProgress(requestId, snap, expectedSize))
                                    }
                                }
                            }
                            output.fd.sync()
                        }
                    }

                    val actualHex = digest.digest().joinToString("") { "%02x".format(it) }
                    if (downloaded != expectedSize || !actualHex.equals(expectedSha256, ignoreCase = true)) {
                        partFile.delete()
                        withContext(Dispatchers.Main) {
                            onEvent(
                                MobileContainerEvent.ApkUpdateResult(
                                    requestId = requestId,
                                    phase = "error",
                                    errorCode = "checksum-mismatch",
                                    errorMessage = "Downloaded APK failed size or SHA-256 verification",
                                ),
                            )
                        }
                        return@launch
                    }

                    targetFile.delete()
                    if (!partFile.renameTo(targetFile)) {
                        partFile.copyTo(targetFile, overwrite = true)
                        partFile.delete()
                    }

                    withContext(Dispatchers.Main) {
                        onEvent(MobileContainerEvent.ApkUpdateResult(requestId = requestId, phase = "downloaded"))
                    }
                } finally {
                    conn.disconnect()
                }
            } catch (_: CancellationException) {
                partFile.delete()
                withContext(Dispatchers.Main) {
                    onEvent(MobileContainerEvent.ApkUpdateResult(requestId = requestId, phase = "cancelled"))
                }
            } catch (e: Exception) {
                partFile.delete()
                withContext(Dispatchers.Main) {
                    onEvent(
                        MobileContainerEvent.ApkUpdateResult(
                            requestId = requestId,
                            phase = "error",
                            errorCode = "download-failed",
                            errorMessage = e.message?.take(300) ?: "APK download failed",
                        ),
                    )
                }
            } finally {
                activeJobs.remove(requestId)
            }
        }
        activeJobs[requestId] = job
    }

    fun cancel(requestId: String) {
        val job = activeJobs.remove(requestId)
        if (job != null) {
            job.cancel()
        } else {
            onEvent(MobileContainerEvent.ApkUpdateResult(requestId = requestId, phase = "cancelled"))
        }
    }

    fun install(requestId: String, fileName: String, expectedSha256: String, expectedSize: Long) {
        if (!BuildConfig.DIRECT_RELEASE_APK) {
            onEvent(
                MobileContainerEvent.ApkUpdateResult(
                    requestId = requestId,
                    phase = "error",
                    errorCode = "install-failed",
                    errorMessage = "In-app APK installation is enabled only on direct-release builds",
                ),
            )
            return
        }
        val sanitizedName = sanitizeApkFileName(fileName)
        if (sanitizedName == null) {
            onEvent(
                MobileContainerEvent.ApkUpdateResult(
                    requestId = requestId,
                    phase = "error",
                    errorCode = "install-failed",
                    errorMessage = "Invalid APK file name",
                ),
            )
            return
        }

        scope.launch(Dispatchers.IO) {
            val targetFile = File(updatesDir, sanitizedName)
            val valid = targetFile.isFile &&
                targetFile.length() == expectedSize &&
                sha256OfFile(targetFile).equals(expectedSha256, ignoreCase = true)
            if (!valid) {
                targetFile.delete()
                withContext(Dispatchers.Main) {
                    onEvent(
                        MobileContainerEvent.ApkUpdateResult(
                            requestId = requestId,
                            phase = "error",
                            errorCode = "checksum-mismatch",
                            errorMessage = "Cached APK failed SHA-256 re-verification before install",
                        ),
                    )
                }
                return@launch
            }

            withContext(Dispatchers.Main) {
                launchPackageInstallerOrSettings(requestId, targetFile)
            }
        }
    }

    fun resumePendingInstallIfPermitted() {
        val pending = pendingPermissionInstall ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !appContext.packageManager.canRequestPackageInstalls()) {
            return
        }
        pendingPermissionInstall = null
        launchPackageInstaller(pending.requestId, pending.apkFile)
    }

    private fun launchPackageInstallerOrSettings(requestId: String, apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !appContext.packageManager.canRequestPackageInstalls()) {
            pendingPermissionInstall = PendingInstall(requestId, apkFile)
            val settingsIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${appContext.packageName}"),
            )
            onRequireInstallPermission(settingsIntent)
            return
        }
        launchPackageInstaller(requestId, apkFile)
    }

    private fun launchPackageInstaller(requestId: String, apkFile: File) {
        try {
            val authority = "${appContext.packageName}.apkupdate.fileprovider"
            val contentUri = FileProvider.getUriForFile(appContext, authority, apkFile)
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            appContext.startActivity(installIntent)
            onEvent(MobileContainerEvent.ApkUpdateResult(requestId = requestId, phase = "installing"))
        } catch (e: Exception) {
            onEvent(
                MobileContainerEvent.ApkUpdateResult(
                    requestId = requestId,
                    phase = "error",
                    errorCode = "install-failed",
                    errorMessage = e.message?.take(300) ?: "Failed to start Android package installer",
                ),
            )
        }
    }

    fun cancelAll() {
        for ((_, job) in activeJobs) {
            job.cancel()
        }
        activeJobs.clear()
    }

    companion object {
        private val apkNamePattern = Regex("^[A-Za-z0-9._-]{1,120}\\.apk$", RegexOption.IGNORE_CASE)

        private fun sanitizeApkFileName(raw: String): String? {
            if (raw.contains('/') || raw.contains('\\') || raw.contains("..")) return null
            return if (apkNamePattern.matches(raw)) raw else null
        }

        private fun sha256OfFile(file: File): String {
            val digest = MessageDigest.getInstance("SHA-256")
            val buf = ByteArray(256 * 1024)
            file.inputStream().use { input ->
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    if (n > 0) digest.update(buf, 0, n)
                }
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }
    }
}

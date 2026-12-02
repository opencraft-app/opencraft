package app.opencraft.host

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

data class MobileNotificationClickPayload(
    val notificationId: String,
    val hostId: String,
    val threadId: String,
    val turnId: String,
    val status: String,
)

class MobileNotificationHelper(context: Context) {
    private val appContext = context.applicationContext
    private val manager = NotificationManagerCompat.from(appContext)

    init {
        ensureChannel()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val sysManager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "OpenCraft Conversations",
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply {
                description = "Turn completion notifications from connected OpenCraft hosts"
            }
            sysManager.createNotificationChannel(channel)
        }
    }

    fun currentPermissionState(hasPromptedOnce: Boolean): String {
        if (!manager.areNotificationsEnabled()) {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasPromptedOnce) {
                "default"
            } else {
                "denied"
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            return if (granted) "granted" else if (hasPromptedOnce) "denied" else "default"
        }
        return "granted"
    }

    fun postTurnNotification(
        notificationId: String,
        title: String,
        body: String,
        hostId: String,
        threadId: String,
        turnId: String,
        status: String,
    ) {
        if (currentPermissionState(hasPromptedOnce = true) != "granted") return

        val intent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_KIND, KIND_TURN)
            putExtra(EXTRA_NOTIFICATION_ID, notificationId)
            putExtra(EXTRA_HOST_ID, hostId)
            putExtra(EXTRA_THREAD_ID, threadId)
            putExtra(EXTRA_TURN_ID, turnId)
            putExtra(EXTRA_STATUS, status)
        }

        val requestCode = notificationId.hashCode()
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(appContext, requestCode, intent, pendingFlags)

        val notification = NotificationCompat.Builder(appContext, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        try {
            manager.notify(NOTIFICATION_TAG, requestCode, notification)
        } catch (_: SecurityException) {
            // Permission revoked concurrently; ignore safely.
        }
    }

    fun dismissAll() {
        manager.cancelAll()
    }

    companion object {
        private const val CHANNEL_ID = "opencraft_turn_completions"
        private const val NOTIFICATION_TAG = "opencraft-turn"
        private const val EXTRA_KIND = "opencraft_notification_kind"
        private const val KIND_TURN = "opencraft-turn"
        private const val EXTRA_NOTIFICATION_ID = "opencraft_notification_id"
        private const val EXTRA_HOST_ID = "opencraft_host_id"
        private const val EXTRA_THREAD_ID = "opencraft_thread_id"
        private const val EXTRA_TURN_ID = "opencraft_turn_id"
        private const val EXTRA_STATUS = "opencraft_status"

        fun parseClickPayload(intent: Intent?): MobileNotificationClickPayload? {
            if (intent?.getStringExtra(EXTRA_KIND) != KIND_TURN) return null
            val notificationId = intent.getStringExtra(EXTRA_NOTIFICATION_ID)?.takeIf { it.isNotEmpty() } ?: return null
            val hostId = intent.getStringExtra(EXTRA_HOST_ID)?.takeIf { it.isNotEmpty() } ?: return null
            val threadId = intent.getStringExtra(EXTRA_THREAD_ID)?.takeIf { it.isNotEmpty() } ?: return null
            val turnId = intent.getStringExtra(EXTRA_TURN_ID)?.takeIf { it.isNotEmpty() } ?: return null
            val status = intent.getStringExtra(EXTRA_STATUS)?.takeIf {
                it in setOf("completed", "failed", "interrupted")
            } ?: return null
            return MobileNotificationClickPayload(notificationId, hostId, threadId, turnId, status)
        }
    }
}

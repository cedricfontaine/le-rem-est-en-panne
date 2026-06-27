package ca.leremestenpanne.remstatus

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.security.MessageDigest
import java.util.Locale

class RemFirebaseMessagingService : FirebaseMessagingService() {

    /**
     * Called when a new FCM token is generated (first install or token refresh).
     * Registers the token with the backend so the server can send push notifications.
     */
    override fun onNewToken(token: String) {
        super.onNewToken(token)
        registerToken(this, token)
    }

    /**
     * Called when the app is in the foreground and a data message arrives,
     * or when the app receives a notification message while in the foreground.
     * For background/killed state, Android displays the notification automatically
     * using the `notification` payload we set on the server.
     */
    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)

        // Prefer locale-specific strings from data payload; fall back to notification payload
        val isFrench = Locale.getDefault().language == "fr"
        val title = if (isFrench) {
            message.data["title_fr"] ?: message.notification?.title ?: getString(R.string.app_name)
        } else {
            message.data["title_en"] ?: message.notification?.title ?: getString(R.string.app_name)
        }
        val body = if (isFrench) {
            message.data["body_fr"] ?: message.notification?.body ?: ""
        } else {
            message.data["body_en"] ?: message.notification?.body ?: ""
        }
        val path = message.data["path"] ?: "/"

        showNotification(title, body, path)
    }

    // ──────────────────────────────────────────────────────────────────────────

    private fun showNotification(title: String, body: String, path: String = "/") {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("path", path)
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(this, MainActivity.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_rem_alert)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        // Stable ID — updates existing notification instead of stacking duplicates
        manager.notify(1, notification)
    }

    // ──────────────────────────────────────────────────────────────────────────

    companion object {

        /**
         * Call on every app launch to keep lastSeen up to date and catch silent
         * token rotations that don't fire onNewToken (e.g. after a reinstall on
         * the same device where the OS restored the old token).
         */
        fun heartbeat(context: Context) {
            FirebaseMessaging.getInstance().token
                .addOnSuccessListener { token -> registerToken(context, token) }
        }

        private fun deviceIdHash(context: Context): String? {
            val androidId = Settings.Secure.getString(
                context.contentResolver, Settings.Secure.ANDROID_ID
            )
            if (androidId.isNullOrEmpty()) return null
            return MessageDigest.getInstance("SHA-256")
                .digest(androidId.toByteArray())
                .joinToString("") { "%02x".format(it) }
                .substring(0, 16)
        }

        internal fun registerToken(context: Context, token: String) {
            val baseUrl = context.getString(R.string.status_base_url).trim().trimEnd('/')
            val url = "$baseUrl/api/push/register"

            val deviceId = deviceIdHash(context)
            val json = JSONObject()
                .put("token", token)
                .apply { if (deviceId != null) put("deviceId", deviceId) }
                .toString()

            Thread {
                try {
                    val connection = java.net.URL(url).openConnection() as java.net.HttpURLConnection
                    connection.apply {
                        requestMethod = "POST"
                        doOutput = true
                        setRequestProperty("Content-Type", "application/json")
                        connectTimeout = 10_000
                        readTimeout = 10_000
                    }
                    connection.outputStream.use { it.write(json.toByteArray()) }
                    val code = connection.responseCode
                    if (code !in 200..299) {
                        android.util.Log.w("RemFCM", "registerToken HTTP $code for $url")
                    }
                    connection.disconnect()
                } catch (e: Exception) {
                    android.util.Log.w("RemFCM", "registerToken failed: ${e.message}")
                }
            }.start()
        }
    }
}

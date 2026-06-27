package ca.leremestenpanne.remstatus

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.security.MessageDigest

class MainActivity : AppCompatActivity() {

    companion object {
        const val CHANNEL_ID = "rem_alerts"
    }

    private lateinit var webView: WebView

    private val requestPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { /* no-op */ }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        // Android 15+ enforces edge-to-edge; handle insets manually
        WindowCompat.setDecorFitsSystemWindows(window, false)
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        createNotificationChannel()
        requestNotificationPermission()
        RemFirebaseMessagingService.heartbeat(this)

        webView = findViewById<WebView>(R.id.webview)
        val statusBarSpacer = findViewById<View>(R.id.status_bar_spacer)
        val navBarSpacer = findViewById<View>(R.id.nav_bar_spacer)

        // Use dark status bar icons since the header background is white
        WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightStatusBars = true

        // Apply system bar insets to the spacer views (not the WebView).
        // setPadding on a WebView is unreliable — the internal web viewport
        // ignores View padding. Resizing sibling spacers keeps the inset
        // handling purely in the native layer.
        ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { _, windowInsets ->
            val insets = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars())

            statusBarSpacer.layoutParams = (statusBarSpacer.layoutParams as LinearLayout.LayoutParams).apply {
                height = insets.top
            }
            navBarSpacer.layoutParams = (navBarSpacer.layoutParams as LinearLayout.LayoutParams).apply {
                height = insets.bottom
            }

            WindowInsetsCompat.CONSUMED
        }

        // Enable WebView remote debugging in debug builds (chrome://inspect)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        webView.webViewClient = WebViewClient()

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true

        val defaultUserAgent = settings.userAgentString
        val androidId = Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID)
        val deviceIdSuffix = if (!androidId.isNullOrEmpty()) {
            val hash = MessageDigest.getInstance("SHA-256")
                .digest(androidId.toByteArray())
                .joinToString("") { "%02x".format(it) }
                .substring(0, 16)
            " DeviceId/$hash"
        } else ""
        settings.userAgentString = "$defaultUserAgent REM-Status-Android/1.0$deviceIdSuffix"

        val baseUrl = getString(R.string.status_base_url).trim().trimEnd('/')
        val initialPath = intent.getStringExtra("path") ?: "/"
        webView.loadUrl("$baseUrl$initialPath")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra("path")?.let { navigateToPath(it) }
    }

    private fun navigateToPath(path: String) {
        val baseUrl = getString(R.string.status_base_url).trimEnd('/')
        webView.loadUrl("$baseUrl$path")
    }

    private fun createNotificationChannel() {
        val name = getString(R.string.notification_channel_name)
        val description = getString(R.string.notification_channel_description)
        val importance = NotificationManager.IMPORTANCE_HIGH
        val channel = NotificationChannel(CHANNEL_ID, name, importance).apply {
            this.description = description
        }
        val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(channel)
    }

    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                requestPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }
}

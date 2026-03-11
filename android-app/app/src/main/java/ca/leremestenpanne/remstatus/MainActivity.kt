package ca.leremestenpanne.remstatus

import android.annotation.SuppressLint
import android.os.Bundle
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat

class MainActivity : AppCompatActivity() {

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        // Opt out of edge-to-edge: system will fit content below status/nav bars
        WindowCompat.setDecorFitsSystemWindows(window, true)
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val webView = findViewById<WebView>(R.id.webview)

        webView.webViewClient = WebViewClient()

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true

        val defaultUserAgent = settings.userAgentString
        settings.userAgentString = "$defaultUserAgent REM-Status-Android/1.0"

        val baseUrl = getString(R.string.status_base_url).trim()
        val url = if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/"
        webView.loadUrl(url)
    }
}

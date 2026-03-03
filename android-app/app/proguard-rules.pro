# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in SDK_HOME/tools/proguard/proguard-android.txt

# WebView
-keepclassmembers class * extends android.webkit.WebViewClient {
    public void *(android.webkit.WebView, java.lang.String);
}
-keepclassmembers class * extends android.webkit.WebViewClient {
    public void *(android.webkit.WebView, java.lang.String, android.graphics.Bitmap);
}
-keepclassmembers class * extends android.webkit.WebChromeClient {
    public void *(android.webkit.WebView, java.lang.String);
}

# App
-keep class ca.leremestenpanne.remstatus.** { *; }

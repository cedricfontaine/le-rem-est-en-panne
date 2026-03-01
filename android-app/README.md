# REM Status — Android app

Android WebView app for [le-rem-est-en-panne.ca](https://www.le-rem-est-en-panne.ca). Displays the REM (Réseau express métropolitain, Montreal) real-time status in a single full-screen WebView.

## Requirements

- **JDK 17** (or 11+; 17 recommended for Android Gradle Plugin 8.x)
- **Android SDK** (via [Android Studio](https://developer.android.com/studio) or command-line tools)

Set `JAVA_HOME` to your JDK installation if `java` is not on `PATH`.

## Build

```bash
cd android-app
./gradlew assembleDebug    # Debug APK
./gradlew bundleRelease     # Release AAB for Play Store (requires signing config)
```

Outputs:

- Debug APK: `app/build/outputs/apk/debug/app-debug.apk`
- Release AAB: `app/build/outputs/bundle/release/app-release.aab`

## Run

- Open the project in **Android Studio** and run on a device or emulator, or
- Install the debug APK: `adb install app/build/outputs/apk/debug/app-debug.apk`

## Configuration

- **Base URL**: Edit `app/src/main/res/values/strings.xml` → `status_base_url` to point to another environment (e.g. staging).
- **App name**: `app_name` in `values/strings.xml` and `values-fr/strings.xml`.

## Icons

Launcher icons are copied from the PWA assets (`public/icon-192.png`). To refresh:

```bash
for d in mdpi hdpi xhdpi xxhdpi xxxhdpi; do
  cp ../public/icon-192.png app/src/main/res/mipmap-$d/ic_launcher.png
  cp ../public/icon-192.png app/src/main/res/mipmap-$d/ic_launcher_round.png
done
```

## Publishing (Play Store)

See the main project [INSTRUCTIONS.md](../INSTRUCTIONS.md) for:

- Google Play Developer account and app creation
- Store listing (description, screenshots, privacy policy URL)
- **Deploying from CI**: with GitHub secrets (upload keystore + Play service account), each push to `main` that touches `android-app/` can build a signed AAB and upload it to the **Internal testing** track. See INSTRUCTIONS.md section « Déployer l’app Android vers le Play Store depuis la CI ».
- Content rating and Data safety

Privacy policy URL for the app: use `https://www.le-rem-est-en-panne.ca/fr/privacy` (or `/en/privacy`) once the privacy page is published.

## Later: push notifications

To add notifications (e.g. when status becomes "panne" or "reprise"):

- Add Firebase / FCM to this app and subscribe to a topic.
- Backend: when status changes, send a message via FCM to that topic.
- Update the app privacy policy and Play Console Data safety accordingly.

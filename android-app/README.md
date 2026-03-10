# REM Status — Android app

Android WebView app for [le-rem-est-en-panne.ca](https://www.le-rem-est-en-panne.ca). Displays the REM (Réseau express métropolitain, Montreal) real-time status in a single full-screen WebView.

## Requirements

- **JDK 17** — [Eclipse Temurin](https://adoptium.net/) recommended (plain OpenJDK, no JavaFX dependency)
- **Android SDK** — via [Android Studio](https://developer.android.com/studio) or command-line tools

### macOS setup from scratch

```bash
# JDK 17 (Temurin)
brew install --cask temurin@17
export JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home

# Android SDK (command-line tools)
brew install --cask android-commandlinetools
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools

# Accept licenses and install required SDK packages
yes | sdkmanager --licenses --sdk_root="$ANDROID_HOME"
sdkmanager --sdk_root="$ANDROID_HOME" "platforms;android-34" "build-tools;34.0.0" "platform-tools"

# Point the project to the SDK
echo "sdk.dir=$ANDROID_HOME" > local.properties
```

> `local.properties` is git-ignored. Each developer creates their own pointing to their local SDK path.

### "JavaFX runtime components are missing" (macOS)

Some JDK installers on macOS ship a `java` launcher that expects JavaFX. Switch to **Temurin** (see above) to fix this.

## Build

```bash
cd android-app
./gradlew assembleDebug    # Debug APK
./gradlew bundleRelease    # Release AAB for Play Store (requires signing config)
```

Outputs:

- Debug APK: `app/build/outputs/apk/debug/app-debug.apk`
- Release AAB: `app/build/outputs/bundle/release/app-release.aab`

### Verify release signature (before uploading to Play)

When you run `./gradlew bundleRelease`, the build prints either:

- `>>> Release signing config: release (OK for Play Store)` — AAB is signed with your upload key; safe to upload.
- `>>> RELEASE BUILD IS SIGNED WITH DEBUG` — Release was built with debug keystore; Play Console will reject it. Set `RELEASE_STORE_FILE`, `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS`, `RELEASE_KEY_PASSWORD` and ensure the keystore file exists, then run `bundleRelease` again.

To double-check an existing AAB:

```bash
jarsigner -verify -verbose -certs app/build/outputs/bundle/release/app-release.aab 2>&1 | grep -A2 "Certificate"
```

- If you see **"CN=Android Debug"** → debug-signed (Play will reject).
- If you see your keystore's **CN** (e.g. your name or "Android Debug" is absent) → release-signed (OK).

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
- **Deploying from CI**: with GitHub secrets (upload keystore + Play service account), each push to `main` that touches `android-app/` can build a signed AAB and upload it to the **Internal testing** track. See INSTRUCTIONS.md section « Deployer l'app Android vers le Play Store depuis la CI ».
- Content rating and Data safety

Privacy policy URL for the app: use `https://www.le-rem-est-en-panne.ca/fr/privacy` (or `/en/privacy`) once the privacy page is published.

## Later: push notifications

To add notifications (e.g. when status becomes "panne" or "reprise"):

- Add Firebase / FCM to this app and subscribe to a topic.
- Backend: when status changes, send a message via FCM to that topic.
- Update the app privacy policy and Play Console Data safety accordingly.

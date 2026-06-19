plugins {
    id("com.android.application")
    id("com.google.gms.google-services")
}

// Print which signing config is used for release (so you can confirm before uploading to Play)
tasks.register("printReleaseSigning") {
    doLast {
        val storeFileEnv = System.getenv("RELEASE_STORE_FILE")
        val storePwd = System.getenv("RELEASE_STORE_PASSWORD")
        val keyAlias = System.getenv("RELEASE_KEY_ALIAS")
        val keyPwd = System.getenv("RELEASE_KEY_PASSWORD")
        val fileExists = storeFileEnv?.let { file(it).exists() } == true
        logger.lifecycle(">>> Signing config check:")
        logger.lifecycle("    RELEASE_STORE_FILE = ${if (storeFileEnv != null) "\"$storeFileEnv\"" else "NOT SET"}")
        logger.lifecycle("    File exists = $fileExists")
        logger.lifecycle("    RELEASE_STORE_PASSWORD = ${if (!storePwd.isNullOrBlank()) "set" else "NOT SET or empty"}")
        logger.lifecycle("    RELEASE_KEY_ALIAS = ${keyAlias?.takeIf { !it.isNullOrBlank() } ?: "NOT SET or empty"}")
        logger.lifecycle("    RELEASE_KEY_PASSWORD = ${if (!keyPwd.isNullOrBlank()) "set" else "NOT SET or empty"}")

        val releaseConfig = extensions.getByType(com.android.build.gradle.AppExtension::class.java).buildTypes.getByName("release").signingConfig
        val name = releaseConfig?.name ?: "null"
        if (name == "debug") {
            logger.error(">>> RELEASE BUILD IS SIGNED WITH DEBUG. Fix the items above (all four env vars + existing keystore file), then run bundleRelease again.")
        } else {
            logger.lifecycle(">>> Release signing config: $name (OK for Play Store)")
        }
    }
}
afterEvaluate {
    tasks.named("bundleRelease").configure { dependsOn("printReleaseSigning") }
}

android {
    namespace = "ca.leremestenpanne.remstatus"
    compileSdk = 37

    defaultConfig {
        applicationId = "ca.leremestenpanne.remstatus"
        minSdk = 24
        targetSdk = 36
        versionCode = (System.getenv("VERSION_CODE")?.toIntOrNull()) ?: 3
        versionName = System.getenv("VERSION_NAME") ?: "1.0.2"
    }

    signingConfigs {
        create("release") {
            val storeFileEnv = System.getenv("RELEASE_STORE_FILE")
            val storePwd = System.getenv("RELEASE_STORE_PASSWORD")
            val keyAlias = System.getenv("RELEASE_KEY_ALIAS")
            val keyPwd = System.getenv("RELEASE_KEY_PASSWORD")
            val storeFileObj = storeFileEnv?.let { file(it) }
            if (storeFileObj != null && storeFileObj.exists() && !storePwd.isNullOrBlank() && !keyAlias.isNullOrBlank() && !keyPwd.isNullOrBlank()) {
                storeFile = storeFileObj
                storePassword = storePwd
                this.keyAlias = keyAlias
                keyPassword = keyPwd
            }
        }
    }

    buildTypes {
        release {
            val releaseConfig = signingConfigs.getByName("release")
            signingConfig = if (releaseConfig.storeFile?.exists() == true) releaseConfig else signingConfigs.getByName("debug")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlin {
        jvmToolchain(17)
    }
    buildFeatures {
        viewBinding = true
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.19.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("com.google.android.material:material:1.14.0")
    implementation("androidx.constraintlayout:constraintlayout:2.2.1")
    implementation(platform("com.google.firebase:firebase-bom:34.14.1"))
    implementation("com.google.firebase:firebase-messaging")
}

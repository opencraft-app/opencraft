import java.io.File

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

fun readRootProductVersion(rootPackageJson: File): String {
    val raw = rootPackageJson.readText(Charsets.UTF_8)
    val match = Regex(""""version"\s*:\s*"([0-9]+\.[0-9]+\.[0-9]+)"""")
        .find(raw)
        ?: throw GradleException("Cannot read product version from ${rootPackageJson.absolutePath}")
    return match.groupValues[1]
}

val repoRootDir: File = rootDir.parentFile.parentFile
val productVersion: String = readRootProductVersion(File(repoRootDir, "package.json"))

val isProductionRelease: Boolean = System.getenv("OPENCRAFT_ANDROID_RELEASE") == "1"
val resolvedApplicationId: String = if (isProductionRelease) "app.opencraft" else "dev.opencraft.workbench"

val rawVersionCode: String? = System.getenv("OPENCRAFT_ANDROID_VERSION_CODE")?.trim()?.takeIf { it.isNotEmpty() }
val resolvedVersionCode: Int = if (rawVersionCode != null) {
    val parsed = rawVersionCode.toLongOrNull()
    if (parsed == null || parsed < 1L || parsed > 2_100_000_000L || !Regex("^[1-9][0-9]{0,9}$").matches(rawVersionCode)) {
        throw GradleException("OPENCRAFT_ANDROID_VERSION_CODE must be a positive integer no greater than 2100000000")
    }
    parsed.toInt()
} else {
    1
}

val rawReleaseTag: String = System.getenv("OPENCRAFT_RELEASE_TAG")?.trim() ?: ""
val resolvedReleaseVersion: String =
    if (Regex("^v[0-9]+\\.[0-9]+\\.[0-9]+(?:-beta\\.[1-9][0-9]*)?$").matches(rawReleaseTag)) {
        rawReleaseTag.substring(1)
    } else {
        productVersion
    }

val directReleaseApk: Boolean = isProductionRelease && System.getenv("OPENCRAFT_ANDROID_CHANNEL") != "play"

val rawArchitectures: String = System.getenv("OPENCRAFT_ANDROID_ARCHITECTURES")?.trim()?.ifEmpty { null } ?: "arm64-v8a"
val requestedAbis: List<String> = rawArchitectures.split(",").map { it.trim() }.filter { it.isNotEmpty() }
val allowedAbis = setOf("arm64-v8a", "armeabi-v7a", "x86", "x86_64")
if (requestedAbis.isEmpty() || requestedAbis.any { it !in allowedAbis }) {
    throw GradleException("OPENCRAFT_ANDROID_ARCHITECTURES must list valid Android ABIs separated by commas: $rawArchitectures")
}

val selfHostedSiteOrigin: String = (
    System.getenv("OPENCRAFT_SELF_HOSTED_SITE_ORIGIN")
        ?: System.getenv("EXPO_PUBLIC_SELF_HOSTED_SITE_ORIGIN")
        ?: ""
).trim()
val selfHostedAuthOrigin: String = (
    System.getenv("OPENCRAFT_SELF_HOSTED_AUTH_ORIGIN")
        ?: System.getenv("EXPO_PUBLIC_SELF_HOSTED_AUTH_ORIGIN")
        ?: ""
).trim()

fun escapeBuildConfigString(value: String): String =
    "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

val valdiAarFile = File(rootDir, "Vendor/OpenCraftValdi_android.aar")

val verifyMandatoryInputs = tasks.register("verifyMandatoryOpenCraftInputs") {
    doLast {
        if (!valdiAarFile.isFile || valdiAarFile.length() <= 0L) {
            throw GradleException(
                "Mandatory OpenCraftValdi_android.aar missing at ${valdiAarFile.absolutePath}. Run `npm run build:valdi:android` first."
            )
        }
        val webBundleDir = File(projectDir, "src/main/assets/WebBundle")
        val htmlFile = File(webBundleDir, "mobile-workbench.html")
        val manifestFile = File(webBundleDir, "mobile-resources.json")
        val resourcesDir = File(webBundleDir, "mobile-resources")
        if (!htmlFile.isFile || !manifestFile.isFile || !resourcesDir.isDirectory) {
            throw GradleException(
                "Packaged WebBundle missing under ${webBundleDir.absolutePath}. Run `node apps/android/scripts/stage-web-workbench.mjs` first."
            )
        }
    }
}

tasks.matching { it.name == "preBuild" }.configureEach {
    dependsOn(verifyMandatoryInputs)
}

android {
    namespace = "app.opencraft.host"
    compileSdk = 36

    defaultConfig {
        applicationId = resolvedApplicationId
        minSdk = 26
        targetSdk = 36
        versionCode = resolvedVersionCode
        versionName = productVersion

        ndk {
            abiFilters.clear()
            abiFilters.addAll(requestedAbis)
        }

        buildConfigField("String", "RELEASE_VERSION", escapeBuildConfigString(resolvedReleaseVersion))
        buildConfigField("boolean", "DIRECT_RELEASE_APK", directReleaseApk.toString())
        buildConfigField("String", "SELF_HOSTED_SITE_ORIGIN", escapeBuildConfigString(selfHostedSiteOrigin))
        buildConfigField("String", "SELF_HOSTED_AUTH_ORIGIN", escapeBuildConfigString(selfHostedAuthOrigin))
    }

    sourceSets {
        if (directReleaseApk) {
            getByName("release") {
                manifest.srcFile("src/directRelease/AndroidManifest.xml")
            }
        }
    }

    signingConfigs {
        if (isProductionRelease) {
            create("productionRelease") {
                val keystorePath = System.getenv("OPENCRAFT_ANDROID_RELEASE_KEYSTORE")?.trim()
                    ?: throw GradleException("OPENCRAFT_ANDROID_RELEASE_KEYSTORE is required when OPENCRAFT_ANDROID_RELEASE=1")
                val passwordFilePath = System.getenv("OPENCRAFT_ANDROID_RELEASE_PASSWORD_FILE")?.trim()
                    ?: throw GradleException("OPENCRAFT_ANDROID_RELEASE_PASSWORD_FILE is required when OPENCRAFT_ANDROID_RELEASE=1")
                val keyAliasValue = System.getenv("OPENCRAFT_ANDROID_RELEASE_KEY_ALIAS")?.trim()
                    ?: throw GradleException("OPENCRAFT_ANDROID_RELEASE_KEY_ALIAS is required when OPENCRAFT_ANDROID_RELEASE=1")
                val ksFile = File(keystorePath)
                val pwFile = File(passwordFilePath)
                if (!ksFile.isFile || !pwFile.isFile) {
                    throw GradleException("Production Android signing files do not exist.")
                }
                val password = pwFile.readText(Charsets.UTF_8).trimEnd('\r', '\n')
                storeFile = ksFile
                storeType = "PKCS12"
                storePassword = password
                keyAlias = keyAliasValue
                keyPassword = password
            }
        }
    }

    buildTypes {
        getByName("debug") {
            isMinifyEnabled = false
        }
        getByName("release") {
            isMinifyEnabled = false
            isShrinkResources = false
            signingConfig = if (isProductionRelease) {
                signingConfigs.getByName("productionRelease")
            } else {
                // Internal self-test APK (dev.opencraft.workbench) uses the non-secret debug key,
                // never the production keystore and never the published app.opencraft identity.
                signingConfigs.getByName("debug")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    androidResources {
        // Keep .ocasset and .valdimodule uncompressed for zero-copy memory-mapped reads.
        noCompress += listOf("ocasset", "valdimodule")
    }

    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
        resources {
            excludes += setOf(
                "/META-INF/{AL2.0,LGPL2.1}",
                "META-INF/DEPENDENCIES"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

configurations.configureEach {
    // OpenCraftValdi_android.aar already bundles javax.inject.* in its runtime jar.
    exclude(group = "javax.inject", module = "javax.inject")
}

dependencies {
    implementation(files(valdiAarFile))

    // Valdi Android runtime AndroidX dependencies (matches Snapchat/Valdi ANDROIDX_RUNTIME_LIBRARIES)
    implementation("androidx.annotation:annotation:1.9.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.dynamicanimation:dynamicanimation:1.0.0")
    implementation("androidx.lifecycle:lifecycle-common:2.8.7")
    implementation("androidx.lifecycle:lifecycle-process:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")

    // Jetpack Compose shell
    implementation(platform("androidx.compose:compose-bom:2025.01.01"))
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")

    // WebView + Coroutines
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // CameraX + Google ML Kit Barcode Scanning (QR pairing & workspace source links)
    implementation("androidx.camera:camera-core:1.4.1")
    implementation("androidx.camera:camera-camera2:1.4.1")
    implementation("androidx.camera:camera-lifecycle:1.4.1")
    implementation("androidx.camera:camera-view:1.4.1")
    implementation("com.google.mlkit:barcode-scanning:17.3.0")
}

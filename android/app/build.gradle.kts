plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val keyFile: String? = System.getenv("TEILO_KEYSTORE")

android {
    namespace = "app.teilo.mobile"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.teilo.mobile"
        minSdk = 29
        targetSdk = 36
        versionCode = 2
        versionName = "1.1"
    }
    signingConfigs {
        if (keyFile != null) create("teilo") {
            storeFile = file(keyFile)
            storePassword = System.getenv("TEILO_KEYSTORE_PASSWORD")
            keyAlias = "teilo"
            keyPassword = System.getenv("TEILO_KEYSTORE_PASSWORD")
        }
    }
    buildTypes {
        release { signingConfig = signingConfigs.findByName("teilo") }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    // The licences page and other text must stay readable by the WebView loader.
    androidResources { noCompress += listOf("wasm", "woff2") }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies { implementation("androidx.webkit:webkit:1.14.0") }

val copyWeb by tasks.registering(Sync::class) {
    from("../../web/dist")
    into("src/main/assets/web")
    doFirst { check(file("../../web/dist/index.html").exists()) { "Zuerst im Ordner web: npm ci && npm run build" } }
}
tasks.named("preBuild") { dependsOn(copyWeb) }

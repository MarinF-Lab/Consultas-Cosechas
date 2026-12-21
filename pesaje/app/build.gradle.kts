import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
// google-services.json se descarga de Firebase (app Android cl.elalamo.pesaje del proyecto consultas-cerezas).
if (file("google-services.json").exists()) apply(plugin = "com.google.gms.google-services")

// Firma: pesaje/firma.properties (no se sube al repositorio) con archivo, alias y clave.
val firma = rootProject.file("firma.properties")
val datosFirma = Properties().apply { if (firma.exists()) firma.inputStream().use { load(it) } }

android {
    namespace = "cl.elalamo.pesaje"
    compileSdk = 35

    defaultConfig {
        applicationId = "cl.elalamo.pesaje"
        minSdk = 26
        targetSdk = 34
        versionCode = 2
        versionName = "1.1"
    }

    signingConfigs {
        if (firma.exists()) create("firma") {
            storeFile = rootProject.file(datosFirma.getProperty("archivo"))
            storePassword = datosFirma.getProperty("clave")
            keyAlias = datosFirma.getProperty("alias")
            keyPassword = datosFirma.getProperty("clave")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (firma.exists()) signingConfig = signingConfigs.getByName("firma")
        }
    }

    buildFeatures { viewBinding = true }

    lint { checkReleaseBuilds = false }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-auth")
    implementation("com.google.firebase:firebase-firestore")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.9.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}

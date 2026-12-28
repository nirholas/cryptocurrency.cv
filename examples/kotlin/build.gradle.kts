plugins {
    kotlin("jvm") version "2.1.0"
    kotlin("plugin.serialization") version "2.1.0"
    application
}

repositories {
    mavenCentral()
}

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
}

kotlin.sourceSets["main"].kotlin {
    setSrcDirs(listOf(projectDir))
    include("CryptoNews.kt")
}

application {
    mainClass.set("com.freecryptonews.CryptoNewsKt")
}

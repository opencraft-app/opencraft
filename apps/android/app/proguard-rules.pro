-keep class com.snap.valdi.** { *; }
-keep class com.snapchat.client.valdi.** { *; }
-keep class com.snapchat.client.valdi_core.** { *; }
-keep class com.snapchat.djinni.** { *; }
-keep class com.dropbox.djinni.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Sky Chain Parkour — ProGuard / R8 Rules for Capacitor 7 + WebView JS Bridge

-keep class xyz.wzdong.skychainparkour.MainActivity { *; }
-keepclassmembers class xyz.wzdong.skychainparkour.MainActivity$* {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

# Capacitor core bridge classes
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}

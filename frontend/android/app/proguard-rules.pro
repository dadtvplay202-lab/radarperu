# Reglas ProGuard / R8 para FADE (Capacitor + Plugins Nativos)
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

# Conservar todos los plugins Capacitor y servicios nativos de FADE
-keep class com.dadtvplay.fade.** { *; }
-keepclassmembers class com.dadtvplay.fade.** { *; }
-keep class com.getcapacitor.** { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
}

# WebView JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

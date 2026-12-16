# Preserve Capacitor plugin annotations and bridge classes during R8 minification
-keep class * extends com.getcapacitor.Plugin { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @android.webkit.JavascriptInterface <methods>;
}

# Preserve custom Play Billing plugin & Google Play Billing Library
-keep class com.biblenovacompanion.app.PlayBillingPlugin { *; }
-keep class com.android.billingclient.** { *; }

# Keep stack trace line numbers for Play Console Crashlytics / Android Vitals symbolication
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

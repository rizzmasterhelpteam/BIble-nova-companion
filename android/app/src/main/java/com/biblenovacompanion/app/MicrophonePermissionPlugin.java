package com.biblenovacompanion.app;

import android.Manifest;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

// WebView's Permissions API can report "prompt" after Android has granted access.
// Use Capacitor's inherited checkPermissions() without opening the microphone.
@CapacitorPlugin(
    name = "MicrophonePermission",
    permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) }
)
public class MicrophonePermissionPlugin extends Plugin {}

import { Capacitor, registerPlugin, type PermissionState } from '@capacitor/core';

const nativeMic = registerPlugin<{
  checkPermissions(): Promise<{ microphone: PermissionState }>;
}>('MicrophonePermission');

const noticeKey = 'bibleVoice.micNotice.v1';

// Check on each explicit Talk start so a revoked or one-time grant is respected.
export async function canStartVoiceDirectly(): Promise<boolean> {
  if (Capacitor.getPlatform() === 'android') {
    try {
      return (await nativeMic.checkPermissions()).microphone === 'granted';
    } catch {
      return false;
    }
  }
  try {
    const permission = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    return permission.state === 'granted';
  } catch {
    // Some browsers support getUserMedia but cannot query microphone permission.
    try { return localStorage.getItem(noticeKey) === 'seen'; } catch { return false; }
  }
}

export function rememberVoiceAccess(): void {
  if (Capacitor.getPlatform() === 'android') return;
  try { localStorage.setItem(noticeKey, 'seen'); } catch { /* Storage may be disabled. */ }
}

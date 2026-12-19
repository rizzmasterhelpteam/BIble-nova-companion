import assert from 'node:assert/strict';
import test from 'node:test';
import { canStartVoiceDirectly } from '../services/microphonePermission';
import { TurnAudioRecorder } from '../services/TurnAudioRecorder';

test('Talk checks current permission without opening the mic, including after revocation', async () => {
  const permissions = Object.getOwnPropertyDescriptor(navigator, 'permissions');
  let state: PermissionState = 'prompt';
  Object.defineProperty(navigator, 'permissions', {
    configurable: true, value: { query: async () => ({ state }) },
  });
  try {
    assert.equal(await canStartVoiceDirectly(), false);
    state = 'granted';
    assert.equal(await canStartVoiceDirectly(), true);
    assert.equal(await canStartVoiceDirectly(), true);
    state = 'denied';
    assert.equal(await canStartVoiceDirectly(), false);
  } finally {
    if (permissions) Object.defineProperty(navigator, 'permissions', permissions);
    else Reflect.deleteProperty(navigator, 'permissions');
  }
});

test('leaving while a permission request is open releases any late microphone stream', async () => {
  const devices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  const mediaRecorder = Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder');
  let stopped = false;
  const track = { stop: () => { stopped = true; } };
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [track] }) },
  });
  Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, value: class {} });
  try {
    const recorder = new TurnAudioRecorder();
    const starting = recorder.start();
    recorder.discard();
    await starting;
    assert.equal(stopped, true);
    assert.equal(recorder.isRecording(), false);
  } finally {
    if (devices) Object.defineProperty(navigator, 'mediaDevices', devices);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
    if (mediaRecorder) Object.defineProperty(globalThis, 'MediaRecorder', mediaRecorder);
    else Reflect.deleteProperty(globalThis, 'MediaRecorder');
  }
});

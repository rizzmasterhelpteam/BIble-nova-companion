import assert from 'node:assert/strict';
import { it } from 'node:test';
import { MentorAudioPlayer } from '../services/MentorAudioPlayer';

it('follows complete replies, cancels pending decodes and suppresses stopped stream packets only for the current turn', async () => {
  let starts = 0;
  const ctx = {
    currentTime: 0,
    createAnalyser: () => ({ connect() {} }),
    createGain: () => ({ gain: { value: 0 }, connect() {} }),
    createBuffer: () => ({ duration: 1, getChannelData: () => new Float32Array(2) }),
    decodeAudioData: async () => ({ duration: 10 }),
    createBufferSource: () => ({
      connect() {}, disconnect() {}, stop() {},
      start() { starts++; },
    }),
    close() {},
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { AudioContext: function () { return ctx; } },
  });
  const player = new MentorAudioPlayer();
  try {
    const pending = player.playWavBase64('AAAA');
    player.stopReply();
    await pending;
    assert.equal(starts, 0);
    await player.playWavBase64('AAAA');
    assert.equal(starts, 1);
    ctx.currentTime = 5.01;
    assert.equal(player.getReplyProgress(), 0.5);
    player.stopReply();
    assert.equal(player.getReplyProgress(), null);

    player.enqueuePcm24kBase64('AAAA');
    assert.equal(player.getReplyProgress(), null);
    assert.equal(starts, 2);
    player.stopReply();
    player.enqueuePcm24kBase64('AAAA');
    assert.equal(starts, 2);
    assert.equal(player.isPlaying(), false);
    player.finishStreamTurn();
    player.enqueuePcm24kBase64('AAAA');
    assert.equal(starts, 3);
    player.finishStreamTurn();
    player.stopReply();
    player.enqueuePcm24kBase64('AAAA');
    assert.equal(starts, 4);
  } finally {
    player.dispose();
    Reflect.deleteProperty(globalThis, 'window');
  }
});

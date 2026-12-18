import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createInitialRigPhysics,
  POSE_STAGE_CALIBRATION,
  sampleDemoSpeechRms,
  stepRigPhysics,
  type SpeakingMouthFrame,
} from './mentorRigMath';

describe('Mentor Rig Physics, Hand-Drawn Sprite Visemes & Calm Studio Motion', () => {
  it('keeps mouth strictly closed during silence', () => {
    const state = createInitialRigPhysics(1000);
    for (let t = 1000; t <= 3000; t += 16) {
      const out = stepRigPhysics(state, {
        nowMs: t,
        rawRms: 0.004,
        isSpeakingAudio: false,
        displayedAction: 'speaking_base',
        prefersReduced: false,
        random: () => 0.5,
      });
      assert.equal(out.face.mouthFrame, 'closed');
      assert.equal(out.face.mouthOpen, 0);
      assert.equal(out.face.isActivelySpeaking, false);
      assert.equal(out.face.auraOpacity, 0);
    }
  });

  it('cycles smoothly across hand-drawn viseme frames (mid, wide, round) during speech', () => {
    const state = createInitialRigPhysics(0);
    const seen = new Set<SpeakingMouthFrame>();

    for (let t = 16; t <= 2600; t += 16) {
      const rms = sampleDemoSpeechRms(t);
      const out = stepRigPhysics(state, {
        nowMs: t,
        rawRms: rms,
        isSpeakingAudio: true,
        displayedAction: 'speaking_base',
        prefersReduced: false,
        random: () => 0.5,
      });
      seen.add(out.face.mouthFrame);
    }

    assert.ok(seen.has('mid'), 'speech should use mid conversational viseme');
    assert.ok(seen.has('wide'), 'speech should use wide expressive vowel viseme');
    assert.ok(seen.has('round'), 'speech should use rounded Oh viseme');
  });

  it('keeps body motion calm, grounded, and free of snaps across pauses and speech', () => {
    const state = createInitialRigPhysics(0);
    let prev = stepRigPhysics(state, {
      nowMs: 16,
      rawRms: 0.2,
      isSpeakingAudio: true,
      displayedAction: 'speaking_base',
      prefersReduced: false,
      random: () => 0.5,
    });

    for (let t = 32; t <= 2600; t += 16) {
      const inPause = Math.floor(t / 240) % 2 === 1;
      const out = stepRigPhysics(state, {
        nowMs: t,
        rawRms: inPause ? 0 : 0.22,
        isSpeakingAudio: !inPause,
        displayedAction: 'speaking_base',
        prefersReduced: false,
        random: () => 0.5,
      });

      const dTx = Math.abs(out.motion.translateX - prev.motion.translateX);
      const dTy = Math.abs(out.motion.translateY - prev.motion.translateY);
      const dRot = Math.abs(out.motion.rotateDeg - prev.motion.rotateDeg);
      const dScale = Math.abs(out.motion.scale - prev.motion.scale);

      assert.ok(dTx < 0.2, `translateX jumped by ${dTx}px`);
      assert.ok(dTy < 0.3, `translateY jumped by ${dTy}px`);
      assert.ok(dRot < 0.12, `rotateDeg jumped by ${dRot}deg`);
      assert.ok(dScale < 0.004, `scale jumped by ${dScale}`);
      assert.ok(Math.abs(out.motion.rotateDeg) <= 0.45, 'torso tilt must stay calm (no bobblehead rocking)');
      assert.ok(out.motion.scale >= 0.997 && out.motion.scale <= 1.007, 'uniform scale must stay subtle');
      prev = out;
    }
  });

  it('produces natural eased blinks in [0,1] and honors reducedMotion strictly', () => {
    const state = createInitialRigPhysics(0);
    let peakBlink = 0;
    for (let t = 0; t <= 3500; t += 16) {
      const out = stepRigPhysics(state, {
        nowMs: t,
        rawRms: 0,
        isSpeakingAudio: false,
        displayedAction: 'hero',
        prefersReduced: false,
        random: () => 0.4,
      });
      assert.ok(out.face.blinkAmount >= 0 && out.face.blinkAmount <= 1);
      peakBlink = Math.max(peakBlink, out.face.blinkAmount);
    }
    assert.ok(peakBlink > 0.95, 'natural blink should reach full closure');

    const reducedState = createInitialRigPhysics(0);
    for (let t = 0; t <= 3500; t += 16) {
      const out = stepRigPhysics(reducedState, {
        nowMs: t,
        rawRms: 0,
        isSpeakingAudio: false,
        displayedAction: 'hero',
        prefersReduced: true,
        random: () => 0.4,
      });
      assert.equal(out.face.blinkAmount, 0);
      assert.equal(out.motion.rotateDeg, 0);
      assert.equal(out.motion.translateY, 0);
      assert.equal(out.motion.scale, 1);
    }
  });

  it('nods on a phrase onset and releases the mouth on interruption at different refresh rates', () => {
    for (const fps of [30, 60, 120]) {
      const state = createInitialRigPhysics(0);
      let peak = 0;
      for (let frame = 0; frame < fps; frame++) {
        const { motion } = stepRigPhysics(state, {
          nowMs: frame * 1000 / fps, rawRms: 0.21, isSpeakingAudio: true,
          displayedAction: 'speaking_base', prefersReduced: false,
        });
        peak = Math.max(peak, motion.headDropPercent);
        assert.ok(Math.abs(motion.headTiltDeg) <= 1.61);
        assert.ok(motion.headDropPercent < 1);
      }
      assert.ok(peak > 0.55);
      assert.equal(state.lastNodAt, 0);
      const stopped = stepRigPhysics(state, {
        nowMs: 1000, rawRms: 0.21, isSpeakingAudio: false,
        displayedAction: 'speaking_base', prefersReduced: true,
      });
      assert.equal(stopped.face.mouthFrame, 'closed');
      assert.equal(stopped.face.isActivelySpeaking, false);
      assert.equal(stopped.motion.headTiltDeg, 0);
      assert.equal(stopped.motion.headDropPercent, 0);
    }
  });

  it('keeps hero and speaking_base identically calibrated at 1:1 scale with zero offset', () => {
    assert.deepEqual(POSE_STAGE_CALIBRATION.hero, { scale: 1, offsetY: 0, restTiltDeg: 0 });
    assert.deepEqual(POSE_STAGE_CALIBRATION.speaking_base, {
      scale: 1,
      offsetY: 0,
      restTiltDeg: 0,
    });
  });
});

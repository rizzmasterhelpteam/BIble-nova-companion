import { smoothAudioLevel, type AudioSmootherState, type MentorAction } from '../../shared/types';

/**
 * Pure, frame-rate-independent 2D studio sprite lip-sync & calm posture engine
 * for the Bible Nova Voice mentor.
 *
 * Key invariants:
 * - Hand-drawn 4-frame viseme lip-sync (`closed` | `mid` | `wide` | `round`) with minimum
 *   frame hold so syllables look crisp and natural without 60Hz chatter.
 * - Calm, dignified uniform-scale breathing and subtle emphasis nod (never cardboard rocking).
 * - Strictly `'closed'` mouth during silence; natural single/double hand-drawn blinks.
 */

export type SpeakingMouthFrame = 'closed' | 'mid' | 'wide' | 'round';

export interface PoseStageCalibration {
  scale: number;
  offsetY: number;
  restTiltDeg: number;
}

export const POSE_STAGE_CALIBRATION: Record<MentorAction, PoseStageCalibration> = {
  hero: { scale: 1, offsetY: 0, restTiltDeg: 0 },
  speaking_base: { scale: 1, offsetY: 0, restTiltDeg: 0 },
  teach: { scale: 1.14, offsetY: 0, restTiltDeg: -0.35 },
  open_hand: { scale: 1.11, offsetY: 0, restTiltDeg: 0 },
  lean_in: { scale: 1.03, offsetY: 0, restTiltDeg: -0.75 },
  approve: { scale: 1.01, offsetY: 0, restTiltDeg: 0.35 },
  pray: { scale: 1, offsetY: 2, restTiltDeg: 0.65 },
  rejoice: { scale: 1.01, offsetY: -2, restTiltDeg: -0.25 },
  thoughtful: { scale: 1, offsetY: 0, restTiltDeg: 0.55 },
  compassionate: { scale: 1, offsetY: 1, restTiltDeg: -0.55 },
};

export interface FacialRigState {
  /** Active hand-illustrated viseme frame pixel-locked to the 3/4 mentor */
  mouthFrame: SpeakingMouthFrame;
  /** 0..1 continuous speech intensity for subtle emphasis & aura */
  mouthOpen: number;
  /** 0..1 hand-drawn eyelid blink opacity */
  blinkAmount: number;
  /** 0..1 smoothly damped warm speaking aura */
  auraOpacity: number;
  /** True while real audio speech is actively driving the mouth */
  isActivelySpeaking: boolean;
}

export const IDLE_FACE_STATE: FacialRigState = {
  mouthFrame: 'closed',
  mouthOpen: 0,
  blinkAmount: 0,
  auraOpacity: 0,
  isActivelySpeaking: false,
};

export interface RigMotionSample {
  headTiltDeg: number;
  headDropPercent: number;
  translateX: number;
  translateY: number;
  rotateDeg: number;
  scale: number;
}

export interface RigPhysicsState {
  smoother: AudioSmootherState;
  lastTimestampMs: number | null;
  // Continuous damped motion channels
  tx: number;
  ty: number;
  rot: number;
  scale: number;
  // Continuous facial & viseme state
  mouthOpen: number;
  mouthFrame: SpeakingMouthFrame;
  lastMouthSwapAt: number;
  auraOpacity: number;
  speakBlend: number;
  headTilt: number;
  headDrop: number;
  lastNodAt: number;
  lastVoicedAt: number;
  // Blink scheduler
  nextBlinkAt: number;
  blinkPhase: 0 | 1;
  isDoubleBlink: boolean;
}

export function createInitialRigPhysics(nowMs: number): RigPhysicsState {
  return {
    smoother: { smoothed: 0, speaking: false, silentFrames: 10 },
    lastTimestampMs: null,
    tx: 0,
    ty: 0,
    rot: 0,
    scale: 1,
    mouthOpen: 0,
    mouthFrame: 'closed',
    lastMouthSwapAt: nowMs - 200,
    auraOpacity: 0,
    speakBlend: 0,
    headTilt: 0,
    headDrop: 0,
    lastNodAt: -Infinity,
    lastVoicedAt: -Infinity,
    nextBlinkAt: nowMs + 2200,
    blinkPhase: 0,
    isDoubleBlink: false,
  };
}

export function expLerp(current: number, target: number, ratePerSec: number, dtSec: number): number {
  if (dtSec <= 0) return current;
  const alpha = 1 - Math.exp(-ratePerSec * dtSec);
  return current + (target - current) * alpha;
}

export interface StepRigInput {
  nowMs: number;
  rawRms: number;
  isSpeakingAudio: boolean;
  displayedAction: MentorAction;
  prefersReduced: boolean;
  /** Optional deterministic RNG in [0, 1) for unit tests */
  random?: () => number;
}

export interface StepRigOutput {
  face: FacialRigState;
  motion: RigMotionSample;
}

const MIN_VISEME_HOLD_MS = 72;

/**
 * Advances the mentor's hand-drawn viseme lip-sync, natural blinking, and calm grounded
 * breathing/posture by one frame using frame-rate-independent exponential damping.
 */
export function stepRigPhysics(state: RigPhysicsState, input: StepRigInput): StepRigOutput {
  const { nowMs, rawRms, isSpeakingAudio, displayedAction, prefersReduced } = input;
  const rand = input.random ?? Math.random;

  const dtMs =
    state.lastTimestampMs === null ? 16.67 : Math.max(1, Math.min(80, nowMs - state.lastTimestampMs));
  state.lastTimestampMs = nowMs;
  const dtSec = dtMs / 1000;

  // 1. Real audio RMS smoothing (strictly 0 when audio is not playing)
  const effectiveRms = isSpeakingAudio ? rawRms : 0;
  state.smoother = smoothAudioLevel(effectiveRms, state.smoother, {
    noiseFloor: 0.013,
    attack: 1 - Math.exp(-dtMs / 22),
    release: 1 - Math.exp(-dtMs / 48),
    silenceHoldFrames: Math.ceil(90 / dtMs),
  });

  // A phrase onset, rather than each loud syllable, cues a small nod.
  if (effectiveRms > 0.018) {
    if (nowMs - state.lastVoicedAt > 280 && nowMs - state.lastNodAt > 1450) {
      state.lastNodAt = nowMs;
    }
    state.lastVoicedAt = nowMs;
  }
  const audioDrivingMouth = isSpeakingAudio && state.smoother.speaking && nowMs - state.lastVoicedAt < 90;
  const targetSpeakBlend = isSpeakingAudio ? (audioDrivingMouth ? 1 : 0.4) : 0;
  state.speakBlend = expLerp(state.speakBlend, targetSpeakBlend, 5.0, dtSec);

  // 2. Hand-drawn 4-frame viseme selection (`closed` | `mid` | `wide` | `round`)
  let targetMouthOpen = 0;
  let desiredFrame: SpeakingMouthFrame = 'closed';

  if (audioDrivingMouth) {
    const energy = Math.min(1, Math.pow(Math.max(0, state.smoother.smoothed * 1.18), 0.76));
    const syllableA = 0.5 + 0.5 * Math.sin(nowMs * 0.0135 + 0.3);
    const syllableB = 0.5 + 0.5 * Math.cos(nowMs * 0.0082 - 0.6);
    const articulation = 0.45 + 0.55 * (syllableA * 0.65 + syllableB * 0.35);
    targetMouthOpen = Math.min(1, energy * articulation);

    // Smooth vowel roundness oscillator picks between rounded 'Oh' and bright 'Mid/Wide'
    const roundWave = Math.sin(nowMs * 0.0056) * 0.6 + Math.cos(nowMs * 0.0097) * 0.4;

    if (targetMouthOpen < 0.14) {
      desiredFrame = 'closed';
    } else if (roundWave < -0.34 && targetMouthOpen < 0.72) {
      desiredFrame = 'round';
    } else if (targetMouthOpen > 0.56) {
      desiredFrame = 'wide';
    } else {
      desiredFrame = 'mid';
    }
  }

  state.mouthOpen = expLerp(state.mouthOpen, targetMouthOpen, audioDrivingMouth ? 22 : 16, dtSec);
  if (!audioDrivingMouth && state.mouthOpen < 0.015) {
    state.mouthOpen = 0;
  }

  // Enforce clean 2D animation viseme cadence (avoid jittery 1-frame flickers, close promptly on silence)
  if (!audioDrivingMouth) {
    if (state.mouthFrame !== 'closed') {
      state.mouthFrame = 'closed';
      state.lastMouthSwapAt = nowMs;
    }
  } else if (desiredFrame !== state.mouthFrame && nowMs - state.lastMouthSwapAt >= MIN_VISEME_HOLD_MS) {
    state.mouthFrame = desiredFrame;
    state.lastMouthSwapAt = nowMs;
  }

  // 3. Natural randomized single & occasional double blink (for hand-drawn blink overlay)
  let blinkAmount = 0;
  if (!prefersReduced && nowMs >= state.nextBlinkAt) {
    if (state.blinkPhase === 0) {
      state.blinkPhase = 1;
      state.isDoubleBlink = rand() < 0.18;
    }
    const elapsed = nowMs - state.nextBlinkAt;
    const closeDur = 58;
    const holdDur = 34;
    const openDur = 76;
    const singleDur = closeDur + holdDur + openDur;
    const gap = 120;
    const cycleDur = singleDur + gap;
    const localT = elapsed % cycleDur;
    const burstIdx = Math.floor(elapsed / cycleDur);

    if (burstIdx > (state.isDoubleBlink ? 1 : 0)) {
      blinkAmount = 0;
      state.blinkPhase = 0;
      const baseWait = isSpeakingAudio ? 2600 : 3200;
      state.nextBlinkAt = nowMs + baseWait + rand() * 3400;
    } else if (localT < closeDur) {
      const t = localT / closeDur;
      blinkAmount = t * t * (3 - 2 * t);
    } else if (localT < closeDur + holdDur) {
      blinkAmount = 1;
    } else if (localT < singleDur) {
      const t = 1 - (localT - closeDur - holdDur) / openDur;
      blinkAmount = t * t * (3 - 2 * t);
    }
  }

  // Soft warm aura behind mentor while speaking (damped, never flickers)
  const targetAura = !prefersReduced && isSpeakingAudio ? 0.28 + state.mouthOpen * 0.2 : 0;
  state.auraOpacity = expLerp(state.auraOpacity, targetAura, 4.0, dtSec);

  // 4. Calm, dignified grounded studio breathing & ultra-subtle emphasis nod
  //    (Uniform scale ONLY; zero cardboard side-to-side rocking!)
  let targetTx = 0;
  let targetTy = 0;
  let targetRot = 0;
  let targetScale = 1;

  if (!prefersReduced) {
    const isCalmPray = displayedAction === 'pray';
    const breathSpeed = isCalmPray ? 0.0009 : 0.00112;
    const breathWave = (1 - Math.cos(nowMs * breathSpeed)) * 0.5;

    const idleTy = -breathWave * (isCalmPray ? 1.1 : 1.9);
    const idleScale = 1 + breathWave * (isCalmPray ? 0.003 : 0.005);
    const idleTx = Math.sin(nowMs * 0.00052) * 0.35;
    const idleRot = Math.sin(nowMs * 0.00065) * 0.18;

    // Very gentle natural speech presence — calm head poise, no bobblehead rocking
    const speakTy = idleTy - state.mouthOpen * 0.65 + Math.sin(nowMs * 0.0026) * 0.35;
    const speakTx = Math.sin(nowMs * 0.00095) * 0.3;
    const speakRot = Math.sin(nowMs * 0.0012) * 0.28;
    const speakScale = idleScale + state.mouthOpen * 0.0014;

    const b = state.speakBlend;
    targetTx = idleTx + (speakTx - idleTx) * b;
    targetTy = idleTy + (speakTy - idleTy) * b;
    targetRot = idleRot + (speakRot - idleRot) * b;
    targetScale = idleScale + (speakScale - idleScale) * b;
  }

  state.tx = expLerp(state.tx, targetTx, 6.0, dtSec);
  state.ty = expLerp(state.ty, targetTy, 6.0, dtSec);
  state.rot = expLerp(state.rot, targetRot, 5.0, dtSec);
  state.scale = expLerp(state.scale, targetScale, 6.0, dtSec);

  // Front-view art has a separate neck pivot. Keep offsets proportional to
  // the sprite so the head stays joined at every viewport size.
  const nodT = Math.min(1, (nowMs - state.lastNodAt) / 600);
  const nod = Math.sin(Math.PI * nodT) ** 2;
  const tilt = 1.05 * Math.sin(nowMs * 0.0012) + 0.55 * Math.sin(nowMs * 0.0021);
  const drop = 0.18 * Math.sin(nowMs * 0.0016) + 0.73 * nod;
  state.headTilt = prefersReduced ? 0 : expLerp(state.headTilt, tilt, 5, dtSec);
  state.headDrop = prefersReduced ? 0 : expLerp(state.headDrop, drop, 13, dtSec);
  const isActivelySpeaking = audioDrivingMouth;

  return {
    face: {
      mouthFrame: state.mouthFrame,
      mouthOpen: state.mouthOpen,
      blinkAmount,
      auraOpacity: state.auraOpacity,
      isActivelySpeaking,
    },
    motion: {
      headTiltDeg: state.headTilt,
      headDropPercent: state.headDrop,
      translateX: state.tx,
      translateY: state.ty,
      rotateDeg: state.rot,
      scale: state.scale,
    },
  };
}

/**
 * Generates a natural synthetic speech RMS envelope for the in-app Action Sheet
 * "Preview talking mouth" button so users can inspect lip-sync & blinking on demand.
 */
export function sampleDemoSpeechRms(nowMs: number): number {
  const phrasePos = (nowMs % 3400) / 3400;
  if (phrasePos > 0.84) return 0;
  const syll =
    Math.abs(Math.sin(nowMs * 0.0115)) * 0.58 +
    Math.abs(Math.sin(nowMs * 0.0195 + 1.1)) * 0.32 +
    Math.abs(Math.cos(nowMs * 0.0062)) * 0.18;
  return Math.min(0.26, Math.max(0, syll * 0.22));
}

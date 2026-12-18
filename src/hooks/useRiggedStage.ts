import { useEffect, useRef, useState } from 'react';
import type { MentorAction } from '../../shared/types';
import {
  createInitialRigPhysics,
  POSE_STAGE_CALIBRATION,
  stepRigPhysics,
  type FacialRigState,
  type PoseStageCalibration,
  type SpeakingMouthFrame,
} from '../utils/mentorRigMath';

export {
  POSE_STAGE_CALIBRATION,
  type FacialRigState,
  type PoseStageCalibration,
  type SpeakingMouthFrame,
};

export const MENTOR_SPRITE_PATHS: Record<MentorAction, string> = {
  hero: '/assets/mentor/hero.webp?v=2',
  speaking_base: '/assets/mentor/speaking_closed.webp?v=5',
  thoughtful: '/assets/mentor/thoughtful.webp?v=2',
  compassionate: '/assets/mentor/compassionate.webp?v=2',
  teach: '/assets/mentor/action_teach.webp?v=2',
  lean_in: '/assets/mentor/action_lean_in.webp?v=3',
  approve: '/assets/mentor/action_approve.webp?v=2',
  open_hand: '/assets/mentor/action_open_hand.webp?v=2',
  pray: '/assets/mentor/action_pray.webp?v=2',
  rejoice: '/assets/mentor/action_rejoice.webp?v=2',
};

/**
 * Pixel-locked front-facing hand-illustrated lip-sync & blink frames derived directly from the
 * canonical front-view Bible Mentor model sheet. Every frame shares 100% identical hair, eyes,
 * ears, shoulders, robes, and belt so talking faces the user directly with zero identity shift.
 */
export const SPEAKING_FRAME_PATHS: Record<SpeakingMouthFrame, string> = {
  closed: '/assets/mentor/speaking_closed.webp?v=5',
  mid: '/assets/mentor/speaking_mid.webp?v=5',
  wide: '/assets/mentor/speaking_wide.webp?v=6',
  round: '/assets/mentor/speaking_round.webp?v=6',
};

export const SPEAKING_BLINK_OVERLAY_PATH = '/assets/mentor/speaking_blink_eyes.webp?v=5';

const ALL_SPRITE_URLS = Array.from(
  new Set([
    ...Object.values(MENTOR_SPRITE_PATHS),
    ...Object.values(SPEAKING_FRAME_PATHS),
    SPEAKING_BLINK_OVERLAY_PATH,
  ])
);

const decodedCache = new Map<string, Promise<boolean>>();

export function preloadAndDecodeSprite(src: string): Promise<boolean> {
  const existing = decodedCache.get(src);
  if (existing) return existing;

  const promise = new Promise<boolean>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    if (typeof img.decode === 'function') {
      img
        .decode()
        .then(() => resolve(true))
        .catch(() => resolve(false));
    } else {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
    }
  });

  decodedCache.set(src, promise);
  return promise;
}

export interface RiggedStageState {
  displayedAction: MentorAction;
  displayedSprite: string;
  previousAction: MentorAction | null;
  previousSprite: string | null;
  swapNonce: number;
  /** Only the front-facing pose has registered mouth and eye artwork. */
  isCanonicalRigPose: boolean;
  /** Initial mouth frame for first paint before rAF takes over */
  initialMouthFrame: SpeakingMouthFrame;
  headRef: React.RefObject<HTMLDivElement | null>;
  motionLayerRef: React.RefObject<HTMLDivElement | null>;
  auraRef: React.RefObject<HTMLDivElement | null>;
  blinkLayerRef: React.RefObject<HTMLImageElement | null>;
  setMouthFrameRef: (frame: SpeakingMouthFrame, el: HTMLImageElement | null) => void;
}

const CROSSFADE_MS = 180;
const SPEECH_POSE_HOLD_MS = 450;
const VISEME_LIST: SpeakingMouthFrame[] = ['closed', 'mid', 'wide', 'round'];

export function useRiggedStage(params: {
  action: MentorAction;
  getAudioRms?: () => number;
  isSpeakingAudio: boolean;
  reducedMotion: boolean;
}): RiggedStageState {
  const { action, getAudioRms, isSpeakingAudio, reducedMotion } = params;

  // Hold speaking pose briefly after audio pauses so sentence gaps never cause rapid pose flip-flopping
  const [holdSpeakingPose, setHoldSpeakingPose] = useState(isSpeakingAudio);
  useEffect(() => {
    if (isSpeakingAudio) {
      setHoldSpeakingPose(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setHoldSpeakingPose(false);
    }, SPEECH_POSE_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [isSpeakingAudio]);

  // Only the front view has hand-drawn speech frames.
  const desiredAction: MentorAction =
    isSpeakingAudio || holdSpeakingPose ? 'speaking_base' : action;
  const desiredSprite = MENTOR_SPRITE_PATHS[desiredAction] || MENTOR_SPRITE_PATHS.hero;

  const [stage, setStage] = useState<{
    displayedAction: MentorAction;
    displayedSprite: string;
    previousAction: MentorAction | null;
    previousSprite: string | null;
    swapNonce: number;
  }>({
    displayedAction: desiredAction,
    displayedSprite: desiredSprite,
    previousAction: null,
    previousSprite: null,
    swapNonce: 0,
  });

  const headRef = useRef<HTMLDivElement | null>(null);
  const motionLayerRef = useRef<HTMLDivElement | null>(null);
  const auraRef = useRef<HTMLDivElement | null>(null);
  const blinkLayerRef = useRef<HTMLImageElement | null>(null);
  const mouthFrameRefs = useRef<Record<SpeakingMouthFrame, HTMLImageElement | null>>({
    closed: null,
    mid: null,
    wide: null,
    round: null,
  });
  const lastAppliedFaceRef = useRef<{
    mouthFrame: SpeakingMouthFrame | null;
    blinkStr: string;
    auraStr: string;
  }>({ mouthFrame: null, blinkStr: '', auraStr: '' });

  const setMouthFrameRef = useRef((frame: SpeakingMouthFrame, el: HTMLImageElement | null) => {
    mouthFrameRefs.current[frame] = el;
    if (el) {
      // Force resync on mount of a newly rendered rig element
      lastAppliedFaceRef.current.mouthFrame = null;
    }
  }).current;

  const crossfadeTimerRef = useRef<number | null>(null);
  const physicsRef = useRef(
    createInitialRigPhysics(typeof performance !== 'undefined' ? performance.now() : 0)
  );
  const displayedActionRef = useRef<MentorAction>(desiredAction);

  useEffect(() => {
    displayedActionRef.current = stage.displayedAction;
    lastAppliedFaceRef.current.mouthFrame = null;
  }, [stage.displayedAction]);

  // Warm-cache all 10 mentor poses + all 4 pixel-locked talking & blink frames once
  useEffect(() => {
    for (const url of ALL_SPRITE_URLS) {
      void preloadAndDecodeSprite(url);
    }
  }, []);

  // Keep the previous pose visible until the next sprite is ready.
  useEffect(() => {
    if (desiredSprite === stage.displayedSprite && desiredAction === stage.displayedAction) {
      return;
    }

    let cancelled = false;
    void preloadAndDecodeSprite(desiredSprite).then((ok) => {
      if (cancelled || !ok) return;

      setStage((prev) => {
        if (prev.displayedSprite === desiredSprite && prev.displayedAction === desiredAction) {
          return prev;
        }
        if (reducedMotion) {
          return {
            displayedAction: desiredAction,
            displayedSprite: desiredSprite,
            previousAction: null,
            previousSprite: null,
            swapNonce: prev.swapNonce,
          };
        }

        return {
          displayedAction: desiredAction,
          displayedSprite: desiredSprite,
          previousAction: prev.displayedAction,
          previousSprite: prev.displayedSprite,
          swapNonce: prev.swapNonce + 1,
        };
      });

      if (crossfadeTimerRef.current) {
        window.clearTimeout(crossfadeTimerRef.current);
      }
      if (!reducedMotion) {
        crossfadeTimerRef.current = window.setTimeout(() => {
          setStage((prev) =>
            prev.previousSprite ? { ...prev, previousSprite: null, previousAction: null } : prev
          );
        }, CROSSFADE_MS + 35);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [desiredAction, desiredSprite, reducedMotion, stage.displayedAction, stage.displayedSprite]);

  useEffect(() => {
    return () => {
      if (crossfadeTimerRef.current) {
        window.clearTimeout(crossfadeTimerRef.current);
      }
    };
  }, []);

  // Unified zero-re-render physics loop: direct-DOM calm uniform breathing + hand-drawn viseme & blink updates
  useEffect(() => {
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');

    lastAppliedFaceRef.current = { mouthFrame: null, blinkStr: '', auraStr: '' };

    let rafId = 0;
    let lastFrame = -Infinity;
    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      // Idle motion only needs 30 fps.
      if (now - lastFrame < (isSpeakingAudio ? 15 : 32)) return;
      lastFrame = now;
      const prefersReduced = reducedMotion || motionPreference.matches;
      const rawRms = isSpeakingAudio && getAudioRms ? getAudioRms() : 0;
      const { face, motion } = stepRigPhysics(physicsRef.current, {
        nowMs: now,
        rawRms,
        isSpeakingAudio,
        displayedAction: displayedActionRef.current,
        prefersReduced,
      });

      const el = motionLayerRef.current;
      if (el) {
        const nextTransform = prefersReduced
          ? 'translate3d(0px, 0px, 0px)'
          : `translate3d(${motion.translateX.toFixed(2)}px, ${motion.translateY.toFixed(
              2
            )}px, 0px) rotate(${motion.rotateDeg.toFixed(2)}deg) scale(${motion.scale.toFixed(4)})`;
        if (el.style.transform !== nextTransform) {
          el.style.transform = nextTransform;
        }
      }

      if (headRef.current) {
        headRef.current.style.transform = prefersReduced
          ? 'none'
          : `translateY(${motion.headDropPercent.toFixed(3)}%) rotate(${motion.headTiltDeg.toFixed(2)}deg)`;
      }

      // Direct-DOM hand-drawn mouth viseme frame switching (zero React re-renders; strictly closed when silent)
      const activeMouthFrame: SpeakingMouthFrame = face.isActivelySpeaking
        ? face.mouthFrame
        : 'closed';

      if (lastAppliedFaceRef.current.mouthFrame !== activeMouthFrame) {
        let anyMounted = false;
        for (const frame of VISEME_LIST) {
          const img = mouthFrameRefs.current[frame];
          if (!img) continue;
          anyMounted = true;
          const active = frame === activeMouthFrame;
          img.style.opacity = active ? '1' : '0';
          img.style.zIndex = active ? '10' : '0';
        }
        if (anyMounted) {
          lastAppliedFaceRef.current.mouthFrame = activeMouthFrame;
        }
      }

      // Direct-DOM pixel-locked eye blink overlay
      const blinkEl = blinkLayerRef.current;
      if (blinkEl) {
        const blinkVal = !prefersReduced && face.blinkAmount > 0.02 ? face.blinkAmount : 0;
        const blinkStr = blinkVal === 0 ? '0' : blinkVal.toFixed(2);
        if (lastAppliedFaceRef.current.blinkStr !== blinkStr) {
          blinkEl.style.opacity = blinkStr;
          lastAppliedFaceRef.current.blinkStr = blinkStr;
        }
      }

      // Direct-DOM warm speaking aura
      const auraEl = auraRef.current;
      if (auraEl) {
        const auraVal = !prefersReduced && face.auraOpacity > 0.01 ? face.auraOpacity : 0;
        const auraStr = auraVal === 0 ? '0' : auraVal.toFixed(2);
        if (lastAppliedFaceRef.current.auraStr !== auraStr) {
          auraEl.style.opacity = auraStr;
          lastAppliedFaceRef.current.auraStr = auraStr;
        }
      }
    };

    // Pause the frame loop when the portrait scrolls out of view.
    const observer = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(rafId);
      if (entry.isIntersecting) rafId = requestAnimationFrame(tick);
    });
    if (motionLayerRef.current) observer.observe(motionLayerRef.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(rafId);
    };
  }, [getAudioRms, isSpeakingAudio, reducedMotion]);

  const isCanonicalRigPose = stage.displayedAction === 'speaking_base';
  const initialMouthFrame: SpeakingMouthFrame = 'closed';

  return {
    displayedAction: stage.displayedAction,
    displayedSprite: stage.displayedSprite,
    previousAction: stage.previousAction,
    previousSprite: stage.previousSprite,
    swapNonce: stage.swapNonce,
    isCanonicalRigPose,
    initialMouthFrame,
    motionLayerRef,
    headRef,
    auraRef,
    blinkLayerRef,
    setMouthFrameRef,
  };
}

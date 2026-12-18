import { memo } from 'react';
import type { MentorAction } from '../../shared/types';
import {
  POSE_STAGE_CALIBRATION,
  SPEAKING_BLINK_OVERLAY_PATH,
  SPEAKING_FRAME_PATHS,
  useRiggedStage,
  type SpeakingMouthFrame,
} from '../hooks/useRiggedStage';

export interface MentorAvatarProps {
  action: MentorAction;
  getAudioRms?: () => number;
  isSpeakingAudio?: boolean;
  reducedMotion?: boolean;
  interactive?: boolean;
  onTapReaction?: () => void;
  className?: string;
  size?: 'compact' | 'medium' | 'stage';
}

const VISEME_FRAMES: SpeakingMouthFrame[] = ['closed', 'mid', 'wide', 'round'];

function getCalibrationStyle(action: MentorAction, reducedMotion: boolean) {
  const cal = POSE_STAGE_CALIBRATION[action] || POSE_STAGE_CALIBRATION.hero;
  const tilt = reducedMotion ? 0 : cal.restTiltDeg;
  const offsetY = reducedMotion ? 0 : cal.offsetY;
  return {
    transform: `translate3d(0px, ${offsetY}px, 0px) scale(${cal.scale}) rotate(${tilt}deg)`,
    transformOrigin: '50% 100%',
  } as const;
}

export const MentorAvatar = memo(function MentorAvatar({
  action,
  getAudioRms,
  isSpeakingAudio = false,
  reducedMotion = false,
  interactive = false,
  onTapReaction,
  className = '',
  size = 'stage',
}: MentorAvatarProps) {
  const rig = useRiggedStage({
    action,
    getAudioRms,
    isSpeakingAudio,
    reducedMotion,
  });

  const sizeClasses =
    size === 'compact'
      ? 'w-28 sm:w-32'
      : size === 'medium'
        ? 'w-44 sm:w-52'
        : 'w-56 sm:w-64 lg:w-72';

  const currentCalStyle = getCalibrationStyle(rig.displayedAction, reducedMotion);
  const prevCalStyle = rig.previousAction
    ? getCalibrationStyle(rig.previousAction, reducedMotion)
    : undefined;

  const content = (
    <div
      className={`relative isolate aspect-[480/580] select-none [contain:layout_style] ${sizeClasses} ${className}`}
    >
      {/* Smoothly damped warm speaking aura (direct-DOM opacity, never re-renders or distorts surroundings) */}
      {!reducedMotion && (
        <div
          ref={rig.auraRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-[12%] rounded-full"
          style={{
            opacity: 0,
            background:
              'radial-gradient(circle, rgba(250,214,118,0.32) 0%, rgba(250,214,118,0.08) 48%, rgba(250,214,118,0) 74%)',
          }}
        />
      )}

      {/* Grounded soft floor shadow anchored beneath torso */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-[16%] bottom-0 h-8 rounded-full"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(23,28,23,0.44) 0%, rgba(23,28,23,0.14) 55%, rgba(23,28,23,0) 78%)',
        }}
      />

      {/* Posture and breathing apply to both the head and torso. */}
      <div
        ref={rig.motionLayerRef}
        className="relative h-full w-full"
        style={{ transformOrigin: '50% 100%', backfaceVisibility: 'hidden' }}
      >
        {/* Outgoing pose layer fading out smoothly during transitions */}
        {rig.previousSprite && rig.previousAction && !reducedMotion && (
          <div
            key={`prev-${rig.swapNonce}`}
            aria-hidden="true"
            className="animate-pose-out pointer-events-none absolute inset-0 z-10 h-full w-full"
          >
            <div className="h-full w-full" style={prevCalStyle}>
              <img
                src={rig.previousSprite}
                alt=""
                decoding="async"
                referrerPolicy="no-referrer"
                draggable={false}
                className="h-full w-full object-contain"
              />
            </div>
          </div>
        )}

        {/* Active pose layer */}
        <div
          key={`curr-${rig.swapNonce}`}
          className={`relative z-20 h-full w-full ${
            !reducedMotion && rig.swapNonce > 0 ? 'animate-pose-in' : ''
          }`}
        >
          <div className="relative h-full w-full" style={currentCalStyle}>
            {rig.isCanonicalRigPose ? (
              <>
                <img
                  src={SPEAKING_FRAME_PATHS.closed}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  className="mentor-torso pointer-events-none absolute inset-0 h-full w-full object-contain"
                />
                <div ref={rig.headRef} className="mentor-head absolute inset-0">
                  {VISEME_FRAMES.map((frame) => {
                    const isInitial = rig.initialMouthFrame === frame;
                    return (
                      <img
                        key={frame}
                        ref={(el) => rig.setMouthFrameRef(frame, el)}
                        src={SPEAKING_FRAME_PATHS[frame]}
                        alt={frame === 'closed' ? 'Bible Nova Voice mentor' : ''}
                        aria-hidden={frame !== 'closed'}
                        decoding="async"
                        fetchPriority={frame === 'closed' || frame === 'mid' ? 'high' : 'auto'}
                        referrerPolicy="no-referrer"
                        draggable={false}
                        className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                        style={{
                          opacity: isInitial ? 1 : 0,
                          zIndex: isInitial ? 10 : 0,
                        }}
                      />
                    );
                  })}

                  {/* Pixel-locked hand-illustrated eye-blink overlay (blinks smoothly during idle & speech!) */}
                  {!reducedMotion && (
                    <img
                      ref={rig.blinkLayerRef}
                      src={SPEAKING_BLINK_OVERLAY_PATH}
                      alt=""
                      aria-hidden="true"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      draggable={false}
                      className="pointer-events-none absolute inset-0 z-20 h-full w-full object-contain"
                      style={{ opacity: 0 }}
                    />
                  )}
                </div>
              </>
            ) : (
              <img
                src={rig.displayedSprite}
                alt="Bible Nova Voice mentor"
                decoding="async"
                fetchPriority="high"
                referrerPolicy="no-referrer"
                draggable={false}
                className="pointer-events-none relative z-10 h-full w-full object-contain"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (interactive && onTapReaction) {
    return (
      <button
        type="button"
        onClick={onTapReaction}
        aria-label="Greet your Bible mentor"
        className="group relative inline-flex items-end justify-center rounded-3xl transition-transform duration-200 hover:scale-[1.012] active:scale-[0.988] focus-visible:outline-2 focus-visible:outline-[#D4AE68]"
      >
        {content}
      </button>
    );
  }

  return content;
});

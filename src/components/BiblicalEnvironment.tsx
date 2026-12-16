import { memo, useEffect, useState } from 'react';
import type { EnvironmentMeta } from '../../shared/types';

interface BiblicalEnvironmentProps {
  environment: EnvironmentMeta;
  animationsEnabled: boolean;
  reducedMotion: boolean;
  className?: string;
  fixedBackdrop?: boolean;
}

export const BiblicalEnvironment = memo(function BiblicalEnvironment({
  environment,
  animationsEnabled,
  reducedMotion,
  className = '',
  fixedBackdrop = false,
}: BiblicalEnvironmentProps) {
  const [loadedSrc, setLoadedSrc] = useState(environment.imagePath);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (loadedSrc === environment.imagePath) return;
    let cancelled = false;
    const img = new Image();
    img.decoding = 'async';
    img.src = environment.imagePath;
    img.onload = () => {
      if (!cancelled) setLoadedSrc(environment.imagePath);
    };
    img.onerror = () => {
      if (!cancelled) setFailed(true);
    };
    return () => {
      cancelled = true;
    };
  }, [environment.imagePath, loadedSrc]);

  const showMotion = animationsEnabled && !reducedMotion;

  return (
    <div
      className={`pointer-events-none ${
        fixedBackdrop ? 'fixed inset-0 z-0' : 'absolute inset-0'
      } overflow-hidden select-none [contain:strict] ${className}`}
      aria-hidden="true"
    >
      {/* Radiant full-bleed illustrated biblical landscape */}
      {!failed ? (
        <img
          src={loadedSrc}
          alt=""
          decoding="async"
          fetchPriority="high"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover object-center transition-opacity duration-500 brightness-[1.05] saturate-[1.06]"
        />
      ) : (
        <div className="h-full w-full bg-gradient-to-b from-[#6C8968] via-[#BFA972] to-[#343E25]" />
      )}

      {/* Subtle environment-specific lightweight animations (overscanned, zero moving blur filters) */}
      {showMotion && (environment.animationKind === 'garden' || environment.animationKind === 'hills') && (
        <>
          <div
            className="animate-cloud-drift absolute -inset-x-16 -top-6 h-36"
            style={{
              background:
                'radial-gradient(65% 100% at 50% 0%, rgba(255,246,214,0.22) 0%, rgba(255,246,214,0) 75%)',
            }}
          />
          <div className="animate-dust-float absolute left-[18%] top-[28%] h-1.5 w-1.5 rounded-full bg-[#FFE49A]/80" />
          <div
            className="animate-dust-float absolute left-[68%] top-[34%] h-1.5 w-1.5 rounded-full bg-[#FFF7DC]/75"
            style={{ animationDelay: '2.4s' }}
          />
          <div
            className="animate-dust-float absolute left-[44%] top-[46%] h-1.5 w-1.5 rounded-full bg-[#F5C451]/65"
            style={{ animationDelay: '5.1s' }}
          />
        </>
      )}

      {showMotion && environment.animationKind === 'jerusalem' && (
        <>
          <div
            className="animate-cloud-drift absolute -inset-x-16 top-0 h-40"
            style={{
              background:
                'radial-gradient(65% 100% at 50% 0%, rgba(245,196,81,0.20) 0%, rgba(245,196,81,0) 75%)',
            }}
          />
          <div className="animate-dust-float absolute left-[25%] top-[32%] h-1.5 w-1.5 rounded-full bg-[#FFE49A]/70" />
          <div
            className="animate-dust-float absolute left-[72%] top-[40%] h-1 w-1 rounded-full bg-[#FFE49A]/60"
            style={{ animationDelay: '3.2s' }}
          />
        </>
      )}

      {showMotion && environment.animationKind === 'waters' && (
        <div
          className="animate-water-shimmer absolute -inset-x-16 bottom-[24%] h-24"
          style={{
            background:
              'radial-gradient(45% 65% at 50% 50%, rgba(255,246,220,0.24) 0%, rgba(255,246,220,0) 75%)',
          }}
        />
      )}

      {showMotion && environment.animationKind === 'sanctuary' && (
        <div
          className="animate-candle-flicker absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 68% 54%, rgba(246, 203, 91, 0.28) 0%, rgba(246, 203, 91, 0.07) 38%, transparent 66%)',
          }}
        />
      )}

      {showMotion && environment.animationKind === 'stars' && (
        <>
          <div className="animate-star-twinkle absolute left-[22%] top-[14%] h-1 w-1 rounded-full bg-[#FFF7DF]" />
          <div
            className="animate-star-twinkle absolute left-[54%] top-[10%] h-1.5 w-1.5 rounded-full bg-[#FFE49A]"
            style={{ animationDelay: '1.3s' }}
          />
          <div
            className="animate-star-twinkle absolute left-[78%] top-[18%] h-1 w-1 rounded-full bg-[#FFF7DF]"
            style={{ animationDelay: '2.7s' }}
          />
        </>
      )}

      {/* Clean canopy scrim at top only so white brand bar reads crisply, leaving sunlit landscape radiant */}
      <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#1D2614]/78 via-[#1D2614]/34 to-transparent" />
      {/* Gentle olive grounding scrim at very bottom */}
      <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#1D2614]/82 via-[#1D2614]/28 to-transparent" />
    </div>
  );
});

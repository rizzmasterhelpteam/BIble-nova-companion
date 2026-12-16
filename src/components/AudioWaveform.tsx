import { memo, useEffect, useRef } from 'react';

const BAR_COUNT = 16;
const BAR_INDICES = Array.from({ length: BAR_COUNT }, (_, i) => i);

export interface AudioWaveformProps {
  active: boolean;
  getEnergy: () => number;
  reducedMotion?: boolean;
  label?: string;
}

export const AudioWaveform = memo(function AudioWaveform({
  active,
  getEnergy,
  reducedMotion = false,
  label = 'Audio level',
}: AudioWaveformProps) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

  // Direct-DOM waveform bar updates (zero 60Hz React re-renders while talking)
  useEffect(() => {
    const resetBars = () => {
      for (let i = 0; i < BAR_COUNT; i++) {
        const el = barRefs.current[i];
        if (!el) continue;
        el.style.transform = 'scaleY(0.12)';
        el.style.opacity = '0.28';
      }
    };

    if (!active) {
      resetBars();
      return;
    }

    let rafId = 0;
    const prev = new Array<number>(BAR_COUNT).fill(0.08);

    const loop = (now: number) => {
      const rawEnergy = Math.max(0, Math.min(1, getEnergy()));
      const normalized = rawEnergy > 0.01 ? Math.min(1, (rawEnergy - 0.01) / 0.22) : 0;

      for (let i = 0; i < BAR_COUNT; i++) {
        const centerDist = Math.abs(i - (BAR_COUNT - 1) / 2) / ((BAR_COUNT - 1) / 2);
        const envelope = 1 - centerDist * 0.55;
        const harmonic = reducedMotion ? 1 : 0.72 + 0.28 * Math.sin(now * 0.011 + i * 0.85);
        const target =
          normalized > 0.01 ? Math.min(1, 0.1 + normalized * envelope * harmonic * 0.92) : 0.08;
        const smoothing = target > prev[i] ? 0.38 : 0.2;
        prev[i] = prev[i] + (target - prev[i]) * smoothing;

        const el = barRefs.current[i];
        if (el) {
          const level = Math.max(0.12, prev[i]);
          el.style.transform = `scaleY(${level.toFixed(3)})`;
          el.style.opacity = (0.55 + level * 0.45).toFixed(2);
        }
      }
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [active, getEnergy, reducedMotion]);

  return (
    <div
      className="flex h-9 items-center justify-center gap-1"
      role="img"
      aria-label={label}
      data-testid="audio-waveform"
    >
      {BAR_INDICES.map((idx) => (
        <span
          key={idx}
          ref={(el) => {
            barRefs.current[idx] = el;
          }}
          className="w-1 rounded-full bg-gradient-to-t from-[#D99216] via-[#F5C045] to-[#FFF3C4]"
          style={{
            height: '32px',
            transform: 'scaleY(0.12)',
            opacity: 0.28,
          }}
        />
      ))}
    </div>
  );
});

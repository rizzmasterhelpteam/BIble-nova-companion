import { useEffect, useState } from 'react';

const BAR_COUNT = 16;
const RESTING_BARS = new Array<number>(BAR_COUNT).fill(0.08);

export function useAudioLevel(params: {
  active: boolean;
  getEnergy: () => number;
  reducedMotion?: boolean;
}): number[] {
  const { active, getEnergy, reducedMotion = false } = params;
  const [bars, setBars] = useState<number[]>(RESTING_BARS);

  useEffect(() => {
    if (!active) {
      setBars(RESTING_BARS);
      return;
    }

    let rafId = 0;
    const prev = new Array<number>(BAR_COUNT).fill(0.08);

    const loop = (now: number) => {
      const rawEnergy = Math.max(0, Math.min(1, getEnergy()));
      const normalized = rawEnergy > 0.01 ? Math.min(1, (rawEnergy - 0.01) / 0.22) : 0;

      const next = new Array<number>(BAR_COUNT);
      for (let i = 0; i < BAR_COUNT; i++) {
        // Gentle bell curve across 16 bars driven purely by real audio energy
        const centerDist = Math.abs(i - (BAR_COUNT - 1) / 2) / ((BAR_COUNT - 1) / 2);
        const envelope = 1 - centerDist * 0.55;
        const harmonic = reducedMotion
          ? 1
          : 0.72 + 0.28 * Math.sin(now * 0.011 + i * 0.85);
        const target = normalized > 0.01 ? Math.min(1, 0.1 + normalized * envelope * harmonic * 0.92) : 0.08;
        const smoothing = target > prev[i] ? 0.38 : 0.2;
        prev[i] = prev[i] + (target - prev[i]) * smoothing;
        next[i] = prev[i];
      }
      setBars(next);
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [active, getEnergy, reducedMotion]);

  return bars;
}

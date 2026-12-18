import { startTransition, useCallback, useState, type SetStateAction } from 'react';

// Only navigation runs in a transition. Typing, live captions and the mentor rig
// must stay responsive and must never trigger a screen snapshot.
export function changeScreen(update: () => void) {
  if (
    typeof document === 'undefined' ||
    document.hidden ||
    !document.startViewTransition ||
    document.querySelector('#root .reduced-motion') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    update();
    return;
  }
  startTransition(update);
}

export function useScreenState<T>(initial: T | (() => T)) {
  const [value, setValue] = useState(initial);
  const navigate = useCallback((next: SetStateAction<T>) => {
    changeScreen(() => setValue(next));
  }, []);
  return [value, navigate] as const;
}

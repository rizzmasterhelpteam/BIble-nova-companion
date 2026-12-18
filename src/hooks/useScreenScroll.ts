import { useLayoutEffect } from 'react';

// Reset only when entering a different screen, never on edits or new messages.
export function useScreenScroll(screen: string | number | null) {
  useLayoutEffect(() => {
    document.querySelector('.app-content')?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  }, [screen]);
}

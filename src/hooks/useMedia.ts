// Follows a CSS media query, for the few places where phones need different markup, not only different styles.

import { useCallback, useSyncExternalStore } from 'react';

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', onChange);
      return () => m.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

/** Same width as Tailwind's `max-sm`. */
export const usePhone = () => useMedia('(max-width: 639.98px)');

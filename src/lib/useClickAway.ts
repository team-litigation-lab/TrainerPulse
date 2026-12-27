import { useEffect, type RefObject } from 'react';

/** While `on`, a click anywhere but inside these closes what is open. It is seen on its way down, because many buttons and rows keep their clicks to themselves. */
export function useClickAway(on: boolean, inside: RefObject<Element>[], close: () => void) {
  useEffect(() => {
    if (!on) return;
    const off = (e: MouseEvent) => { if (!inside.some((r) => r.current?.contains(e.target as Node))) close(); };
    document.addEventListener('click', off, true);
    return () => document.removeEventListener('click', off, true);
  }, [on]);
}

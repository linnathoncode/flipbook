import { useEffect, useRef, useState, type RefObject } from 'react';

/** How far to pull before letting go syncs, and how far the page follows. */
const TRIGGER_PX = 70;
const MAX_PX = 110;
const RESISTANCE = 0.45;

/** Pulling the page down from its top runs `onPull`. Answers how far it is pulled now. */
export function usePullToSync(scroller: RefObject<HTMLElement>, onPull: () => void): { pulled: number; ready: boolean } {
  const [pulled, setPulled] = useState(0);
  const latest = useRef(onPull);
  latest.current = onPull;

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    let from: { x: number; y: number } | undefined;
    let distance = 0;
    const set = (next: number) => {
      distance = next;
      setPulled(next);
    };
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      from = element.scrollTop <= 0 && event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : undefined;
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!from || !touch) return;
      const down = touch.clientY - from.y;
      // Going up or sideways first is a scroll, and stays one.
      if (distance === 0 && (down <= 0 || Math.abs(touch.clientX - from.x) > down)) {
        from = undefined;
        return;
      }
      if (event.cancelable) event.preventDefault();
      set(Math.max(0, Math.min(MAX_PX, down * RESISTANCE)));
    };
    const end = () => {
      if (distance >= TRIGGER_PX) latest.current();
      from = undefined;
      set(0);
    };
    const cancel = () => {
      from = undefined;
      set(0);
    };
    element.addEventListener('touchstart', start, { passive: true });
    element.addEventListener('touchmove', move, { passive: false });
    element.addEventListener('touchend', end);
    element.addEventListener('touchcancel', cancel);
    return () => {
      element.removeEventListener('touchstart', start);
      element.removeEventListener('touchmove', move);
      element.removeEventListener('touchend', end);
      element.removeEventListener('touchcancel', cancel);
    };
  }, [scroller]);

  return { pulled, ready: pulled >= TRIGGER_PX };
}

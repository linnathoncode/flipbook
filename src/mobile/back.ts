/** What the phone's back button closes: whatever was opened last, one thing per press. */
import { useEffect, useRef } from 'react';

type Close = () => void;
const open: Close[] = [];

/** Answers false when nothing is open, so the app can leave the screen. */
export function goBack(): boolean {
  const close = open.at(-1);
  close?.();
  return close !== undefined;
}

export function onBack(close: Close): () => void {
  open.push(close);
  return () => {
    const index = open.lastIndexOf(close);
    if (index >= 0) open.splice(index, 1);
  };
}

/** While `active`, the back button runs `close`. */
export function useBack(active: boolean, close: Close): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => (active ? onBack(() => latest.current()) : undefined), [active]);
}

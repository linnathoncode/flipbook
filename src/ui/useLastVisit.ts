import { useEffect, useState } from 'react';

const STORAGE_KEY = 'flipbook:last-visit';

/**
 * When the user last opened Flipbook, so trades since then can be marked new.
 * Undefined on a first visit (nothing is new) or when storage is unavailable.
 */
export function useLastVisit(): string | undefined {
  const [previous] = useState(readLastVisit);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, new Date().toISOString());
    } catch {
      // Without storage every visit is a first visit; nothing gets a NEW tag.
    }
  }, []);

  return previous;
}

function readLastVisit(): string | undefined {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    // Words are made from it now, so anything that isn't a time counts as a first visit.
    return saved !== null && Number.isFinite(Date.parse(saved)) ? saved : undefined;
  } catch {
    return undefined;
  }
}

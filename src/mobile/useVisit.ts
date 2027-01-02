import { useEffect, useState } from 'react';
import { nextVisit, type Visit } from '../domain/today';

const KEY = 'flipbook:visit';
/** What the app saved before it kept visits; opening after the update still knows when you last looked. */
const OLD_KEY = 'flipbook:last-visit';

/**
 * When the last visit ended. The app stays alive in the background for days, so coming back to it counts
 * as opening it, and `onReturn` runs then.
 */
export function useVisit(onReturn: () => void): string | undefined {
  const [visit, setVisit] = useState(start);

  useEffect(() => {
    const change = () => {
      if (document.visibilityState === 'hidden') {
        save({ ...read(), seenAt: new Date().toISOString() });
        return;
      }
      setVisit(start());
      onReturn();
    };
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, [onReturn]);

  return visit.since;
}

function start(): Visit {
  const visit = nextVisit(read(), new Date());
  save(visit);
  return visit;
}

function read(): Visit | undefined {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return JSON.parse(saved) as Visit;
    const old = localStorage.getItem(OLD_KEY);
    return old ? { seenAt: old } : undefined;
  } catch {
    return undefined;
  }
}

function save(visit: Visit): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(visit));
  } catch {
    // Without storage every visit is a first visit, and Today shows recent profit instead of news.
  }
}

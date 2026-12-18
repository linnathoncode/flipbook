import { useCallback, useEffect, useRef, useState } from 'react';
import { loadJournal, type Journal } from '../app/actions';
import { onJournalUpdated, onPricing, requestSync } from '../app/messages';
import { errorText, isSyncStale, type PricingProgress } from '../app/sync';

const PRICING_LINGER_MS = 900;

export type SyncState = { kind: 'idle' } | { kind: 'syncing' } | { kind: 'failed'; error: string };

/**
 * Loads the journal, reloads it when the background worker syncs,
 * and syncs once on open if the data is stale.
 */
export function useJournal() {
  const [journal, setJournal] = useState<Journal>();
  const [error, setError] = useState<string>();
  const [syncState, setSyncState] = useState<SyncState>({ kind: 'idle' });
  /** Set while held items are being priced, whoever started it. */
  const [pricing, setPricing] = useState<PricingProgress>();
  const syncedOnOpen = useRef(false);

  // Coalesced: a pricing pass reports once per item, and each report used to start its own
  // full journal load (and matcher run) in parallel. Now at most one load runs, and calls that
  // arrive meanwhile share a single follow-up load that sees all of their changes.
  const loading = useRef<Promise<void> | undefined>(undefined);
  const again = useRef(false);
  const refresh = useCallback((): Promise<void> => {
    if (loading.current) {
      again.current = true;
      return loading.current;
    }
    const run = async () => {
      do {
        again.current = false;
        try {
          setJournal(await loadJournal());
          setError(undefined);
        } catch (cause) {
          setError(errorText(cause));
        }
      } while (again.current);
      loading.current = undefined;
    };
    loading.current = run();
    return loading.current;
  }, []);

  const run = useCallback(async (forcePrices: boolean, pricesOnly = false) => {
    setSyncState({ kind: 'syncing' });
    try {
      await requestSync({ openTabIfNeeded: true, forcePrices, pricesOnly });
      setSyncState({ kind: 'idle' });
    } catch (cause) {
      setSyncState({ kind: 'failed', error: errorText(cause) });
    }
    await refresh();
  }, [refresh]);

  const sync = useCallback(() => run(false), [run]);
  /** Refreshes held-item prices without re-syncing trade history or stall listings. */
  const refreshPrices = useCallback(() => run(true, true), [run]);

  useEffect(() => {
    void refresh();
    let clearing: ReturnType<typeof setTimeout> | undefined;
    const stopPricing = onPricing((progress) => {
      clearTimeout(clearing);
      setPricing(progress);
      // Linger on the last page long enough for its turn to land.
      if (progress.done >= progress.total) clearing = setTimeout(() => setPricing(undefined), PRICING_LINGER_MS);
      // Each price is already saved; reloading shows it in its row.
      if (progress.done > 0) void refresh();
    });
    const stopUpdates = onJournalUpdated(() => void refresh());
    return () => {
      clearTimeout(clearing);
      stopPricing();
      stopUpdates();
    };
  }, [refresh]);

  useEffect(() => {
    if (syncedOnOpen.current) return;
    syncedOnOpen.current = true;
    isSyncStale().then(
      (stale) => stale && void sync(),
      (cause: unknown) => setError(errorText(cause)),
    );
  }, [sync]);

  return { journal, error, refresh, sync, refreshPrices, syncState, pricing };
}

import { useCallback, useEffect, useState } from 'react';
import type { MarketCheckOptions } from '../app/buyNext';
import { onMarketChecking, requestMarketCheck } from '../app/messages';
import { errorText, type PricingProgress } from '../app/sync';
import type { MarketCheck } from '../domain/buyNext';
import { loadChecks } from '../io/marketStore';

export interface BuyNextState {
  checks: MarketCheck[];
  /** Set while CSFloat is being asked, also when another tab started it. */
  progress?: PricingProgress;
  note?: string;
  error?: string;
  run: (options: MarketCheckOptions) => void;
}

/** Lives in App, so a check carries on while the user looks at another page. */
export function useBuyNext(): BuyNextState {
  const [checks, setChecks] = useState<MarketCheck[]>([]);
  const [progress, setProgress] = useState<PricingProgress>();
  const [result, setResult] = useState<{ note?: string; error?: string }>({});
  const reload = useCallback(() => loadChecks().then(setChecks, () => undefined), []);

  useEffect(() => {
    void reload();
    return onMarketChecking((next) => {
      setProgress(next.done >= next.total ? undefined : next);
      void reload();
    });
  }, [reload]);

  const run = useCallback((options: MarketCheckOptions) => {
    setResult({});
    setProgress({ done: 0, total: 1 });
    requestMarketCheck(options).then(
      (outcome) => setResult({
        note: outcome.status === 'paused' ? 'CSFloat asked for a break, so this is what came in before. Try again in half an hour.'
          : outcome.checked === 0 ? 'Everything on your list was checked within the hour.' : undefined,
      }),
      (cause: unknown) => setResult({ error: errorText(cause) }),
    ).finally(() => {
      setProgress(undefined);
      void reload();
    });
  }, [reload]);

  return { checks, progress, run, ...result };
}

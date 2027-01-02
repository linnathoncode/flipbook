import { useState } from 'react';
import { lockManualMatch } from '../../app/actions';
import { errorText } from '../../app/sync';
import type { UnmatchedEntry } from '../../domain/journal';
import { buildFlip, centsToDollars } from '../../domain/profit';
import { formatFloat, formatMoney, formatSignedMoney } from '../../ui/format';
import { itemTitle } from '../../ui/components/shared';
import { phoneDate } from '../words';

const FIRST = 2;

/** A sale that could be more than one of your buys. Picking one makes it a flip. */
export function PairCard({ entry, feeRate, onPaired, onFailed }: {
  entry: UnmatchedEntry;
  feeRate: number;
  onPaired: (name: string) => void;
  onFailed: (text: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const { sell, candidates } = entry;
  const title = itemTitle(sell.item, sell.source);
  const choose = async (buyId: string) => {
    setBusy(true);
    try {
      await lockManualMatch(sell.id, buyId);
      onPaired(title.name);
    } catch (cause) {
      onFailed(errorText(cause));
      setBusy(false);
    }
  };
  const shown = all ? candidates : candidates.slice(0, FIRST);
  return (
    <section className="need">
      <h3>Which {title.name}{title.detail ? ` ${title.detail}` : ''} did you sell for {formatMoney(centsToDollars(sell.priceCents))}?</h3>
      <p>Sold {phoneDate(sell.at)}. Pick the buy it came from.</p>
      <div className="picks">
        {shown.map((buy) => {
          const flip = buildFlip({ sellId: sell.id, buyId: buy.id, confidence: 'manual' }, buy, sell, feeRate);
          return (
            <button key={buy.id} type="button" className="pick" disabled={busy} onClick={() => void choose(buy.id)}>
              <b>{formatMoney(flip.buyPrice)}</b>
              <span>{phoneDate(buy.at)}{buy.item.floatValue !== undefined && `, ${formatFloat(buy.item.floatValue)}`}</span>
              <span>nets {formatSignedMoney(flip.netProfit)}</span>
            </button>
          );
        })}
      </div>
      {candidates.length > shown.length && <button type="button" className="more" onClick={() => setAll(true)}>Show all {candidates.length} buys</button>}
    </section>
  );
}

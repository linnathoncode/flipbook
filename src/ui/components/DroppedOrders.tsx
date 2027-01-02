import { useState, type CSSProperties } from 'react';
import { dismissOrder } from '../../app/buyOrders';
import { requestPutBack } from '../../app/messages';
import { errorText } from '../../app/sync';
import type { DroppedOrder } from '../../domain/buyOrders';
import { CSFLOAT_ORIGIN } from '../../io/csfloatSync';
import { centsToDollars } from '../../domain/profit';
import type { Item } from '../../domain/types';
import { formatMoney } from '../format';
import { canPutBack, orderStory, orderSummary, putBackLabel } from '../orderWords';
import { rarityColor } from '../rarity';
import { Glyph } from './Glyph';
import { SteamImage } from './SheetCells';

interface Props {
  dropped: DroppedOrder[];
  /** A copy you've owned of what an order was for, for its picture. */
  pictureOf?: (dropped: DroppedOrder) => Item | undefined;
  onChange: () => Promise<void>;
  onResult: (text: string) => void;
}

/** Sits above every page until each order is put back or dismissed. */
export function DroppedOrders({ dropped, pictureOf, onChange, onResult }: Props) {
  if (dropped.length === 0) return null;
  return (
    <section className="dropped-orders" aria-label="Dropped buy orders">
      {dropped.map((order) => <DroppedOrderRow key={order.tradeIds.join()} dropped={order} item={pictureOf?.(order)} onChange={onChange} onResult={onResult} />)}
    </section>
  );
}

/** What the buttons of a dropped order do. The phone draws its own card around them. */
export function useDroppedOrder({ dropped, onChange, onResult }: { dropped: DroppedOrder } & Pick<Props, 'onChange' | 'onResult'>) {
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<string | undefined>) => {
    setBusy(true);
    try {
      const result = await work();
      if (result) onResult(result);
    } catch (cause) {
      onResult(errorText(cause));
    }
    await onChange();
    setBusy(false);
  };

  const putBack = () => run(async () => {
    const outcome = await requestPutBack(dropped.tradeIds);
    if (outcome.status === 'placed') return `Your buy order is back: ${orderSummary(dropped)}.`;
    if (outcome.status === 'already') return 'That order was already dealt with, so nothing was placed.';
    // The row itself says what went wrong.
    return undefined;
  });
  const dismiss = () => run(async () => {
    await dismissOrder(dropped.tradeIds);
    return undefined;
  });

  const placing = busy || dropped.status === 'placing';
  const offered = dropped.status !== 'unsure' && canPutBack(dropped);
  return { placing, offered, putBack, dismiss };
}

/** The order, the sale that fell through, and the gap it left. */
export function DropSteps({ dropped }: { dropped: DroppedOrder }) {
  return (
    <ol className="chain" aria-hidden="true">
      <li><Glyph name="order" /><b>Order</b><span className="num">{formatMoney(centsToDollars(dropped.order.priceCents))}</span></li>
      <li className="bad"><Glyph name="close" /><b>Sale {dropped.tradeState}</b></li>
      <li className="gone"><Glyph name="order" /><b>Order gone</b></li>
    </ol>
  );
}

function DroppedOrderRow({ dropped, item, onChange, onResult }: { dropped: DroppedOrder; item?: Item } & Pick<Props, 'onChange' | 'onResult'>) {
  const { placing, offered, putBack, dismiss } = useDroppedOrder({ dropped, onChange, onResult });
  return (
    <div className="dropped-order">
      {item && <span className="tile" style={{ '--r': rarityColor(item) ?? 'var(--rule)' } as CSSProperties} aria-hidden="true"><SteamImage iconUrl={item.iconUrl} width={128} height={96} /></span>}
      <div className="dropped-words" role="status">
        <b>{dropped.itemName}{dropped.units > 1 && ` ×${dropped.units}`}</b>
        <span className="sr">Buy order dropped. {orderStory(dropped)}</span>
        {/* What to do about these two can't be drawn, so it stays in words. */}
        {dropped.status === 'unsure' && <p className="note flush">CSFloat didn't give a clear answer, so this order may be back already. Look at your buy orders on CSFloat, or sync in a few minutes and flipbook checks again.</p>}
        {!canPutBack(dropped) && <p className="note flush">It had its own conditions, which flipbook can't copy safely, so put it back on CSFloat.</p>}
        {dropped.problem && dropped.status !== 'unsure' && <p className="dropped-problem" role="alert">{dropped.problem}</p>}
      </div>
      <DropSteps dropped={dropped} />
      <div className="dropped-actions">
        {offered
          ? <button className="btn pri" onClick={() => void putBack()} disabled={placing}>{placing ? 'Asking CSFloat…' : putBackLabel(dropped)}</button>
          : <a className="btn" href={CSFLOAT_ORIGIN} target="_blank" rel="noreferrer">Open CSFloat</a>}
        <button className="btn ghost" onClick={() => void dismiss()} disabled={placing}>Dismiss</button>
      </div>
    </div>
  );
}

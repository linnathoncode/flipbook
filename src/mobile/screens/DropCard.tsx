import type { DroppedOrder } from '../../domain/buyOrders';
import type { Item } from '../../domain/types';
import { CSFLOAT_ORIGIN } from '../../io/csfloatSync';
import { DropSteps, useDroppedOrder } from '../../ui/components/DroppedOrders';
import { canPutBack, orderStory, putBackLabel } from '../../ui/orderWords';
import { Picture } from './parts';

/** A buy order that CSFloat dropped: the order, the sale that fell through, and the gap it left. */
export function DropCard({ dropped, item, onChange, onResult }: {
  dropped: DroppedOrder;
  /** A copy you've owned, for its picture. */
  item?: Item;
  onChange: () => Promise<void>;
  onResult: (text: string) => void;
}) {
  const { placing, offered, putBack, dismiss } = useDroppedOrder({ dropped, onChange, onResult });
  return (
    <section className="need" aria-label="Dropped buy order">
      <div className="need-head">
        {item && <Picture item={item} />}
        <h3>{dropped.itemName}{dropped.units > 1 && ` ×${dropped.units}`}</h3>
      </div>
      <p className="sr" role="status">{orderStory(dropped)}</p>
      <DropSteps dropped={dropped} />
      {/* What to do about these two can't be drawn, so it stays in words. */}
      {dropped.status === 'unsure' && <p>CSFloat didn't give a clear answer, so this order may be back already. Look at your buy orders on CSFloat, or sync in a few minutes and flipbook checks again.</p>}
      {!canPutBack(dropped) && <p>It had its own conditions, which flipbook can't copy safely, so put it back on CSFloat.</p>}
      {dropped.problem && dropped.status !== 'unsure' && <p className="neg" role="alert">{dropped.problem}</p>}
      <div className="need-actions">
        {offered
          ? <button type="button" className="btn pri" onClick={() => void putBack()} disabled={placing}>{placing ? 'Asking CSFloat…' : putBackLabel(dropped)}</button>
          : <a className="btn" href={CSFLOAT_ORIGIN} target="_blank" rel="noreferrer">Open CSFloat</a>}
        <button type="button" className="btn ghost" onClick={() => void dismiss()} disabled={placing}>Dismiss</button>
      </div>
    </section>
  );
}

import { useState } from 'react';
import { dismissOrder } from '../../app/buyOrders';
import { requestPutBack } from '../../app/messages';
import { errorText } from '../../app/sync';
import type { DroppedOrder } from '../../domain/buyOrders';
import { CSFLOAT_ORIGIN } from '../../io/csfloatSync';
import { canPutBack, orderStory, orderSummary, putBackLabel } from '../orderWords';

interface Props {
  dropped: DroppedOrder[];
  onChange: () => Promise<void>;
  onResult: (text: string) => void;
}

/** Sits above every page until each order is put back or dismissed. */
export function DroppedOrders({ dropped, onChange, onResult }: Props) {
  if (dropped.length === 0) return null;
  return (
    <section className="dropped-orders" aria-label="Dropped buy orders">
      {dropped.map((order) => <DroppedOrderRow key={order.tradeIds.join()} dropped={order} onChange={onChange} onResult={onResult} />)}
    </section>
  );
}

/** What the buttons of a dropped order do. The phone draws its own card around them. */
export function useDroppedOrder({ dropped, onChange, onResult }: { dropped: DroppedOrder } & Omit<Props, 'dropped'>) {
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

function DroppedOrderRow({ dropped, onChange, onResult }: { dropped: DroppedOrder } & Omit<Props, 'dropped'>) {
  const { placing, offered, putBack, dismiss } = useDroppedOrder({ dropped, onChange, onResult });
  return (
    <div className="dropped-order">
      <div role="status">
        <b>Buy order dropped: {orderSummary(dropped)}</b>
        <p className="note flush">
          {dropped.status === 'unsure'
            ? "CSFloat didn't give a clear answer, so this order may be back already. Look at your buy orders on CSFloat, or sync in a few minutes and flipbook checks again."
            : orderStory(dropped)}
          {!canPutBack(dropped) && " It had its own conditions, which flipbook can't copy safely, so put it back on CSFloat."}
        </p>
        {dropped.problem && dropped.status !== 'unsure' && <p className="dropped-problem" role="alert">{dropped.problem}</p>}
      </div>
      <div className="dropped-actions">
        {offered
          ? <button className="btn pri" onClick={() => void putBack()} disabled={placing}>{placing ? 'Asking CSFloat…' : putBackLabel(dropped)}</button>
          : <a className="btn" href={CSFLOAT_ORIGIN} target="_blank" rel="noreferrer">Open CSFloat</a>}
        <button className="btn ghost" onClick={() => void dismiss()} disabled={placing}>Dismiss</button>
      </div>
    </div>
  );
}

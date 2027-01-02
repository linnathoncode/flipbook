import type { CSSProperties } from 'react';
import { lockManualMatch } from '../../app/actions';
import type { UnmatchedEntry } from '../../domain/journal';
import { buildFlip, centsToDollars } from '../../domain/profit';
import { formatDate, formatMoney, formatSignedMoney, plural } from '../format';
import { rarityColor } from '../rarity';
import { Glyph } from './Glyph';
import { FloatCell, SteamImage } from './SheetCells';
import { itemTitle, signClass } from './shared';
import { TitleBar, type SyncProps } from './TitleBar';

interface Props {
  review: UnmatchedEntry[];
  /** Sales Flipbook put in Other because no buy was on record. */
  sentToOther: number;
  feeRate: number;
  sync: SyncProps;
  onPaired: (name: string) => void;
  onOpenOther: () => void;
}

export function ReviewScreen({ review, sentToOther, feeRate, sync, onPaired, onOpenOther }: Props) {
  const choose = async (entry: UnmatchedEntry, buyId: string) => {
    await lockManualMatch(entry.sell.id, buyId);
    onPaired(itemTitle(entry.sell.item, entry.sell.source).name);
  };

  return (
    <>
      <header className="top">
        <TitleBar title="Needs review" {...sync} />
      </header>
      <div className="page">
        {review.length > 0 ? (
          <>
            {review.map((entry) => (
              <ReviewCard key={entry.sell.id} entry={entry} feeRate={feeRate} onChoose={(buyId) => choose(entry, buyId)} />
            ))}
          </>
        ) : (
          <div className="card">
            <h2>All clear</h2>
            <p className="note flush">Every sale is paired with its buy.</p>
          </div>
        )}
        {sentToOther > 0 && (
          <div className="card">
            <h2>Sent to Other</h2>
            <p className="note">{plural(sentToOther, 'sale')} had no buy on record.</p>
            <button className="btn" onClick={onOpenOther}><Glyph name="holds" /> Open Other</button>
          </div>
        )}
      </div>
    </>
  );
}

/** The sale on top, and a branch to each buy it could have been. */
function ReviewCard({ entry, feeRate, onChoose }: { entry: UnmatchedEntry; feeRate: number; onChoose: (buyId: string) => void }) {
  const { sell, candidates } = entry;
  const title = itemTitle(sell.item, sell.source);
  return (
    <div className="card pairing">
      <h2>Which one did you sell?</h2>
      <div className="pair-row sale">
        <span className="tile" style={{ '--r': rarityColor(sell.item) ?? 'var(--rule)' } as CSSProperties} aria-hidden="true"><SteamImage iconUrl={sell.item.iconUrl} width={128} height={96} /></span>
        <span className="pair-name"><b>{title.name}</b>{title.detail && <span className="wear">{title.detail}</span>}</span>
        <span>{formatDate(sell.at)}</span>
        <FloatCell item={sell.item} detailed />
        <span className="num"><Glyph name="sold" /><span className="sr">Sold for </span>{formatMoney(centsToDollars(sell.priceCents))}</span>
      </div>
      <ul className="branches">
        {candidates.map((buy) => {
          const flip = buildFlip({ sellId: sell.id, buyId: buy.id, confidence: 'manual' }, buy, sell, feeRate);
          return (
            <li key={buy.id}>
              <button className="pair-row" onClick={() => onChoose(buy.id)} title="This is the one. It becomes a flip.">
                <span className="num"><Glyph name="bought" /><span className="sr">Bought for </span>{formatMoney(flip.buyPrice)}</span>
                <span>{formatDate(buy.at)}</span>
                <FloatCell item={buy.item} detailed />
                <b className={`num ${signClass(flip.netProfit)}`}><span className="sr">Would net </span>{formatSignedMoney(flip.netProfit)}</b>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

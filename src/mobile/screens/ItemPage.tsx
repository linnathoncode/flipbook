import type { ReactNode } from 'react';
import { formatCollectionLabel } from '../../domain/analytics';
import { effectivePeerQuote, tradeUpCutoff } from '../../domain/floatCurve';
import { adjustedFloat } from '../../domain/floatRanges';
import type { SheetRow } from '../../domain/listFilters';
import { centsToDollars } from '../../domain/profit';
import { FloatCurve } from '../../ui/components/FloatCurve';
import { Accessories, AdjustedFloatCell, FloatCell, listingsHref, listingUrl, MarketPrices, MatchLabel, type FlipPricing } from '../../ui/components/SheetCells';
import { itemTitle } from '../../ui/components/shared';
import { formatMoney } from '../../ui/format';
import { itemStory, moneyParts } from '../words';
import { LockRing, MoneyBar } from './charts';
import { Glyph } from './Glyph';
import { Page, Picture } from './parts';

interface Props {
  row: SheetRow;
  now: Date;
  /** Where it's filed, when that isn't Flips. */
  folderName?: string;
  holds: boolean;
  pricing: FlipPricing;
  /** Asks which buy a sale came from. */
  pair?: ReactNode;
  onBack: () => void;
  onMove: () => void;
  onMoveToFlips?: () => void;
  onChange: () => Promise<void>;
}

/** One item in full: what it is, what happened to it in order, and what it goes for now. */
export function ItemPage({ row, now, folderName, holds, pricing, pair, onBack, onMove, onMoveToFlips, onChange }: Props) {
  const { item, listing } = row;
  const open = row.status === 'open';
  const title = itemTitle(item, (row.sell ?? row.buy)?.source);
  const quote = row.marketQuote ?? pricing.quotes.get(item.marketHashName);
  // Prices are kept for every copy of an item, so an old one only shows where it was asked for.
  const asked = holds || pricing.requested.includes(row.key);
  const busy = pricing.active === row.key;
  const search = listingsHref(item);
  const parts = moneyParts(row);
  const collection = item.collection && formatCollectionLabel(item.collection).label;

  return (
    <Page label={title.name} onBack={onBack} end={<button type="button" className="btn ghost" aria-haspopup="menu" onClick={onMove}><Glyph name="move" /> Move</button>}>
      <Picture item={item} large />
      <h1>{title.name}</h1>
      <p className="about">{[title.longDetail, collection, folderName && `in ${folderName}`].filter(Boolean).join(', ')}</p>
      {item.floatValue !== undefined && <div className="float-line"><FloatCell item={item} detailed /></div>}
      {pair}
      {onMoveToFlips && <button type="button" className="btn wide" onClick={onMoveToFlips}>Sold. Move it to Flips</button>}

      <ol className="story">
        {itemStory(row, now).map((step) => (
          <li key={step.label} data-ahead={step.ahead || undefined} data-tone={step.tone}>
            {step.share === undefined ? <Glyph name={step.icon} /> : <LockRing share={step.share} />}
            <span><b>{step.label}</b>{step.detail && <span className="quiet">{step.detail}</span>}</span>
            {step.value && <span className={`figure ${step.tone ?? 'plain'}`}>{step.value}{step.note && <small>{step.note}</small>}</span>}
          </li>
        ))}
      </ol>
      {parts && <MoneyBar parts={parts} />}

      {open && (
        <section className="prices">
          <div className="section-head">
            <h2>Prices now</h2>
            <button type="button" className="more" disabled={pricing.blocked} onClick={() => pricing.onPrice(row)}>{busy ? 'Checking…' : asked && quote ? 'Check again' : 'Check prices'}</button>
          </div>
          {asked && quote && <MarketPrices item={item} quote={quote} />}
        </section>
      )}
      <FloatCurve item={item} quote={quote} open={open} onLoaded={() => void onChange()} />
      <Facts row={row} quote={quote} />

      <div className="page-foot">
        {open && listing && <a className="btn pri" href={listingUrl(listing)} target="_blank" rel="noreferrer">See your listing <Glyph name="out" /></a>}
        <a className={open && !listing ? 'btn pri' : 'btn'} href={search.href} target="_blank" rel="noreferrer">{listing ? 'Others' : 'Listings on CSFloat'} <Glyph name="out" /></a>
      </div>
    </Page>
  );
}

function Facts({ row, quote }: { row: SheetRow; quote: SheetRow['marketQuote'] }) {
  const { item } = row;
  const peer = effectivePeerQuote(item, quote);
  const cutoff = tradeUpCutoff(item);
  const facts: [string, ReactNode][] = [
    ['Stickers and charms', item.stickers?.length || item.charms?.length ? <Accessories item={item} /> : null],
    ['Adj. float', adjustedFloat(item) === undefined ? null : <AdjustedFloatCell item={item} />],
    ['Float peers', peer && `${formatMoney(centsToDollars(peer.priceCents))}, ${peer.bracket.label}, ${peer.peerCount} listed`],
    ['Trade-up', cutoff && (cutoff.clears ? `Clears ${cutoff.targetWear} (≤ ${cutoff.maxFloat.toFixed(3)})` : `${cutoff.targetWear} cutoff ${cutoff.maxFloat.toFixed(3)}`)],
    ['Pattern seed', item.floatValue === undefined ? null : item.paintSeed],
    ['Fade', item.fadePercent === undefined ? null : `${item.fadePercent.toFixed(1)}%`],
    ['Pairing', row.status === 'closed' ? <MatchLabel row={row} /> : null],
  ];
  const known = facts.filter(([, value]) => value != null && value !== '');
  if (known.length === 0) return null;
  return (
    <dl className="facts">
      {known.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

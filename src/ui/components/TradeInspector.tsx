/** The side panel that shows one trade in full when the sheet is wide enough. */
import type { ReactNode } from 'react';
import { formatCollectionLabel } from '../../domain/analytics';
import { effectivePeerQuote, tradeUpCutoff } from '../../domain/floatCurve';
import { adjustedFloat } from '../../domain/floatRanges';
import type { SheetRow } from '../../domain/listFilters';
import type { PriceQuote } from '../../domain/prices';
import { centsToDollars } from '../../domain/profit';
import { formatDate, formatDateTime, formatDays, formatFloat, formatMoney, formatPercent, formatSignedMoney, formatTimeLeftLong } from '../format';
import { FloatCurve } from './FloatCurve';
import { HoverCardProvider } from './HoverCard';
import { itemTitle, signClass } from './shared';
import { Accessories, AdjustedFloatCell, Estimate, ListedProfit, ListedTag, MarketActions, MarketPrices, MatchLabel, type FlipPricing } from './SheetCells';

export function TradeInspector({
  row,
  showMarketPrices,
  pricing,
  onMoveToFlips,
  onCurveLoaded,
}: {
  row: SheetRow;
  showMarketPrices: boolean;
  pricing?: FlipPricing;
  onMoveToFlips?: (row: SheetRow) => void;
  onCurveLoaded?: (quote: PriceQuote) => void;
}) {
  const title = itemTitle(row.item, (row.sell ?? row.buy)?.source);
  const open = row.status === 'open';
  const quote = row.marketQuote ?? pricing?.quotes.get(row.item.marketHashName);
  const holdLeft = row.tradeHold ? formatTimeLeftLong(row.tradeHold.until) : '';
  const holdSummary = row.tradeHold
    ? `${row.tradeHold.side === 'buy' ? 'Tradable' : 'Clears'}${holdLeft ? ` in ${holdLeft}` : ' soon'}`
    : undefined;
  return (
    <HoverCardProvider>
      <div className="trade-inspector" key={row.key}>
        <div>
          <h3>{title.name}</h3>
          <p className="hint">{[title.longDetail, open ? 'Open' : row.status === 'closed' ? 'Closed' : 'Unpaired sale', holdSummary].filter(Boolean).join(' · ')}</p>
        </div>
        {row.net !== undefined && (
          <div className="inspector-profit">
            <span>Net profit</span>
            <strong className={`pl ${signClass(row.net)}`}>
              {formatSignedMoney(row.net)}{row.percent !== undefined && ` · ${formatPercent(row.percent)}`}
            </strong>
          </div>
        )}
        <FloatCurve item={row.item} quote={quote} open={open} onLoaded={onCurveLoaded} />
        <TradeDetails row={row} inspector quoteOverride={quote} />
        <MarketActions row={row} pricing={open && !showMarketPrices ? pricing : undefined}
          onMoveToFlips={onMoveToFlips && !open ? () => onMoveToFlips(row) : undefined} />
        {open && showMarketPrices && <MarketPrices item={row.item} quote={quote}
          onCheck={pricing && (() => pricing.onPrice(row))} busy={pricing?.active === row.key} disabled={pricing?.blocked} />}
      </div>
    </HoverCardProvider>
  );
}

export function TradeDetails({
  row,
  inspector = false,
  quoteOverride,
  onCurveLoaded,
}: {
  row: SheetRow;
  inspector?: boolean;
  quoteOverride?: PriceQuote;
  onCurveLoaded?: (quote: PriceQuote) => void;
}) {
  const { item, quote } = row;
  const marketQuote = quoteOverride ?? row.marketQuote;
  const peer = effectivePeerQuote(item, marketQuote);
  const cutoff = tradeUpCutoff(item);
  const facts: [string, ReactNode][] = [
    ['Adj. float', adjustedFloat(item) === undefined ? null : <AdjustedFloatCell item={item} />],
    ['Float peers', peer ? (
      <span className="flt">
        <span>{formatMoney(centsToDollars(peer.priceCents))}</span>
        <span className="capt">{peer.bracket.label} · {peer.peerCount} listed</span>
      </span>
    ) : null],
    ['Trade-up', cutoff ? (
      <span className={cutoff.clears ? 'tradeup-clears' : 'capt'}>
        {cutoff.clears ? `Clears ${cutoff.targetWear} (≤ ${cutoff.maxFloat.toFixed(3)})` : `${cutoff.targetWear} cutoff ${cutoff.maxFloat.toFixed(3)}`}
      </span>
    ) : null],
    ['Pattern seed', item.floatValue === undefined ? null : item.paintSeed],
    ['Fade', item.fadePercent === undefined ? null : `${item.fadePercent.toFixed(1)}%`],
    ['Collection', item.collection ? formatCollectionLabel(item.collection).label : null],
    ['Stickers and charms', item.stickers?.length || item.charms?.length ? <Accessories item={item} /> : null],
    ['Bought', formatDate(row.boughtAt)],
    ['Sold', formatDate(row.soldAt)],
    ['Held', formatDays(row.held)],
    ['Trade hold', row.tradeHold ? (
      <span className="flt">
        <span className="trade-hold-text">
          {row.tradeHold.side === 'buy' ? 'Tradable' : 'Clears'}
          {formatTimeLeftLong(row.tradeHold.until) ? ` in ${formatTimeLeftLong(row.tradeHold.until)}` : ' soon'}
        </span>
        <span className="capt">{formatDateTime(row.tradeHold.until)}</span>
      </span>
    ) : null],
    ['Listing', row.listing && <ListedTag listing={row.listing} />],
    ['Expected profit', row.listing && (
      <ListedProfit listing={row.listing}>{formatSignedMoney(row.listing.net)} ({formatPercent(row.listing.percent)})</ListedProfit>
    )],
    ['Match', <MatchLabel row={row} />],
    ['If sold now', quote && <Estimate quote={quote} signed={quote.net}>{formatSignedMoney(quote.net)} ({formatPercent(quote.percent)})</Estimate>],
  ];
  if (inspector) {
    facts.push(
      ['Float', formatFloat(item.floatValue, 6)],
      ['Buy', formatMoney(row.buyPrice)],
      ['Sell', formatMoney(row.sellPrice)],
      ['Fee', formatMoney(row.fee)],
    );
  }
  const available = facts.filter(([, value]) => value != null && value !== '');
  return (
    <>
      {!inspector && <FloatCurve item={item} quote={marketQuote} open={row.status === 'open'} onLoaded={onCurveLoaded} />}
      <dl className="trade-details">
        {available.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

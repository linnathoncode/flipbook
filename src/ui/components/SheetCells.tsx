/** The cells and small pieces a sheet row is built from, shared by the table and the trade inspector. */
import type { CSSProperties, ReactNode } from 'react';
import { effectivePeerQuote, peerBracketFor } from '../../domain/floatCurve';
import { adjustedFloat, floatRange, type FloatRange } from '../../domain/floatRanges';
import type { ListedFor, PricedAt, SheetRow } from '../../domain/listFilters';
import { itemPriceKey, type PriceQuote } from '../../domain/prices';
import { centsToDollars } from '../../domain/profit';
import type { Item } from '../../domain/types';
import { CSFLOAT_ORIGIN } from '../../io/csfloatSync';
import { formatDate, formatDateTime, formatFloat, formatMoney, formatPercent, formatSignedMoney, formatTimeAgo, formatTimeLeftLong, roundTo } from '../format';
import { rarityColor } from '../rarity';
import { steamImageUrl } from '../steamImages';
import { useHoverCard, type CardContent } from './HoverCard';
import { holdMark } from '../itemWords';
import { Glyph } from './Glyph';
import { RollingNumber } from './RollingNumber';
import { RowMark } from './RowMark';
import { Signal } from './Signal';
import { CONFIDENCE, itemTitle, signClass } from './shared';

/** How a row asks CSFloat for its price, and whether it may right now. */
export interface FlipPricing {
  active?: string;
  /** A price request is already running (this row's, another row's, or a held-items batch), so no new one may start. */
  blocked: boolean;
  requested: string[];
  quotes: ReadonlyMap<string, PriceQuote>;
  onPrice: (row: SheetRow) => void;
}


/** A profit bar is full at this gain or loss, in percent. */
export const PROFIT_BAR_LIMIT = 20;

export function listingsHref(item: Item) {
  const name = item.marketHashName;
  const bracket = peerBracketFor(item);
  const params = new URLSearchParams({ market_hash_name: name, sort_by: 'lowest_price', type: 'buy_now' });
  if (bracket?.min !== undefined) params.set('min_float', String(bracket.min));
  if (bracket?.max !== undefined) params.set('max_float', String(bracket.max));
  return {
    href: `${CSFLOAT_ORIGIN}/search?${params}`,
    label: bracket ? `Listings ${bracket.label}` : 'Listings',
  };
}

export function MarketActions({ row, pricing, onMoveToFlips }: { row: SheetRow; pricing?: FlipPricing; onMoveToFlips?: () => void }) {
  const name = row.item.marketHashName;
  const { href, label } = listingsHref(row.item);
  const quote = pricing?.requested.includes(row.key) ? pricing.quotes.get(name) : undefined;
  const busy = pricing?.active === row.key;
  const priceHint = quote && `Checked ${formatTimeAgo(quote.fetchedAt)}. Click to refresh.`;
  return (
    <span className="market-actions">
      <a className="market-link" href={href} target="_blank" rel="noreferrer" aria-label={`View CSFloat listings for ${name} (opens in a new tab)`}>
        {label} <span aria-hidden="true">↗</span>
      </a>
      {onMoveToFlips && (
        <button type="button" className="link market-link move-to-flips" onClick={onMoveToFlips}
          aria-label={`Move ${name} to Flips`}>
          Move to Flips <span aria-hidden="true">→</span>
        </button>
      )}
      {pricing && (
        <button className="link market-link market-price" disabled={pricing.blocked} onClick={() => pricing.onPrice(row)} title={priceHint}
          aria-label={busy ? `Pricing ${name}` : quote ? `Refresh price for ${name}` : `Price item: ${name}`}>
          <span aria-live="polite">{busy ? 'Pricing…' : quote ? 'Refresh prices' : 'Price item'}</span>
          {busy && <span className="row-price-signal"><Signal compact /></span>}
          {quote && !busy && <span aria-hidden="true">↻</span>}
        </button>
      )}
      {quote && <MarketPrices item={row.item} quote={quote} />}
    </span>
  );
}

/** Shadow-column market cell on Flips: boxed Market quotes when priced, or hover-revealed Price item. */
export function FlipMarketCell({ row, pricing }: { row: SheetRow; pricing: FlipPricing }) {
  const name = row.item.marketHashName;
  const quote = pricing.requested.includes(row.key) ? pricing.quotes.get(name) : undefined;
  const busy = pricing.active === row.key;
  const priceHint = quote ? `Refresh prices · Checked ${formatTimeAgo(quote.fetchedAt)}` : undefined;
  const priceButton = (
    <button
      type="button"
      className="link market-link market-price"
      disabled={pricing.blocked}
      onClick={() => pricing.onPrice(row)}
      title={priceHint}
      aria-label={busy ? `Pricing ${name}` : quote ? `Refresh prices for ${name}` : `Price item: ${name}`}
    >
      {busy ? (
        <>
          <span aria-live="polite">Pricing…</span>
          <span className="row-price-signal"><Signal compact /></span>
        </>
      ) : quote ? (
        <span aria-hidden="true">↻</span>
      ) : (
        <span>Price item</span>
      )}
    </button>
  );

  if (quote) {
    return (
      <div className="item-market-group">
        <div className="item-market-head">
          {priceButton}
        </div>
        <MarketPrices item={row.item} quote={quote} />
      </div>
    );
  }

  return (
    <span className="item-row-actions" data-busy={busy || undefined}>
      {priceButton}
    </span>
  );
}

/** Right side of the Item cell when no Market shadow column is shown, or on sold Holds rows. */
function ItemMarketCluster({ row, pricing, onMoveToFlips }: { row: SheetRow; pricing?: FlipPricing; onMoveToFlips?: () => void }) {
  const name = row.item.marketHashName;
  if (!pricing && !onMoveToFlips) return null;

  return (
    <div className="item-market-plain">
      {pricing && <FlipMarketCell row={row} pricing={pricing} />}
      {onMoveToFlips && (
        <button type="button" className="link market-link move-to-flips" onClick={onMoveToFlips}
          aria-label={`Move ${name} to Flips`}>
          Move to Flips <span aria-hidden="true">→</span>
        </button>
      )}
    </div>
  );
}

export function MarketPrices({ item, quote, onCheck, busy, disabled }: { item: Item; quote?: PriceQuote; onCheck?: () => void; busy?: boolean; disabled?: boolean }) {
  const bid = quote?.instantSell?.[itemPriceKey(item)];
  const peer = effectivePeerQuote(item, quote);
  const lowestDollars = quote?.priceCents === undefined ? undefined : centsToDollars(quote.priceCents);
  const peerDollars = peer ? centsToDollars(peer.priceCents) : undefined;
  const lowest = !quote
    ? 'Not checked'
    : lowestDollars === undefined
      ? 'No listings'
      : <RollingNumber value={lowestDollars} text={formatMoney(lowestDollars)} zero="$0.00" />;
  const instantDollars = bid?.status === 'matched' && bid.priceCents !== undefined ? centsToDollars(bid.priceCents) : undefined;
  const bidOverpay = instantDollars !== undefined && lowestDollars !== undefined && instantDollars > lowestDollars
    ? instantDollars - lowestDollars
    : undefined;
  const instant = bid?.status !== 'matched'
    ? 'Unavailable'
    : instantDollars === undefined
      ? 'No matching orders'
      : <RollingNumber value={instantDollars} text={formatMoney(instantDollars)} zero="$0.00" />;
  return (
    <span className="market-quotes">
      {peer && peerDollars !== undefined && (
        <span title={`Cheapest listing in ${peer.bracket.label} (${peer.peerCount} peers), before fees. Checked ${formatTimeAgo(peer.fetchedAt)}.`}>
          <span className="market-quote-label">Peers {peer.bracket.label}</span>{' '}
          <RollingNumber value={peerDollars} text={formatMoney(peerDollars)} zero="$0.00" />
        </span>
      )}
      <span title={quote && `Lowest buy-now listing for this market name, before fees. Checked ${formatTimeAgo(quote.fetchedAt)}.`}>
        <span className="market-quote-label">Lowest list</span> {lowest}
      </span>
      <span title={bid?.status === 'matched' ? `Highest buy order matching this item's attributes, before fees. Checked ${formatTimeAgo(bid.fetchedAt)}.` : bid ? 'Could not verify matching buy orders for this item. Check buy orders to try again.' : 'Buy orders are checked manually for this item.'}>
        <span className="market-quote-label">Insta sell</span> {bid || !onCheck ? instant : ''}
        {bidOverpay !== undefined && <span className="pl pos"> +{formatMoney(bidOverpay)}</span>}
        {onCheck && <button className="link buy-order-check" onClick={onCheck} disabled={disabled}
          aria-label={`${busy ? 'Checking' : bid ? 'Refresh' : 'Check'} buy orders for ${item.marketHashName}`}>
          <span aria-live="polite">{busy ? 'Checking…' : bid ? 'Refresh' : 'Check buy orders'}</span>
          {busy && <span className="row-price-signal"><Signal compact /></span>}
        </button>}
      </span>
    </span>
  );
}

export function NetCell({ row, onPickBuy }: { row: SheetRow; onPickBuy: () => void }) {
  if (row.listing) return <PriceTag listing={row.listing} fee={row.listing.price - (row.buyPrice ?? 0) - row.listing.net} />;
  if (row.status === 'open') {
    const locked = row.tradeHold !== undefined;
    return <span className={locked ? 'open-mark' : 'open-mark ready'} title={locked ? 'Open, still on trade hold' : 'Open, ready to list'}><Glyph name={locked ? 'locked' : 'ready'} /><span className="sr">Open</span></span>;
  }
  if (row.ambiguous) return <button className="link" onClick={onPickBuy}>Pick buy</button>;
  if (row.status === 'sale') return <span className="tag open">No buy</span>;
  if (row.net === undefined) return null;
  return <RollingNumber value={row.net} text={formatSignedMoney(row.net)} zero="+$0.00" />;
}

export const listingUrl = (listing: ListedFor) => `${CSFLOAT_ORIGIN}/item/${encodeURIComponent(listing.id)}`;
const listedAt = (listing: ListedFor) => `${listing.auction ? 'Auction from' : 'Listed at'} ${formatMoney(listing.price)}`;

/**
 * A listed item's asking price on a solid tag, with what it would make tucked behind it.
 * No words on the tag itself: hovering either part says what it is, and on a phone the trade details do.
 */
function PriceTag({ listing, fee }: { listing: ListedFor; fee: number }) {
  const hover = useHoverCard();
  const since = `On CSFloat since ${formatDate(listing.listedAt)}`;
  const ifSold = `If it sells at ${formatMoney(listing.price)}, after the ${formatMoney(fee)} fee`;
  const net = formatSignedMoney(listing.net);
  return (
    <span className="price-tag">
      <a className="asking" href={listingUrl(listing)} target="_blank" rel="noreferrer" aria-label={`${listedAt(listing)}. ${since}`}
        {...hover({ title: listedAt(listing), lines: [since], shape: 'square' })}>
        <RollingNumber value={listing.price} text={formatMoney(listing.price)} zero="$0.00" />
      </a>
      <span className="behind" role="img" aria-label={`Expected profit ${net}. ${ifSold}`}
        {...hover({ title: 'Expected profit', lines: [ifSold], shape: 'square' })}>
        <RollingNumber value={listing.net} text={net} zero="+$0.00" />
      </span>
    </span>
  );
}

function listedHint(listing: ListedFor): string {
  return `${listedAt(listing)} since ${formatDate(listing.listedAt)}. Nets ${formatSignedMoney(listing.net)} (${formatPercent(listing.percent)}) after the fee if it sells there.`;
}

/** What a listed buy makes if it sells at its asking price. Yellow like its price tag, never the green or red of money made. */
export function ListedProfit({ listing, children }: { listing: ListedFor; children: ReactNode }) {
  return (
    <span className="est expected" title={`Expected profit. ${listedHint(listing)}`}>
      {children}
    </span>
  );
}

/** The asking price in words, for the trade details. */
export function ListedTag({ listing }: { listing: ListedFor }) {
  return (
    <a
      className="tag listed"
      href={listingUrl(listing)}
      target="_blank"
      rel="noreferrer"
      title={listedHint(listing)}
    >
      {listing.auction ? 'Auction' : 'Listed'} <RollingNumber value={listing.price} text={formatMoney(listing.price)} zero="$0.00" />
    </a>
  );
}

/**
 * A figure for an open buy worked out from today's CSFloat price, not from a sale.
 * Muted, so it never reads as money already made.
 */
export function Estimate({ quote, signed, children }: { quote: PricedAt; signed?: number; children: ReactNode }) {
  const estimate = quote.estimate === undefined ? '' : ` CSFloat estimates ${formatMoney(quote.estimate)}.`;
  const hint = `Cheapest CSFloat listing ${formatTimeAgo(quote.fetchedAt)}: ${formatMoney(quote.price)}.${estimate} Sold there, this nets ${formatSignedMoney(quote.net)} after the fee.`;
  return (
    <span className={`est ${signed === undefined ? '' : signClass(signed)}`} title={hint}>
      {children}
    </span>
  );
}

export function MatchLabel({ row }: { row: SheetRow }) {
  if (row.match) {
    const { label, hint } = CONFIDENCE[row.match];
    return <span className={`match ${row.match === 'suggested' ? 'check' : ''}`} title={hint}>{label}</span>;
  }
  if (row.status === 'open') return <span className="match">Awaiting sale</span>;
  return <span className="match">{row.ambiguous ? 'Pick buy' : 'No buy'}</span>;
}

export function ProfitPercent({ percent, detailed }: { percent: number; detailed: boolean }) {
  const magnitude = roundTo(Math.abs(percent), 1);
  const tone = magnitude === 0 ? '' : percent < 0 ? 'neg' : 'pos';
  const extent = Math.min(magnitude / PROFIT_BAR_LIMIT, 1) * 50;
  return (
    <span className={`profit-result ${tone}`}>
      <RollingNumber value={percent} text={magnitude === 0 ? '0.0%' : formatPercent(Math.sign(percent) * magnitude)} zero="0.0%" />
      {detailed && (
        <span className="profit-track" aria-hidden="true">
          {tone && <span className="profit-bar" style={{ width: `${extent}%` }} />}
        </span>
      )}
    </span>
  );
}

export function ItemCell({ row, detailed, isNew, pricing, onMoveToFlips }: { row: SheetRow; detailed: boolean; isNew: boolean; pricing?: FlipPricing; onMoveToFlips?: () => void }) {
  const { item } = row;
  const title = itemTitle(item, (row.sell ?? row.buy)?.source);
  const pending = [row.buy, row.sell].some((trade) => trade?.state === 'pending');
  const hold = row.tradeHold;
  const holdLeft = hold ? formatTimeLeftLong(hold.until) : '';
  const holdText = hold
    ? `${hold.side === 'buy' ? 'Tradable' : 'Clears'}${holdLeft ? ` in ${holdLeft}` : ' soon'}`
    : undefined;
  const holdHint = hold
    ? `${hold.side === 'buy' ? 'On Steam trade hold' : 'Sale in trade protection'} until ${formatDateTime(hold.until)}`
    : undefined;
  const color = rarityColor(item) ?? 'var(--rule)';
  const hover = useHoverCard();
  const seed = item.paintSeed !== undefined && item.floatValue !== undefined ? `Seed ${item.paintSeed}` : undefined;
  const fade = item.fadePercent !== undefined ? `Fade ${item.fadePercent.toFixed(1)}%` : undefined;
  const card: CardContent = {
    iconUrl: item.iconUrl,
    title: title.name,
    lines: [title.longDetail, item.floatValue === undefined ? undefined : `Float ${item.floatValue}`, seed, fade].filter(isText),
    shape: 'item',
    color,
  };

  const { href: listingsUrl } = listingsHref(item);

  return (
    <div className="itm">
      {detailed ? (
        <span className="tile" style={{ '--r': color } as CSSProperties} aria-hidden="true" {...hover(card)}>
          <SteamImage iconUrl={item.iconUrl} width={128} height={96} />
        </span>
      ) : <span className="rar" style={{ '--r': color } as CSSProperties} aria-hidden="true" />}
      <div className="item-layout">
        <div className="item-identity">
          <div className="item-heading">
            <a
              className="nm nm-link"
              href={listingsUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={`View CSFloat listings for ${item.marketHashName} (opens in a new tab)`}
              {...hover(card)}
            >
              {title.name}
            </a>
            {title.detail && <span className="wear">{title.detail}</span>}
            {isNew && <span className="tag new">New</span>}
          </div>
          {(holdText || pending) && (
            <div className="item-status">
              {holdText ? (
                <><RowMark mark={holdMark(hold!, new Date())} title={`${holdText}. ${holdHint}`} /><span className="sr">{holdText}</span></>
              ) : (
                <RowMark mark={{ kind: 'pending', text: 'Pending' }} />
              )}
            </div>
          )}
        </div>
        <ItemMarketCluster row={row} pricing={pricing} onMoveToFlips={onMoveToFlips} />
      </div>
    </div>
  );
}

export function Accessories({ item }: { item: Item }) {
  const stickers = [...(item.stickers ?? [])].sort((a, b) => a.slot - b.slot);
  const charms = item.charms ?? [];
  const hover = useHoverCard();
  if (stickers.length === 0 && charms.length === 0) return null;
  return (
    <span className="acc">
      {stickers.map((sticker, index) => (
        <span key={index} className="stk" aria-label={sticker.name} {...hover({ iconUrl: sticker.iconUrl, title: withoutPrefix(sticker.name), lines: [scrapeNote(sticker.wear)], shape: 'square' })}>
          <SteamImage iconUrl={sticker.iconUrl} width={64} fallback={withoutPrefix(sticker.name).charAt(0)} />
        </span>
      ))}
      {charms.map((charm, index) => (
        <span
          key={index}
          className="charm"
          aria-label={charm.name}
          {...hover({ iconUrl: charm.iconUrl, title: withoutPrefix(charm.name), lines: charm.pattern === undefined ? ['Charm'] : [`Charm, pattern #${charm.pattern}`], shape: 'square' })}
        >
          <SteamImage iconUrl={charm.iconUrl} width={64} fallback="" />
          {charm.pattern !== undefined && <span>#{charm.pattern}</span>}
        </span>
      ))}
    </span>
  );
}

function scrapeNote(wear?: number): string {
  return wear ? `${Math.round(wear * 100)}% scraped` : 'Not scraped';
}

/** "Sticker | Crown (Foil)" reads as just "Crown (Foil)" under a picture of the sticker. */
const withoutPrefix = (name: string) => name.replace(/^(Sticker|Patch|Charm) \| /, '');

const isText = (value: string | undefined): value is string => Boolean(value);

/** Hides itself if Steam doesn't answer, leaving the tile's rarity color or the fallback letter. */
export function SteamImage({ iconUrl, width, height = width, fallback }: { iconUrl?: string; width: number; height?: number; fallback?: string }) {
  const src = steamImageUrl(iconUrl, width, height);
  if (!src) return fallback ? <span className="fallback">{fallback}</span> : null;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={(event) => event.currentTarget.classList.add('in')}
      onError={(event) => (event.currentTarget.hidden = true)}
    />
  );
}

const rangeText = (range: FloatRange) => `${range.min.toFixed(2)} to ${range.max.toFixed(2)}`;

export function FloatCell({ item, detailed }: { item: Item; detailed: boolean }) {
  const value = item.floatValue;
  if (value === undefined) return null;
  const range = detailed ? floatRange(item) : undefined;
  return (
    <span className={range ? 'flt' : undefined} title={String(value)}>
      <span>{formatFloat(value, 6)}</span>
      {range && (
        <span className="wbar" style={{ '--f': value, '--lo': range.min, '--hi': range.max } as CSSProperties}
          title={`${item.wearName ?? 'Wear'}. This skin's floats run ${rangeText(range)}.`}>
          <b className="cap l" />
          <b className="cap r" />
          <i />
        </span>
      )}
    </span>
  );
}

export function AdjustedFloatCell({ item }: { item: Item }) {
  const range = floatRange(item);
  const adjusted = adjustedFloat(item);
  if (!range || adjusted === undefined) return null;
  return (
    <span className="flt">
      <span>{formatFloat(adjusted)}</span>
      <span className="capt">of {rangeText(range)}</span>
    </span>
  );
}

import { effectivePeerQuote } from './floatCurve';
import { adjustedFloat } from './floatRanges';
import type { Section } from './folders';
import { itemKind, type ItemKind } from './itemKinds';
import type { UnmatchedEntry } from './journal';
import type { Listing } from './listings';
import type { PriceQuote } from './prices';
import { centsToDollars, DAY_MS, heldDays, isWin, type Flip } from './profit';
import type { Item, MatchConfidence, Trade, TradeSide } from './types';

/**
 * One line of a sheet: a closed flip, a buy not sold yet, or a sale with no paired buy.
 * Figures are worked out once so filtering, sorting and totals agree.
 */
export interface SheetRow {
  key: string;
  status: 'closed' | 'open' | 'sale';
  item: Item;
  /** What moves when the row moves: both halves of a flip. */
  tradeIds: string[];
  buy?: Trade;
  sell?: Trade;
  flip?: Flip;
  /** Set on sales that more than one buy could be. */
  ambiguous: boolean;
  match?: MatchConfidence;
  boughtAt?: string;
  /** Rows typed into a spreadsheet have no sale date. */
  soldAt?: string;
  buyPrice?: number;
  sellPrice?: number;
  fee?: number;
  net?: number;
  percent?: number;
  held?: number;
  /** An open buy that is up for sale on CSFloat, with what it would make at that price. */
  listing?: ListedFor;
  /** An open buy priced at what it sells for on CSFloat now, and what selling there would make. */
  quote?: PricedAt;
  marketQuote?: PriceQuote;
  /** Active Steam trade hold or trade protection window on this row's buy or sell. */
  tradeHold?: TradeHold;
}

export interface TradeHold {
  /** ISO timestamp when Steam trade protection / trade hold ends. */
  until: string;
  /** 'buy' when the bought item is trade-locked; 'sell' when the sale is still in trade protection. */
  side: TradeSide;
}

export interface PricedAt {
  price: number;
  estimate?: number;
  fetchedAt: string;
  net: number;
  percent: number;
  /** Set when `price` came from float-matched peers rather than the generic market floor. */
  peerLabel?: string;
  peerCount?: number;
}

/** What the market says about open buys: which are listed, and what items sell for now. */
export interface MarketData {
  /** Open buy id to the listing selling it. */
  listed?: ReadonlyMap<string, Listing>;
  /** Market hash name to its latest price. */
  prices?: ReadonlyMap<string, PriceQuote>;
}

export interface ListedFor {
  id: string;
  price: number;
  listedAt: string;
  auction: boolean;
  net: number;
  percent: number;
}

export function sectionRows(section: Section, feeRate: number, now: Date, market: MarketData = {}): SheetRow[] {
  return [
    ...section.openBuys.map((buy) => openRow(buy, now, feeRate, market.listed?.get(buy.id), market.prices?.get(buy.item.marketHashName))),
    ...section.flips.map((flip) => flipRow(flip, now)),
    ...section.sales.map((entry) => saleRow(entry, feeRate, now)),
  ];
}

function activeTradeHold(trade: Trade | undefined, now: Date): TradeHold | undefined {
  if (!trade?.tradeHoldUntil) return undefined;
  const endsAt = Date.parse(trade.tradeHoldUntil);
  if (!Number.isFinite(endsAt) || endsAt <= now.getTime()) return undefined;
  return { until: trade.tradeHoldUntil, side: trade.side };
}

function flipRow(flip: Flip, now: Date): SheetRow {
  return {
    key: `flip:${flip.sell.id}`,
    status: 'closed',
    // The sell carries the item as it left, stickers and all.
    item: { ...flip.sell.item, floatValue: flip.sell.item.floatValue ?? flip.buy.item.floatValue },
    tradeIds: [flip.sell.id, flip.buy.id],
    buy: flip.buy,
    sell: flip.sell,
    flip,
    ambiguous: false,
    match: flip.match.confidence,
    boughtAt: flip.buy.at,
    soldAt: flip.sell.source === 'xlsx' ? undefined : flip.sell.at,
    buyPrice: flip.buyPrice,
    sellPrice: flip.sellPrice,
    fee: flip.fee,
    net: flip.netProfit,
    percent: flip.profitPercent,
    held: heldDays(flip),
    tradeHold: activeTradeHold(flip.sell, now) ?? activeTradeHold(flip.buy, now),
  };
}

function openRow(buy: Trade, now: Date, feeRate: number, listing?: Listing, quote?: PriceQuote): SheetRow {
  const buyPrice = centsToDollars(buy.priceCents);
  const peer = effectivePeerQuote(buy.item, quote);
  const priceCents = peer?.priceCents ?? quote?.priceCents;
  return {
    key: `open:${buy.id}`,
    status: 'open',
    item: buy.item,
    tradeIds: [buy.id],
    buy,
    ambiguous: false,
    boughtAt: buy.at,
    buyPrice,
    held: Math.max(0, Math.floor((now.getTime() - Date.parse(buy.at)) / DAY_MS)),
    listing: listing && listedFor(listing, buyPrice, feeRate),
    quote: quote && priceCents !== undefined ? pricedAt(quote, priceCents, buyPrice, feeRate, peer) : undefined,
    marketQuote: quote,
    tradeHold: activeTradeHold(buy, now),
  };
}

function pricedAt(
  quote: PriceQuote,
  priceCents: number,
  buyPrice: number,
  feeRate: number,
  peer?: { bracket: { label: string }; peerCount: number; fetchedAt: string },
): PricedAt {
  return {
    ...ifSoldAt(centsToDollars(priceCents), buyPrice, feeRate),
    estimate: quote.estimateCents === undefined ? undefined : centsToDollars(quote.estimateCents),
    fetchedAt: peer?.fetchedAt ?? quote.fetchedAt,
    peerLabel: peer?.bracket.label,
    peerCount: peer?.peerCount,
  };
}

function listedFor(listing: Listing, buyPrice: number, feeRate: number): ListedFor {
  return { id: listing.id, ...ifSoldAt(centsToDollars(listing.priceCents), buyPrice, feeRate), listedAt: listing.listedAt, auction: listing.auction };
}

/** What an open buy would make sold at `price`, after the fee, the same way a closed flip is worked out. */
function ifSoldAt(price: number, buyPrice: number, feeRate: number) {
  const net = price * (1 - feeRate) - buyPrice;
  return { price, net, percent: buyPrice > 0 ? (net / buyPrice) * 100 : 0 };
}

function saleRow(entry: UnmatchedEntry, feeRate: number, now: Date): SheetRow {
  const sellPrice = centsToDollars(entry.sell.priceCents);
  return {
    key: `sale:${entry.sell.id}`,
    status: 'sale',
    item: entry.sell.item,
    tradeIds: [entry.sell.id],
    sell: entry.sell,
    ambiguous: entry.reason === 'ambiguous',
    soldAt: entry.sell.at,
    sellPrice,
    fee: sellPrice * (entry.sell.feeRate ?? feeRate),
    tradeHold: activeTradeHold(entry.sell, now),
  };
}

export type ResultFilter = 'all' | 'open' | 'listed' | 'tradeHold' | 'win' | 'loss';

export const ITEM_CATEGORIES = ['normal', 'stattrak', 'souvenir'] as const;
export type ItemCategory = (typeof ITEM_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<ItemCategory, string> = {
  normal: 'Normal',
  stattrak: 'StatTrak™',
  souvenir: 'Souvenir',
};
export const CATEGORY_COLOR: Record<ItemCategory, string> = {
  normal: '#5e98d9',
  stattrak: '#cf6a32',
  souvenir: '#e4ae39',
};

export const WEAR_TIERS = ['Factory New', 'Minimal Wear', 'Field-Tested', 'Well-Worn', 'Battle-Scarred'] as const;
export type WearTier = (typeof WEAR_TIERS)[number];
export const WEAR_SHORT: Record<WearTier, string> = {
  'Factory New': 'FN',
  'Minimal Wear': 'MW',
  'Field-Tested': 'FT',
  'Well-Worn': 'WW',
  'Battle-Scarred': 'BS',
};
/** Matches the `.wbar` wear gradient stops in styles.css. */
export const WEAR_COLOR: Record<WearTier, string> = {
  'Factory New': '#45ad66',
  'Minimal Wear': '#8cc04a',
  'Field-Tested': '#d9ae3a',
  'Well-Worn': '#dd7a38',
  'Battle-Scarred': '#d4473c',
};

export const RARITY_TIERS = ['consumer', 'industrial', 'milspec', 'restricted', 'classified', 'covert', 'contraband'] as const;
export type RarityTier = (typeof RARITY_TIERS)[number];
export const RARITY_LABEL: Record<RarityTier, string> = {
  consumer: 'Consumer',
  industrial: 'Industrial',
  milspec: 'Mil-Spec',
  restricted: 'Restricted',
  classified: 'Classified',
  covert: 'Covert',
  contraband: 'Contraband',
};
export const RARITY_TIER_COLOR: Record<RarityTier, string> = {
  consumer: '#b0c3d9',
  industrial: '#5e98d9',
  milspec: '#4b69ff',
  restricted: '#8847ff',
  classified: '#d32ce6',
  covert: '#eb4b4b',
  contraband: '#e4ae39',
};

const RARITY_BY_NAME: Record<string, RarityTier> = {
  'Consumer Grade': 'consumer',
  Base: 'consumer',
  'Industrial Grade': 'industrial',
  'Mil-Spec Grade': 'milspec',
  'High Grade': 'milspec',
  Distinguished: 'milspec',
  Restricted: 'restricted',
  Remarkable: 'restricted',
  Exceptional: 'restricted',
  Classified: 'classified',
  Exotic: 'classified',
  Superior: 'classified',
  Covert: 'covert',
  Extraordinary: 'covert',
  Master: 'covert',
  Contraband: 'contraband',
};

export const ITEM_EXTRAS = ['stickers', 'charms', 'fade'] as const;
export type ItemExtra = (typeof ITEM_EXTRAS)[number];
export const EXTRA_LABEL: Record<ItemExtra, string> = {
  stickers: 'Stickers',
  charms: 'Charms',
  fade: 'Fade',
};

export function itemCategory(item: Item): ItemCategory {
  if (item.isStatTrak) return 'stattrak';
  if (item.isSouvenir) return 'souvenir';
  return 'normal';
}

export function itemWear(item: Item): WearTier | undefined {
  if (item.wearName && (WEAR_TIERS as readonly string[]).includes(item.wearName)) return item.wearName as WearTier;
  if (item.floatValue === undefined) return undefined;
  if (item.floatValue < 0.07) return 'Factory New';
  if (item.floatValue < 0.15) return 'Minimal Wear';
  if (item.floatValue < 0.38) return 'Field-Tested';
  if (item.floatValue < 0.45) return 'Well-Worn';
  return 'Battle-Scarred';
}

export function itemRarityTier(item: Item): RarityTier | undefined {
  return item.rarityName ? RARITY_BY_NAME[item.rarityName] : undefined;
}

export function itemExtras(item: Item): ItemExtra[] {
  const extras: ItemExtra[] = [];
  if (item.stickers?.length) extras.push('stickers');
  if (item.charms?.length) extras.push('charms');
  if (item.fadePercent !== undefined) extras.push('fade');
  return extras;
}

export interface ListFilter {
  query: string;
  /** Empty means every kind. */
  kinds: ItemKind[];
  result: ResultFilter;
  /** Kinds and results to hide, whatever else is picked. */
  excludedKinds: ItemKind[];
  excludedResults: ResultFilter[];
  categories: ItemCategory[];
  excludedCategories: ItemCategory[];
  wears: WearTier[];
  excludedWears: WearTier[];
  rarities: RarityTier[];
  excludedRarities: RarityTier[];
  extras: ItemExtra[];
  excludedExtras: ItemExtra[];
}

export const EMPTY_FILTER: ListFilter = {
  query: '',
  kinds: [],
  result: 'all',
  excludedKinds: [],
  excludedResults: [],
  categories: [],
  excludedCategories: [],
  wears: [],
  excludedWears: [],
  rarities: [],
  excludedRarities: [],
  extras: [],
  excludedExtras: [],
};

export function isUnfiltered(filter: ListFilter): boolean {
  return !filter.query.trim() && !isNarrowed(filter);
}

/** Total number of active include/exclude chips across all filter groups. */
export function activeFilterCount(filter: ListFilter): number {
  return (
    filter.kinds.length +
    filter.excludedKinds.length +
    (filter.result === 'all' ? 0 : 1) +
    filter.excludedResults.length +
    filter.categories.length +
    filter.excludedCategories.length +
    filter.wears.length +
    filter.excludedWears.length +
    filter.rarities.length +
    filter.excludedRarities.length +
    filter.extras.length +
    filter.excludedExtras.length
  );
}

/** Any chip in use, ignoring the search box. */
export function isNarrowed(filter: ListFilter): boolean {
  return activeFilterCount(filter) > 0;
}

export function clearChips(filter: ListFilter): ListFilter {
  return { ...EMPTY_FILTER, query: filter.query };
}

function toggleIncluded<T>(included: readonly T[], excluded: readonly T[], value: T): [T[], T[]] {
  const nextExcluded = excluded.filter((v) => v !== value);
  const nextIncluded = included.includes(value) ? included.filter((v) => v !== value) : [...included, value];
  return [nextIncluded, nextExcluded];
}

function toggleExcluded<T>(included: readonly T[], excluded: readonly T[], value: T): [T[], T[]] {
  const hidden = excluded.includes(value);
  const nextIncluded = included.filter((v) => v !== value);
  const nextExcluded = hidden ? excluded.filter((v) => v !== value) : [...excluded, value];
  return [nextIncluded, nextExcluded];
}

/** Click picks a kind (or drops it); a kind that was hidden comes back picked. */
export function toggleKind(filter: ListFilter, kind: ItemKind): ListFilter {
  const [kinds, excludedKinds] = toggleIncluded(filter.kinds, filter.excludedKinds, kind);
  return { ...filter, kinds, excludedKinds };
}

/** Right-click hides a kind, or shows it again. */
export function toggleExcludedKind(filter: ListFilter, kind: ItemKind): ListFilter {
  const [kinds, excludedKinds] = toggleExcluded(filter.kinds, filter.excludedKinds, kind);
  return { ...filter, kinds, excludedKinds };
}

export function toggleCategory(filter: ListFilter, category: ItemCategory): ListFilter {
  const [categories, excludedCategories] = toggleIncluded(filter.categories, filter.excludedCategories, category);
  return { ...filter, categories, excludedCategories };
}

export function toggleExcludedCategory(filter: ListFilter, category: ItemCategory): ListFilter {
  const [categories, excludedCategories] = toggleExcluded(filter.categories, filter.excludedCategories, category);
  return { ...filter, categories, excludedCategories };
}

export function toggleWear(filter: ListFilter, wear: WearTier): ListFilter {
  const [wears, excludedWears] = toggleIncluded(filter.wears, filter.excludedWears, wear);
  return { ...filter, wears, excludedWears };
}

export function toggleExcludedWear(filter: ListFilter, wear: WearTier): ListFilter {
  const [wears, excludedWears] = toggleExcluded(filter.wears, filter.excludedWears, wear);
  return { ...filter, wears, excludedWears };
}

export function toggleRarity(filter: ListFilter, rarity: RarityTier): ListFilter {
  const [rarities, excludedRarities] = toggleIncluded(filter.rarities, filter.excludedRarities, rarity);
  return { ...filter, rarities, excludedRarities };
}

export function toggleExcludedRarity(filter: ListFilter, rarity: RarityTier): ListFilter {
  const [rarities, excludedRarities] = toggleExcluded(filter.rarities, filter.excludedRarities, rarity);
  return { ...filter, rarities, excludedRarities };
}

export function toggleExtra(filter: ListFilter, extra: ItemExtra): ListFilter {
  const [extras, excludedExtras] = toggleIncluded(filter.extras, filter.excludedExtras, extra);
  return { ...filter, extras, excludedExtras };
}

export function toggleExcludedExtra(filter: ListFilter, extra: ItemExtra): ListFilter {
  const [extras, excludedExtras] = toggleExcluded(filter.extras, filter.excludedExtras, extra);
  return { ...filter, extras, excludedExtras };
}

export function pickResult(filter: ListFilter, result: ResultFilter): ListFilter {
  return { ...filter, result, excludedResults: filter.excludedResults.filter((r) => r !== result) };
}

/** "All" can't be hidden. */
export function toggleExcludedResult(filter: ListFilter, result: ResultFilter): ListFilter {
  if (result === 'all') return filter;
  const hidden = filter.excludedResults.includes(result);
  return {
    ...filter,
    result: filter.result === result ? 'all' : filter.result,
    excludedResults: hidden ? filter.excludedResults.filter((r) => r !== result) : [...filter.excludedResults, result],
  };
}

export function filterRows(rows: SheetRow[], filter: ListFilter): SheetRow[] {
  const query = filter.query.trim().toLowerCase();
  return rows.filter((row) => {
    if (query && !row.item.marketHashName.toLowerCase().includes(query)) return false;

    const kind = itemKind(row.item);
    if (filter.kinds.length > 0 && !filter.kinds.includes(kind)) return false;
    if (filter.excludedKinds.includes(kind)) return false;

    if (!matchesResult(row, filter.result)) return false;
    if (filter.excludedResults.some((result) => matchesResult(row, result))) return false;

    const category = itemCategory(row.item);
    if (filter.categories.length > 0 && !filter.categories.includes(category)) return false;
    if (filter.excludedCategories.includes(category)) return false;

    const wear = itemWear(row.item);
    if (filter.wears.length > 0 && (!wear || !filter.wears.includes(wear))) return false;
    if (wear && filter.excludedWears.includes(wear)) return false;

    const rarity = itemRarityTier(row.item);
    if (filter.rarities.length > 0 && (!rarity || !filter.rarities.includes(rarity))) return false;
    if (rarity && filter.excludedRarities.includes(rarity)) return false;

    const extras = itemExtras(row.item);
    if (filter.extras.length > 0 && !filter.extras.some((e) => extras.includes(e))) return false;
    if (filter.excludedExtras.some((e) => extras.includes(e))) return false;

    return true;
  });
}

function matchesResult(row: SheetRow, result: ResultFilter): boolean {
  if (result === 'open') return row.status === 'open';
  if (result === 'listed') return row.listing !== undefined;
  if (result === 'tradeHold') return row.tradeHold !== undefined;
  if (result === 'win') return row.net !== undefined && isWin(row.net);
  if (result === 'loss') return row.net !== undefined && !isWin(row.net);
  return true;
}

export const SORT_KEYS = ['bought', 'name', 'float', 'adjusted', 'buyPrice', 'sold', 'sellPrice', 'net', 'percent', 'held', 'nowPrice', 'nowNet', 'nowPercent'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface Sort {
  key: SortKey;
  descending: boolean;
}

type SortValue = (row: SheetRow) => string | number | undefined;

const SORT_VALUE: Record<SortKey, SortValue> = {
  // A sale with no buy sorts by when it sold, so it lands near the trades around it.
  bought: (row) => row.boughtAt ?? row.soldAt,
  name: (row) => row.item.marketHashName.replace(/^★\s*/, '').toLowerCase(),
  float: (row) => row.item.floatValue,
  adjusted: (row) => adjustedFloat(row.item),
  buyPrice: (row) => row.buyPrice,
  sold: (row) => row.soldAt,
  sellPrice: (row) => row.sellPrice,
  net: (row) => row.net,
  percent: (row) => row.percent,
  held: (row) => row.held,
  nowPrice: (row) => row.quote?.price,
  nowNet: (row) => row.quote?.net,
  nowPercent: (row) => row.quote?.percent,
};

/** What a column shows for a listed buy, which has no profit of its own yet. */
const EXPECTED_VALUE: Partial<Record<SortKey, SortValue>> = {
  net: (row) => row.listing?.net,
  percent: (row) => row.listing?.percent,
};

/**
 * Rows with no value for the column (an open buy's net, a sticker's float) always sink to the bottom.
 * By profit, listed buys come after everything sold, in order of what they'd make, so the two never mix.
 * Sorted by buy date, everything still unsold comes first, so what you're holding never hides under older flips.
 */
export function sortRows(rows: SheetRow[], sort: Sort): SheetRow[] {
  const value = SORT_VALUE[sort.key];
  const direction = sort.descending ? -1 : 1;
  const openFirst = sort.key === 'bought';
  const expected = EXPECTED_VALUE[sort.key];
  // Each key is computed once per row, not twice per comparison (the name key runs a regex).
  const keyed = rows.map((row) => {
    const own = value(row);
    const v = own ?? expected?.(row);
    return { row, open: row.status === 'open', v, rank: own !== undefined ? 0 : v !== undefined ? 1 : 2 };
  });
  keyed.sort((a, b) => {
    if (openFirst && a.open !== b.open) return a.open ? -1 : 1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    const left = a.v;
    const right = b.v;
    if (left === undefined || right === undefined) return 0;
    if (left < right) return -direction;
    if (left > right) return direction;
    return 0;
  });
  return keyed.map((k) => k.row);
}

export interface RowTotals {
  rows: number;
  closed: number;
  buy?: number;
  pricedBuy?: number;
  sell?: number;
  fee?: number;
  net?: number;
  /** Net profit over what the closed flips cost, like the tracker's "Weighted Avg %". */
  weightedPercent?: number;
  /** Open buys at today's price: what they're worth, what selling them all would net, and that over what they cost. */
  nowPrice?: number;
  nowNet?: number;
  nowPercent?: number;
  /** Listed buys at their asking price: what selling them all would net, and that over what they cost. */
  expectedNet?: number;
  expectedPercent?: number;
}

/**
 * What the selected rows made, what the listed ones would make at their asking price, and what the
 * priced ones would make sold now. They never add up into one figure.
 */
export interface SelectionProfit {
  net?: number;
  percent?: number;
  expectedNet?: number;
  expectedPercent?: number;
  nowNet?: number;
  nowPercent?: number;
  /** Rows in none of the figures: open buys neither listed nor priced, and sales with no buy. */
  uncounted: number;
}

export function selectionProfit(rows: SheetRow[]): SelectionProfit {
  const { net, weightedPercent, expectedNet, expectedPercent, nowNet, nowPercent } = totalRows(rows);
  return {
    net,
    percent: weightedPercent,
    expectedNet,
    expectedPercent,
    nowNet,
    nowPercent,
    uncounted: rows.filter((row) => row.status !== 'closed' && !row.quote && !row.listing).length,
  };
}

/** Blank where nothing in the rows has that figure, so an all-open sheet doesn't show $0.00 sold. */
export function totalRows(rows: SheetRow[]): RowTotals {
  const closed = rows.filter((row) => row.status === 'closed');
  const total = (pick: (row: SheetRow) => number | undefined) => {
    const values = rows.map(pick).filter((value): value is number => value !== undefined);
    return values.length ? values.reduce((sum, value) => sum + value, 0) : undefined;
  };
  const closedCost = closed.reduce((sum, row) => sum + (row.buyPrice ?? 0), 0);
  const net = closed.length ? closed.reduce((sum, row) => sum + (row.net ?? 0), 0) : undefined;
  const priced = rows.filter((row) => row.quote);
  const pricedCost = priced.reduce((sum, row) => sum + (row.buyPrice ?? 0), 0);
  const nowNet = priced.length ? priced.reduce((sum, row) => sum + row.quote!.net, 0) : undefined;
  const listed = rows.filter((row) => row.listing);
  const listedCost = listed.reduce((sum, row) => sum + (row.buyPrice ?? 0), 0);
  const expectedNet = listed.length ? listed.reduce((sum, row) => sum + row.listing!.net, 0) : undefined;
  return {
    rows: rows.length,
    closed: closed.length,
    buy: total((row) => row.buyPrice),
    pricedBuy: priced.length ? pricedCost : undefined,
    sell: total((row) => row.sellPrice),
    fee: total((row) => row.fee),
    net,
    weightedPercent: net !== undefined && closedCost > 0 ? (net / closedCost) * 100 : undefined,
    nowPrice: total((row) => row.quote?.price),
    nowNet,
    nowPercent: nowNet !== undefined && pricedCost > 0 ? (nowNet / pricedCost) * 100 : undefined,
    expectedNet,
    expectedPercent: expectedNet !== undefined && listedCost > 0 ? (expectedNet / listedCost) * 100 : undefined,
  };
}

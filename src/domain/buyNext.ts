/**
 * What to buy next. Your own flips decide which items are worth a look; what CSFloat buyers paid
 * lately decides whether, and at what price. Nothing here talks to CSFloat: `app/buyNext` does.
 */
import { itemKind, KIND_PLURAL, type ItemKind } from './itemKinds';
import { DAY_MS, heldDays, type Flip } from './profit';
import { PRICE_TIERS } from './analytics';
import { wearTierRange } from './floatCurve';
import type { Item, Trade } from './types';

/** One finished CSFloat sale. */
export interface MarketSale {
  priceCents: number;
  at: string;
  floatValue?: number;
  paintIndex?: number;
  /** Has stickers or a charm, which can add to the price. */
  dressed: boolean;
}

/** Every sale of one day, all floats together. */
export interface SalesDay {
  day: string;
  count: number;
  averageCents: number;
}

/** Someone else's buy-now listing. */
export interface MarketListing {
  id: string;
  priceCents: number;
  floatValue?: number;
  paintIndex?: number;
  dressed: boolean;
  /** CSFloat's own price prediction for this copy. */
  estimateCents?: number;
}

/** What CSFloat said about one item, as of `checkedAt`. Kept as it came, so a changed target needs no new request. */
export interface MarketCheck {
  name: string;
  item: Item;
  checkedAt: string;
  listings: MarketListing[];
  sales: MarketSale[];
  days: SalesDay[];
  bids: { known: true; topCents?: number } | { known: false };
}

export interface BuyNextOptions {
  feeRate: number;
  /** Profit to aim for after fees, 0.1 for 10%. */
  target: number;
  maxCents: number;
  now: Date;
}

/** What your flips say about one item. */
export interface TrackRecord {
  count: number;
  wins: number;
  /** Separate weeks you sold it in. Five sales in one week are closer to one piece of luck than to five. */
  weeks: number;
  /** Profit after fees over cost, all of its flips together. */
  roi: number;
  /** `roi` pulled toward what similar items made, harder the fewer flips there are. */
  expectedRoi: number;
  /** `expectedRoi` less what chance could account for. This is what ranks. */
  cautiousRoi: number;
  medianDays?: number;
}

export interface Pocket {
  kind: ItemKind;
  tier: string;
  count: number;
  expectedRoi: number;
}

export interface Candidate {
  name: string;
  item: Item;
  record: TrackRecord;
  /** Cautious profit per week of money tied up. */
  weekly: number;
}

export type Strength = 'strong' | 'fair' | 'thin';

export interface Demand {
  perWeek: number;
  /** Change of the daily average price, last week against the three before; undefined when there are too few sales. */
  trend?: number;
  /** Lowest daily average among the last ten days with sales. */
  worstDayCents?: number;
}

export interface IdeaBase {
  name: string;
  item: Item;
  checkedAt: string;
  priceCents: number;
  /** What it should sell for, before the fee. */
  resaleCents: number;
  netCents: number;
  roi: number;
  strength: Strength;
  demand: Demand;
  /** The worst of the last ten sale days would still have covered the price, after the fee. */
  coversWorstDay: boolean;
  record?: TrackRecord;
  pocket?: Pocket;
  /** Copies you have bought and not sold. */
  holding: number;
}

export interface OrderIdea extends IdeaBase {
  kind: 'order';
  /** Past this, the target is out of reach. */
  capCents: number;
  topBidCents?: number;
}

export interface SnipeIdea extends IdeaBase {
  kind: 'snipe';
  listingId: string;
  floatValue?: number;
  /** Sales of a close float the resale price rests on; 0 when it rests on ordinary copies. */
  similarSales: number;
  /** So cheap that something may be wrong with it. */
  suspicious: boolean;
}

export type PassReason =
  | { kind: 'stale' }
  | { kind: 'pattern' }
  | { kind: 'few-sales'; perWeek: number }
  | { kind: 'falling'; trend: number }
  | { kind: 'bids-high'; topCents: number; capCents: number }
  | { kind: 'no-bids-read' }
  | { kind: 'over-budget' }
  | { kind: 'lost-before'; count: number; roi: number };

export interface Pass {
  name: string;
  item: Item;
  reason: PassReason;
}

export interface BuyNext {
  orders: OrderIdea[];
  snipes: SnipeIdea[];
  passed: Pass[];
}

/** Older flips say less about today: one this old counts half. */
const RECORD_HALF_LIFE_DAYS = 120;
/** One 300% flip must not carry an item. */
const ROI_CLAMP = 0.3;
/** About how far single flips land from their average. Few flips leave more of it to chance, so they rank lower. */
const ROI_SPREAD = 0.2;
/** How many average flips an item, and a pocket, is assumed to have before its own ones are counted. */
const ITEM_PRIOR = 4;
const POCKET_PRIOR = 8;
/** Steam's trade protection: nothing bought can be sold sooner. */
export const TRADE_HOLD_DAYS = 7;
/** Fewer flips than this is luck, good or bad. */
export const RECORD_MIN = 3;
const SOLID_RECORD = { count: 5, weeks: 3 };

const SALE_MAX_AGE_DAYS = 30;
const MIN_SALES = 6;
const MIN_PER_WEEK = 3;
const STEADY_PER_WEEK = 7;
const FALLING = -0.03;
const FALLING_FAST = -0.15;
/** Copies count as similar within this share of the wear tier's float span. */
const SIMILAR_SPAN = 0.15;
const SIMILAR_NEAREST = 8;
const SIMILAR_MIN = 4;
const SUSPICIOUS_ROI = 1;
const CROWDED = 3;

/** Listings go in minutes, buy orders move by the day. */
export const SNIPE_TTL_MS = 60 * 60 * 1000;
export const ORDER_TTL_MS = 12 * 60 * 60 * 1000;

/** Finishes whose price hangs on the pattern or phase, which neither a name nor a float tells. */
const PATTERN_PRICED = /Case Hardened|Heat Treated|Doppler|\bFade\b/;
export const isPatternPriced = (name: string): boolean => PATTERN_PRICED.test(name);

// ---------- Your own record ----------

const pocketKey = (kind: ItemKind, tier: string) => `${kind}|${tier}`;
const tierOf = (cents: number) => PRICE_TIERS.find(({ max }) => cents / 100 < max)!.label;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
}
const median = (values: number[]) => quantile(values, 0.5);

export interface History {
  records: Map<string, TrackRecord>;
  pockets: Map<string, Pocket>;
  items: Map<string, Item>;
  /** Market hash name to copies bought and not sold. */
  holding: Map<string, number>;
  flips: number;
  overallRoi: number;
}

/** Learns from closed flips. Each level leans on the one above it until it has flips of its own. */
export function readHistory(flips: Flip[], openBuys: Trade[], now: Date): History {
  const usable = flips.filter((flip) => flip.buyPrice > 0);
  const weighted = usable.map((flip) => {
    const at = flip.sell.source === 'xlsx' ? flip.buy.at : flip.sell.at;
    const age = Math.max(0, (now.getTime() - Date.parse(at)) / DAY_MS);
    return { flip, weight: 0.5 ** (age / RECORD_HALF_LIFE_DAYS), roi: clamp(flip.netProfit / flip.buyPrice, -ROI_CLAMP, ROI_CLAMP) };
  });
  type Entry = (typeof weighted)[number];
  const pull = (entries: Entry[], prior: number, strength: number) =>
    (sum(entries.map((e) => e.roi * e.weight)) + prior * strength) / (sum(entries.map((e) => e.weight)) + strength);
  // With no flips at all this is 0: nothing is expected of anything.
  const overallRoi = pull(weighted, 0, 1);

  const byPocket = groupBy(weighted, ({ flip }) => pocketKey(itemKind(flip.buy.item), tierOf(flip.buy.priceCents)));
  const pockets = new Map([...byPocket].map(([key, entries]): [string, Pocket] => [key, {
    kind: itemKind(entries[0].flip.buy.item),
    tier: tierOf(entries[0].flip.buy.priceCents),
    count: entries.length,
    expectedRoi: pull(entries, overallRoi, POCKET_PRIOR),
  }]));

  const items = new Map<string, Item>();
  const records = new Map([...groupBy(weighted, ({ flip }) => flip.buy.item.marketHashName)].map(([name, entries]): [string, TrackRecord] => {
    const newest = entries.reduce((a, b) => (a.flip.buy.at > b.flip.buy.at ? a : b)).flip;
    items.set(name, newest.buy.item);
    const pocket = pockets.get(pocketKey(itemKind(newest.buy.item), tierOf(newest.buy.priceCents)))!;
    const expectedRoi = pull(entries, pocket.expectedRoi, ITEM_PRIOR);
    const days = entries.map(({ flip }) => heldDays(flip)).filter((value): value is number => value !== undefined);
    return [name, {
      count: entries.length,
      wins: entries.filter(({ flip }) => flip.netProfit > 0).length,
      weeks: new Set(entries.map(({ flip }) => Math.floor(Date.parse(flip.sell.at) / (7 * DAY_MS)))).size,
      roi: sum(entries.map(({ flip }) => flip.netProfit)) / sum(entries.map(({ flip }) => flip.buyPrice)),
      expectedRoi,
      cautiousRoi: expectedRoi - ROI_SPREAD / Math.sqrt(sum(entries.map((e) => e.weight)) + ITEM_PRIOR),
      medianDays: days.length ? median(days) : undefined,
    }];
  }));

  const holding = new Map<string, number>();
  for (const buy of openBuys) holding.set(buy.item.marketHashName, (holding.get(buy.item.marketHashName) ?? 0) + 1);
  return { records, pockets, items, holding, flips: usable.length, overallRoi };
}

/** However well its neighbours do. */
const keepsLosing = (record: TrackRecord) => record.count >= RECORD_MIN && record.roi <= 0;

export function pocketFor(history: History, item: Item, cents: number): Pocket | undefined {
  return history.pockets.get(pocketKey(itemKind(item), tierOf(cents)));
}

export const pocketLabel = ({ kind, tier }: Pocket) => `${KIND_PLURAL[kind].toLowerCase()} at ${tier}`;

/** Items from your own flips that deserve a price check, best expected return per week first. */
export function shortlist(history: History, flips: Flip[], { maxCents }: Pick<BuyNextOptions, 'maxCents'>): Candidate[] {
  const lastBuy = new Map<string, Trade>();
  for (const { buy } of flips) {
    const known = lastBuy.get(buy.item.marketHashName);
    if (!known || buy.at > known.at) lastBuy.set(buy.item.marketHashName, buy);
  }
  return [...history.records]
    .map(([name, record]): Candidate => {
      const weeks = Math.max(TRADE_HOLD_DAYS, record.medianDays ?? 2 * TRADE_HOLD_DAYS) / 7;
      // Below zero, being slow must count against an item too.
      return { name, item: history.items.get(name)!, record, weekly: record.cautiousRoi > 0 ? record.cautiousRoi / weeks : record.cautiousRoi * weeks };
    })
    .filter(({ name, item, record }) =>
      record.expectedRoi > 0
      && !keepsLosing(record)
      && !isPatternPriced(name)
      // Spreadsheet rows carry a hand-typed name CSFloat wouldn't know.
      && item.type !== 'unknown'
      && lastBuy.get(name)!.priceCents <= maxCents)
    .sort((a, b) => b.weekly - a.weekly || a.name.localeCompare(b.name));
}

/** What you usually pay: the page starts from it, so ideas are in reach. */
export function usualPrices(flips: Flip[], openBuys: Trade[]): { minCents: number; maxCents: number } {
  const prices = [...flips.map((flip) => flip.buy), ...openBuys]
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100)
    .map((buy) => buy.priceCents);
  if (prices.length === 0) return { minCents: 100, maxCents: 50_00 };
  return {
    minCents: Math.max(50, Math.round(quantile(prices, 0.2))),
    maxCents: Math.max(500, Math.ceil(quantile(prices, 0.9) / 500) * 500),
  };
}

// ---------- What the market says ----------

export function readDemand(check: MarketCheck, now: Date): Demand {
  const age = (iso: string) => (now.getTime() - Date.parse(iso)) / DAY_MS;
  const days = check.days.filter((day) => day.count > 0 && age(day.day) <= 31).sort((a, b) => b.day.localeCompare(a.day));
  const perWeek = days.length
    ? sum(days.filter((day) => age(day.day) <= 14).map((day) => day.count)) / 2
    : salesPerWeek(check.sales, now);
  const recent = days.filter((day) => age(day.day) <= 8).map((day) => day.averageCents);
  const before = days.filter((day) => age(day.day) > 8).map((day) => day.averageCents);
  return {
    perWeek,
    // Medians of days, so one day of low floats or stickers doesn't read as a trend.
    trend: recent.length >= 3 && before.length >= 5 ? median(recent) / median(before) - 1 : undefined,
    worstDayCents: days.length >= 5 ? Math.min(...days.slice(0, 10).map((day) => day.averageCents)) : undefined,
  };
}

/** The plain numbers behind a check, as CSFloat had them at `checkedAt`. */
export interface MarketNow {
  lowest?: MarketListing;
  bids: MarketCheck['bids'];
  lastSale?: MarketSale;
  perWeek: number;
}

export function marketNow(check: MarketCheck, now: Date): MarketNow {
  const first = <T>(list: T[], before: (a: T, b: T) => boolean) => list.reduce<T | undefined>((best, one) => (!best || before(one, best) ? one : best), undefined);
  return {
    lowest: first(check.listings, (a, b) => a.priceCents < b.priceCents),
    bids: check.bids,
    lastSale: first(check.sales, (a, b) => Date.parse(a.at) > Date.parse(b.at)),
    perWeek: readDemand(check, now).perWeek,
  };
}

function salesPerWeek(sales: MarketSale[], now: Date): number {
  if (sales.length < 2) return sales.length;
  const oldest = Math.min(...sales.map((sale) => Date.parse(sale.at)));
  return (sales.length / Math.max(1, (now.getTime() - oldest) / DAY_MS)) * 7;
}

function recentSales(check: MarketCheck, now: Date): MarketSale[] {
  return check.sales.filter((sale) => sale.priceCents > 0 && now.getTime() - Date.parse(sale.at) <= SALE_MAX_AGE_DAYS * DAY_MS);
}

/** Bare copies when there are enough of them: stickers and charms carry a premium of their own. */
function plainSales(sales: MarketSale[]): MarketSale[] {
  const bare = sales.filter((sale) => !sale.dressed);
  return bare.length >= MIN_SALES ? bare : sales;
}

/** A falling price is taken to fall as much again during the trade hold. A rising one is not counted on. */
const afterHold = (cents: number, { trend = 0 }: Demand) => cents * (1 + Math.min(0, trend));

/**
 * What a copy nobody picked by hand sells for. A buy order gets the copies their owners couldn't sell
 * better, so this is the lower quarter of recent sales, and never above the second-cheapest listing.
 */
export function ordinaryResale(check: MarketCheck, demand: Demand, now: Date): number | undefined {
  const sales = plainSales(recentSales(check, now));
  if (sales.length < MIN_SALES) return undefined;
  const asks = check.listings.map((listing) => listing.priceCents).sort((a, b) => a - b);
  return afterHold(Math.min(quantile(sales.map((sale) => sale.priceCents), 0.25), asks[1] ?? asks[0] ?? Infinity), demand);
}

/** What this exact copy should sell for, going by copies with a float close to its own. */
export function copyResale(listing: MarketListing, check: MarketCheck, demand: Demand, now: Date): { cents: number; similar: number } | undefined {
  const sales = plainSales(recentSales(check, now).filter((sale) =>
    sale.paintIndex === undefined || listing.paintIndex === undefined || sale.paintIndex === listing.paintIndex));
  const others = check.listings.filter((other) => other.id !== listing.id);
  let cents: number | undefined;
  let similar = 0;
  if (listing.floatValue === undefined) {
    if (sales.length >= MIN_SALES) cents = median(sales.map((sale) => sale.priceCents));
    const cheapest = Math.min(...others.map((other) => other.priceCents));
    if (cents !== undefined) cents = Math.min(cents, cheapest);
  } else {
    const own = listing.floatValue;
    const range = wearTierRange({ ...check.item, floatValue: own });
    const reach = range ? (range[1] - range[0]) * SIMILAR_SPAN : 0;
    const near = sales
      .filter((sale) => sale.floatValue !== undefined && Math.abs(sale.floatValue - own) <= reach)
      .sort((a, b) => Math.abs(a.floatValue! - own) - Math.abs(b.floatValue! - own))
      .slice(0, SIMILAR_NEAREST);
    if (near.length >= SIMILAR_MIN) {
      cents = median(near.map((sale) => sale.priceCents));
      similar = near.length;
    } else {
      // No close floats sold: worth at least what the poorer copies fetch, if it isn't one of the poorest itself.
      const floats = sales.flatMap((sale) => sale.floatValue ?? []);
      if (floats.length >= MIN_SALES && own <= median(floats)) cents = quantile(sales.map((sale) => sale.priceCents), 0.25);
    }
    if (cents !== undefined) {
      // Nobody pays more for this copy than a better float costs.
      const better = others.filter((other) => other.floatValue !== undefined && other.floatValue <= own);
      cents = Math.min(cents, ...better.map((other) => other.priceCents));
    }
  }
  if (cents === undefined) return undefined;
  return { cents: afterHold(Math.min(cents, listing.estimateCents ?? Infinity), demand), similar };
}

// ---------- Ideas ----------

const STRENGTH_ORDER: Record<Strength, number> = { strong: 0, fair: 1, thin: 2 };

export function buildIdeas(checks: Iterable<MarketCheck>, history: History, options: BuyNextOptions): BuyNext {
  const { feeRate, target, maxCents, now } = options;
  const orders: OrderIdea[] = [];
  const snipes: SnipeIdea[] = [];
  const passed: Pass[] = [];

  for (const check of checks) {
    const { name, item, checkedAt } = check;
    const pass = (reason: PassReason) => passed.push({ name, item, reason });
    const age = now.getTime() - Date.parse(checkedAt);
    if (age > ORDER_TTL_MS) { pass({ kind: 'stale' }); continue; }
    if (isPatternPriced(name)) { pass({ kind: 'pattern' }); continue; }
    const record = history.records.get(name);
    if (record && keepsLosing(record)) {
      pass({ kind: 'lost-before', count: record.count, roi: record.roi });
      continue;
    }
    const demand = readDemand(check, now);
    if (demand.perWeek < MIN_PER_WEEK) { pass({ kind: 'few-sales', perWeek: demand.perWeek }); continue; }
    if (demand.trend !== undefined && demand.trend <= FALLING_FAST) { pass({ kind: 'falling', trend: demand.trend }); continue; }

    const holding = history.holding.get(name) ?? 0;
    const kept = 1 - feeRate;
    const base = (priceCents: number, resale: number) => {
      const resaleCents = Math.floor(resale);
      const netCents = Math.floor(resaleCents * kept) - priceCents;
      const coversWorstDay = demand.worstDayCents !== undefined && demand.worstDayCents * kept >= priceCents;
      return {
        name, item, checkedAt, priceCents, resaleCents, netCents, roi: netCents / priceCents, demand, coversWorstDay, record, holding,
        pocket: pocketFor(history, item, priceCents),
      };
    };
    const grade = (idea: ReturnType<typeof base>, proven: boolean): Strength => {
      const sound = demand.perWeek >= STEADY_PER_WEEK && idea.coversWorstDay && !((demand.trend ?? 0) < FALLING) && holding < CROWDED;
      return !sound ? 'thin' : proven ? 'strong' : 'fair';
    };

    const found = age > SNIPE_TTL_MS ? [] : check.listings
      .filter((listing) => listing.priceCents <= maxCents)
      .flatMap((listing): SnipeIdea[] => {
        const resale = copyResale(listing, check, demand, now);
        if (!resale) return [];
        const idea = base(listing.priceCents, resale.cents);
        if (idea.roi < target) return [];
        return [{
          ...idea,
          kind: 'snipe',
          listingId: listing.id,
          floatValue: listing.floatValue,
          similarSales: resale.similar,
          suspicious: idea.roi >= SUSPICIOUS_ROI,
          strength: grade(idea, idea.roi < SUSPICIOUS_ROI && (listing.floatValue === undefined || resale.similar >= SIMILAR_NEAREST)),
        }];
      })
      .sort((a, b) => b.netCents - a.netCents)
      .slice(0, 2);
    snipes.push(...found);

    const resale = ordinaryResale(check, demand, now);
    let reason: PassReason | undefined;
    if (resale === undefined) reason = { kind: 'few-sales', perWeek: demand.perWeek };
    else if (!check.bids.known) reason = { kind: 'no-bids-read' };
    else {
      const capCents = Math.floor((Math.floor(resale) * kept) / (1 + target));
      const { topCents } = check.bids;
      const bid = topCents === undefined ? capCents : topCents + 1;
      if (bid > capCents) reason = { kind: 'bids-high', topCents: topCents!, capCents };
      else if (bid > maxCents) reason = { kind: 'over-budget' };
      else if (bid > 0) {
        const idea = base(bid, resale);
        const solid = record !== undefined && record.count >= SOLID_RECORD.count && record.weeks >= SOLID_RECORD.weeks
          // A long record of pennies doesn't back a promise of dollars.
          && record.roi >= target / 2;
        orders.push({ ...idea, kind: 'order', capCents, topBidCents: topCents, strength: grade(idea, solid) });
      }
    }
    if (reason && found.length === 0) pass(reason);
  }

  const best = (a: IdeaBase, b: IdeaBase) =>
    STRENGTH_ORDER[a.strength] - STRENGTH_ORDER[b.strength] || b.netCents - a.netCents || a.name.localeCompare(b.name);
  return { orders: orders.sort(best), snipes: snipes.sort(best), passed: passed.sort((a, b) => a.name.localeCompare(b.name)) };
}

function groupBy<T>(values: T[], key: (value: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const list = groups.get(key(value));
    if (list) list.push(value);
    else groups.set(key(value), [value]);
  }
  return groups;
}

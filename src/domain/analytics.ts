import { floatRange } from './floatRanges';
import { itemKind, type ItemKind } from './itemKinds';
import { itemWear, type WearTier } from './listFilters';
import { centsToDollars, DAY_MS, heldDays, isWin, type Flip } from './profit';
import type { Item, Trade } from './types';

export const ANALYTICS_PERIODS = ['30d', '90d', 'all'] as const;
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number];

const PERIOD_DAYS: Record<AnalyticsPeriod, number> = { '30d': 30, '90d': 90, all: Infinity };
const RANKED = 5;
const HOLD_BUCKETS = [
  { label: '0-7 days', max: 7 },
  { label: '8-30 days', max: 30 },
  { label: '31-90 days', max: 90 },
  { label: '91+ days', max: Infinity },
] as const;

export const PRICE_TIERS = [
  { label: '<$5', max: 5 },
  { label: '$5–15', max: 15 },
  { label: '$15–50', max: 50 },
  { label: '$50+', max: Infinity },
] as const;

const WEAR_BOUNDS: Record<WearTier, [number, number]> = {
  'Factory New': [0, 0.07],
  'Minimal Wear': [0.07, 0.15],
  'Field-Tested': [0.15, 0.38],
  'Well-Worn': [0.38, 0.45],
  'Battle-Scarred': [0.45, 1],
};

const WEAR_ROWS = ['FN', 'MW', 'FT', 'WW/BS', 'No wear'] as const;
export type SweetSpotWear = (typeof WEAR_ROWS)[number];

export interface SweetSpotCell {
  tier: string;
  count: number;
  net: number;
  roi?: number;
  sellIds: string[];
}

export interface SweetSpotRow {
  wear: SweetSpotWear;
  cells: SweetSpotCell[];
}

export interface TypeSpeedRow {
  kind: ItemKind;
  count: number;
  net: number;
  roi: number;
  medianDays?: number;
  sellIds: string[];
}

export interface RepeatItemGroup {
  name: string;
  item: Item;
  count: number;
  winRate: number;
  roi: number;
  medianDays?: number;
  net: number;
  sellIds: string[];
}

export interface RoiBucket {
  label: string;
  count: number;
  net: number;
  roi?: number;
  sellIds: string[];
}

export interface CalendarDay {
  /** YYYY-MM-DD in UTC. */
  date: string;
  net: number;
  count: number;
  sellIds: string[];
}

export interface CollectionRow {
  key: string;
  label: string;
  count: number;
  net: number;
  roi: number;
  medianDays?: number;
  sellIds: string[];
}

export interface RarityRow {
  rarity: string;
  count: number;
  net: number;
  roi: number;
  medianDays?: number;
  sellIds: string[];
}

export interface SegmentRow {
  label: string;
  count: number;
  net: number;
  roi: number;
  sellIds: string[];
}

export interface Analytics {
  /** Start of the charted span: the period's start, or the first sale for "all". */
  from: string;
  to: string;
  /** Closed flips sold in the period, oldest sale first. */
  closed: Flip[];
  net: number;
  closedCost: number;
  proceeds: number;
  fees: number;
  weightedReturn?: number;
  medianHeldDays?: number;
  outcomes: { profitable: number; flops: number; even: number; gains: number; losses: number };
  topThreeGainShare?: number;
  byHold: { label: string; net: number; count: number; sellIds: string[] }[];
  winRate?: number;
  averagePercent?: number;
  averageHeldDays?: number;
  /** What the open buys on the Flips sheet cost. */
  openCost: number;
  /** Running net profit after each sale. */
  cumulative: { at: string; total: number }[];
  /** Every month in the span, "2026-10", including months with no sales. */
  byMonth: { month: string; net: number; sellIds: string[] }[];
  /** Best kind first. */
  byKind: { kind: ItemKind; net: number; count: number; sellIds: string[] }[];
  best: Flip[];
  worst: Flip[];
  /** Weighted ROI divided by cost-weighted average hold days. */
  returnPerDay?: number;
  /** Populated price tier column labels used by `sweetSpot`. */
  priceTiers: string[];
  /** Buy price tier x wear grid showing where ROI is strongest. */
  sweetSpot: SweetSpotRow[];
  /** Item types ranked by weighted ROI with median hold speed. */
  byTypeSpeed: TypeSpeedRow[];
  /** Items flipped 2+ times, ranked by weighted ROI. */
  repeatItems: RepeatItemGroup[];
  /** Weighted ROI by hold-duration bucket (0–9d, 10–14d, 15–21d, 22–30d, 30d+). */
  holdRoiBuckets: RoiBucket[];
  /** Weighted ROI by wear-normalized float quartile (Top 25%, 25–50%, 50–75%, Bottom 25%). */
  floatRoiBuckets: RoiBucket[];
  /** Last 91 days (13 weeks) of daily P/L for the calendar heatmap. */
  dailyCalendar: CalendarDay[];
  /** Best and worst performing collections (cases & map collections) by weighted ROI. */
  collections: { best: CollectionRow[]; worst: CollectionRow[] };
  /** CS2 rarities ranked by weighted ROI with median hold speed. */
  byRarity: RarityRow[];
  /** Weighted ROI split by item variant (Normal, StatTrak, Souvenir). */
  byVariant: SegmentRow[];
  /** Weighted ROI split by applied stickers vs plain items. */
  byStickers: SegmentRow[];
  /** Weighted ROI for Fade finishes and charm-equipped items. */
  byExtras: SegmentRow[];
}

/** Flips whose sale date wasn't recorded (spreadsheet rows) can't be placed in time, so they're left out. */
export function analyze(flips: Flip[], openBuys: Trade[], period: AnalyticsPeriod, now: Date): Analytics {
  const to = now.toISOString();
  const cutoff = now.getTime() - PERIOD_DAYS[period] * DAY_MS;
  const closed = flips
    .filter((flip) => flip.sell.source !== 'xlsx' && Date.parse(flip.sell.at) >= cutoff)
    .sort((a, b) => a.sell.at.localeCompare(b.sell.at));
  const from = period === 'all' ? (closed[0]?.sell.at ?? to) : new Date(cutoff).toISOString();

  let running = 0;
  const cumulative = closed.map((flip) => ({ at: flip.sell.at, total: (running += flip.netProfit) }));
  const held = closed.map(heldDays).filter((days): days is number => days !== undefined);
  const byNet = [...closed].sort((a, b) => b.netProfit - a.netProfit);
  const profitable = byNet.filter((flip) => Math.round(flip.netProfit * 100) > 0);
  const flops = byNet.filter((flip) => !isWin(flip.netProfit));
  const gains = sumNet(profitable);
  const closedCost = closed.reduce((sum, flip) => sum + flip.buyPrice, 0);

  const weightedReturn = closedCost > 0 ? (running / closedCost) * 100 : undefined;
  const medianHeldDays = median(held);
  const costWeightedHoldDays = computeCostWeightedHoldDays(closed);
  const { tiers: priceTiers, rows: sweetSpot } = buildSweetSpot(closed);

  return {
    from,
    to,
    closed,
    net: running,
    closedCost,
    proceeds: closed.reduce((sum, flip) => sum + flip.sellPrice, 0),
    fees: closed.reduce((sum, flip) => sum + flip.fee, 0),
    weightedReturn,
    medianHeldDays,
    outcomes: {
      profitable: profitable.length, flops: flops.length, even: closed.length - profitable.length - flops.length,
      gains, losses: sumNet(flops),
    },
    topThreeGainShare: gains > 0 ? sumNet(profitable.slice(0, 3)) / gains : undefined,
    byHold: groupByHold(closed),
    winRate: closed.length ? (closed.length - flops.length) / closed.length : undefined,
    averagePercent: closed.length ? average(closed.map((flip) => flip.profitPercent)) : undefined,
    averageHeldDays: held.length ? average(held) : undefined,
    openCost: centsToDollars(openBuys.reduce((sum, buy) => sum + buy.priceCents, 0)),
    cumulative,
    byMonth: monthsBetween(from, to).map((month) => {
      const trades = closed.filter((flip) => flip.sell.at.startsWith(month));
      return { month, net: sumNet(trades), sellIds: trades.map((flip) => flip.sell.id) };
    }),
    byKind: groupByKind(closed),
    best: profitable.slice(0, RANKED),
    worst: flops.reverse().slice(0, RANKED),
    returnPerDay: weightedReturn !== undefined && costWeightedHoldDays !== undefined ? weightedReturn / Math.max(1, costWeightedHoldDays) : undefined,
    priceTiers,
    sweetSpot,
    byTypeSpeed: groupByTypeSpeed(closed),
    repeatItems: groupRepeatItems(closed),
    holdRoiBuckets: buildHoldRoiBuckets(closed),
    floatRoiBuckets: buildFloatRoiBuckets(closed),
    dailyCalendar: buildDailyCalendar(flips, now),
    collections: groupByCollection(closed),
    byRarity: groupByRarity(closed),
    byVariant: groupByVariant(closed),
    byStickers: groupByStickers(closed),
    byExtras: groupByExtras(closed),
  };
}

/** "2026-08", "2026-09", ... for every month the span touches. */
export function monthsBetween(fromIso: string, toIso: string): string[] {
  const months: string[] = [];
  let [year, month] = [Number(fromIso.slice(0, 4)), Number(fromIso.slice(5, 7))];
  const last = toIso.slice(0, 7);
  for (let key = monthKey(year, month); key <= last; key = monthKey(year, month)) {
    months.push(key);
    [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
  }
  return months;
}

function groupByHold(flips: Flip[]) {
  const buckets = HOLD_BUCKETS.map(({ label }) => ({ label, count: 0, net: 0, sellIds: [] as string[] }));
  for (const flip of flips) {
    const days = heldDays(flip);
    if (days === undefined) continue;
    const bucket = buckets[HOLD_BUCKETS.findIndex(({ max }) => days <= max)];
    if (!bucket) continue;
    bucket.count += 1;
    bucket.net += flip.netProfit;
    bucket.sellIds.push(flip.sell.id);
  }
  return buckets;
}

function median(values: number[]) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

function groupByKind(flips: Flip[]) {
  const groups = new Map<ItemKind, Analytics['byKind'][number]>();
  flips.forEach((flip) => {
    const kind = itemKind(flip.buy.item);
    const group = groups.get(kind) ?? { kind, net: 0, count: 0, sellIds: [] };
    group.net += flip.netProfit;
    group.count += 1;
    group.sellIds.push(flip.sell.id);
    groups.set(kind, group);
  });
  return [...groups.values()].sort((a, b) => b.net - a.net);
}

const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;
const sumNet = (flips: Flip[]) => flips.reduce((sum, flip) => sum + flip.netProfit, 0);
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function sweetSpotWear(item: Item): SweetSpotWear {
  const wear = itemWear(item);
  if (wear === 'Factory New') return 'FN';
  if (wear === 'Minimal Wear') return 'MW';
  if (wear === 'Field-Tested') return 'FT';
  if (wear === 'Well-Worn' || wear === 'Battle-Scarred') return 'WW/BS';
  return 'No wear';
}

function computeCostWeightedHoldDays(flips: Flip[]): number | undefined {
  let weighted = 0;
  let cost = 0;
  for (const flip of flips) {
    const days = heldDays(flip);
    if (days === undefined || flip.buyPrice <= 0) continue;
    weighted += flip.buyPrice * Math.max(1, days);
    cost += flip.buyPrice;
  }
  return cost > 0 ? weighted / cost : undefined;
}

function flipItemWithFloat(flip: Flip): Item {
  return flip.sell.item.floatValue !== undefined
    ? flip.sell.item
    : { ...flip.sell.item, floatValue: flip.buy.item.floatValue };
}

function repeatItemName(item: Item): string {
  const base = item.itemName || item.marketHashName;
  const prefix = item.isStatTrak && !base.startsWith('StatTrak') ? 'StatTrak™ '
    : item.isSouvenir && !base.startsWith('Souvenir') ? 'Souvenir '
    : '';
  return prefix + base;
}

function buildSweetSpot(flips: Flip[]): { tiers: string[]; rows: SweetSpotRow[] } {
  const rows: SweetSpotRow[] = WEAR_ROWS.map((wear) => ({
    wear,
    cells: PRICE_TIERS.map(({ label }) => ({ tier: label, count: 0, net: 0, sellIds: [] })),
  }));
  const costs = rows.map((row) => row.cells.map(() => 0));

  for (const flip of flips) {
    const rowIdx = WEAR_ROWS.indexOf(sweetSpotWear(flipItemWithFloat(flip)));
    const colIdx = PRICE_TIERS.findIndex(({ max }) => flip.buyPrice < max);
    if (rowIdx < 0 || colIdx < 0) continue;
    const cell = rows[rowIdx].cells[colIdx];
    cell.count += 1;
    cell.net += flip.netProfit;
    cell.sellIds.push(flip.sell.id);
    costs[rowIdx][colIdx] += flip.buyPrice;
  }

  const withRoi = rows
    .map((row, rowIdx) => ({
      wear: row.wear,
      cells: row.cells.map((cell, colIdx) => ({
        ...cell,
        roi: costs[rowIdx][colIdx] > 0 ? (cell.net / costs[rowIdx][colIdx]) * 100 : undefined,
      })),
    }))
    .filter((row) => row.cells.some((cell) => cell.count > 0));

  // Drop empty price-tier columns so unused high brackets don't dominate the matrix.
  const activeCols = PRICE_TIERS
    .map((_, colIdx) => colIdx)
    .filter((colIdx) => withRoi.some((row) => row.cells[colIdx].count > 0));
  const usedCols = activeCols.length > 0 ? activeCols : PRICE_TIERS.map((_, i) => i);

  return {
    tiers: usedCols.map((colIdx) => PRICE_TIERS[colIdx].label),
    rows: withRoi.map((row) => ({
      wear: row.wear,
      cells: usedCols.map((colIdx) => row.cells[colIdx]),
    })),
  };
}

/** 0 = cleanest float inside this skin's wear tier, 1 = worst float inside this wear tier. */
export function wearFloatRank(item: Item): number | undefined {
  if (item.floatValue === undefined) return undefined;
  const wear = itemWear(item);
  if (!wear) return undefined;
  const [wearLo, wearHi] = WEAR_BOUNDS[wear];
  const cap = floatRange(item);
  const lo = cap ? Math.max(wearLo, cap.min) : wearLo;
  const hi = cap ? Math.min(wearHi, cap.max) : wearHi;
  if (hi <= lo) return undefined;
  return Math.max(0, Math.min(1, (item.floatValue - lo) / (hi - lo)));
}

function groupByTypeSpeed(flips: Flip[]): TypeSpeedRow[] {
  const map = new Map<ItemKind, { count: number; net: number; cost: number; days: number[]; sellIds: string[] }>();
  for (const flip of flips) {
    const kind = itemKind(flip.sell.item);
    const entry = map.get(kind) ?? { count: 0, net: 0, cost: 0, days: [], sellIds: [] };
    entry.count += 1;
    entry.net += flip.netProfit;
    entry.cost += flip.buyPrice;
    const d = heldDays(flip);
    if (d !== undefined) entry.days.push(d);
    entry.sellIds.push(flip.sell.id);
    map.set(kind, entry);
  }
  return [...map.entries()]
    .map(([kind, entry]) => ({
      kind,
      count: entry.count,
      net: entry.net,
      roi: entry.cost > 0 ? (entry.net / entry.cost) * 100 : 0,
      medianDays: median(entry.days),
      sellIds: entry.sellIds,
    }))
    .sort((a, b) => b.roi - a.roi);
}

function groupRepeatItems(flips: Flip[]): RepeatItemGroup[] {
  const map = new Map<string, { item: Item; count: number; wins: number; net: number; cost: number; days: number[]; sellIds: string[] }>();
  for (const flip of flips) {
    const name = repeatItemName(flip.sell.item);
    const entry = map.get(name) ?? { item: flip.sell.item, count: 0, wins: 0, net: 0, cost: 0, days: [], sellIds: [] };
    entry.item = flip.sell.item;
    entry.count += 1;
    if (isWin(flip.netProfit)) entry.wins += 1;
    entry.net += flip.netProfit;
    entry.cost += flip.buyPrice;
    const d = heldDays(flip);
    if (d !== undefined) entry.days.push(d);
    entry.sellIds.push(flip.sell.id);
    map.set(name, entry);
  }
  return [...map.entries()]
    .filter(([, entry]) => entry.count >= 2)
    .map(([name, entry]) => ({
      name,
      item: entry.item,
      count: entry.count,
      winRate: entry.wins / entry.count,
      roi: entry.cost > 0 ? (entry.net / entry.cost) * 100 : 0,
      medianDays: median(entry.days),
      net: entry.net,
      sellIds: entry.sellIds,
    }))
    .sort((a, b) => b.roi - a.roi);
}

const HOLD_ROI_TIERS = [
  { label: '0–9d', max: 9 },
  { label: '10–14d', max: 14 },
  { label: '15–21d', max: 21 },
  { label: '22–30d', max: 30 },
  { label: '30d+', max: Infinity },
] as const;

function buildHoldRoiBuckets(flips: Flip[]): RoiBucket[] {
  const buckets = HOLD_ROI_TIERS.map(({ label }) => ({ label, count: 0, net: 0, cost: 0, sellIds: [] as string[] }));
  for (const flip of flips) {
    const days = heldDays(flip);
    if (days === undefined) continue;
    const idx = HOLD_ROI_TIERS.findIndex(({ max }) => days <= max);
    if (idx < 0) continue;
    buckets[idx].count += 1;
    buckets[idx].net += flip.netProfit;
    buckets[idx].cost += flip.buyPrice;
    buckets[idx].sellIds.push(flip.sell.id);
  }
  return buckets.map(({ label, count, net, cost, sellIds }) => ({
    label,
    count,
    net,
    roi: cost > 0 ? (net / cost) * 100 : undefined,
    sellIds,
  }));
}

const FLOAT_QUARTILES = [
  { label: 'Top 25%', max: 0.25 },
  { label: '25–50%', max: 0.5 },
  { label: '50–75%', max: 0.75 },
  { label: 'Bottom 25%', max: Infinity },
] as const;

function buildFloatRoiBuckets(flips: Flip[]): RoiBucket[] {
  const buckets = FLOAT_QUARTILES.map(({ label }) => ({ label, count: 0, net: 0, cost: 0, sellIds: [] as string[] }));
  for (const flip of flips) {
    const rank = wearFloatRank(flipItemWithFloat(flip));
    if (rank === undefined) continue;
    const idx = FLOAT_QUARTILES.findIndex(({ max }) => rank <= max);
    if (idx < 0) continue;
    buckets[idx].count += 1;
    buckets[idx].net += flip.netProfit;
    buckets[idx].cost += flip.buyPrice;
    buckets[idx].sellIds.push(flip.sell.id);
  }
  return buckets.map(({ label, count, net, cost, sellIds }) => ({
    label,
    count,
    net,
    roi: cost > 0 ? (net / cost) * 100 : undefined,
    sellIds,
  }));
}

export function formatCollectionLabel(raw: string): { label: string } {
  const cleaned = raw
    .replace(/^The\s+/i, '')
    .replace(/\s+Collection$/i, '')
    .replace(/\s+(Weapon\s+)?Case$/i, '')
    .trim();
  if (/^set_/i.test(cleaned)) {
    return { label: cleaned.replace(/^set_/i, '').replace(/_/g, ' ') };
  }
  return { label: cleaned || raw };
}

function groupByCollection(flips: Flip[]): { best: CollectionRow[]; worst: CollectionRow[] } {
  const map = new Map<string, { label: string; count: number; net: number; cost: number; days: number[]; sellIds: string[] }>();
  for (const flip of flips) {
    const raw = flip.sell.item.collection ?? flip.buy.item.collection;
    if (!raw) continue;
    const entry = map.get(raw) ?? { ...formatCollectionLabel(raw), count: 0, net: 0, cost: 0, days: [], sellIds: [] };
    entry.count += 1;
    entry.net += flip.netProfit;
    entry.cost += flip.buyPrice;
    const d = heldDays(flip);
    if (d !== undefined) entry.days.push(d);
    entry.sellIds.push(flip.sell.id);
    map.set(raw, entry);
  }
  const rows: CollectionRow[] = [...map.entries()].map(([key, entry]) => ({
    key,
    label: entry.label,
    count: entry.count,
    net: entry.net,
    roi: entry.cost > 0 ? (entry.net / entry.cost) * 100 : 0,
    medianDays: median(entry.days),
    sellIds: entry.sellIds,
  }));
  const best = rows.filter((row) => row.roi >= 0).sort((a, b) => b.roi - a.roi).slice(0, 4);
  const worst = rows.filter((row) => row.roi < 0).sort((a, b) => a.roi - b.roi).slice(0, 4);
  return { best, worst };
}

function groupByRarity(flips: Flip[]): RarityRow[] {
  const map = new Map<string, { count: number; net: number; cost: number; days: number[]; sellIds: string[] }>();
  for (const flip of flips) {
    const rarity = flip.sell.item.rarityName ?? flip.buy.item.rarityName;
    if (!rarity) continue;
    const entry = map.get(rarity) ?? { count: 0, net: 0, cost: 0, days: [], sellIds: [] };
    entry.count += 1;
    entry.net += flip.netProfit;
    entry.cost += flip.buyPrice;
    const d = heldDays(flip);
    if (d !== undefined) entry.days.push(d);
    entry.sellIds.push(flip.sell.id);
    map.set(rarity, entry);
  }
  return [...map.entries()]
    .map(([rarity, entry]) => ({
      rarity,
      count: entry.count,
      net: entry.net,
      roi: entry.cost > 0 ? (entry.net / entry.cost) * 100 : 0,
      medianDays: median(entry.days),
      sellIds: entry.sellIds,
    }))
    .sort((a, b) => b.roi - a.roi);
}

function buildSegmentRows(
  flips: Flip[],
  classify: (flip: Flip) => string | undefined,
  order: readonly string[],
): SegmentRow[] {
  const map = new Map<string, { count: number; net: number; cost: number; sellIds: string[] }>();
  for (const flip of flips) {
    const label = classify(flip);
    if (!label) continue;
    const entry = map.get(label) ?? { count: 0, net: 0, cost: 0, sellIds: [] };
    entry.count += 1;
    entry.net += flip.netProfit;
    entry.cost += flip.buyPrice;
    entry.sellIds.push(flip.sell.id);
    map.set(label, entry);
  }
  return order
    .map((label) => {
      const entry = map.get(label);
      if (!entry) return undefined;
      return {
        label,
        count: entry.count,
        net: entry.net,
        roi: entry.cost > 0 ? (entry.net / entry.cost) * 100 : 0,
        sellIds: entry.sellIds,
      };
    })
    .filter((row): row is SegmentRow => row !== undefined);
}

function groupByVariant(flips: Flip[]): SegmentRow[] {
  return buildSegmentRows(
    flips,
    (flip) => {
      const item = flip.sell.item;
      if (item.isStatTrak) return 'StatTrak™';
      if (item.isSouvenir) return 'Souvenir';
      return 'Normal';
    },
    ['Normal', 'StatTrak™', 'Souvenir'],
  );
}

function groupByStickers(flips: Flip[]): SegmentRow[] {
  return buildSegmentRows(
    flips,
    (flip) => {
      const has = (flip.sell.item.stickers?.length ?? 0) > 0 || (flip.buy.item.stickers?.length ?? 0) > 0;
      return has ? 'With stickers' : 'Plain';
    },
    ['With stickers', 'Plain'],
  );
}

function groupByExtras(flips: Flip[]): SegmentRow[] {
  const rows: SegmentRow[] = [];
  const fade = flips.filter((f) => f.sell.item.fadePercent !== undefined || f.buy.item.fadePercent !== undefined);
  if (fade.length > 0) {
    const net = sumNet(fade);
    const cost = fade.reduce((s, f) => s + f.buyPrice, 0);
    rows.push({ label: 'Fade %', count: fade.length, net, roi: cost > 0 ? (net / cost) * 100 : 0, sellIds: fade.map((f) => f.sell.id) });
  }
  const charm = flips.filter((f) => (f.sell.item.charms?.length ?? 0) > 0 || (f.buy.item.charms?.length ?? 0) > 0);
  if (charm.length > 0) {
    const net = sumNet(charm);
    const cost = charm.reduce((s, f) => s + f.buyPrice, 0);
    rows.push({ label: 'With charm', count: charm.length, net, roi: cost > 0 ? (net / cost) * 100 : 0, sellIds: charm.map((f) => f.sell.id) });
  }
  return rows;
}

const CALENDAR_DAYS = 91; // 13 full weeks

function buildDailyCalendar(flips: Flip[], now: Date): CalendarDay[] {
  const endDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const startDay = endDay - (CALENDAR_DAYS - 1) * DAY_MS;
  const byDate = new Map<string, CalendarDay>();
  const days: CalendarDay[] = [];
  for (let i = 0; i < CALENDAR_DAYS; i++) {
    const date = new Date(startDay + i * DAY_MS).toISOString().slice(0, 10);
    const day: CalendarDay = { date, net: 0, count: 0, sellIds: [] };
    byDate.set(date, day);
    days.push(day);
  }
  for (const flip of flips) {
    if (flip.sell.source === 'xlsx') continue;
    const key = flip.sell.at.slice(0, 10);
    const day = byDate.get(key);
    if (!day) continue;
    day.net += flip.netProfit;
    day.count += 1;
    day.sellIds.push(flip.sell.id);
  }
  return days;
}

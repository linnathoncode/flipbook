/**
 * What the phone app opens on: everything that happened to your items, newest first, and what changed
 * since you last looked. Worked out from the same rows as the sheets, so the figures always agree.
 */
import { EMPTY_FILTER, type ListFilter, type SheetRow } from './listFilters';
import { DAY_MS } from './profit';

const MINUTE_MS = 60 * 1000;
/** Closing the app for less than this is the same visit, so a quick switch to CSFloat doesn't clear the news. */
export const SAME_VISIT_MS = 30 * MINUTE_MS;

/** Where an unsold item is on its way to being sold. */
export type Stage = 'listed' | 'ready' | 'locked';

export const STAGE_NAME: Record<Stage, string> = { listed: 'Listed', ready: 'Ready to list', locked: 'Locked' };

export function stageOf(row: SheetRow): Stage | undefined {
  if (row.status !== 'open') return undefined;
  if (row.listing) return 'listed';
  return row.tradeHold ? 'locked' : 'ready';
}

/** Shows only what's at that step. */
export function stageFilter(stage: Stage): ListFilter {
  if (stage === 'listed') return { ...EMPTY_FILTER, result: 'listed' };
  return stage === 'locked' ? { ...EMPTY_FILTER, result: 'tradeHold', excludedResults: ['listed'] } : { ...EMPTY_FILTER, result: 'open', excludedResults: ['listed', 'tradeHold'] };
}

const STAGE_ORDER: Record<Stage, number> = { listed: 0, ready: 1, locked: 2 };

/** Listed first, then what can be listed, then what's locked with the next to unlock on top. Newest buys lead otherwise. */
export function byStage(rows: SheetRow[]): SheetRow[] {
  const rank = (row: SheetRow) => {
    const stage = stageOf(row);
    return stage ? STAGE_ORDER[stage] : 3;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b)
    || (stageOf(a) === 'locked' ? a.tradeHold!.until.localeCompare(b.tradeHold!.until) : 0)
    || (b.boughtAt ?? b.soldAt ?? '').localeCompare(a.boughtAt ?? a.soldAt ?? ''));
}

export interface ShelfRow {
  row: SheetRow;
  /** True on the Flips sheet. Folders never count toward flip profit. */
  counted: boolean;
}

export type EventKind = 'sold' | 'bought' | 'unlocked' | 'listed';

export interface TodayEvent {
  key: string;
  kind: EventKind;
  at: string;
  row: SheetRow;
  counted: boolean;
}

/** Newest first. Spreadsheet rows have no real time of day or sale date, and sales waiting for a buy have a card of their own. */
export function todayEvents(rows: ShelfRow[], now: Date): TodayEvent[] {
  const events: TodayEvent[] = [];
  const add = (kind: EventKind, at: string | undefined, { row, counted }: ShelfRow) => {
    if (at !== undefined && Date.parse(at) <= now.getTime()) events.push({ key: `${kind}:${row.key}`, kind, at, row, counted });
  };
  for (const shelf of rows) {
    const { row, counted } = shelf;
    if (row.buy && row.buy.source !== 'xlsx') add('bought', row.buy.at, shelf);
    if (row.sell && row.sell.source !== 'xlsx' && !row.ambiguous) add('sold', row.sell.at, shelf);
    if (row.status !== 'open') continue;
    if (counted) add('unlocked', row.buy?.tradeHoldUntil, shelf);
    add('listed', row.listing?.listedAt, shelf);
  }
  return events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.key.localeCompare(b.key));
}

/** YYYY-MM-DD on the user's own clock. */
export function localDay(at: string | Date): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Calendar days from `at` to `now`: 0 is today, 1 yesterday, −1 tomorrow. Daylight saving doesn't shift it. */
export function daysBefore(at: string | Date, now: Date): number {
  const noon = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12).getTime();
  return Math.round((noon(now) - noon(new Date(at))) / DAY_MS);
}

export interface EventDay {
  day: string;
  events: TodayEvent[];
  sold: number;
  /** Profit from that day's sales on the Flips sheet; missing when there were none. */
  net?: number;
}

/** Keeps the order the events came in. */
export function groupByDay(events: TodayEvent[]): EventDay[] {
  const days = new Map<string, EventDay>();
  for (const event of events) {
    const day = localDay(event.at);
    const group = days.get(day) ?? { day, events: [], sold: 0 };
    days.set(day, group);
    group.events.push(event);
  }
  for (const group of days.values()) Object.assign(group, soldIn(group.events));
  return [...days.values()];
}

function soldIn(events: TodayEvent[]): { sold: number; net?: number } {
  const sold = events.filter((event) => event.kind === 'sold');
  const nets = sold.filter((event) => event.counted && event.row.net !== undefined).map((event) => event.row.net!);
  return { sold: sold.length, net: nets.length ? nets.reduce((sum, net) => sum + net, 0) : undefined };
}

export interface News {
  sold: number;
  net?: number;
  bought: number;
  unlocked: number;
  listed: number;
  /** Nothing at all happened. */
  quiet: boolean;
}

/** What happened after `since`. An item bought and listed in one go counts in both. */
export function newsSince(events: TodayEvent[], since: string): News {
  const fresh = events.filter((event) => Date.parse(event.at) > Date.parse(since));
  const count = (kind: EventKind) => fresh.filter((event) => event.kind === kind).length;
  return { ...soldIn(fresh), bought: count('bought'), unlocked: count('unlocked'), listed: count('listed'), quiet: fresh.length === 0 };
}

/** Calendar days, today included: a week, a month, or 13 weeks. */
const SPANS = [7, 30, 91] as const;
export type Span = (typeof SPANS)[number];

const spanStart = (span: Span, now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - (span - 1));
const counts = (event: TodayEvent) => event.kind === 'sold' && event.counted && event.row.net !== undefined;

/** Over the shortest span that has a sale in it, so a slow week still opens on a figure. */
export function recentProfit(events: TodayEvent[], now: Date): { days: Span; sold: number; net: number } | undefined {
  for (const days of SPANS) {
    const from = spanStart(days, now).getTime();
    const { sold, net } = soldIn(events.filter((event) => event.counted && Date.parse(event.at) >= from));
    if (net !== undefined) return { days, sold, net };
  }
  return undefined;
}

export interface StripBar {
  /** The day it covers, or the first of its seven. */
  start: Date;
  net: number;
  /** The part of it that the headline counts: all of it, or what sold since the last visit. */
  fresh: number;
}

/** The shortest span that reaches back to the last visit. */
export const spanSince = (since: string, now: Date): Span => SPANS.find((span) => spanStart(span, now).getTime() <= Date.parse(since)) ?? 91;

/** Profit by day, oldest first, or by week over the longest span. The fresh parts add up to the headline. */
export function profitStrip(events: TodayEvent[], span: Span, now: Date, since?: string): StripBar[] {
  const from = spanStart(span, now);
  const each = span > 31 ? 7 : 1;
  const bars = Array.from({ length: span / each }, (_, i): StripBar => ({ start: new Date(from.getFullYear(), from.getMonth(), from.getDate() + i * each), net: 0, fresh: 0 }));
  for (const event of events.filter(counts)) {
    const isFresh = since === undefined || Date.parse(event.at) > Date.parse(since);
    const index = Math.floor((span - 1 - daysBefore(event.at, now)) / each);
    // A visit longer ago than the longest span still counts in full, in the first bar.
    const bar = bars[index] ?? (isFresh && since !== undefined ? bars[0] : undefined);
    if (!bar) continue;
    bar.net += event.row.net!;
    if (isFresh) bar.fresh += event.row.net!;
  }
  return bars;
}

export interface Unlocks {
  /** Today and the next seven days. */
  days: { date: Date; rows: SheetRow[] }[];
  /** Locked for longer than that. */
  later: SheetRow[];
}

const AHEAD_DAYS = 8;

export function unlocksAhead(rows: SheetRow[], now: Date): Unlocks {
  const days = Array.from({ length: AHEAD_DAYS }, (_, i) => ({ date: new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), rows: [] as SheetRow[] }));
  const later: SheetRow[] = [];
  for (const row of byStage(rows.filter((candidate) => stageOf(candidate) === 'locked'))) (days[-daysBefore(row.tradeHold!.until, now)]?.rows ?? later).push(row);
  return { days, later };
}

export interface Visit {
  /** When the visit before this one ended. Missing on the first. */
  since?: string;
  /** When flipbook was last on screen. */
  seenAt: string;
}

/** Opening the app again soon carries on the same visit; later starts a new one from when it was last on screen. */
export function nextVisit(last: Visit | undefined, now: Date): Visit {
  const seenAt = now.toISOString();
  const away = now.getTime() - Date.parse(last?.seenAt ?? '');
  // Nothing saved, or nothing that can be read as a time.
  if (!last || !Number.isFinite(away)) return { seenAt };
  return { since: away >= SAME_VISIT_MS ? last.seenAt : last.since, seenAt };
}

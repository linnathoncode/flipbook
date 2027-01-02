/**
 * What the phone app opens on: everything that happened to your items, newest first, and what changed
 * since you last looked. Worked out from the same rows as the sheets, so the figures always agree.
 */
import type { SheetRow } from './listFilters';
import { DAY_MS } from './profit';

const MINUTE_MS = 60 * 1000;
/** Closing the app for less than this is the same visit, so a quick switch to CSFloat doesn't clear the news. */
export const SAME_VISIT_MS = 30 * MINUTE_MS;

/** Where an unsold item is on its way to being sold. */
export type Stage = 'listed' | 'ready' | 'locked';

export function stageOf(row: SheetRow): Stage | undefined {
  if (row.status !== 'open') return undefined;
  if (row.listing) return 'listed';
  return row.tradeHold ? 'locked' : 'ready';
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

/** The shortest of these spans that has a sale in it, so a slow week still opens on a figure. */
const RECENT_DAYS = [7, 30, 90] as const;

export function recentProfit(events: TodayEvent[], now: Date): { days: number; sold: number; net: number } | undefined {
  for (const days of RECENT_DAYS) {
    const from = now.getTime() - days * DAY_MS;
    const { sold, net } = soldIn(events.filter((event) => event.counted && Date.parse(event.at) > from));
    if (net !== undefined) return { days, sold, net };
  }
  return undefined;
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
  if (!last) return { seenAt };
  const away = now.getTime() - Date.parse(last.seenAt);
  return { since: away >= SAME_VISIT_MS || !Number.isFinite(away) ? last.seenAt : last.since, seenAt };
}

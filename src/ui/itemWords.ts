/** What an item's row, story and dates say or draw. The phone app uses all of it, the extension's pages some. */
import type { SheetRow, TradeHold } from '../domain/listFilters';
import { DAY_MS } from '../domain/profit';
import { daysBefore, stageOf, type News } from '../domain/today';
import type { Item, TradeSource } from '../domain/types';
import { formatMoney, formatPercent, formatSignedMoney, plural } from './format';
import { itemTitle } from './components/shared';

const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const dayAndYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const month = new Intl.DateTimeFormat('en-US', { month: 'long' });
const monthAndYear = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });

/** About ten months: past that, a bare "Dec 20" could be either year. */
const YEAR_AFTER_DAYS = 300;
const needsYear = (date: Date, now: Date) => Math.abs(daysBefore(date, now)) > YEAR_AFTER_DAYS;

/** "Dec 20". The year comes along only when it's needed, so December doesn't get longer on January 1. */
export function phoneDate(at: string | Date, now = new Date()): string {
  const date = new Date(at);
  return (needsYear(date, now) ? dayAndYear : day).format(date);
}

/** "December", with the year once that isn't clear. */
export const phoneMonth = (date: Date, now: Date) => (needsYear(date, now) ? monthAndYear : month).format(date);

export const formatClock = (iso: string) => clock.format(new Date(iso));

/** "Today", "Yesterday", "Thursday", then dates. */
export function dayName(at: string | Date, now: Date): string {
  const ago = daysBefore(at, now);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  if (ago > 1 && ago < 7) return weekday.format(new Date(at));
  return phoneDate(at, now);
}

const EVENING_HOUR = 18;

/** Ends a sentence: "since 9:40 AM", "since last night", "since Monday". */
export function sinceWords(since: string, now: Date): string {
  const ago = daysBefore(since, now);
  if (ago <= 0) return `since ${formatClock(since)}`;
  if (ago === 1) return new Date(since).getHours() >= EVENING_HOUR ? 'since last night' : 'since yesterday';
  return `since ${dayName(since, now)}`;
}

/** "2 sold, 1 unlocked", leaving out what didn't happen. */
export function newsWords({ sold, unlocked, bought, listed }: News): string {
  return [
    sold && `${sold} sold`,
    unlocked && `${unlocked} unlocked`,
    bought && `${bought} bought`,
    listed && `${listed} listed`,
  ].filter(Boolean).join(', ');
}

/** "tomorrow", "Monday", "at 6:05 PM" for today. */
export function unlockWhen(until: string, now: Date): string {
  const ahead = -daysBefore(until, now);
  if (ahead <= 0) return `at ${formatClock(until)}`;
  if (ahead === 1) return 'tomorrow';
  return ahead < 7 ? weekday.format(new Date(until)) : phoneDate(until, now);
}

export interface PhoneName {
  /** The skin, which is what people call it. */
  main: string;
  /** What it's on and its wear: "AK-47 FT". */
  kind: string;
}

/** "StatTrak™ AK-47 | Redline" is Redline, ST AK-47 FT. Names with no finish stay whole. */
export function phoneName(item: Item, source?: TradeSource): PhoneName {
  const { name, detail, longDetail } = itemTitle(item, source);
  const split = name.indexOf(' | ');
  if (split < 0) return { main: name, kind: detail ?? longDetail ?? '' };
  const weapon = name.slice(0, split).replace('StatTrak™ ', 'ST ').replace('Souvenir ', 'SV ');
  return { main: name.slice(split + 3), kind: [weapon, detail].filter(Boolean).join(' ') };
}

/** What the second line says after the item's kind. Tone is for the part that needs noticing. `kept` is for Holds, which aren't for sale. */
export function rowStatus(row: SheetRow, now: Date, kept = false): { text: string; tone?: 'notice' | 'strong' } {
  if (row.status === 'sale') return row.ambiguous ? { text: 'pick its buy', tone: 'notice' } : { text: 'no buy on record' };
  if (row.status === 'closed') {
    if (row.tradeHold) return { text: `clears ${unlockWhen(row.tradeHold.until, now)}`, tone: 'notice' };
    if (row.sell?.state === 'pending') return { text: 'sale pending', tone: 'notice' };
    return { text: `${formatMoney(row.buyPrice)} to ${formatMoney(row.sellPrice)}` };
  }
  const stage = stageOf(row);
  if (stage === 'listed') return { text: `${row.listing!.auction ? 'auction' : 'listed'} ${sinceDays(row.listing!.listedAt, now)}` };
  if (stage === 'locked') return { text: `unlocks ${unlockWhen(row.tradeHold!.until, now)}`, tone: 'notice' };
  if (row.buy?.state === 'pending') return { text: 'purchase pending', tone: 'notice' };
  if (kept) return { text: `held ${plural(row.held ?? 0, 'day')}` };
  return { text: 'ready to list', tone: 'strong' };
}

export type Mark =
  /** `share` is how much of the hold is behind it. */
  | { kind: 'locked' | 'clears'; text: string; share: number }
  | { kind: 'listed' | 'auction' | 'pending' | 'held'; text: string }
  | { kind: 'ready' }
  | { kind: 'trade'; from: string; to: string }
  | { kind: 'words'; text: string; tone?: 'notice' };

/** Steam holds a traded item for a week. */
const HOLD_DAYS = 7;

/** The lock on a row's item, whatever else is going on with it. */
export function holdMark(hold: TradeHold, now: Date): Mark {
  return { kind: hold.side === 'sell' ? 'clears' : 'locked', text: timeLeft(hold.until, now), share: holdShare(hold.until, now) };
}

/** What a row draws in place of `rowStatus`, which screen readers still get. */
export function rowMark(row: SheetRow, now: Date, kept = false): Mark {
  const hold = row.tradeHold;
  if (hold && (row.status === 'closed' || stageOf(row) === 'locked')) return holdMark(hold, now);
  if (row.status === 'sale') return row.ambiguous ? { kind: 'words', text: 'pick its buy', tone: 'notice' } : { kind: 'words', text: 'no buy on record' };
  if ((row.sell ?? row.buy)?.state === 'pending') return { kind: 'pending', text: 'pending' };
  if (row.status === 'closed') return { kind: 'trade', from: formatMoney(row.buyPrice), to: formatMoney(row.sellPrice) };
  if (row.listing) return { kind: row.listing.auction ? 'auction' : 'listed', text: shortDays(Math.max(0, Math.floor((now.getTime() - Date.parse(row.listing.listedAt)) / DAY_MS))) };
  return kept ? { kind: 'held', text: shortDays(row.held ?? 0) } : { kind: 'ready' };
}

export const shortDays = (days: number) => (days === 0 ? 'today' : `${days}d`);

/** "6d", then "14h", then "35m". */
export function timeLeft(until: string, now: Date): string {
  const left = Math.max(0, Date.parse(until) - now.getTime());
  if (left >= DAY_MS) return `${Math.ceil(left / DAY_MS)}d`;
  const hours = left / (DAY_MS / 24);
  return hours >= 1 ? `${Math.ceil(hours)}h` : `${Math.max(1, Math.ceil(hours * 60))}m`;
}

export const holdShare = (until: string, now: Date) => Math.min(1, Math.max(0, 1 - (Date.parse(until) - now.getTime()) / (HOLD_DAYS * DAY_MS)));

/** "2m" ago, for next to an icon. */
export function shortAgo(at: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  return minutes < 24 * 60 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / (24 * 60))}d`;
}

export interface MoneyPart {
  label: string;
  amount: number;
  tone: 'paid' | 'fee' | 'pos' | 'neg' | 'expected' | 'estimate';
}

/** Where the money of a sale goes, real or expected: what you paid comes back, CSFloat takes its fee, the rest is yours. A loss shows what didn't come back. */
export function moneyParts(row: SheetRow): MoneyPart[] | undefined {
  const paid = row.buyPrice;
  const sale = row.net !== undefined ? { price: row.sellPrice!, net: row.net } : row.listing ?? row.quote;
  if (paid === undefined || !sale) return undefined;
  const fee = sale.price - paid - sale.net;
  if (sale.net < 0) return [{ label: 'Back', amount: sale.price - fee, tone: 'paid' }, { label: 'Lost', amount: -sale.net, tone: 'neg' }];
  const tone = row.net !== undefined ? 'pos' : row.listing ? 'expected' : 'estimate';
  return [{ label: 'Paid', amount: paid, tone: 'paid' }, { label: 'Fee', amount: fee, tone: 'fee' }, { label: 'Yours', amount: sale.net, tone }];
}

export const heldWords = (days: number) => (days === 0 ? 'same day' : plural(days, 'day'));

function sinceDays(at: string, now: Date): string {
  const days = Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / DAY_MS));
  return days === 0 ? 'today' : plural(days, 'day');
}

/** What the right-hand side of a list shows. One at a time, so a row stays one glance. */
export const FIGURES = ['profit', 'percent', 'price', 'paid', 'held'] as const;
export type Figure = (typeof FIGURES)[number];
export type ListKind = 'open' | 'sold' | 'holds' | 'mixed';

export const FIGURE_LABEL: Record<ListKind, Record<Figure, string>> = {
  open: { profit: 'If it sells', percent: 'If it sells, %', price: 'Asking price', paid: 'Paid', held: 'Days held' },
  sold: { profit: 'Profit', percent: 'Profit %', price: 'Sold for', paid: 'Paid', held: 'Days held' },
  holds: { profit: 'If sold now', percent: 'If sold now, %', price: 'Worth now', paid: 'Paid', held: 'Days held' },
  mixed: { profit: 'Profit', percent: 'Profit %', price: 'Price', paid: 'Paid', held: 'Days held' },
};

export type Tone = 'pos' | 'neg' | 'expected' | 'estimate' | 'quiet' | 'plain';

/** Money made is green or red, money a listing would make is yellow, and a guess from today's price is muted. An icon says when it's only a price. */
export function rowFigure(row: SheetRow, figure: Figure): { text: string; tone: Tone; icon?: 'bought' | 'sold' } {
  const paid = { text: formatMoney(row.buyPrice), tone: 'quiet' as const, icon: row.buyPrice === undefined ? undefined : 'bought' as const };
  if (figure === 'held') return { text: row.held === undefined ? '' : heldWords(row.held), tone: 'plain' };
  if (figure === 'paid') return { text: formatMoney(row.buyPrice), tone: 'plain' };
  if (figure === 'price') {
    const price = row.sellPrice ?? row.listing?.price ?? row.quote?.price;
    return price === undefined ? paid : { text: formatMoney(price), tone: row.sellPrice === undefined && !row.listing ? 'estimate' : 'plain' };
  }
  const pick = (source: { net?: number; percent?: number }) => (figure === 'profit' ? source.net : source.percent);
  const write = (value: number) => (figure === 'profit' ? formatSignedMoney(value) : formatPercent(value));
  const own = pick(row);
  if (own !== undefined) return { text: write(own), tone: Math.round(row.net! * 100) >= 0 ? 'pos' : 'neg' };
  if (row.status === 'sale') return { text: formatMoney(row.sellPrice), tone: 'quiet', icon: 'sold' };
  if (row.listing) return { text: write(pick(row.listing)!), tone: 'expected' };
  if (row.quote) return { text: write(pick(row.quote)!), tone: 'estimate' };
  return paid;
}

export interface StoryStep {
  label: string;
  icon: 'bought' | 'locked' | 'ready' | 'listed' | 'sold';
  /** How much of a hold is behind it. */
  share?: number;
  detail?: string;
  value?: string;
  note?: string;
  tone?: Tone;
  /** Hasn't happened yet. */
  ahead?: boolean;
}

/** An item's life in order, from the buy to the sale or to what it would make. */
export function itemStory(row: SheetRow, now: Date): StoryStep[] {
  const steps: StoryStep[] = [];
  const date = (iso: string) => phoneDate(iso, now);
  if (row.boughtAt) steps.push({ label: 'Bought', icon: 'bought', detail: date(row.boughtAt), value: formatMoney(row.buyPrice) });
  const lock = row.buy?.tradeHoldUntil;
  if (row.status === 'open' && lock) {
    if (Date.parse(lock) > now.getTime()) steps.push({ label: 'Unlocks', icon: 'locked', share: holdShare(lock, now), detail: `${date(lock)}, ${formatClock(lock)}`, ahead: true });
    else steps.push({ label: 'Unlocked', icon: 'ready', detail: date(lock) });
  }
  if (row.sell) {
    const sold = row.soldAt ? [date(row.soldAt), row.held === undefined ? undefined : `held ${heldWords(row.held)}`].filter(Boolean).join(', ') : undefined;
    steps.push({ label: 'Sold', icon: 'sold', detail: sold, value: formatMoney(row.sellPrice) });
    if (row.net !== undefined) {
      steps.push({ label: row.net < 0 && Math.round(row.net * 100) < 0 ? 'You lost' : 'You made', icon: 'sold', detail: row.net < 0 && row.fee !== undefined ? `with the ${formatMoney(row.fee)} fee` : undefined, value: formatSignedMoney(row.net), note: formatPercent(row.percent ?? 0), tone: Math.round(row.net * 100) >= 0 ? 'pos' : 'neg' });
    }
    if (row.tradeHold) steps.push({ label: 'Sale clears', icon: 'locked', share: holdShare(row.tradeHold.until, now), detail: `${date(row.tradeHold.until)}, ${formatClock(row.tradeHold.until)}`, ahead: true });
    return steps;
  }
  if (row.listing) {
    const { price, net, percent, listedAt, auction } = row.listing;
    steps.push({ label: auction ? 'Up for auction' : 'Listed', icon: 'listed', detail: date(listedAt), value: formatMoney(price) });
    steps.push({ label: 'If it sells there', icon: 'sold', value: formatSignedMoney(net), note: formatPercent(percent), tone: 'expected', ahead: true });
  } else if (row.quote) {
    steps.push({ label: 'If sold now', icon: 'sold', detail: `At ${formatMoney(row.quote.price)}`, value: formatSignedMoney(row.quote.net), note: formatPercent(row.quote.percent), tone: 'estimate', ahead: true });
  }
  return steps;
}

/** How the phone app words things. Kept apart from the screens so it can be tested. */
import type { SheetRow } from '../domain/listFilters';
import { DAY_MS } from '../domain/profit';
import { daysBefore, stageOf, type News } from '../domain/today';
import type { Item, TradeSource } from '../domain/types';
import { formatMoney, formatPercent, formatSignedMoney, plural } from '../ui/format';
import { itemTitle } from '../ui/components/shared';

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

/** Money made is green or red, money a listing would make is yellow, and a guess from today's price is muted. */
export function rowFigure(row: SheetRow, figure: Figure): { text: string; tone: Tone } {
  const paid = { text: row.buyPrice === undefined ? '' : `paid ${formatMoney(row.buyPrice)}`, tone: 'quiet' as const };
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
  if (row.status === 'sale') return { text: `sold ${formatMoney(row.sellPrice)}`, tone: 'quiet' };
  if (row.listing) return { text: write(pick(row.listing)!), tone: 'expected' };
  if (row.quote) return { text: write(pick(row.quote)!), tone: 'estimate' };
  return paid;
}

export interface StoryStep {
  label: string;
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
  if (row.boughtAt) steps.push({ label: 'Bought', detail: date(row.boughtAt), value: formatMoney(row.buyPrice) });
  const lock = row.buy?.tradeHoldUntil;
  if (row.status === 'open' && lock) {
    if (Date.parse(lock) > now.getTime()) steps.push({ label: 'Unlocks', detail: `${date(lock)}, ${formatClock(lock)}`, ahead: true });
    else steps.push({ label: 'Unlocked', detail: date(lock) });
  }
  if (row.sell) {
    const sold = row.soldAt ? [date(row.soldAt), row.held === undefined ? undefined : `held ${heldWords(row.held)}`].filter(Boolean).join(', ') : undefined;
    steps.push({ label: 'Sold', detail: sold, value: formatMoney(row.sellPrice) });
    const fee = row.fee === undefined ? undefined : `After the ${formatMoney(row.fee)} fee`;
    if (row.net !== undefined) {
      steps.push({ label: row.net < 0 && Math.round(row.net * 100) < 0 ? 'You lost' : 'You made', detail: fee, value: formatSignedMoney(row.net), note: formatPercent(row.percent ?? 0), tone: Math.round(row.net * 100) >= 0 ? 'pos' : 'neg' });
    }
    if (row.tradeHold) steps.push({ label: 'Sale clears', detail: `${date(row.tradeHold.until)}, ${formatClock(row.tradeHold.until)}`, ahead: true });
    return steps;
  }
  if (row.listing) {
    const { price, net, percent, listedAt, auction } = row.listing;
    steps.push({ label: auction ? 'Up for auction' : 'Listed', detail: date(listedAt), value: formatMoney(price) });
    steps.push({ label: 'If it sells there', detail: `After the ${formatMoney(price - (row.buyPrice ?? 0) - net)} fee`, value: formatSignedMoney(net), note: formatPercent(percent), tone: 'expected', ahead: true });
  } else if (row.quote) {
    steps.push({ label: 'If sold now', detail: `At ${formatMoney(row.quote.price)}, after the fee`, value: formatSignedMoney(row.quote.net), note: formatPercent(row.quote.percent), tone: 'estimate', ahead: true });
  }
  return steps;
}

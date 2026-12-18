import { DAY_MS } from '../domain/profit';

const MINUS = '−';
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const shortDateWithYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const shortDateTime = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const shortDateTimeWithYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const monthName = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const grouped = (dollars: number) =>
  Math.abs(dollars).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Blank for a missing value: an empty cell reads better than a dash. */
export const formatMoney = (dollars?: number) => (dollars === undefined ? '' : `${dollars < 0 ? MINUS : ''}$${grouped(dollars)}`);
// Rounded before the sign is picked, so a loss of a fraction of a cent reads +$0.00, not −$0.00.
export const formatSignedMoney = (dollars: number) => `${roundTo(dollars, 2) < 0 ? MINUS : '+'}$${grouped(dollars)}`;
export const formatPercent = (percent: number) => `${roundTo(percent, 1) < 0 ? MINUS : '+'}${Math.abs(percent).toFixed(1)}%`;
export const roundTo = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
export const formatFloat = (value: number | undefined, digits = 4) => (value === undefined ? '' : value.toFixed(digits));
export const formatDays = (days?: number) => (days === undefined ? '' : `${days}d`);
export const plural = (count: number, noun: string, many = `${noun}s`) => `${count} ${count === 1 ? noun : many}`;

/** "Oct 18", with the year only when it isn't this year. */
export function formatDate(iso?: string, now = new Date()): string {
  if (!iso) return '';
  const date = new Date(iso);
  return (date.getFullYear() === now.getFullYear() ? shortDate : shortDateWithYear).format(date);
}

/** "Oct 18, 2:00 PM", with the year only when it isn't this year. */
export function formatDateTime(iso?: string, now = new Date()): string {
  if (!iso) return '';
  const date = new Date(iso);
  return (date.getFullYear() === now.getFullYear() ? shortDateTime : shortDateTimeWithYear).format(date);
}

/** Compact countdown for future timestamps: "5d", "1d 6h", "14h", "35m". Blank once passed. */
export function formatTimeLeft(iso?: string, now = Date.now()): string {
  if (!iso) return '';
  const remaining = Date.parse(iso) - now;
  if (!Number.isFinite(remaining) || remaining <= 0) return '';
  if (remaining < HOUR_MS) return `${Math.max(1, Math.ceil(remaining / MINUTE_MS))}m`;
  if (remaining < DAY_MS) return `${Math.ceil(remaining / HOUR_MS)}h`;
  const days = Math.floor(remaining / DAY_MS);
  const hours = Math.floor((remaining % DAY_MS) / HOUR_MS);
  if (days < 2 && hours > 0) return `${days}d ${hours}h`;
  return `${Math.ceil(remaining / DAY_MS)}d`;
}

/** Readable countdown for trade holds: "5 days", "1 day", "14 hours", "35 min". Blank once passed. */
export function formatTimeLeftLong(iso?: string, now = Date.now()): string {
  if (!iso) return '';
  const remaining = Date.parse(iso) - now;
  if (!Number.isFinite(remaining) || remaining <= 0) return '';
  if (remaining < HOUR_MS) return `${Math.max(1, Math.ceil(remaining / MINUTE_MS))} min`;
  if (remaining < DAY_MS) return plural(Math.ceil(remaining / HOUR_MS), 'hour');
  return plural(Math.ceil(remaining / DAY_MS), 'day');
}

/** "Oct" for "2026-10". */
export const formatMonth = (month: string) => monthName.format(new Date(`${month}-01T00:00:00Z`));

export function formatTimeAgo(iso: string, now = Date.now()): string {
  const elapsed = Date.parse(iso) - now;
  if (Math.abs(elapsed) < MINUTE_MS) return 'just now';
  if (Math.abs(elapsed) < HOUR_MS) return relative.format(Math.round(elapsed / MINUTE_MS), 'minute');
  if (Math.abs(elapsed) < DAY_MS) return relative.format(Math.round(elapsed / HOUR_MS), 'hour');
  return relative.format(Math.round(elapsed / DAY_MS), 'day');
}

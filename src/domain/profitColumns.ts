/** Profit over time as a handful of columns: a week each, or a month each for the whole history. */
import type { AnalyticsPeriod } from './analytics';
import type { Flip } from './profit';

export interface ProfitColumn {
  /** The first day it covers, at local midnight. */
  start: Date;
  net: number;
  sellIds: string[];
}

const WEEKS: Record<Exclude<AnalyticsPeriod, 'all'>, number> = { '30d': 5, '90d': 13 };
/** Past this many months the columns get too thin to press, so each covers a year. */
const MAX_MONTHS = 24;

const weekStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));

/**
 * Oldest first, with a column for quiet spells too. `flips` are the period's closed flips, so the columns add up
 * to its net profit: a sale from before the first full week goes into the first column.
 */
export function profitColumns(flips: Flip[], period: AnalyticsPeriod, now: Date): ProfitColumn[] {
  const starts = period === 'all' ? longStarts(flips, now)
    : Array.from({ length: WEEKS[period] }, (_, i) => {
      const thisWeek = weekStart(now);
      return new Date(thisWeek.getFullYear(), thisWeek.getMonth(), thisWeek.getDate() - 7 * (WEEKS[period] - 1 - i));
    });
  const columns: ProfitColumn[] = starts.map((start) => ({ start, net: 0, sellIds: [] }));
  const newestFirst = [...columns].reverse();
  for (const flip of flips) {
    const at = Date.parse(flip.sell.at);
    const column = newestFirst.find(({ start }) => start.getTime() <= at) ?? columns[0];
    if (!column) continue;
    column.net += flip.netProfit;
    column.sellIds.push(flip.sell.id);
  }
  return columns;
}

function longStarts(flips: Flip[], now: Date): Date[] {
  if (flips.length === 0) return [];
  const first = new Date(Math.min(...flips.map((flip) => Date.parse(flip.sell.at))));
  const months = (now.getFullYear() - first.getFullYear()) * 12 + now.getMonth() - first.getMonth() + 1;
  if (months > MAX_MONTHS) return Array.from({ length: now.getFullYear() - first.getFullYear() + 1 }, (_, i) => new Date(first.getFullYear() + i, 0));
  return Array.from({ length: Math.max(1, months) }, (_, i) => new Date(first.getFullYear(), first.getMonth() + i));
}

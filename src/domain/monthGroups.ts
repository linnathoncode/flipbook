import type { SheetRow } from './listFilters';

export interface MonthGroup {
  /** "2026-12" on the user's own clock; missing for sales with no date. */
  month?: string;
  rows: SheetRow[];
  flips: number;
  net: number;
}

/** Splits rows sorted by sale date at each new month, keeping their order. */
export function groupByMonth(rows: SheetRow[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  for (const row of rows) {
    const date = row.soldAt === undefined ? undefined : new Date(row.soldAt);
    const month = date && `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    let group = groups.at(-1);
    if (!group || group.month !== month) groups.push(group = { month, rows: [], flips: 0, net: 0 });
    group.rows.push(row);
    if (row.net === undefined) continue;
    group.flips++;
    group.net += row.net;
  }
  return groups;
}

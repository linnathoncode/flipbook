import { buildJournalView } from '../src/domain/journal';
import { sectionRows, type SheetRow } from '../src/domain/listFilters';
import { listedBuys } from '../src/domain/listings';
import { groupByMonth } from '../src/domain/monthGroups';
import { byStage, daysBefore, groupByDay, newsSince, nextVisit, profitStrip, recentProfit, SAME_VISIT_MS, spanSince, stageOf, todayEvents, unlocksAhead } from '../src/domain/today';
import type { Trade } from '../src/domain/types';
import { skin, sticker, trade } from './builders';

// No zone on these times: days are counted on the clock of whoever runs this.
const at = (local: string) => new Date(local).toISOString();
const NOW = new Date('2027-01-02T13:00:00');

interface Setup { trades: Trade[]; listed?: { buy: Trade; at: string }[] }

function rowsOf({ trades, listed = [] }: Setup): SheetRow[] {
  const view = buildJournalView(trades, [], 0.02);
  const listings = listed.map(({ buy, at: listedAt }, i) => ({ id: `l${i}`, priceCents: 1500, listedAt, auction: false, item: buy.item }));
  return sectionRows({ flips: view.flips, openBuys: view.openBuys, sales: [] }, 0.02, NOW, { listed: listedBuys(view.openBuys, listings) });
}

const counted = (rows: SheetRow[]) => rows.map((row) => ({ row, counted: true }));
const pair = (floatValue: number, bought: string, sold: string, paid = 1000, got = 1500) => {
  const item = skin({ floatValue });
  return [trade('buy', item, at(bought), paid), trade('sell', item, at(sold), got)];
};
const held = (trade: Trade, until: string): Trade => ({ ...trade, tradeHoldUntil: at(until) });

describe('todayEvents', () => {
  it('tells an item\'s story newest first, without what hasn\'t happened yet', () => {
    const listedBuy = held(trade('buy', sticker('Sticker | Crown (Foil)'), at('2026-12-20T10:00'), 1000), '2026-12-27T10:00');
    const locked = held(trade('buy', sticker('Sticker | Titan'), at('2027-01-01T10:00'), 1000), '2027-01-08T10:00');
    const rows = rowsOf({ trades: [listedBuy, locked, ...pair(0.1, '2026-12-10T10:00', '2027-01-02T09:00')], listed: [{ buy: listedBuy, at: at('2026-12-28T10:00') }] });
    expect(todayEvents(counted(rows), NOW).map(({ kind, row }) => `${kind} ${row.item.itemName}`)).toEqual([
      'sold AK-47 | Slate', 'bought Sticker | Titan', 'listed Sticker | Crown (Foil)', 'unlocked Sticker | Crown (Foil)', 'bought Sticker | Crown (Foil)', 'bought AK-47 | Slate',
    ]);
  });

  it('leaves out spreadsheet rows, whose dates have no time of day', () => {
    const typed = pair(0.1, '2026-12-10T10:00', '2026-12-20T10:00').map((t) => ({ ...t, source: 'xlsx' as const }));
    expect(todayEvents(counted(rowsOf({ trades: typed })), NOW)).toEqual([]);
  });

  it('keeps folders out of the profit but not out of the list', () => {
    const rows = rowsOf({ trades: pair(0.1, '2026-12-10T10:00', '2027-01-02T09:00') });
    const events = todayEvents(rows.map((row) => ({ row, counted: false })), NOW);
    expect(groupByDay(events)[0]).toMatchObject({ sold: 1, net: undefined });
    expect(recentProfit(events, NOW)).toBeUndefined();
  });
});

describe('days and news', () => {
  const trades = [...pair(0.1, '2026-12-10T10:00', '2027-01-02T00:10'), ...pair(0.2, '2026-12-11T10:00', '2027-01-01T23:50', 1000, 900)];
  const events = todayEvents(counted(rowsOf({ trades })), NOW);

  it('splits at midnight on the user\'s clock and adds up each day', () => {
    const [today, yesterday] = groupByDay(events);
    expect([today!.day, yesterday!.day]).toEqual(['2027-01-02', '2027-01-01']);
    expect(today!.net).toBeCloseTo(4.7);
    expect(yesterday!.net).toBeCloseTo(-1.18);
  });

  it('counts only what came after the last visit', () => {
    expect(newsSince(events, at('2027-01-02T00:00'))).toMatchObject({ sold: 1, bought: 0, quiet: false });
    expect(newsSince(events, at('2027-01-02T01:00'))).toMatchObject({ sold: 0, net: undefined, quiet: true });
  });

  it('counts calendar days, not 24 hours', () => {
    expect(daysBefore(at('2027-01-01T23:59'), new Date('2027-01-02T00:01:00'))).toBe(1);
    expect(daysBefore(at('2027-01-03T00:01'), NOW)).toBe(-1);
  });
});

describe('recentProfit', () => {
  const from = (sold: string) => recentProfit(todayEvents(counted(rowsOf({ trades: pair(0.1, '2026-01-01T10:00', sold) })), NOW), NOW);

  it('reaches back further when the last week had no sale', () => {
    expect(from('2026-12-30T10:00')).toMatchObject({ days: 7, sold: 1 });
    expect(from('2026-12-15T10:00')).toMatchObject({ days: 30, sold: 1 });
    expect(from('2026-10-20T10:00')).toMatchObject({ days: 91, sold: 1 });
    expect(from('2026-09-01T10:00')).toBeUndefined();
  });
});

describe('profitStrip', () => {
  const events = todayEvents(counted(rowsOf({ trades: [
    ...pair(0.1, '2026-12-01T10:00', '2027-01-02T09:00'), ...pair(0.2, '2026-12-01T10:00', '2027-01-02T00:30', 1000, 900),
    ...pair(0.3, '2026-12-01T10:00', '2026-12-27T00:10'), ...pair(0.4, '2026-11-01T10:00', '2026-12-26T23:50'),
  ] })), NOW);

  it('adds up to the figure above it, whole days included', () => {
    for (const span of [7, 30, 91] as const) expect(profitStrip(events, span, NOW)).toHaveLength(span === 91 ? 13 : span);
    const recent = recentProfit(events, NOW)!;
    expect(recent).toMatchObject({ days: 7, sold: 3 });
    expect(profitStrip(events, 7, NOW).reduce((sum, { fresh }) => sum + fresh, 0)).toBeCloseTo(recent.net);
    expect(profitStrip(events, 7, NOW)[0]!.net).toBeCloseTo(4.7);
  });

  it('marks only what sold since the last visit, also within one day', () => {
    const since = at('2027-01-02T01:00');
    const today = profitStrip(events, 7, NOW, since).at(-1)!;
    expect(today.fresh).toBeCloseTo(4.7);
    expect(today.net).toBeCloseTo(3.52);
  });

  it('reaches back to the last visit, and keeps older news in the first bar', () => {
    expect([at('2026-12-27T00:10'), at('2026-12-26T23:50'), at('2026-06-01T10:00')].map((since) => spanSince(since, NOW))).toEqual([7, 30, 91]);
    const old = todayEvents(counted(rowsOf({ trades: pair(0.1, '2026-01-01T10:00', '2026-07-01T10:00') })), NOW);
    expect(profitStrip(old, 91, NOW, at('2026-06-01T10:00'))[0]!.fresh).toBeCloseTo(4.7);
  });
});

describe('unlocksAhead', () => {
  it('puts each lock on its day and the long ones aside', () => {
    const lock = (name: string, until: string) => held(trade('buy', sticker(name), at('2026-12-28T10:00'), 1000), until);
    const { days, later } = unlocksAhead(rowsOf({ trades: [lock('tonight', '2027-01-02T23:00'), lock('monday', '2027-01-04T10:00'), lock('long', '2027-01-10T10:00')] }), NOW);
    expect(days.map(({ rows }) => rows.map((row) => row.item.itemName))).toEqual([['tonight'], [], ['monday'], [], [], [], [], []]);
    expect(later.map((row) => row.item.itemName)).toEqual(['long']);
  });
});

describe('byStage', () => {
  it('puts listed items first, then ready ones, then locked ones by what unlocks next', () => {
    const buy = (name: string, until?: string) => {
      const bought = trade('buy', sticker(name), at('2026-12-28T10:00'), 1000);
      return until ? held(bought, until) : bought;
    };
    const listed = buy('listed');
    const rows = rowsOf({ trades: [buy('later', '2027-01-06T10:00'), buy('ready', '2027-01-01T10:00'), buy('sooner', '2027-01-03T10:00'), listed], listed: [{ buy: listed, at: at('2026-12-29T10:00') }] });
    expect(byStage(rows).map((row) => [row.item.itemName, stageOf(row)])).toEqual([['listed', 'listed'], ['ready', 'ready'], ['sooner', 'locked'], ['later', 'locked']]);
  });
});

describe('nextVisit', () => {
  const last = { since: at('2027-01-01T09:00'), seenAt: at('2027-01-02T12:00') };

  it('carries on after a short break and starts over after a long one', () => {
    const seen = Date.parse(last.seenAt);
    expect(nextVisit(last, new Date(seen + SAME_VISIT_MS - 1)).since).toBe(last.since);
    expect(nextVisit(last, new Date(seen + SAME_VISIT_MS)).since).toBe(last.seenAt);
  });

  it('has no "since" the first time, and survives a broken saved time', () => {
    expect(nextVisit(undefined, NOW)).toEqual({ seenAt: NOW.toISOString() });
    expect(nextVisit({ seenAt: 'nonsense' }, NOW)).toEqual({ seenAt: NOW.toISOString() });
  });
});

describe('groupByMonth', () => {
  it('starts a group at each new month and adds up its flips', () => {
    const rows = rowsOf({ trades: [...pair(0.1, '2026-12-01T10:00', '2027-01-02T09:00'), ...pair(0.2, '2026-12-01T10:00', '2026-12-31T23:00'), ...pair(0.3, '2026-12-01T10:00', '2026-12-05T10:00')] })
      .sort((a, b) => b.soldAt!.localeCompare(a.soldAt!));
    const groups = groupByMonth(rows);
    expect(groups.map(({ month, flips }) => [month, flips])).toEqual([['2027-01', 1], ['2026-12', 2]]);
    expect(groups[1]!.net).toBeCloseTo(9.4);
  });
});

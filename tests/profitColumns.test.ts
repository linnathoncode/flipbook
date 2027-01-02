import { buildJournalView } from '../src/domain/journal';
import { bestSpot, profitColumns } from '../src/domain/profitColumns';
import { skin, trade } from './builders';

const NOW = new Date('2027-01-02T13:00:00');

let float = 0.1;
function flip(sold: string, got = 1500) {
  const item = skin({ floatValue: float += 0.001 });
  return buildJournalView([trade('buy', item, '2020-01-01T10:00:00Z', 1000), trade('sell', item, new Date(sold).toISOString(), got)], [], 0.02).flips[0]!;
}
const day = (date: Date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

describe('profitColumns', () => {
  it('gives each week a column from Monday, empty weeks too', () => {
    const columns = profitColumns([flip('2026-12-28T00:30'), flip('2026-12-27T23:30'), flip('2027-01-02T09:00')], '30d', NOW);
    expect(columns.map(({ start, sellIds }) => [day(start), sellIds.length])).toEqual([['2026-11-30', 0], ['2026-12-7', 0], ['2026-12-14', 0], ['2026-12-21', 1], ['2026-12-28', 2]]);
    expect(profitColumns([], '90d', NOW)).toHaveLength(13);
  });

  it('always adds up to the whole period, also with a sale from before the first Monday', () => {
    const flips = [flip('2026-10-04T10:00'), flip('2026-11-10T10:00', 900), flip('2027-01-01T10:00')];
    const columns = profitColumns(flips, '90d', NOW);
    expect(columns[0]!.sellIds).toEqual([flips[0]!.sell.id]);
    expect(columns.reduce((sum, { net }) => sum + net, 0)).toBeCloseTo(flips.reduce((sum, { netProfit }) => sum + netProfit, 0));
  });

  it('shows all time by month, and by year once there are too many months', () => {
    expect(profitColumns([flip('2026-11-10T10:00')], 'all', NOW).map(({ start }) => day(start))).toEqual(['2026-11-1', '2026-12-1', '2027-1-1']);
    expect(profitColumns([flip('2024-03-10T10:00')], 'all', NOW).map(({ start }) => day(start))).toEqual(['2024-1-1', '2025-1-1', '2026-1-1', '2027-1-1']);
    expect(profitColumns([], 'all', NOW)).toEqual([]);
  });
});

describe('bestSpot', () => {
  const cell = (tier: string, count: number, roi: number | undefined) => ({ tier, count, roi, sellIds: [] });
  const rows = (...cells: ReturnType<typeof cell>[]) => [{ wear: 'FT', cells }] as unknown as Parameters<typeof bestSpot>[0];

  it('ignores ranges with too few flips to trust', () => {
    expect(bestSpot(rows(cell('<$5', 1, 90), cell('$5–15', 8, 12), cell('$15–50', 9, 7)))).toMatchObject({ wear: 'FT', tier: '$5–15', count: 8 });
  });

  it('names none when nothing made money', () => {
    expect(bestSpot(rows(cell('<$5', 20, -3), cell('$5–15', 0, undefined)))).toBeUndefined();
  });
});

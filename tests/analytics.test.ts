import { analyze, monthsBetween, wearFloatRank } from '../src/domain/analytics';
import { buildFlip, type Flip } from '../src/domain/profit';
import { skin, sticker, trade } from './builders';

const NOW = new Date('2026-10-15T12:00:00Z');

function flip(boughtAt: string, soldAt: string, buyCents: number, sellCents: number, item = skin()): Flip {
  const buy = trade('buy', item, boughtAt, buyCents);
  const sell = trade('sell', item, soldAt, sellCents);
  return buildFlip({ sellId: sell.id, buyId: buy.id, confidence: 'exact' }, buy, sell, 0);
}

describe('analyze', () => {
  const win = flip('2026-09-01T00:00:00Z', '2026-09-11T00:00:00Z', 1000, 1500);
  const loss = flip('2026-10-01T00:00:00Z', '2026-10-05T00:00:00Z', 1000, 800, sticker());
  const old = flip('2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z', 1000, 1100);
  const open = trade('buy', skin(), '2026-10-10T00:00:00Z', 2500);

  it('counts flips sold inside the period', () => {
    const data = analyze([win, loss, old], [open], '90d', NOW);
    expect(data.closed).toEqual([win, loss]);
    expect(data.net).toBeCloseTo(3);
    expect(data.winRate).toBe(0.5);
    expect(data.averageHeldDays).toBe(7);
    expect(data.openCost).toBe(25);
  });

  it('weights the realized return by cost and groups net profit by hold time', () => {
    const biggerLoss = flip('2026-10-01T00:00:00Z', '2026-10-05T00:00:00Z', 2000, 1700, sticker());
    const data = analyze([win, biggerLoss], [open], '90d', NOW);
    expect(data.closedCost).toBe(30);
    expect(data.proceeds).toBe(32);
    expect(data.weightedReturn).toBeCloseTo(100 * 2 / 30);
    expect(data.outcomes).toEqual({ profitable: 1, flops: 1, even: 0, gains: 5, losses: -3 });
    expect(data.topThreeGainShare).toBe(1);
    expect(data.medianHeldDays).toBe(7);
    expect(data.byHold.slice(0, 2)).toEqual([
      { label: '0-7 days', count: 1, net: -3, sellIds: [biggerLoss.sell.id] },
      { label: '8-30 days', count: 1, net: 5, sellIds: [win.sell.id] },
    ]);
  });

  it('keeps a running total in sale order', () => {
    const data = analyze([loss, win], [], '90d', NOW);
    expect(data.cumulative.map((point) => point.total)).toEqual([5, 3]);
  });

  it('charts every month from the first sale, including empty ones', () => {
    const data = analyze([win, loss, old], [], 'all', NOW);
    expect(data.byMonth.map((month) => month.month)).toEqual(monthsBetween('2026-02-01', '2026-10-15'));
    expect(data.byMonth.find((month) => month.month === '2026-05')!.net).toBe(0);
    expect(data.byMonth.find((month) => month.month === '2026-05')!.sellIds).toEqual([]);
    expect(data.byMonth.find((month) => month.month === '2026-09')!.sellIds).toEqual([win.sell.id]);
  });

  it('groups by kind and ranks best and worst', () => {
    const data = analyze([win, loss], [], '90d', NOW);
    expect(data.byKind.map((group) => group.kind)).toEqual(['rifle', 'sticker']);
    expect(data.byKind.map((group) => group.sellIds)).toEqual([[win.sell.id], [loss.sell.id]]);
    expect(data.best).toEqual([win]);
    expect(data.worst).toEqual([loss]);
  });
});

describe('monthsBetween', () => {
  it('crosses year ends', () => {
    expect(monthsBetween('2025-11-20', '2026-01-02')).toEqual(['2025-11', '2025-12', '2026-01']);
  });
});

describe('buy-edge analytics', () => {
  it('computes wear-normalized float rank within the skin wear cap', () => {
    // Factory New runs 0.00 to 0.07; 0.007 is 10% into FN.
    expect(wearFloatRank(skin({ wearName: 'Factory New', floatValue: 0.007 }))).toBeCloseTo(0.1);
    // AK-47 | Asiimov (def 7, paint 801) caps at 0.05..0.70, so FT (0.15..0.38) uses full FT span.
    expect(wearFloatRank(skin({ defIndex: 7, paintIndex: 801, wearName: 'Field-Tested', floatValue: 0.265 }))).toBeCloseTo(0.5);
    expect(wearFloatRank(sticker())).toBeUndefined();
  });

  it('builds sweetSpot matrix, type speed, scatters, and repeat items', () => {
    const fnSkin = skin({ itemName: 'MP9 | Rose Iron', marketHashName: 'MP9 | Rose Iron (Factory New)', wearName: 'Factory New', floatValue: 0.014, defIndex: 34 });
    const f1 = flip('2026-09-01T00:00:00Z', '2026-09-10T00:00:00Z', 1000, 1200, fnSkin);
    const f2 = flip('2026-09-12T00:00:00Z', '2026-09-22T00:00:00Z', 1000, 1300, fnSkin);
    const f3 = flip('2026-10-01T00:00:00Z', '2026-10-08T00:00:00Z', 300, 270, sticker());

    const data = analyze([f1, f2, f3], [], '90d', NOW);

    expect(data.priceTiers).toEqual(['<$5', '$5–15']);

    const fnRow = data.sweetSpot.find((row) => row.wear === 'FN')!;
    const tier5to15 = fnRow.cells.find((cell) => cell.tier === '$5–15')!;
    expect(tier5to15.count).toBe(2);
    expect(tier5to15.roi).toBeCloseTo(25);
    expect(tier5to15.sellIds).toEqual([f1.sell.id, f2.sell.id]);

    expect(data.byTypeSpeed[0]).toMatchObject({ kind: 'smg', count: 2, medianDays: 9.5 });
    expect(data.byTypeSpeed[0].roi).toBeCloseTo(25);

    expect(data.repeatItems).toHaveLength(1);
    expect(data.repeatItems[0]).toMatchObject({ name: 'MP9 | Rose Iron', count: 2, winRate: 1, net: 5 });
    expect(data.repeatItems[0].roi).toBeCloseTo(25);

    expect(data.dailyCalendar).toHaveLength(91);
    const oct8 = data.dailyCalendar.find((d) => d.date === '2026-10-08')!;
    expect(oct8).toMatchObject({ count: 1, sellIds: [f3.sell.id] });
    expect(oct8.net).toBeCloseTo(-0.3);

    expect(data.holdRoiBuckets.find((b) => b.label === '0–9d')).toMatchObject({ count: 2 });
    expect(data.holdRoiBuckets.find((b) => b.label === '10–14d')).toMatchObject({ count: 1 });
    expect(data.floatRoiBuckets.find((b) => b.label === 'Top 25%')).toMatchObject({ count: 2 });
  });

  it('separates StatTrak from normal repeat items and falls back to buy float', () => {
    const normal = skin({ itemName: 'AK-47 | Redline', marketHashName: 'AK-47 | Redline (Field-Tested)', wearName: 'Field-Tested', floatValue: 0.16, defIndex: 7 });
    const stattrak = { ...normal, marketHashName: 'StatTrak™ AK-47 | Redline (Field-Tested)', isStatTrak: true };
    const f1 = flip('2026-09-01T00:00:00Z', '2026-09-10T00:00:00Z', 1000, 1200, normal);
    const f2 = flip('2026-09-02T00:00:00Z', '2026-09-12T00:00:00Z', 1000, 1300, normal);
    const f3 = flip('2026-09-03T00:00:00Z', '2026-09-14T00:00:00Z', 2000, 2200, stattrak);
    const missingSellFloat = buildFlip(
      { sellId: 's-miss', buyId: 'b-miss', confidence: 'exact' },
      { ...trade('buy', normal, '2026-09-05T00:00:00Z', 1000), id: 'b-miss' },
      { ...trade('sell', { ...normal, floatValue: undefined }, '2026-09-15T00:00:00Z', 1100), id: 's-miss' },
      0,
    );

    const data = analyze([f1, f2, f3, missingSellFloat], [], '90d', NOW);
    expect(data.repeatItems.map((r) => r.name)).toEqual(['AK-47 | Redline']);
    expect(data.repeatItems[0].count).toBe(3);
    expect(data.floatRoiBuckets.reduce((sum, b) => sum + b.count, 0)).toBe(4);
  });

  it('uses cost-weighted hold days for returnPerDay', () => {
    const fast = flip('2026-09-01T00:00:00Z', '2026-09-06T00:00:00Z', 1000, 1200); // $10, 5d, +$2
    const slow = flip('2026-08-01T00:00:00Z', '2026-09-20T00:00:00Z', 3000, 3000); // $30, 50d, $0
    const data = analyze([fast, slow], [], '90d', NOW);
    // weightedReturn = 2 / 40 = 5%, costWeightedHold = (10*5 + 30*50)/40 = 38.75d -> 5 / 38.75
    expect(data.returnPerDay).toBeCloseTo(5 / 38.75);
  });
});

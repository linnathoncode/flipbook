import { buildJournalView } from '../src/domain/journal';
import { filterRows, EMPTY_FILTER, sectionRows, selectionProfit, sortRows, totalRows } from '../src/domain/listFilters';
import { listedBuys, listingsInResponse, normalizeCsfloatListings, type CsfloatListing, type Listing } from '../src/domain/listings';
import { buildFlip } from '../src/domain/profit';
import { skin, sticker, trade } from './builders';

const NOW = new Date('2026-10-15T12:00:00Z');

const raw = (id: string, price: number, item: CsfloatListing['item'], extra: Partial<CsfloatListing> = {}): CsfloatListing => ({
  id,
  created_at: '2026-10-14T00:00:00Z',
  type: 'buy_now',
  state: 'listed',
  price,
  item,
  ...extra,
});

const listing = (item: Listing['item'], priceCents: number): Listing => ({ id: `l${priceCents}`, priceCents, listedAt: '2026-10-14T00:00:00Z', auction: false, item });

describe('reading listings from CSFloat', () => {
  const item = { market_hash_name: 'Sticker | Crown (Foil)', type: 'sticker' };

  it('takes a bare array or a { data } page, and skips anything that is not a listing', () => {
    expect(listingsInResponse([raw('1', 100, item)])).toHaveLength(1);
    expect(listingsInResponse({ data: [raw('1', 100, item), { nope: true }] })).toHaveLength(1);
    expect(listingsInResponse({ error: 'x' })).toEqual([]);
    expect(listingsInResponse(null)).toEqual([]);
  });

  it('keeps only live listings and marks auctions', () => {
    const listings = normalizeCsfloatListings([raw('1', 100, item), raw('2', 200, item, { state: 'sold' }), raw('3', 300, item, { type: 'auction' })]);
    expect(listings.map((entry) => [entry.id, entry.auction])).toEqual([['1', false], ['3', true]]);
  });
});

describe('listedBuys', () => {
  it('matches a skin by its float fingerprint', () => {
    const buy = trade('buy', skin({ floatValue: 0.0525 }), '2026-10-01');
    const other = trade('buy', skin({ floatValue: 0.3 }), '2026-10-02');
    const listed = listedBuys([buy, other], [listing(skin({ floatValue: 0.0525 }), 815)]);
    expect([...listed.keys()]).toEqual([buy.id]);
  });

  it('matches float-less items by name, oldest buy first, one listing per buy', () => {
    const older = trade('buy', sticker('Sticker | Crown (Foil)'), '2026-09-01');
    const newer = trade('buy', sticker('Sticker | Crown (Foil)'), '2026-10-01');
    const listed = listedBuys([newer, older], [listing(sticker('Sticker | Crown (Foil)'), 500), listing(sticker('Sticker | Crown (Foil)'), 600)]);
    expect(listed.get(older.id)?.priceCents).toBe(500);
    expect(listed.get(newer.id)?.priceCents).toBe(600);
  });

  it('leaves buys alone when nothing listed matches', () => {
    const buy = trade('buy', sticker('Sticker | Crown (Foil)'), '2026-09-01');
    expect(listedBuys([buy], [listing(sticker('Sticker | Titan'), 500)]).size).toBe(0);
  });
});

describe('listed rows', () => {
  it('shows what an open buy nets at its asking price, and can be filtered', () => {
    const buy = trade('buy', sticker('Sticker | Crown (Foil)'), '2026-10-01', 1000);
    const held = trade('buy', sticker('Sticker | Titan'), '2026-10-02', 1000);
    const view = buildJournalView([buy, held], [], 0);
    const listed = listedBuys(view.openBuys, [listing(sticker('Sticker | Crown (Foil)'), 1500)]);
    const rows = sectionRows({ flips: view.flips, openBuys: view.openBuys, sales: [] }, 0.02, NOW, { listed });

    const row = rows.find((entry) => entry.buy?.id === buy.id)!;
    expect(row.listing!.price).toBe(15);
    expect(row.listing!.net).toBeCloseTo(4.7);
    expect(row.listing!.percent).toBeCloseTo(47);
    expect(filterRows(rows, { ...EMPTY_FILTER, result: 'listed' })).toEqual([row]);
  });

  it('expects exactly what the flip will show once it sells at that price', () => {
    const crown = sticker('Sticker | Crown (Foil)');
    for (const feeRate of [0, 0.02, 0.05]) {
      for (const [cost, asking] of [[1000, 1500], [1000, 1010], [1000, 700], [333, 341]]) {
        const buy = trade('buy', crown, '2026-10-01', cost);
        const listed = listedBuys([buy], [listing(crown, asking)]);
        const [row] = sectionRows({ flips: [], openBuys: [buy], sales: [] }, feeRate, NOW, { listed });
        const sold = buildFlip({ sellId: 's', buyId: buy.id, confidence: 'exact' }, buy, trade('sell', crown, '2026-10-20', asking), feeRate);
        expect(row.listing!.net).toBeCloseTo(sold.netProfit, 9);
        expect(row.listing!.percent).toBeCloseTo(sold.profitPercent, 9);
      }
    }
  });

  /** A closed win (+$1.80), a closed loss (−$1.20), two listed buys (+$4.70, −$3.14) and one plain open buy. */
  function sheet() {
    const crown = sticker('Sticker | Crown (Foil)');
    const titan = sticker('Sticker | Titan');
    const [win, loss] = [1000, 1000].map((cents, i) => trade('buy', skin({ floatValue: 0.1 + i / 10 }), '2026-09-01', cents));
    const wonSale = trade('sell', win.item, '2026-09-10', 1204.0816);
    const lostSale = trade('sell', loss.item, '2026-09-11', 897.9592);
    const up = trade('buy', crown, '2026-10-01', 1000);
    const down = trade('buy', titan, '2026-10-02', 1000);
    const idle = trade('buy', sticker('Sticker | Howling Dawn'), '2026-10-03', 1000);
    const view = buildJournalView([win, loss, wonSale, lostSale, up, down, idle], [], 0.02);
    const listed = listedBuys(view.openBuys, [listing(crown, 1500), listing(titan, 700)]);
    const rows = sectionRows({ flips: view.flips, openBuys: view.openBuys, sales: [] }, 0.02, NOW, { listed });
    const of = (id: string) => rows.find((row) => row.buy?.id === id)!;
    return { rows, win: of(win.id), loss: of(loss.id), up: of(up.id), down: of(down.id), idle: of(idle.id) };
  }

  it('never counts as profit made: not in the net total, nor as a win or a loss', () => {
    const { rows, win, loss, up, down } = sheet();
    expect(totalRows(rows).net).toBeCloseTo(win.net! + loss.net!);
    expect([up.net, down.net, up.percent, down.percent]).toEqual([undefined, undefined, undefined, undefined]);
    expect(filterRows(rows, { ...EMPTY_FILTER, result: 'win' })).toEqual([win]);
    expect(filterRows(rows, { ...EMPTY_FILTER, result: 'loss' })).toEqual([loss]);
  });

  it('adds up what the listed rows would make, over what those rows cost', () => {
    const { rows, up, down, idle } = sheet();
    expect(totalRows(rows).expectedNet).toBeCloseTo(4.7 - 3.14);
    expect(totalRows(rows).expectedPercent).toBeCloseTo(((4.7 - 3.14) / 20) * 100);
    expect(totalRows([idle]).expectedNet).toBeUndefined();
    expect(selectionProfit([up, down, idle])).toMatchObject({ net: undefined, nowNet: undefined, uncounted: 1 });
    expect(selectionProfit([up]).expectedNet).toBeCloseTo(4.7);
  });

  it('sorts by profit with sold rows first, then listed ones by what they would make, then the rest', () => {
    const { rows, win, loss, up, down, idle } = sheet();
    for (const key of ['net', 'percent'] as const) {
      expect(sortRows(rows, { key, descending: true })).toEqual([win, loss, up, down, idle]);
      expect(sortRows(rows, { key, descending: false })).toEqual([loss, win, down, up, idle]);
    }
  });
});

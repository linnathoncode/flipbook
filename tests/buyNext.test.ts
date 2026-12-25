import { checkMarket, newFinds, nextToCheck, OWN_ITEMS_PER_CHECK } from '../src/app/buyNext';
import {
  buildIdeas, copyResale, isPatternPriced, marketNow, ordinaryResale, readDemand, readHistory, shortlist, usualPrices,
  type MarketCheck, type MarketSale,
} from '../src/domain/buyNext';
import { buildFlip, type Flip } from '../src/domain/profit';
import { readDiscounts, readListings, readSales, readSalesDays } from '../src/domain/marketResponses';
import type { Item } from '../src/domain/types';
import { loadSettings, saveTrades } from '../src/io/journalStore';
import { loadChecks } from '../src/io/marketStore';
import { cautions, orderWhy, passWords, snipeWhy } from '../src/ui/buyNextWords';
import { skin, trade } from './builders';
import { clearDatabases } from './memoryIdb';

vi.mock('idb', () => import('./memoryIdb'));

const NOW = new Date('2026-12-25T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const named = (name: string, more: Partial<Item> = {}) => skin({ marketHashName: `${name} (Minimal Wear)`, itemName: name, ...more });

function flip(item: Item, buyCents: number, sellCents: number, soldDaysAgo: number, held = 9): Flip {
  const buy = trade('buy', item, ago(soldDaysAgo + held), buyCents);
  const sell = trade('sell', item, ago(soldDaysAgo), sellCents);
  return buildFlip({ buyId: buy.id, sellId: sell.id, confidence: 'exact' }, buy, sell);
}

const slate = named('AK-47 | Slate');
/** Sells three times a day for $10.00 give or take, never far off. */
function check(more: Partial<MarketCheck> = {}): MarketCheck {
  const sales = Array.from({ length: 40 }, (_, i): MarketSale => ({
    priceCents: 980 + (i % 5) * 10, at: ago(i / 3), floatValue: 0.08 + (i % 10) * 0.006, dressed: false,
  }));
  return {
    name: slate.marketHashName,
    item: slate,
    checkedAt: ago(0.01),
    listings: [{ id: 'a', priceCents: 1020, floatValue: 0.12, dressed: false }, { id: 'b', priceCents: 1040, floatValue: 0.13, dressed: false }],
    sales,
    days: Array.from({ length: 28 }, (_, day) => ({ day: ago(day), count: 3, averageCents: 1000 })),
    bids: { known: true, topCents: 780 },
    ...more,
  };
}
const options = { feeRate: 0.02, target: 0.1, maxCents: 5000, now: NOW };
const history = (flips: Flip[] = []) => readHistory(flips, [], NOW);
const steady = () => [2, 12, 22, 32, 42, 52].map((days) => flip(slate, 850, 1000, days));

describe('the market line', () => {
  it('takes the cheapest listing, the top buy order and the newest sale', () => {
    const now = marketNow(check({ listings: [{ id: 'b', priceCents: 1040, dressed: false }, { id: 'a', priceCents: 1020, dressed: true }] }), NOW);
    expect(now.lowest?.id).toBe('a');
    expect(now.bids).toEqual({ known: true, topCents: 780 });
    expect(now.lastSale?.at).toBe(ago(0));
    expect(now.perWeek).toBeGreaterThan(19);
  });

  it('has no price to show when nothing is listed or sold', () => {
    const now = marketNow(check({ listings: [], sales: [], days: [], bids: { known: false } }), NOW);
    expect(now).toEqual({ lowest: undefined, bids: { known: false }, lastSale: undefined, perWeek: 0 });
  });
});

describe('your record', () => {
  it('ranks many good flips above one lucky one', () => {
    const lucky = named('Lucky');
    const flips = [...steady(), flip(lucky, 500, 1500, 3), ...[5, 15, 25, 35].map((days) => flip(named('Dud'), 900, 880, days))];
    const { records } = history(flips);
    expect(records.get(lucky.marketHashName)!.roi).toBeGreaterThan(1.5);
    expect(records.get(slate.marketHashName)!.roi).toBeLessThan(0.2);
    expect(shortlist(history(flips), flips, options).map(({ item }) => item.itemName)).toEqual(['AK-47 | Slate', 'Lucky']);
  });

  it('counts recent flips for more than old ones', () => {
    const turned = named('Turned');
    const better = [flip(turned, 1000, 1200, 5), flip(turned, 1000, 900, 400)];
    const worse = [flip(turned, 1000, 900, 5), flip(turned, 1000, 1200, 400)];
    expect(history(better).records.get(turned.marketHashName)!.expectedRoi).toBeGreaterThan(history(worse).records.get(turned.marketHashName)!.expectedRoi);
  });

  it('leaves out what is over the limit, priced by pattern, or typed into a spreadsheet', () => {
    const fade = named('★ Karambit | Fade');
    const typed = named('Typed', { type: 'unknown' });
    const flips = [...steady(), flip(fade, 1000, 1300, 4), flip(typed, 1000, 1300, 4), flip(named('Dear'), 9000, 11000, 4)];
    expect(shortlist(history(flips), flips, options).map(({ item }) => item.itemName)).toEqual(['AK-47 | Slate']);
    expect(isPatternPriced('AK-47 | Case Hardened (Minimal Wear)')).toBe(true);
    expect(isPatternPriced('Glock-18 | Water Elemental (Minimal Wear)')).toBe(false);
  });

  it('works on an empty journal', () => {
    expect(shortlist(history(), [], options)).toEqual([]);
    expect(usualPrices([], [])).toEqual({ minCents: 100, maxCents: 5000 });
  });
});

describe('buy orders', () => {
  const order = (more: Partial<MarketCheck> = {}, flips: Flip[] = steady(), opts = options) => buildIdeas([check(more)], history(flips), opts);

  it('offers a cent over the top order and caps it where the target is met after the fee', () => {
    const [idea] = order().orders;
    expect(idea).toMatchObject({ priceCents: 781, topBidCents: 780, resaleCents: 990, strength: 'strong' });
    expect(Math.floor(idea.resaleCents * 0.98) / idea.capCents - 1).toBeGreaterThanOrEqual(0.1);
    expect(Math.floor(idea.resaleCents * 0.98) / (idea.capCents + 2) - 1).toBeLessThan(0.1);
    expect(idea.netCents).toBe(Math.floor(990 * 0.98) - 781);
  });

  it('passes when buyers already offer too much', () => {
    const { orders, passed } = order({ bids: { known: true, topCents: 950 } });
    expect(orders).toEqual([]);
    expect(passWords(passed[0].reason)).toMatch(/Buyers already offer \$9\.50\. Past \$8\.\d\d it misses your target\./);
  });

  it('never calls an item strong on a thin or one-week record', () => {
    expect(order({}, [flip(slate, 500, 1500, 3)]).orders[0].strength).toBe('fair');
    expect(order({}, [1, 1.1, 1.2, 1.3, 1.4, 1.5].map((days) => flip(slate, 850, 1000, days))).orders[0].strength).toBe('fair');
    expect(order({}, []).orders[0].strength).toBe('fair');
    expect(order({}, [2, 12, 22, 32, 42, 52].map((days) => flip(slate, 850, 885, days))).orders[0].strength).toBe('fair');
  });

  it('allows for a falling price, and passes on a crash', () => {
    const slide = (by: number) => check().days.map((day, i) => ({ ...day, averageCents: i < 7 ? 1000 * (1 - by) : 1000 }));
    const [slipping] = order({ days: slide(0.06) }).orders;
    expect(slipping.resaleCents).toBe(Math.floor(990 * 0.94));
    expect(slipping.strength).toBe('thin');
    expect(cautions(slipping)[0]).toMatch(/slipped 6%/);
    expect(order({ days: slide(0.2) }).passed[0].reason).toEqual({ kind: 'falling', trend: expect.closeTo(-0.2) });
  });

  it('passes on items that rarely sell, were lost on before, or whose orders are unknown', () => {
    expect(order({ days: [{ day: ago(3), count: 2, averageCents: 1000 }] }).passed[0].reason.kind).toBe('few-sales');
    expect(order({}, [3, 13, 23, 33].map((days) => flip(slate, 1000, 900, days))).passed[0].reason.kind).toBe('lost-before');
    expect(order({ bids: { known: false } }).passed[0].reason.kind).toBe('no-bids-read');
    expect(order({ checkedAt: ago(1) }).passed[0].reason.kind).toBe('stale');
  });

  it('caps the resale price at what the second-cheapest seller asks', () => {
    const cheap = check({ listings: [{ id: 'a', priceCents: 700, floatValue: 0.14, dressed: false }, { id: 'b', priceCents: 900, floatValue: 0.14, dressed: false }] });
    expect(ordinaryResale(cheap, readDemand(cheap, NOW), NOW)).toBe(900);
  });
});

describe('snipes', () => {
  // Low floats sell for $20, the rest for $10.
  const split = check().sales.map((sale) => ({ ...sale, priceCents: sale.floatValue! < 0.093 ? 2000 : 1000 }));
  const listing = (id: string, priceCents: number, floatValue: number, more = {}) => ({ id, priceCents, floatValue, dressed: false, ...more });

  it('judges a copy by sales of close floats', () => {
    const market = check({ sales: split, listings: [listing('low', 1300, 0.081), listing('mid', 1300, 0.12)] });
    const { snipes } = buildIdeas([market], history(steady()), options);
    expect(snipes.map((idea) => idea.listingId)).toEqual(['low']);
    expect(snipes[0]).toMatchObject({ resaleCents: 2000, similarSales: 8, netCents: 660, strength: 'thin' });
    expect(snipeWhy(snipes[0])).toContain('The last 8 sold with a float near 0.0810 point to $20.00');
  });

  it('is not worth more than a better float costs, nor than CSFloat thinks', () => {
    const demand = readDemand(check(), NOW);
    const market = check({ sales: split, listings: [listing('low', 1300, 0.081), listing('better', 1500, 0.079)] });
    expect(copyResale(market.listings[0], market, demand, NOW)!.cents).toBe(1500);
    expect(copyResale(listing('low', 1300, 0.081, { estimateCents: 1400 }), market, demand, NOW)!.cents).toBe(1400);
  });

  it('drops off after an hour, while buy orders stay', () => {
    const market = check({ listings: [listing('deal', 700, 0.1), ...check().listings], checkedAt: ago(2 / 24) });
    const ideas = buildIdeas([market], history(steady()), options);
    expect(ideas.snipes).toEqual([]);
    expect(ideas.orders).toHaveLength(1);
  });

  it('flags a price too good to be true, and never calls it strong', () => {
    const [idea] = buildIdeas([check({ listings: [listing('odd', 300, 0.1), ...check().listings] })], history(steady()), options).snipes;
    expect(idea).toMatchObject({ suspicious: true, strength: 'fair' });
    expect(cautions(idea)[0]).toMatch(/Unusually cheap/);
  });

  it('keeps to the price limit', () => {
    expect(buildIdeas([check({ listings: [listing('deal', 700, 0.1), ...check().listings] })], history(steady()), { ...options, maxCents: 600 }).snipes).toEqual([]);
  });
});

describe('reading CSFloat', () => {
  const raw = (id: string, price: number, more = {}) => ({ id, price, type: 'buy_now', state: 'listed', item: { market_hash_name: slate.marketHashName, type: 'skin', float_value: 0.1, def_index: 7 }, ...more });

  it('skips auctions and rows it does not understand', () => {
    expect(readListings({ data: [raw('a', 100), raw('b', 100, { type: 'auction' }), null, 'x', { id: 3 }] }).map(({ id }) => id)).toEqual(['a']);
    expect(readListings('nonsense')).toEqual([]);
    expect(readSales([{ price: 100, sold_at: 'yesterday' }, { price: 100, sold_at: ago(1), item: { float_value: 0.1, stickers: [{ name: 'x' }] } }])).toMatchObject([{ dressed: true }]);
    expect(readSalesDays([{ day: ago(2), count: 3, avg_price: 1000.4 }, { day: ago(400), count: 3, avg_price: 1000 }], NOW)).toEqual([{ day: ago(2), count: 3, averageCents: 1000 }]);
  });

  it('looks at new items only where the discount could pay and your record allows it', () => {
    const deal = (name: string, price: number, estimate: number) => raw(name, price, { reference: { predicted_price: estimate }, item: { market_hash_name: name, type: 'skin', float_value: 0.1, def_index: 7 } });
    const discounts = readDiscounts([deal('Good', 700, 1000), deal('Good', 750, 1000), deal('Meh', 950, 1000), deal('Knife | Fade', 500, 1000), deal('Known', 500, 1000), { ...raw('no-estimate', 5) }]);
    const finds = newFinds(discounts, history(steady()), { minDiscount: 0.11, skip: new Set(['Known']) });
    expect(finds.map(({ item, listings }) => [item.marketHashName, listings.length])).toEqual([['Good', 2]]);
  });
});

describe('checking the market', () => {
  /** Requests are a second apart; the clock is wound on instead of waited for. */
  async function run(onProgress?: Parameters<typeof checkMarket>[1]) {
    let settled = false;
    const outcome = checkMarket({ target: 0.1, maxCents: 5000 }, onProgress).finally(() => { settled = true; });
    outcome.catch(() => undefined);
    while (!settled) await vi.advanceTimersByTimeAsync(1000);
    return outcome;
  }
  let asked: string[];
  let answer: (url: string) => Response;
  const daily = Array.from({ length: 28 }, (_, i) => ({ day: new Date(Date.now() - i * 86_400_000).toISOString(), count: 3, avg_price: 1000 }));
  const sold = Array.from({ length: 40 }, (_, i) => ({ price: 1000, sold_at: new Date(Date.now() - i * 28_800_000).toISOString(), item: { float_value: 0.08 + (i % 10) * 0.006 } }));

  beforeEach(async () => {
    vi.useFakeTimers();
    clearDatabases();
    asked = [];
    answer = (url) => {
      if (url.endsWith('/sales')) return Response.json(sold);
      if (url.endsWith('/graph')) return Response.json(daily);
      if (url.includes('/buy-orders')) return Response.json([{ price: 700, qty: 1 }]);
      if (url.includes('sort_by=highest_discount')) {
        return Response.json({ data: [{ id: 'deal', price: 600, type: 'buy_now', reference: { predicted_price: 1000 }, item: { market_hash_name: 'M4A4 | New (Minimal Wear)', type: 'skin', def_index: 16, float_value: 0.1 } }] });
      }
      return Response.json({ data: [{ id: 'x', price: 1050, type: 'buy_now', item: { float_value: 0.14 } }, { id: 'y', price: 1060, type: 'buy_now', item: { float_value: 0.1 } }] });
    };
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      expect(init?.method ?? 'GET').toBe('GET');
      asked.push(decodeURIComponent(url));
      return answer(url);
    });
    vi.stubGlobal('chrome', {
      tabs: { query: async () => [{ id: 1 }] },
      scripting: { executeScript: async ({ func, args }: { func: (...a: unknown[]) => Promise<unknown>; args: unknown[] }) => {
        // As in Chrome: the function travels as text, so it can't lean on this module.
        const alone = new Function(`return (${func.toString()})`)() as (...a: unknown[]) => Promise<unknown>;
        return [{ result: await alone(...JSON.parse(JSON.stringify(args)) as unknown[]) }];
      } },
    });
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    await saveTrades([3, 13, 23].flatMap((n) => {
      const item = { ...slate, floatValue: 0.1 + n / 1000 };
      return [trade('buy', item, day(n + 9), 850), trade('sell', item, day(n), 1000)];
    }), []);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('checks your item and a discounted new one, reading only, and turns them into ideas', async () => {
    const progress: number[] = [];
    expect(await run(({ done, total }) => progress.push(done / total))).toEqual({ status: 'done', checked: 2 });
    expect(asked).toHaveLength(9);
    // The bid comes from the plainest of the cheap copies, not the one with the good float.
    expect(asked).toContain('/api/v1/listings/x/buy-orders?limit=1&exclude_own=true');
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(progress.at(-1)).toBe(1);

    const ideas = buildIdeas(await loadChecks(), history(steady()), { ...options, now: new Date() });
    expect(ideas.snipes.map((idea) => idea.listingId)).toEqual(['deal']);
    expect(ideas.orders.map((idea) => idea.priceCents)).toEqual([701, 701]);
    expect(orderWhy(ideas.orders[0])).toMatch(/^The top buy order is \$7\.00\./);
  });

  it('keeps what it has and pauses when CSFloat says slow down', async () => {
    const usual = answer;
    answer = (url) => (url.includes('highest_discount') ? new Response('', { status: 429 }) : usual(url));
    expect(await run()).toEqual({ status: 'paused', checked: 1 });
    expect(await loadChecks()).toHaveLength(1);
    expect((await loadSettings()).pricesPausedUntil).toBeDefined();
    await expect(run()).rejects.toThrow('paused');
  });

  it('does not ask about the same items twice within the hour', async () => {
    await run();
    asked = [];
    expect(await run()).toEqual({ status: 'done', checked: 0 });
    expect(asked).toHaveLength(1);
  });
});

it('moves down the list one check at a time', () => {
  const flips = Array.from({ length: 12 }, (_, i) => flip(named(`Item ${String(i).padStart(2, '0')}`), 1000, 1300 - i * 10, 3));
  const candidates = shortlist(history(flips), flips, options);
  const first = nextToCheck(candidates, new Map(), NOW);
  expect(first).toHaveLength(OWN_ITEMS_PER_CHECK);
  const checks = new Map(first.map(({ name }) => [name, check({ name })]));
  expect(nextToCheck(candidates, checks, NOW).map(({ name }) => name)).toEqual(candidates.slice(8).map(({ name }) => name));
});

import { dismissOrder, loadOrders, putBackOrder } from '../src/app/buyOrders';
import { loadJournal } from '../src/app/actions';
import { syncFromCsfloat } from '../src/app/sync';
import { readBuyOrders } from '../src/domain/buyOrders';
import { loadTrades, updateSettings } from '../src/io/journalStore';
import { loadOrderState, updateOrderState } from '../src/io/orderStore';
import { canPutBack } from '../src/ui/orderWords';
import { executeScript, FakeCsfloat, OWNER, REDLINE, SELLER, type NextOrder, type RawOrder } from './fakeCsfloat';
import { clearDatabases } from './memoryIdb';

vi.mock('idb', () => import('./memoryIdb'));

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let csfloat: FakeCsfloat;

beforeEach(() => {
  clearDatabases();
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.UTC(2026, 11, 29, 12) });
  csfloat = new FakeCsfloat();
  vi.stubGlobal('fetch', csfloat.fetch);
  vi.stubGlobal('chrome', { tabs: { query: async () => [{ id: 1 }] }, scripting: { executeScript } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** Half an hour goes by, then flipbook syncs. */
async function sync(after = 30 * MINUTE) {
  pass(after);
  await syncFromCsfloat({ openTabIfNeeded: false });
  return (await loadOrders()).dropped;
}

async function press(tradeIds: string[]) {
  const pressed = putBackOrder(tradeIds);
  pressed.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(5000);
  return pressed;
}

/** An order that a sale used up, and the sale was then cancelled. */
async function dropped(fields: Partial<RawOrder> = {}) {
  const order = csfloat.order(fields);
  await sync();
  const trade = csfloat.sellInto(order);
  await sync();
  trade.state = 'cancelled';
  const [found] = await sync();
  return { order, trade, found: found! };
}

describe('noticing a dropped order', () => {
  it('follows an order from open, to sold, to cancelled, and says so only at the end', async () => {
    const order = csfloat.order({ qty: 1, price: 3400 });
    expect(await sync()).toEqual([]);
    const trade = csfloat.sellInto(order);
    expect(await sync()).toEqual([]);
    trade.state = 'pending';
    expect(await sync()).toEqual([]);

    trade.state = 'cancelled';
    expect(await sync()).toMatchObject([{ itemName: REDLINE, units: 1, tradeIds: [trade.id], status: 'open', order: { priceCents: 3400, raw: { id: order.id } } }]);
    expect(await sync()).toHaveLength(1);
  });

  it('counts a seller who let the deadline pass like one who cancelled', async () => {
    const order = csfloat.order();
    await sync();
    const trade = csfloat.sellInto(order);
    await sync();
    trade.state = 'failed';
    expect(await sync()).toMatchObject([{ tradeState: 'failed', units: 1 }]);
  });

  it('notices when the sale came and went between two syncs, even days apart', async () => {
    const order = csfloat.order();
    await sync();
    pass(DAY);
    csfloat.sellInto(order, { state: 'cancelled' });
    expect(await sync(4 * DAY)).toHaveLength(1);
  });

  it('notices a cancellation that comes days after the order was used up', async () => {
    const order = csfloat.order();
    await sync();
    const trade = csfloat.sellInto(order);
    await sync();
    await sync(6 * DAY);
    trade.state = 'cancelled';
    expect(await sync(3 * DAY)).toHaveLength(1);
  });

  it('keeps following after a sync that could not read the orders', async () => {
    const order = csfloat.order();
    await sync();
    csfloat.sellInto(order, { state: 'cancelled' });
    csfloat.ordersAnswer = () => new Response(null, { status: 500 });
    expect(await sync()).toEqual([]);
    expect((await loadOrders()).error).toContain('HTTP 500');

    csfloat.ordersAnswer = undefined;
    expect(await sync()).toHaveLength(1);
    expect((await loadOrders()).error).toBeUndefined();
  });

  it('sees a purchase that was not in the trade list yet when the order went missing', async () => {
    const order = csfloat.order();
    await sync();
    const trade = csfloat.sellInto(order);
    csfloat.trades = [];
    await sync();
    csfloat.trades = [{ ...trade, state: 'cancelled' }];
    expect(await sync()).toHaveLength(1);
  });

  it('accepts a sale for less than the order offered', async () => {
    const order = csfloat.order({ price: 3400 });
    await sync();
    csfloat.sellInto(order, { price: 3150, state: 'cancelled' });
    expect(await sync()).toMatchObject([{ order: { priceCents: 3400 } }]);
  });
});

describe('not calling it dropped', () => {
  const gone: [string, (order: RawOrder) => void][] = [
    ['it was really bought', (order) => csfloat.sellInto(order, { state: 'verified' })],
    ['the sale is still under way', (order) => csfloat.sellInto(order, { state: 'pending' })],
    ['it was deleted by hand', (order) => csfloat.remove(order)],
    ['it expired', (order) => { order.state = 'expired'; }],
    ['the balance could not cover it, so no purchase was made', (order) => { csfloat.balance = 5; csfloat.remove(order); }],
    ['its price was edited', (order) => { order.price = 3000; }],
    ['editing made a new order', (order) => { csfloat.remove(order); csfloat.order({ price: 3000 }); }],
    ['the cancelled purchase was of another item', (order) => { csfloat.remove(order); csfloat.purchase({ name: 'AWP | Asiimov (Field-Tested)', state: 'cancelled' }); }],
    ['the cancelled purchase cost more than the order offered', (order) => { csfloat.remove(order); csfloat.purchase({ price: 3401, state: 'cancelled' }); }],
    ['the cancelled trade was a sale of yours', (order) => {
      csfloat.remove(order);
      Object.assign(csfloat.purchase({ state: 'cancelled' }), { buyer_id: SELLER, seller_id: OWNER });
    }],
    ['CSFloat has a trade state nobody has heard of', (order) => csfloat.sellInto(order, { state: 'under_review' })],
  ];

  it.each(gone)('when %s', async (_why, happen) => {
    const order = csfloat.order();
    await sync();
    happen(order);
    expect(await sync()).toEqual([]);
    expect(await sync()).toEqual([]);
  });

  it('when a purchase was cancelled long before the order was deleted', async () => {
    csfloat.order();
    csfloat.purchase({ state: 'cancelled' });
    await sync();
    csfloat.orders = [];
    expect(await sync()).toEqual([]);
  });

  it('when the order is still there and only an unrelated purchase was cancelled', async () => {
    csfloat.order();
    await sync();
    csfloat.purchase({ state: 'cancelled' });
    expect(await sync()).toEqual([]);
  });

  it('when flipbook never saw the order open', async () => {
    csfloat.purchase({ state: 'cancelled' });
    expect(await sync()).toEqual([]);
  });

  it('when the unit was cancelled once and then really bought', async () => {
    const order = csfloat.order();
    await sync();
    csfloat.sellInto(order, { state: 'cancelled' });
    csfloat.purchase({ state: 'pending' });
    expect(await sync()).toEqual([]);
  });

  it('when two different orders could have been the one', async () => {
    const [plain, picky] = [csfloat.order(), csfloat.order({ max_float: 0.2 })];
    await sync();
    csfloat.remove(plain);
    csfloat.remove(picky);
    csfloat.purchase({ state: 'cancelled' });
    expect(await sync()).toEqual([]);
  });

  it('when CSFloat brings the order back by itself', async () => {
    const order = csfloat.order();
    await sync();
    const trade = csfloat.sellInto(order);
    await sync();
    trade.state = 'cancelled';
    order.qty = 1;
    csfloat.orders = [order];
    expect(await sync()).toEqual([]);
    expect(await sync()).toEqual([]);
  });

  it('when the order had the unit back before its sale was cancelled', async () => {
    const order = csfloat.order({ qty: 3 });
    await sync();
    const trade = csfloat.sellInto(order);
    await sync();
    order.qty = 3;
    await sync();
    trade.state = 'cancelled';
    expect(await sync()).toEqual([]);

    // The next one that drops is still noticed.
    csfloat.sellInto(order, { state: 'cancelled' });
    expect(await sync()).toMatchObject([{ units: 1 }]);
  });

  it('when the same order was already placed again by hand', async () => {
    const order = csfloat.order();
    await sync();
    const trade = csfloat.sellInto(order);
    await sync();
    csfloat.order();
    trade.state = 'cancelled';
    expect(await sync()).toEqual([]);
  });

  it('when an order only flickered out of one answer', async () => {
    const order = csfloat.order();
    await sync();
    csfloat.orders = [];
    await sync();
    csfloat.orders = [order];
    await sync();
    csfloat.purchase({ state: 'cancelled' });
    expect(await sync()).toEqual([]);
  });
});

describe('orders for several units', () => {
  it('puts back only the unit whose sale was cancelled', async () => {
    const order = csfloat.order({ qty: 5 });
    await sync();
    const [bad, good] = [csfloat.sellInto(order), csfloat.sellInto(order)];
    await sync();
    bad.state = 'cancelled';
    good.state = 'verified';
    const [found] = await sync();
    expect(found).toMatchObject({ units: 1, tradeIds: [bad.id] });

    expect(await press(found!.tradeIds)).toEqual({ status: 'placed' });
    expect(csfloat.placed).toEqual([{ market_hash_name: REDLINE, max_price: 3400, quantity: 1 }]);
    expect(order.qty).toBe(3);
  });

  it('puts two cancelled units back in one order', async () => {
    const order = csfloat.order({ qty: 2 });
    await sync();
    csfloat.sellInto(order, { state: 'cancelled' });
    csfloat.sellInto(order, { state: 'failed' });
    const [found, ...others] = await sync();
    expect(others).toEqual([]);
    expect(found!.units).toBe(2);
    await press(found!.tradeIds);
    expect(csfloat.placed).toMatchObject([{ quantity: 2 }]);
    expect(await sync()).toEqual([]);
  });

  it('never offers more units than went missing', async () => {
    const order = csfloat.order({ qty: 3 });
    await sync();
    csfloat.sellInto(order, { state: 'cancelled' });
    csfloat.purchase({ state: 'cancelled' });
    expect(await sync()).toMatchObject([{ units: 1 }]);
  });

  it('offers a second unit that drops later on its own, while the first is back', async () => {
    const order = csfloat.order({ qty: 2 });
    await sync();
    const [first, second] = [csfloat.sellInto(order), csfloat.sellInto(order)];
    await sync();
    first.state = 'cancelled';
    await press((await sync())[0]!.tradeIds);
    second.state = 'cancelled';
    const [found] = await sync();
    expect(found).toMatchObject({ units: 1, tradeIds: [second.id] });
    expect(await press(found!.tradeIds)).toEqual({ status: 'placed' });
    expect(csfloat.placed).toHaveLength(2);
    expect(await sync()).toEqual([]);
  });

  it('leaves the rest alone when some units were taken off by hand', async () => {
    const order = csfloat.order({ qty: 5 });
    await sync();
    csfloat.sellInto(order, { state: 'cancelled' });
    order.qty = 1;
    expect(await sync()).toMatchObject([{ units: 1 }]);
  });
});

describe('putting it back', () => {
  it('places the same order once, and notices if that one drops too', async () => {
    const { trade } = await dropped();
    expect(await press([trade.id])).toEqual({ status: 'placed' });
    expect(csfloat.placed).toEqual([{ market_hash_name: REDLINE, max_price: 3400, quantity: 1 }]);
    expect((await loadOrders()).dropped).toEqual([]);

    // Used up again before any sync saw it.
    const again = csfloat.sellInto(csfloat.orders[0]!, { state: 'cancelled' });
    const [found] = await sync(10 * MINUTE);
    expect(found).toMatchObject({ tradeIds: [again.id] });
    expect(await press(found!.tradeIds)).toEqual({ status: 'placed' });
    expect(csfloat.placed).toHaveLength(2);
  });

  it('never places anything by itself', async () => {
    await dropped();
    for (let i = 0; i < 5; i++) await sync(DAY);
    expect(csfloat.count('POST')).toBe(0);
  });

  it('places one order for a double press', async () => {
    const { trade } = await dropped();
    const presses = Promise.all([putBackOrder([trade.id]), putBackOrder([trade.id]), putBackOrder([trade.id, trade.id])]);
    await vi.advanceTimersByTimeAsync(5000);
    expect((await presses).map(({ status }) => status).sort()).toEqual(['already', 'already', 'placed']);
    expect(csfloat.placed).toHaveLength(1);
    expect(await press([trade.id])).toEqual({ status: 'already' });
    expect(csfloat.placed).toHaveLength(1);
  });

  it('places nothing when the same order is there again since the last sync', async () => {
    const { trade } = await dropped();
    csfloat.order();
    expect(await press([trade.id])).toEqual({ status: 'already' });
    expect(csfloat.placed).toEqual([]);
    expect((await loadOrders()).dropped).toEqual([]);
  });

  it('still puts it back beside a twin that was there all along', async () => {
    const [twin, order] = [csfloat.order(), csfloat.order()];
    await sync();
    const trade = csfloat.sellInto(order, { state: 'cancelled' });
    await sync();
    expect(await press([trade.id])).toEqual({ status: 'placed' });
    expect(csfloat.orders).toContain(twin);
    expect(csfloat.orders).toHaveLength(2);
  });

  it('places nothing when the balance does not cover it, and lets you try again', async () => {
    const { trade } = await dropped();
    csfloat.balance = 3399;
    expect(await press([trade.id])).toMatchObject({ status: 'refused', reason: expect.stringContaining('$33.99') });
    expect(csfloat.placed).toEqual([]);
    expect((await loadOrders()).dropped).toMatchObject([{ status: 'open', problem: expect.stringContaining("doesn't cover $34.00") }]);

    csfloat.balance = 3400;
    expect(await press([trade.id])).toEqual({ status: 'placed' });
  });

  it('leaves the balance to CSFloat when it is not in the profile', async () => {
    const { trade } = await dropped();
    csfloat.balance = undefined;
    csfloat.next = { refused: 400, message: 'insufficient balance' };
    expect(await press([trade.id])).toEqual({ status: 'refused', reason: 'CSFloat said no: insufficient balance' });
    expect((await loadOrders()).dropped).toMatchObject([{ status: 'open' }]);
  });

  it.each<[string, NextOrder]>([['a refusal without a reason', { refused: 403 }], ['too many requests', 'rate-limited']])('keeps the button after %s', async (_what, next) => {
    const { trade } = await dropped();
    csfloat.next = next;
    expect(await press([trade.id])).toMatchObject({ status: 'refused' });
    expect(csfloat.placed).toHaveLength(1);
    pass(HOUR);
    expect(await press([trade.id])).toEqual({ status: 'placed' });
    expect(csfloat.orders).toHaveLength(1);
  });

  it('respects a pause CSFloat asked for', async () => {
    const { trade } = await dropped();
    await updateSettings({ pricesPausedUntil: new Date(Date.now() + HOUR).toISOString() });
    const before = csfloat.requests.length;
    expect(await press([trade.id])).toMatchObject({ status: 'refused' });
    expect(csfloat.requests).toHaveLength(before);
  });

  it('places nothing when the open orders cannot be checked first', async () => {
    const { trade } = await dropped();
    csfloat.ordersAnswer = () => Response.json({ surprise: [] });
    expect(await press([trade.id])).toMatchObject({ status: 'refused', reason: expect.stringContaining('nothing was placed') });
    expect(csfloat.placed).toEqual([]);
  });

  it('places nothing from a different account', async () => {
    const { trade } = await dropped();
    csfloat.owner = SELLER;
    await expect(press([trade.id])).rejects.toThrow('different Steam account');
    expect(csfloat.placed).toEqual([]);
  });

  it('places nothing for a unit it does not know', async () => {
    const { trade } = await dropped();
    expect(await press(['made-up'])).toEqual({ status: 'already' });
    expect(await press([trade.id, 'made-up'])).toEqual({ status: 'already' });
    expect(await press([])).toEqual({ status: 'already' });
    expect(csfloat.placed).toEqual([]);
  });

  it('forgets a dismissed order for good', async () => {
    const { trade } = await dropped();
    await dismissOrder([trade.id]);
    expect((await loadOrders()).dropped).toEqual([]);
    expect(await sync()).toEqual([]);
    expect(await press([trade.id])).toEqual({ status: 'already' });
    expect(csfloat.placed).toEqual([]);
  });
});

describe('when the answer gets lost', () => {
  it.each<NextOrder>(['lost-but-placed', 'placed-without-id'])('finds the order in the list right away (%s)', async (next) => {
    const { trade } = await dropped();
    csfloat.next = next;
    expect(await press([trade.id])).toEqual({ status: 'placed' });
    expect(csfloat.orders).toHaveLength(1);
    expect(await press([trade.id])).toEqual({ status: 'already' });
    expect(csfloat.placed).toHaveLength(1);
  });

  it.each<NextOrder>(['lost', 'server-error'])('blocks another try until a later sync shows it never arrived (%s)', async (next) => {
    const { trade } = await dropped();
    csfloat.next = next;
    expect(await press([trade.id])).toEqual({ status: 'unsure' });
    expect(await press([trade.id])).toEqual({ status: 'already' });
    // Too soon to be sure.
    expect(await sync(MINUTE)).toMatchObject([{ status: 'unsure' }]);
    expect(csfloat.placed).toHaveLength(1);

    expect(await sync()).toMatchObject([{ status: 'open', problem: expect.stringContaining('nothing was placed') }]);
    expect(await press([trade.id])).toEqual({ status: 'placed' });
    expect(csfloat.orders).toHaveLength(1);
  });

  it('stays blocked when the lost order may have been filled already', async () => {
    const { trade } = await dropped();
    csfloat.next = 'lost-but-placed';
    csfloat.ordersAnswer = undefined;
    const real = csfloat.fetch;
    // The order is sold into before flipbook gets to look.
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      try {
        return await real(url, init);
      } finally {
        if (init?.method === 'POST') csfloat.sellInto(csfloat.orders[0]!, { state: 'pending' });
      }
    });
    expect(await press([trade.id])).toEqual({ status: 'unsure' });
    expect(await sync()).toMatchObject([{ status: 'unsure' }]);
    expect(await press([trade.id])).toEqual({ status: 'already' });
    expect(csfloat.placed).toHaveLength(1);
    await dismissOrder([trade.id]);
    expect((await loadOrders()).dropped).toEqual([]);
  });

  it('treats a browser that closed in the middle of a press like a lost answer', async () => {
    const { trade } = await dropped();
    await updateOrderState(({ book, drops }) => ({ book, drops: drops.map((drop) => ({ ...drop, status: 'placing', attemptAt: new Date().toISOString() })) }));
    expect(await press([trade.id])).toEqual({ status: 'already' });
    expect((await loadOrders()).dropped).toMatchObject([{ status: 'placing' }]);
    pass(3 * MINUTE);
    expect((await loadOrders()).dropped).toMatchObject([{ status: 'unsure' }]);
    expect(await press([trade.id])).toEqual({ status: 'already' });
    expect(csfloat.placed).toEqual([]);

    // The request had reached CSFloat after all.
    csfloat.order();
    expect(await sync()).toEqual([]);
  });
});

describe('orders with their own conditions', () => {
  it('reports one that names its item, but leaves placing it to you', async () => {
    const { trade, found } = await dropped({ min_float: 0.15, max_float: 0.18, paint_seed: 661 });
    expect(canPutBack(found)).toBe(false);
    expect(found.order.raw).toMatchObject({ min_float: 0.15, max_float: 0.18, paint_seed: 661 });
    expect(await press([trade.id])).toMatchObject({ status: 'refused' });
    expect(csfloat.placed).toEqual([]);
  });

  it('recognises one that is only an expression by a purchase at its exact price', async () => {
    const { found } = await dropped({ expression: 'DefIndex == 7 and FloatValue < 0.16', price: 4120 });
    expect(found).toMatchObject({ itemName: REDLINE, units: 1 });
    expect(canPutBack(found)).toBe(false);
  });

  it('does not guess for an expression when the price differs', async () => {
    const order = csfloat.order({ expression: 'FloatValue < 0.16', price: 4120 });
    await sync();
    csfloat.sellInto(order, { price: 4100, state: 'cancelled' });
    expect(await sync()).toEqual([]);
  });

  it('does not take a narrower order for the lost one', async () => {
    const { trade } = await dropped();
    csfloat.order({ max_float: 0.18 });
    expect(await press([trade.id])).toEqual({ status: 'placed' });
  });
});

describe('reading the orders', () => {
  it.each([
    ['a bare list', (orders: RawOrder[]) => orders],
    ['data', (orders: RawOrder[]) => ({ data: orders })],
    ['orders without a count', (orders: RawOrder[]) => ({ orders })],
    ['max_price and quantity, with a number for an id', (orders: RawOrder[]) => ({ orders: orders.map(({ price, qty, id, ...rest }) => ({ ...rest, id: Number(id.slice(6)), max_price: price, quantity: qty })), total: orders.length })],
  ])('understands %s', async (_shape, shape) => {
    csfloat.ordersAnswer = () => Response.json(shape(csfloat.orders));
    const { trade } = await dropped();
    expect(await press([trade.id])).toEqual({ status: 'placed' });
  });

  it.each<[string, () => Response]>([
    ['an unknown shape', () => Response.json({ items: [] })],
    ['nothing at all', () => Response.json(null)],
    ['a row without a price', () => Response.json({ orders: [{ id: 'x', market_hash_name: REDLINE }], count: 1 })],
    ['a row with a price that is not whole cents', () => Response.json({ orders: [{ id: 'x', market_hash_name: REDLINE, price: 34.5 }], count: 1 })],
    ['a row that says nothing about its item', () => Response.json({ orders: [{ id: 'x', price: 3400 }], count: 1 })],
    ['part of the list', () => Response.json({ orders: [], count: 12 })],
    ['a web page', () => new Response('<html>', { status: 200 })],
    ['a refusal', () => new Response(null, { status: 403 })],
  ])('changes nothing on %s, and the sync still works', async (_what, answer) => {
    const order = csfloat.order();
    await sync();
    const { book } = await loadOrderState();
    csfloat.purchase({ state: 'verified', name: 'Sticker | Lil Ava' });
    csfloat.ordersAnswer = answer;
    expect(await sync()).toEqual([]);
    const after = (await loadOrderState()).book;
    expect(after.error).toEqual(expect.any(String));
    expect(after).toEqual({ ...book, error: after.error });
    expect(await loadTrades()).toHaveLength(1);

    csfloat.ordersAnswer = undefined;
    csfloat.sellInto(order, { state: 'cancelled' });
    expect(await sync()).toHaveLength(1);
  });

  it('reads every page, and asks once when there is only one', async () => {
    csfloat.order();
    await sync();
    expect(csfloat.count('GET /api/v1/me/buy-orders')).toBe(1);

    for (let i = 0; i < 90; i++) csfloat.order({ price: 1000 + i });
    await sync();
    expect(csfloat.count('GET /api/v1/me/buy-orders')).toBe(4);
    expect((await loadOrderState()).book.orders).toHaveLength(91);
  });

  it('stops at the end when a list of exactly one page comes without a count', async () => {
    for (let i = 0; i < 40; i++) csfloat.order({ price: 1000 + i });
    csfloat.ordersAnswer = () => Response.json(csfloat.orders);
    await sync();
    expect((await loadOrderState()).book.orders).toHaveLength(40);
    expect(csfloat.count('GET /api/v1/me/buy-orders')).toBe(2);
  });

  it('asks for nothing while CSFloat wants a break', async () => {
    csfloat.ordersAnswer = () => new Response(null, { status: 429 });
    await sync();
    await sync(10 * MINUTE);
    expect(csfloat.count('GET /api/v1/me/buy-orders')).toBe(1);
    await sync(HOUR);
    expect(csfloat.count('GET /api/v1/me/buy-orders')).toBe(2);
  });

  it('reads a missing quantity as one, never more', () => {
    expect(readBuyOrders([{ id: 'x', market_hash_name: REDLINE, price: 3400 }])).toMatchObject([{ quantity: 1 }]);
  });

  it('does not take describing fields for conditions', () => {
    const [order] = readBuyOrders([{ id: 'x', market_hash_name: REDLINE, price: 3400, qty: 1, user_id: OWNER, item: { icon_url: 'x' }, min_float: null, expression: '', stickers: [] }])!;
    expect(order!.conditions).toBeUndefined();
  });
});

it('starts over for another account, and never mixes the two', async () => {
  const { book } = await dropped().then(loadOrderState);
  expect(book.ownerSteamId).toBe(OWNER);
  csfloat.owner = SELLER;
  await expect(sync()).rejects.toThrow('different Steam account');
  expect((await loadOrderState()).book).toEqual(book);
});

it('shows up in the journal the dashboard loads', async () => {
  const { trade } = await dropped();
  expect((await loadJournal()).orders.dropped).toMatchObject([{ tradeIds: [trade.id] }]);
});

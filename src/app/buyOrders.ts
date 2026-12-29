import { droppedOrders, followOrders, isStuck, readBuyOrders, readId, type Drop, type DroppedOrder, type OrderState } from '../domain/buyOrders';
import type { CsfloatTrade } from '../domain/csfloatTrades';
import { PRICE_REQUEST_GAP_MS, withCsfloatSession, type CsfloatSession } from '../io/csfloatSync';
import { loadSettings } from '../io/journalStore';
import { loadOrderState, updateOrderState } from '../io/orderStore';
import { pausePrices, pricesPaused } from './sync';

const UNREADABLE = 'CSFloat sent your buy orders in a shape flipbook does not know.';
const PAUSED = 'CSFloat asked for a break. Nothing was placed. Try again in half an hour.';

export type PutBackOutcome =
  | { status: 'placed' }
  /** It was back before this press, so nothing was placed. */
  | { status: 'already' }
  /** Nothing was placed, and it can be tried again. */
  | { status: 'refused'; reason: string }
  /** CSFloat may or may not have it. It can't be tried again until a sync has looked. */
  | { status: 'unsure' };

export interface OrdersView {
  dropped: DroppedOrder[];
  error?: string;
}

/** Orders are extra: without them the journal still opens. */
export async function loadOrders(): Promise<OrdersView> {
  try {
    const { book, drops } = await loadOrderState();
    return { dropped: droppedOrders(drops, new Date().toISOString()), error: book.error };
  } catch {
    return { dropped: [] };
  }
}

/** Reads the open orders and takes them in. Answers with why it couldn't, if so; what was known then stays. */
async function readOrders(session: CsfloatSession, ownerSteamId: string, trades?: CsfloatTrade[]): Promise<{ state: OrderState } | { error: string; paused?: true }> {
  const startedAt = new Date().toISOString();
  const answer = await session.myBuyOrders();
  if ('rateLimited' in answer) {
    await pausePrices();
    return { error: 'CSFloat asked for a break.', paused: true };
  }
  if ('failed' in answer) return { error: answer.failed };
  const orders = readBuyOrders(answer.rows);
  if (!orders) return { error: UNREADABLE };
  const reading = { ownerSteamId, orders, startedAt, endedAt: new Date().toISOString() };
  return { state: await updateOrderState((state) => followOrders(state, reading, trades)) };
}

/** Part of every sync: one more request, for the orders. Never makes a sync fail. */
export async function trackOrders(session: CsfloatSession, ownerSteamId: string, trades: CsfloatTrade[]): Promise<void> {
  try {
    if (pricesPaused(await loadSettings(), new Date())) return;
    const result = await readOrders(session, ownerSteamId, trades);
    if ('error' in result && !result.paused) await updateOrderState((state) => ({ ...state, book: { ...state.book, error: result.error } }));
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : String(cause);
    await updateOrderState((state) => ({ ...state, book: { ...state.book, error } })).catch(() => undefined);
  }
}

/** Changes these drops, but only if every one of them is still in a state `when` accepts. */
async function changeDrops(tradeIds: string[], when: (drop: Drop) => boolean, change: Partial<Drop>): Promise<boolean> {
  const wanted = new Set(tradeIds);
  let changed = false;
  await updateOrderState(({ book, drops }) => {
    const mine = drops.filter((drop) => wanted.has(drop.tradeId));
    if (mine.length !== wanted.size || !mine.every(when)) return undefined;
    changed = true;
    return { book, drops: drops.map((drop) => (wanted.has(drop.tradeId) ? { ...drop, ...change } : drop)) };
  });
  return changed;
}

export async function dismissOrder(tradeIds: string[]): Promise<void> {
  const now = new Date().toISOString();
  await changeDrops(tradeIds, (drop) => drop.status === 'open' || drop.status === 'unsure' || isStuck(drop, now), { status: 'dismissed' });
}

/**
 * Places a dropped order again, for the units in `tradeIds`. Spends real money, so it only ever runs on the
 * user's own press.
 *
 * It never places one twice: the open orders are read first, the units are claimed in the database before the
 * request goes out, and after an unclear answer they stay claimed until CSFloat's own list settles it.
 */
export async function putBackOrder(tradeIds: string[]): Promise<PutBackOutcome> {
  const ids = [...new Set(tradeIds)];
  const { drops } = await loadOrderState();
  const mine = drops.filter((drop) => ids.includes(drop.tradeId));
  const [first] = mine;
  if (!first || mine.length !== ids.length || mine.some((drop) => drop.status !== 'open')) return { status: 'already' };
  const { order } = first;
  if (mine.some((drop) => drop.order.id !== order.id || drop.order.priceCents !== order.priceCents)) throw new Error('These are different orders.');
  if (!order.name || order.conditions) return refuse(ids, "This order had its own conditions, which flipbook can't copy safely. Put it back on CSFloat.");
  const { name } = order;

  const settings = await loadSettings();
  if (pricesPaused(settings, new Date())) return refuse(ids, PAUSED);

  const outcome = await withCsfloatSession({ openTabIfNeeded: true }, async (session): Promise<PutBackOutcome> => {
    const { steamId, balanceCents } = await session.account();
    if (steamId !== settings.ownerSteamId) throw new Error('CSFloat is signed in to a different Steam account. Nothing was placed.');
    if (balanceCents !== undefined && balanceCents < order.priceCents) {
      return refuse(ids, `Your CSFloat balance of ${dollars(balanceCents)} doesn't cover ${dollars(order.priceCents)}. Nothing was placed.`);
    }
    // The list as it is now, in case it's back already.
    const current = await readOrders(session, steamId);
    if ('error' in current) return refuse(ids, current.paused ? PAUSED : `Couldn't check your open buy orders, so nothing was placed. ${current.error}`);

    if (!(await changeDrops(ids, (drop) => drop.status === 'open', { status: 'placing', attemptAt: new Date().toISOString(), problem: undefined }))) {
      return { status: 'already' };
    }
    const answer = await session.placeBuyOrder({ name, priceCents: order.priceCents, quantity: ids.length })
      .catch(() => ({ unknown: true }) as const);
    if ('rateLimited' in answer) {
      await pausePrices();
      return refuse(ids, PAUSED);
    }
    if ('refused' in answer) return refuse(ids, `CSFloat said no: ${answer.refused}`);

    const placedId = 'body' in answer ? placedOrderId(answer.body) : undefined;
    if (placedId) {
      const placed = { id: placedId, name, priceCents: order.priceCents, quantity: ids.length, seenAt: new Date().toISOString(), raw: {} };
      await changeDrops(ids, () => true, { status: 'back', backAs: placedId });
      // Watched from this moment on, so a sale that uses it up before the next sync still counts.
      await updateOrderState(({ book, drops: all }) => (book.orders.some(({ id }) => id === placedId)
        ? undefined
        : { book: { ...book, orders: [...book.orders, placed] }, drops: all }));
      return { status: 'placed' };
    }

    // It may be there and it may not. One look settles most of these; the next sync settles the rest.
    await changeDrops(ids, () => true, { status: 'unsure' });
    await new Promise((resolve) => setTimeout(resolve, PRICE_REQUEST_GAP_MS));
    const after = await readOrders(session, steamId).catch(() => undefined);
    const back = after && 'state' in after && after.state.drops.filter((drop) => ids.includes(drop.tradeId)).every((drop) => drop.status === 'back');
    return { status: back ? 'placed' : 'unsure' };
  });
  return outcome!;
}

async function refuse(tradeIds: string[], reason: string): Promise<PutBackOutcome> {
  await changeDrops(tradeIds, (drop) => drop.status === 'open' || drop.status === 'placing', { status: 'open', problem: reason });
  return { status: 'refused', reason };
}

function placedOrderId(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { id, data, order, buy_order: buyOrder } = body as Record<string, unknown>;
  const nested = [data, order, buyOrder].map((value) => readId((value as { id?: unknown } | null | undefined)?.id));
  return readId(id) ?? nested.find((value) => value !== undefined);
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

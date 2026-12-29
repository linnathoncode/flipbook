/**
 * Notices buy orders that a sale used up without the sale going through.
 *
 * CSFloat takes a unit off a buy order as soon as someone sells into it, and doesn't give the unit back
 * when that sale is cancelled. It never says so, so this compares two readings of the open orders: units
 * that went missing in between are a loss, and a loss is only called dropped once a purchase made in that
 * same gap, for that item and price, turns up cancelled or failed. Anything else that takes an order away
 * (deleted or edited by hand, expired, balance too low, really bought) leaves no such purchase, so nothing
 * is claimed about it.
 */
import type { CsfloatTrade } from './csfloatTrades';

export interface BuyOrder {
  id: string;
  /** Missing on orders CSFloat describes only by an expression. */
  name?: string;
  priceCents: number;
  quantity: number;
  /** What the order asks for beyond the item name, such as a float range. Such an order can't be copied safely. */
  conditions?: string;
  /** When the last reading that still showed it began. */
  seenAt: string;
  /** The order exactly as CSFloat sent it. */
  raw: Record<string, unknown>;
}

/** live: may still go either way. unclear: could belong to more than one order, so nobody gets the blame. */
type TradeRole = 'live' | 'bought' | 'dropped' | 'unclear';

/** Units that went missing from one order between two readings. */
export interface Loss {
  order: BuyOrder;
  units: number;
  since: string;
  until: string;
  /** Orders just like this one that were already there, itself included. */
  knownIds: string[];
  /** CSFloat trade id to what became of it. Each one accounts for a unit. */
  trades: Record<string, TradeRole>;
  /** Units the order got back while their sales were still under way. */
  returned: number;
}

export type DropStatus =
  | 'open'
  /** The request to CSFloat is on its way. */
  | 'placing'
  /** The request went out, and nobody knows if it landed. */
  | 'unsure'
  | 'back'
  | 'dismissed';

/** One unit of a buy order that a cancelled or failed sale took with it. */
export interface Drop {
  tradeId: string;
  order: BuyOrder;
  itemName: string;
  tradeCents: number;
  tradeState: 'cancelled' | 'failed';
  foundAt: string;
  knownIds: string[];
  status: DropStatus;
  attemptAt?: string;
  notifiedAt?: string;
  /** The order that has this unit again. */
  backAs?: string;
  /** Why the last try to put it back didn't work. */
  problem?: string;
}

export interface OrderBook {
  ownerSteamId?: string;
  orders: BuyOrder[];
  losses: Loss[];
  /** Why the orders couldn't be read last time. */
  error?: string;
}

export interface OrderState {
  book: OrderBook;
  drops: Drop[];
}

export interface OrderReading {
  ownerSteamId: string;
  orders: Omit<BuyOrder, 'seenAt'>[];
  startedAt: string;
  endedAt: string;
}

export const EMPTY_BOOK: OrderBook = { orders: [], losses: [] };

/** CSFloat's clock and this one may differ a little. */
const CLOCK_SLACK_MS = 5 * 60 * 1000;
/** A sale can still fail during its trade hold, so a loss is watched well past that. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** How long after a request it's safe to say that it never landed. */
export const ATTEMPT_SETTLED_MS = 2 * 60 * 1000;

/** Fields that narrow an order down. `item_name` and the like only describe it. */
const CONDITION_FIELD = /expression|float|seed|paint|sticker|keychain|charm|phase|fade|condition|filter|blue/i;
const ENDED_STATE = /cancel|expire|delete|complete|filled|closed|remove/i;

const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || value === '' || value === 0 || value === false
  || (typeof value === 'object' && Object.values(value as object).every(isEmpty));

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** An id may come as a number; anything else isn't one. */
export function readId(value: unknown): string | undefined {
  if (typeof value === 'string' && value) return value;
  return isCount(value) ? String(value) : undefined;
}

function readBuyOrder(row: unknown): Omit<BuyOrder, 'seenAt'> | 'ended' | undefined {
  if (typeof row !== 'object' || row === null) return undefined;
  const raw = row as Record<string, unknown>;
  const id = readId(raw.id);
  const priceCents = raw.price ?? raw.max_price;
  // CSFloat leaves zero values out, and one that says nothing about its quantity counts as one: never too many.
  const quantity = raw.qty ?? raw.quantity ?? 1;
  const name = typeof raw.market_hash_name === 'string' && raw.market_hash_name ? raw.market_hash_name : undefined;
  if (typeof raw.state === 'string' && ENDED_STATE.test(raw.state) || quantity === 0) return 'ended';
  const conditions = Object.entries(raw).filter(([key, value]) => CONDITION_FIELD.test(key) && !isEmpty(value)).sort(([a], [b]) => (a < b ? -1 : 1));
  if (!id || !isCount(priceCents) || !isCount(quantity) || (!name && conditions.length === 0)) return undefined;
  return { id, name, priceCents, quantity, ...(conditions.length > 0 ? { conditions: JSON.stringify(conditions) } : {}), raw };
}

/**
 * All of CSFloat's rows, or undefined when even one can't be read. Skipping a row would make that order
 * look gone, and would hide it from the check for an order that's already back.
 */
export function readBuyOrders(rows: unknown[]): Omit<BuyOrder, 'seenAt'>[] | undefined {
  const orders = rows.map(readBuyOrder);
  if (orders.includes(undefined)) return undefined;
  return orders.filter((order): order is Omit<BuyOrder, 'seenAt'> => order !== 'ended');
}

/** Two orders that ask for the same thing at the same price. */
const sameOrder = (a: Omit<BuyOrder, 'seenAt'>, b: Omit<BuyOrder, 'seenAt'>) =>
  a.name === b.name && a.priceCents === b.priceCents && a.conditions === b.conditions;

const time = (iso: string) => Date.parse(iso);
const unitsLeft = (loss: Loss) => loss.units - Object.keys(loss.trades).length;
/** A unit that still needs putting back, as far as anyone knows. */
const isOutstanding = (drop: Drop, now: string) =>
  drop.status === 'open' || drop.status === 'unsure' || isStuck(drop, now);

/** The browser closed in the middle of a request, so its answer never came. */
export const isStuck = (drop: Drop, now: string) =>
  drop.status === 'placing' && (!drop.attemptAt || time(now) - time(drop.attemptAt) >= ATTEMPT_SETTLED_MS);

/**
 * Takes in a new reading of the open orders. `trades` are the account's latest trades; leave them out
 * when only the orders were read, and nothing new is claimed until they're there again.
 */
export function followOrders(state: OrderState, reading: OrderReading, trades?: CsfloatTrade[]): OrderState {
  const { ownerSteamId, startedAt, endedAt } = reading;
  const sameOwner = state.book.ownerSteamId === undefined || state.book.ownerSteamId === ownerSteamId;
  const before = structuredClone(sameOwner ? state : { book: EMPTY_BOOK, drops: [] });
  const orders = reading.orders.map((order): BuyOrder => ({ ...order, seenAt: startedAt }));
  const kept = (at: string) => time(endedAt) - time(at) < KEEP_MS;
  const losses = before.book.losses.filter((loss) => kept(loss.until));
  const drops = before.drops.filter((drop) => kept(drop.foundAt) || isOutstanding(drop, endedAt));

  losses.push(...findLosses(before.book.orders, orders, endedAt));
  if (trades) {
    const purchases = trades.filter((trade) => trade.buyer_id === ownerSteamId);
    explainLosses(losses, drops, purchases);
    drops.push(...settleLosses(losses, drops, purchases, endedAt));
  }
  returnUnits(before.book.orders, orders, losses, drops, endedAt);
  matchRestored(orders, drops, endedAt);
  if (trades) reopenLostAttempts(drops, trades.filter((trade) => trade.buyer_id === ownerSteamId), startedAt);

  return { book: { ownerSteamId, orders, losses }, drops };
}

/** The same order has more units than last time: CSFloat or the user gave some back. */
function returnUnits(previous: BuyOrder[], orders: BuyOrder[], losses: Loss[], drops: Drop[], now: string): void {
  for (const order of orders) {
    let gained = order.quantity - (previous.find(({ id }) => id === order.id)?.quantity ?? 0);
    if (gained <= 0) continue;
    for (const drop of drops) {
      if (gained === 0) break;
      if (drop.order.id !== order.id || !isOutstanding(drop, now)) continue;
      Object.assign(drop, { status: 'back', backAs: order.id, problem: undefined });
      gained--;
    }
    for (const loss of losses) {
      if (loss.order.id !== order.id) continue;
      const returned = Math.min(gained, Math.max(0, unitsLeft(loss)));
      loss.units -= returned;
      gained -= returned;
      const live = Object.values(loss.trades).filter((role) => role === 'live').length;
      const early = Math.min(gained, Math.max(0, live - loss.returned));
      loss.returned += early;
      gained -= early;
    }
  }
}

function findLosses(previous: BuyOrder[], orders: BuyOrder[], until: string): Loss[] {
  return previous.flatMap((order) => {
    const units = order.quantity - (orders.find(({ id }) => id === order.id)?.quantity ?? 0);
    if (units <= 0) return [];
    const knownIds = previous.filter((other) => sameOrder(other, order)).map(({ id }) => id);
    return [{ order, units, since: order.seenAt, until, knownIds, trades: {}, returned: 0 }];
  });
}

const isLostTrade = (trade: CsfloatTrade) => trade.state === 'cancelled' || trade.state === 'failed';

/** Gives each purchase to the loss it accounts for. */
function explainLosses(losses: Loss[], drops: Drop[], purchases: CsfloatTrade[]): void {
  const used = new Set([...losses.flatMap((loss) => Object.keys(loss.trades)), ...drops.map((drop) => drop.tradeId)]);
  const oldestFirst = [...purchases].sort((a, b) => a.created_at.localeCompare(b.created_at));
  // Purchases that went through come first: a unit that may really have been bought isn't called dropped.
  for (const lost of [false, true]) {
    for (const exact of [true, false]) {
      for (const trade of oldestFirst) {
        if (used.has(trade.id) || isLostTrade(trade) !== lost) continue;
        const candidates = losses.filter((loss) => unitsLeft(loss) > 0 && fits(loss, trade, exact));
        if (candidates.length === 0) continue;
        used.add(trade.id);
        if (candidates.every((loss) => sameOrder(loss.order, candidates[0]!.order))) candidates[0]!.trades[trade.id] = 'live';
        else for (const loss of candidates) loss.trades[trade.id] = 'unclear';
      }
    }
  }
}

function fits({ order, since, until }: Loss, trade: CsfloatTrade, exact: boolean): boolean {
  const at = Date.parse(trade.created_at);
  if (!(at >= time(since) - CLOCK_SLACK_MS && at <= time(until) + CLOCK_SLACK_MS)) return false;
  const { price, item } = trade.contract;
  // The name is the only link between a trade and an order, so without one the price has to be the very same.
  if (order.name !== undefined ? item.market_hash_name !== order.name : !exact) return false;
  return exact ? price === order.priceCents : price < order.priceCents;
}

/** Updates what became of each purchase, and returns the units that were newly dropped. */
function settleLosses(losses: Loss[], drops: Drop[], purchases: CsfloatTrade[], now: string): Drop[] {
  const known = new Set(drops.map((drop) => drop.tradeId));
  const byId = new Map(purchases.map((trade) => [trade.id, trade]));
  return losses.flatMap((loss) => Object.keys(loss.trades).flatMap((tradeId): Drop[] => {
    const trade = byId.get(tradeId);
    if (!trade || loss.trades[tradeId] === 'unclear') return [];
    loss.trades[tradeId] = isLostTrade(trade) ? 'dropped' : trade.state === 'verified' ? 'bought' : 'live';
    if (loss.trades[tradeId] !== 'dropped' || known.has(tradeId)) return [];
    const returned = loss.returned > 0;
    if (returned) loss.returned--;
    return [{
      tradeId,
      order: loss.order,
      itemName: trade.contract.item.market_hash_name,
      tradeCents: trade.contract.price,
      tradeState: trade.state as Drop['tradeState'],
      foundAt: now,
      knownIds: loss.knownIds,
      ...(returned ? { status: 'back', backAs: loss.order.id } : { status: 'open' }),
    }];
  }));
}

/** A new order just like the lost one means it's back already, whoever placed it. */
function matchRestored(orders: BuyOrder[], drops: Drop[], now: string): void {
  for (const drop of drops) {
    if (!isOutstanding(drop, now)) continue;
    const back = orders.find((order) => sameOrder(order, drop.order) && !drop.knownIds.includes(order.id)
      && drops.filter(({ backAs }) => backAs === order.id).length < order.quantity);
    if (back) Object.assign(drop, { status: 'back', backAs: back.id, problem: undefined });
  }
}

/**
 * A request without a clear answer is only offered again once a later reading shows no such order,
 * and no purchase that such an order could have made in the meantime.
 */
function reopenLostAttempts(drops: Drop[], purchases: CsfloatTrade[], startedAt: string): void {
  for (const drop of drops) {
    if (drop.status !== 'unsure' && !isStuck(drop, startedAt)) continue;
    if (drop.attemptAt === undefined || time(startedAt) - time(drop.attemptAt) < ATTEMPT_SETTLED_MS) continue;
    const maybeFilled = purchases.some((trade) => trade.contract.item.market_hash_name === drop.itemName
      && trade.contract.price <= drop.order.priceCents && Date.parse(trade.created_at) >= time(drop.attemptAt!) - CLOCK_SLACK_MS
      && !drops.some((other) => other.tradeId === trade.id && other.order.id === drop.order.id));
    if (!maybeFilled) Object.assign(drop, { status: 'open', problem: "Your last try didn't reach CSFloat, so nothing was placed." });
  }
}

/** Dropped units of one order, put back together. */
export interface DroppedOrder {
  order: BuyOrder;
  itemName: string;
  units: number;
  tradeIds: string[];
  status: 'open' | 'placing' | 'unsure';
  tradeState: Drop['tradeState'];
  foundAt: string;
  problem?: string;
}

/** What still needs the user, newest first. */
export function droppedOrders(drops: Drop[], now: string): DroppedOrder[] {
  const groups = new Map<string, DroppedOrder>();
  for (const drop of [...drops].sort((a, b) => b.foundAt.localeCompare(a.foundAt) || a.tradeId.localeCompare(b.tradeId))) {
    if (drop.status === 'back' || drop.status === 'dismissed') continue;
    const status = isStuck(drop, now) ? 'unsure' : drop.status;
    const key = JSON.stringify([drop.order.id, drop.order.priceCents, drop.order.conditions, status]);
    const group = groups.get(key);
    if (group) {
      group.units++;
      group.tradeIds.push(drop.tradeId);
      group.problem ??= drop.problem;
    } else {
      groups.set(key, {
        order: drop.order, itemName: drop.order.name ?? drop.itemName, units: 1, tradeIds: [drop.tradeId], status,
        tradeState: drop.tradeState, foundAt: drop.foundAt, problem: drop.problem,
      });
    }
  }
  return [...groups.values()];
}

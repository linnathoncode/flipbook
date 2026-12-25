import {
  isPatternPriced, ORDER_TTL_MS, pocketFor, readHistory, shortlist, SNIPE_TTL_MS, usualPrices,
  type Candidate, type History, type MarketCheck, type MarketListing,
} from '../domain/buyNext';
import { itemKind } from '../domain/itemKinds';
import { readDiscounts, readListings, readSales, readSalesDays, type Discount } from '../domain/marketResponses';
import { highestBuyOrder } from '../domain/prices';
import type { Flip } from '../domain/profit';
import type { Item, Trade } from '../domain/types';
import { PRICE_REQUEST_GAP_MS, withCsfloatSession, type CheapestListing, type CsfloatSession } from '../io/csfloatSync';
import { loadSettings } from '../io/journalStore';
import { dropChecks, loadChecks, saveCheck } from '../io/marketStore';
import { loadJournal, type Journal } from './actions';
import { pausePrices, pricesPaused, type PricingProgress } from './sync';

/** One press asks CSFloat four things about each of these, a second apart: about a minute. */
export const OWN_ITEMS_PER_CHECK = 8;
export const NEW_ITEMS_PER_CHECK = 4;
const REQUESTS_PER_ITEM = 4;

export interface MarketCheckOptions {
  target: number;
  maxCents: number;
}

export type MarketCheckOutcome =
  /** Every item was asked about. */
  | { status: 'done'; checked: number }
  /** CSFloat said slow down; what came before is kept. */
  | { status: 'paused'; checked: number };

/** The Flips sheet is what counts as your record, as in Analytics. Open copies count wherever they're filed. */
export function journalHistory({ shelved }: Pick<Journal, 'shelved'>, now: Date): { flips: Flip[]; openBuys: Trade[]; history: History } {
  const { flips } = shelved.book;
  const openBuys = [shelved.book, ...shelved.folders.values()].flatMap((section) => section.openBuys);
  return { flips, openBuys, history: readHistory(flips, openBuys, now) };
}

const ageOf = (check: MarketCheck, now: Date) => now.getTime() - Date.parse(check.checkedAt);

/** The next items of yours to ask about: ones never checked first, so pressing again goes further down the list. */
export function nextToCheck(candidates: Candidate[], checks: ReadonlyMap<string, MarketCheck>, now: Date): Candidate[] {
  const unchecked = candidates.filter(({ name }) => !checks.has(name));
  const old = candidates.filter(({ name }) => checks.has(name) && ageOf(checks.get(name)!, now) > SNIPE_TTL_MS);
  return [...unchecked, ...old].slice(0, OWN_ITEMS_PER_CHECK);
}

/**
 * Asks CSFloat about your best items, then about the biggest discounts in your price range.
 * Only ever runs when the user presses the button, and one request at a time.
 */
export async function checkMarket(
  { target, maxCents }: MarketCheckOptions,
  onProgress: (progress: PricingProgress) => void = () => undefined,
): Promise<MarketCheckOutcome> {
  const now = new Date();
  const settings = await loadSettings();
  if (pricesPaused(settings, now)) throw new Error('CSFloat paused price lookups. Try again in a little while.');

  const stored = new Map((await loadChecks()).map((check) => [check.name, check]));
  const expired = [...stored.values()].filter((check) => ageOf(check, now) > ORDER_TTL_MS).map((check) => check.name);
  await dropChecks(expired);
  expired.forEach((name) => stored.delete(name));

  const { flips, openBuys, history } = journalHistory(await loadJournal(), now);
  const own = nextToCheck(shortlist(history, flips, { maxCents }), stored, now);
  const { minCents } = usualPrices(flips, openBuys);

  let checked = 0;
  const outcome = await withCsfloatSession({ openTabIfNeeded: true }, async (session): Promise<MarketCheckOutcome> => {
    const ask = paced();
    let total = own.length * REQUESTS_PER_ITEM + 1 + NEW_ITEMS_PER_CHECK * REQUESTS_PER_ITEM;
    let done = 0;
    const step = () => onProgress({ done: Math.min(++done, total - 1), total });
    onProgress({ done, total });
    try {
      for (const { name, item } of own) {
        if (await checkItem(session, ask, name, item, [], step) === 'saved') checked++;
        done = Math.ceil(done / REQUESTS_PER_ITEM) * REQUESTS_PER_ITEM;
      }
      const answer = bodyOf(await ask(() => session.biggestDiscounts(Math.min(minCents, maxCents), maxCents)));
      step();
      const finds = answer === undefined ? [] : newFinds(readDiscounts(answer), history, {
        minDiscount: 1 - (1 - settings.feeRate) / (1 + target),
        skip: new Set([...own.map(({ name }) => name), ...[...stored.values()].filter((check) => ageOf(check, now) <= SNIPE_TTL_MS).map((check) => check.name)]),
      });
      total = done + finds.length * REQUESTS_PER_ITEM + 1;
      for (const { item, listings } of finds) {
        if (await checkItem(session, ask, item.marketHashName, item, listings, step) === 'saved') checked++;
      }
      return { status: 'done', checked };
    } catch (cause) {
      if (!(cause instanceof SlowDown)) throw cause;
      await pausePrices();
      return { status: 'paused', checked };
    } finally {
      onProgress({ done: total, total });
    }
  });
  return outcome!;
}

class SlowDown extends Error {}

/** Spaces requests out, like the price checks do. */
function paced() {
  let first = true;
  return async (request: () => Promise<CheapestListing>): Promise<CheapestListing> => {
    if (!first) await new Promise((resolve) => setTimeout(resolve, PRICE_REQUEST_GAP_MS));
    first = false;
    return request();
  };
}

function bodyOf(answer: CheapestListing): unknown {
  if ('rateLimited' in answer) throw new SlowDown();
  return 'body' in answer ? answer.body : undefined;
}

async function checkItem(
  session: CsfloatSession,
  ask: ReturnType<typeof paced>,
  name: string,
  item: Item,
  known: MarketListing[],
  step: () => void,
): Promise<'saved' | 'failed'> {
  const next = async (request: () => Promise<CheapestListing>) => {
    const body = bodyOf(await ask(request));
    step();
    return body;
  };
  const sales = await next(() => session.recentSales(name));
  const days = await next(() => session.dailySales(name));
  // Without sales there is nothing to judge a price by, so the rest isn't worth asking.
  if (sales === undefined) return 'failed';
  const cheapest = await next(() => session.cheapestListing(name));
  const listings = cheapest === undefined ? [] : readListings(cheapest);
  for (const listing of known) if (!listings.some(({ id }) => id === listing.id)) listings.push(listing);

  const bids = await readBids(item, listings, next, session);
  const now = new Date();
  await saveCheck({ name, item, checkedAt: now.toISOString(), listings, sales: readSales(sales), days: readSalesDays(days, now), bids });
  return 'saved';
}

/**
 * CSFloat shows buy orders for a copy, not for a name. Of the cheapest five, the one with the worst float
 * is the closest to what a plain buy order gets.
 */
async function readBids(
  item: Item,
  listings: MarketListing[],
  next: (request: () => Promise<CheapestListing>) => Promise<unknown>,
  session: CsfloatSession,
): Promise<MarketCheck['bids']> {
  const plainest = [...listings].sort((a, b) => a.priceCents - b.priceCents).slice(0, 5)
    .sort((a, b) => (b.floatValue ?? 0) - (a.floatValue ?? 0))[0];
  if (!plainest) return { known: false };
  const body = await next(() => session.matchingBuyOrders(item, plainest.id));
  try {
    return body === undefined ? { known: false } : { known: true, topCents: highestBuyOrder(body) };
  } catch {
    return { known: false };
  }
}

interface Find {
  item: Item;
  listings: MarketListing[];
}

/** The estimate only picks what to look at; sales decide. Kinds and prices you do well with come first. */
export function newFinds(discounts: Discount[], history: History, { minDiscount, skip }: { minDiscount: number; skip: ReadonlySet<string> }): Find[] {
  const byName = new Map<string, Find & { discount: number }>();
  for (const { item, listing, discount } of discounts) {
    const name = item.marketHashName;
    if (discount < minDiscount || skip.has(name) || isPatternPriced(name) || itemKind(item) === 'other') continue;
    const find = byName.get(name);
    if (!find) byName.set(name, { item, listings: [listing], discount });
    else {
      find.listings.push(listing);
      find.discount = Math.max(find.discount, discount);
    }
  }
  const expected = ({ item, listings }: Find) => pocketFor(history, item, listings[0].priceCents)?.expectedRoi ?? 0;
  return [...byName.values()]
    .filter((find) => expected(find) >= 0)
    .sort((a, b) => expected(b) + b.discount - (expected(a) + a.discount))
    .slice(0, NEW_ITEMS_PER_CHECK);
}

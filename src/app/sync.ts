import { normalizeCsfloatTrades, type CsfloatTrade } from '../domain/csfloatTrades';
import { estimatePeersFromPoints, needsFloatCurveFetch, peerBracketFor, pointInBracket } from '../domain/floatCurve';
import { HOLDS_ID } from '../domain/folders';
import { listingsInResponse, normalizeCsfloatListings } from '../domain/listings';
import { duePriceNames, extractFloatPoints, highestBuyOrder, itemPriceKey, FORCED_MIN_AGE_MS, PRICE_KEEP_MS, priceAgeLimit, quoteFromResponse, RATE_LIMIT_PAUSE_MS, type PriceQuote } from '../domain/prices';
import type { Item } from '../domain/types';
import { loadJournal } from './actions';
import { trackOrders } from './buyOrders';
import { PRICE_REQUEST_GAP_MS, withCsfloatSession, type CsfloatSession } from '../io/csfloatSync';
import { listInResponse } from '../domain/csfloatResponse';
import { loadPrices, loadSettings, loadTrades, replaceListings, savePrices, saveTrades, updateSettings } from '../io/journalStore';

export interface ImportSummary {
  added: number;
  total: number;
}

export type SyncOutcome = ({ status: 'synced' } & ImportSummary) | { status: 'skipped' };

/** Older than this, Flipbook syncs on its own the next time it gets the chance. */
export const STALE_AFTER_MS = 10 * 60 * 1000;

export interface SyncOptions {
  openTabIfNeeded: boolean;
  /** Re-price held items even if their quotes are younger than usual. */
  forcePrices?: boolean;
  /** Skip trade and stall syncing; only refresh held-item prices. */
  pricesOnly?: boolean;
}

/** How far a price refresh has got. It's over once `done` reaches `total`. */
export interface PricingProgress {
  done: number;
  total: number;
}

export async function syncFromCsfloat(
  { openTabIfNeeded, forcePrices = false, pricesOnly = false }: SyncOptions,
  onPricing: (progress: PricingProgress) => void = () => undefined,
): Promise<SyncOutcome> {
  if (pricesOnly) {
    const refreshed = await withCsfloatSession({ openTabIfNeeded }, async (session) => {
      await refreshHeldPrices(session, forcePrices, onPricing);
      return true;
    });
    if (!refreshed) return { status: 'skipped' };
    return { status: 'synced', added: 0, total: (await loadTrades()).length };
  }
  try {
    const summary = await withCsfloatSession({ openTabIfNeeded }, async (session) => {
      const ownerSteamId = await session.steamId();
      const [settings, existing] = await Promise.all([loadSettings(), loadTrades()]);
      const canStopEarly = settings.ownerSteamIdVerified
        && settings.ownerSteamId === ownerSteamId
        && existing.length > 0
        && settings.collectionsBackfilled === true;
      const tradeOptions = canStopEarly
        ? {
            knownVerifiedIds: existing.filter((t) => t.source === 'csfloat' && t.state === 'verified').map((t) => t.id),
            pendingIds: existing.filter((t) => t.source === 'csfloat' && t.state === 'pending').map((t) => t.id),
          }
        : undefined;
      const trades = await session.trades(tradeOptions);
      const stored = await storeCsfloatTrades(trades, ownerSteamId, settings, existing, !canStopEarly);
      await syncListings(session, ownerSteamId);
      await trackOrders(session, ownerSteamId, trades);
      // Prices are a nice-to-have; each one shows its age, so a missed refresh is visible.
      await refreshHeldPrices(session, forcePrices, onPricing).catch(() => undefined);
      return stored;
    });
    if (!summary) return { status: 'skipped' };
    await updateSettings({ lastSyncAt: new Date().toISOString(), lastSyncError: undefined });
    return { status: 'synced', ...summary };
  } catch (cause) {
    await updateSettings({ lastSyncError: errorText(cause) });
    throw cause;
  }
}

export async function isSyncStale(now = Date.now()): Promise<boolean> {
  const { lastSyncAt } = await loadSettings();
  return !lastSyncAt || now - Date.parse(lastSyncAt) > STALE_AFTER_MS;
}

async function storeCsfloatTrades(
  raw: CsfloatTrade[],
  ownerSteamId: string,
  settings: Awaited<ReturnType<typeof loadSettings>>,
  existing: Awaited<ReturnType<typeof loadTrades>>,
  fullPass: boolean,
): Promise<ImportSummary> {
  const trades = normalizeCsfloatTrades(raw, ownerSteamId);
  const removedIds = raw
    .filter((trade) => trade.state === 'cancelled' || trade.state === 'failed')
    .filter((trade) => trade.buyer_id === ownerSteamId || trade.seller_id === ownerSteamId)
    .map((trade) => trade.id);
  if (settings.ownerSteamId && settings.ownerSteamId !== ownerSteamId) {
    const refreshedIds = new Set([...trades.map((trade) => trade.id), ...removedIds]);
    // A legacy owner was guessed from trades. Correct it only if every old CSFloat row can be reconciled.
    if (settings.ownerSteamIdVerified || existing.some((trade) => trade.source === 'csfloat' && !refreshedIds.has(trade.id))) {
      throw new Error('This journal belongs to a different Steam account. Sign back in to that account on CSFloat and sync again.');
    }
  }
  await saveTrades(trades, removedIds);
  if (!settings.ownerSteamIdVerified || (fullPass && !settings.collectionsBackfilled)) {
    await updateSettings({ ownerSteamId, ownerSteamIdVerified: true, collectionsBackfilled: true });
  }
  const existingIds = new Set(existing.map((trade) => trade.id));
  const added = trades.filter((trade) => !existingIds.has(trade.id)).length;
  const total = (await loadTrades()).length;
  return { added, total };
}

/**
 * Listings are extra: if CSFloat won't give them, the trades still count as synced,
 * the last good snapshot stays, and Settings says what went wrong.
 */
async function syncListings(session: CsfloatSession, ownerSteamId: string): Promise<void> {
  let listingsError: string | undefined;
  try {
    await replaceListings(normalizeCsfloatListings(listingsInResponse(await session.listings(ownerSteamId))));
  } catch (cause) {
    listingsError = errorText(cause);
  }
  await updateSettings({ listingsError });
}

export async function priceItemFromCsfloat(item: Item | string): Promise<PriceQuote> {
  const name = typeof item === 'string' ? item : item.marketHashName;
  const now = new Date();
  const quotes = await loadPrices();
  const bid = typeof item === 'string' ? undefined : quotes.get(name)?.instantSell?.[itemPriceKey(item)];
  if (duePriceNames([name], quotes, now, true).length === 0 && (typeof item === 'string' || bid?.status === 'matched' && now.getTime() - Date.parse(bid.fetchedAt) < FORCED_MIN_AGE_MS)) return quotes.get(name)!;
  if (pricesPaused(await loadSettings(), now)) {
    throw new Error('CSFloat paused price lookups. Try again in a little while.');
  }

  const keepAfter = new Date(now.getTime() - PRICE_KEEP_MS).toISOString();
  const journal = typeof item === 'string' ? undefined : await loadJournal();
  const listed = journal && [...journal.listed.values()].find((listing) => itemPriceKey(listing.item) === itemPriceKey(item as Item));
  const limit = typeof item !== 'string' && item.floatValue === undefined ? 1 : 50;
  const result = await withCsfloatSession({ openTabIfNeeded: true }, (session) => lookupPrice(session, name, keepAfter,
    typeof item === 'string' ? [] : [{ item, listingId: listed?.id }], limit));
  if (result === 'rateLimited') throw new Error('CSFloat paused price lookups for 30 minutes.');
  if (!result || result === 'failed') throw new Error('Could not get a price from CSFloat. Try again.');
  return result;
}

/** CSFloat said slow down: no price requests until RATE_LIMIT_PAUSE_MS from now. */
export async function pausePrices(): Promise<'rateLimited'> {
  await updateSettings({ pricesPausedUntil: new Date(Date.now() + RATE_LIMIT_PAUSE_MS).toISOString() });
  return 'rateLimited';
}

export function pricesPaused({ pricesPausedUntil }: { pricesPausedUntil?: string }, now: Date): boolean {
  return pricesPausedUntil !== undefined && Date.parse(pricesPausedUntil) > now.getTime();
}

async function lookupPrice(
  session: CsfloatSession,
  name: string,
  keepAfter: string,
  items: { item: Item; listingId?: string }[] = [],
  limit = 50,
): Promise<PriceQuote | 'rateLimited' | 'failed'> {
  const answer = await session.cheapestListing(name, limit);
  if ('rateLimited' in answer) {
    return pausePrices();
  }
  if ('failed' in answer) return 'failed';
  const quote = quoteFromResponse(name, answer.body, new Date().toISOString());
  const previous = (await loadPrices()).get(name);
  quote.instantSell = { ...previous?.instantSell };
  if (previous?.floatPeers) quote.floatPeers = { ...previous.floatPeers };
  await savePrices([quote], keepAfter);
  for (const { item, listingId } of items) {
    await new Promise((resolve) => setTimeout(resolve, PRICE_REQUEST_GAP_MS));
    const listings = listInResponse(answer.body) as { id?: string }[] | undefined;
    const commodityListing = ['sticker', 'patch', 'container'].includes(item.type) && !item.stickers?.length && !item.charms?.length ? listings?.[0]?.id : undefined;
    const orders = await session.matchingBuyOrders(item, listingId ?? commodityListing);
    if ('rateLimited' in orders) {
      return pausePrices();
    }
    let priceCents: number | undefined;
    let status: 'matched' | 'unavailable' = 'unavailable';
    if ('body' in orders) {
      try {
        priceCents = highestBuyOrder(orders.body);
        status = 'matched';
      } catch { /* An unknown response cannot establish an executable price. */ }
    }
    quote.instantSell[itemPriceKey(item)] = { priceCents, status, fetchedAt: new Date().toISOString() };
    await savePrices([quote], keepAfter);
  }
  return quote;
}

/**
 * Prices what's in Holds, asking CSFloat only about items whose quote has run out.
 * If CSFloat says slow down, whatever came back is kept and prices pause for a while.
 */
async function refreshHeldPrices(session: CsfloatSession, force: boolean, onPricing: (progress: PricingProgress) => void): Promise<void> {
  const now = new Date();
  if (pricesPaused(await loadSettings(), now)) return;

  const journal = await loadJournal();
  const held = journal.shelved.folders.get(HOLDS_ID)?.openBuys ?? [];
  const namesWithFloat = new Set(held.filter((buy) => buy.item.floatValue !== undefined).map((buy) => buy.item.marketHashName));
  const cached = await loadPrices();
  const due = duePriceNames(held.map((buy) => buy.item.marketHashName), cached, now, force);
  if (due.length === 0) return;

  // Each price is saved as it lands, so the sheet fills in row by row instead of all at the end.
  const keepAfter = new Date(now.getTime() - PRICE_KEEP_MS).toISOString();
  const total = due.length;
  onPricing({ done: 0, total });
  try {
    for (const [index, name] of due.entries()) {
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, PRICE_REQUEST_GAP_MS));
      if (await lookupPrice(session, name, keepAfter, [], namesWithFloat.has(name) ? 50 : 1) === 'rateLimited') return;
      onPricing({ done: index + 1, total });
    }
  } finally {
    onPricing({ done: total, total });
  }
}

export type FloatCurveOutcome =
  | { status: 'ok'; quote: PriceQuote }
  | { status: 'no-tab' }
  | { status: 'paused' }
  | { status: 'failed' };

/**
 * Loads the float-price curve (and float-scoped peers for extreme tails) when opening item details.
 * Returns immediately from IndexedDB when fresh; otherwise queries CSFloat quietly if a tab is open.
 */
export async function fetchFloatCurveFromCsfloat(
  item: Item,
  { openTabIfNeeded = false, force = false }: { openTabIfNeeded?: boolean; force?: boolean } = {},
): Promise<FloatCurveOutcome> {
  if (item.floatValue === undefined) return { status: 'failed' };
  const name = item.marketHashName;
  const now = new Date();
  const quotes = await loadPrices();
  const existing = quotes.get(name);

  if (!force && existing && !needsFloatCurveFetch(item, existing, now)) {
    return { status: 'ok', quote: existing };
  }
  if (pricesPaused(await loadSettings(), now)) return { status: 'paused' };

  const keepAfter = new Date(now.getTime() - PRICE_KEEP_MS).toISOString();
  const result = await withCsfloatSession({ openTabIfNeeded }, async (session): Promise<FloatCurveOutcome> => {
    let quote = existing;
    let fetchedBase = false;
    const baseStale = !quote?.samples || now.getTime() - Date.parse(quote.fetchedAt) >= priceAgeLimit(quote, force);

    if (baseStale) {
      const answer = await session.cheapestListing(name);
      if ('rateLimited' in answer) {
        await pausePrices();
        return { status: 'paused' };
      }
      if ('failed' in answer) return { status: 'failed' };
      const fresh = quoteFromResponse(name, answer.body, new Date().toISOString());
      fresh.instantSell = { ...quote?.instantSell };
      if (quote?.floatPeers) fresh.floatPeers = { ...quote.floatPeers };
      await savePrices([fresh], keepAfter);
      quote = fresh;
      fetchedBase = true;
    }

    if (!quote) return { status: 'failed' };

    const bracket = peerBracketFor(item);
    const key = itemPriceKey(item);
    const storedPeer = quote.floatPeers?.[key];
    const peerFresh = storedPeer && now.getTime() - Date.parse(storedPeer.fetchedAt) < priceAgeLimit(quote, force);
    const inBracket = (quote.samples ?? []).filter(([fl]) => bracket && pointInBracket(fl, bracket)).length;

    if (bracket && session.floatListings && (force || (!peerFresh && inBracket < 3))) {
      if (fetchedBase) await new Promise((resolve) => setTimeout(resolve, PRICE_REQUEST_GAP_MS));
      const peerAnswer = await session.floatListings(name, { min: bracket.min, max: bracket.max });
      if ('rateLimited' in peerAnswer) {
        await pausePrices();
        return { status: 'ok', quote };
      }
      if ('body' in peerAnswer) {
        const points = extractFloatPoints(peerAnswer.body);
        const estimate = estimatePeersFromPoints(points, bracket, quote.priceCents);
        quote = {
          ...quote,
          floatPeers: {
            ...quote.floatPeers,
            [key]: {
              priceCents: estimate.priceCents,
              peerCount: estimate.peerCount,
              bracket,
              fetchedAt: new Date().toISOString(),
              points,
            },
          },
        };
        await savePrices([quote], keepAfter);
      }
    }

    return { status: 'ok', quote };
  });

  return result ?? { status: 'no-tab' };
}

export function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

import { errorText, type FloatCurveOutcome, type PricingProgress, type SyncOptions, type SyncOutcome } from './sync';
import type { MarketCheckOptions, MarketCheckOutcome } from './buyNext';
import type { PutBackOutcome } from './buyOrders';
import type { PriceQuote } from '../domain/prices';
import type { Item } from '../domain/types';
import type { AppUpdate } from '../domain/appUpdate';

/** Messages between the dashboard and the background worker, which owns syncing. */
const SYNC_REQUEST = 'flipbook/sync';
const JOURNAL_UPDATED = 'flipbook/journal-updated';
const PRICING = 'flipbook/pricing';
const ITEM_PRICE_REQUEST = 'flipbook/item-price';
const FLOAT_CURVE_REQUEST = 'flipbook/float-curve';
const MARKET_CHECK_REQUEST = 'flipbook/market-check';
const MARKET_CHECKING = 'flipbook/market-checking';
const PUT_BACK_REQUEST = 'flipbook/put-back-order';

interface SyncRequest extends SyncOptions {
  type: typeof SYNC_REQUEST;
}

type SyncReply = { ok: true; outcome: SyncOutcome } | { ok: false; error: string };
type Message = { type?: string };
type PriceReply = { ok: true; quote: PriceQuote } | { ok: false; error: string };
type FloatCurveReply = { ok: true; outcome: FloatCurveOutcome } | { ok: false; error: string };

export async function requestSync(options: SyncOptions): Promise<SyncOutcome> {
  const request: SyncRequest = { type: SYNC_REQUEST, ...options };
  const reply = (await chrome.runtime.sendMessage(request)) as SyncReply;
  if (!reply.ok) throw new Error(reply.error);
  return reply.outcome;
}

export function handleSyncRequests(sync: (options: SyncOptions) => Promise<SyncOutcome>): void {
  chrome.runtime.onMessage.addListener((message: Message, _sender, reply: (response: SyncReply) => void) => {
    if (message.type !== SYNC_REQUEST) return false;
    const { openTabIfNeeded, forcePrices, pricesOnly } = message as SyncRequest;
    sync({ openTabIfNeeded, forcePrices, pricesOnly })
      .then((outcome) => reply({ ok: true, outcome }))
      .catch((cause: unknown) => reply({ ok: false, error: errorText(cause) }));
    return true; // Keeps the channel open for the async reply.
  });
}

/** Only the phone app backs up by itself, and its stand-in for this file has the retry. In a browser each file can open a Save As window. */
export const retryAutoBackup: (() => Promise<void>) | undefined = undefined;

/** Chrome updates the extension. Only the phone app updates itself, and its stand-in for this file has it. */
export const appUpdate: AppUpdate | undefined = undefined;

export async function requestItemPrice(item: Item): Promise<PriceQuote> {
  const reply = (await chrome.runtime.sendMessage({ type: ITEM_PRICE_REQUEST, item })) as PriceReply;
  if (!reply.ok) throw new Error(reply.error);
  return reply.quote;
}

export function handleItemPriceRequests(price: (item: Item) => Promise<PriceQuote>): void {
  chrome.runtime.onMessage.addListener((message: Message & { item?: Item }, _sender, reply: (response: PriceReply) => void) => {
    if (message.type !== ITEM_PRICE_REQUEST || typeof message.item?.marketHashName !== 'string' || !message.item.marketHashName.trim()) return false;
    price(message.item)
      .then((quote) => reply({ ok: true, quote }))
      .catch((cause: unknown) => reply({ ok: false, error: errorText(cause) }));
    return true;
  });
}

export async function requestFloatCurve(
  item: Item,
  options: { openTabIfNeeded?: boolean; force?: boolean } = {},
): Promise<FloatCurveOutcome> {
  const reply = (await chrome.runtime.sendMessage({ type: FLOAT_CURVE_REQUEST, item, ...options })) as FloatCurveReply;
  if (!reply.ok) throw new Error(reply.error);
  return reply.outcome;
}

export function handleFloatCurveRequests(
  fetchCurve: (item: Item, options: { openTabIfNeeded?: boolean; force?: boolean }) => Promise<FloatCurveOutcome>,
): void {
  chrome.runtime.onMessage.addListener(
    (message: Message & { item?: Item; openTabIfNeeded?: boolean; force?: boolean }, _sender, reply: (response: FloatCurveReply) => void) => {
      if (message.type !== FLOAT_CURVE_REQUEST || typeof message.item?.marketHashName !== 'string' || !message.item.marketHashName.trim()) return false;
      fetchCurve(message.item, { openTabIfNeeded: message.openTabIfNeeded, force: message.force })
        .then((outcome) => reply({ ok: true, outcome }))
        .catch((cause: unknown) => reply({ ok: false, error: errorText(cause) }));
      return true;
    },
  );
}

type MarketCheckReply = { ok: true; outcome: MarketCheckOutcome } | { ok: false; error: string };

export async function requestMarketCheck(options: MarketCheckOptions): Promise<MarketCheckOutcome> {
  const reply = (await chrome.runtime.sendMessage({ type: MARKET_CHECK_REQUEST, ...options })) as MarketCheckReply;
  if (!reply.ok) throw new Error(reply.error);
  return reply.outcome;
}

export function handleMarketCheckRequests(check: (options: MarketCheckOptions) => Promise<MarketCheckOutcome>): void {
  chrome.runtime.onMessage.addListener((message: Message & Partial<MarketCheckOptions>, _sender, reply: (response: MarketCheckReply) => void) => {
    if (message.type !== MARKET_CHECK_REQUEST || !Number.isFinite(message.target) || !Number.isFinite(message.maxCents)) return false;
    check({ target: message.target!, maxCents: message.maxCents! })
      .then((outcome) => reply({ ok: true, outcome }))
      .catch((cause: unknown) => reply({ ok: false, error: errorText(cause) }));
    return true;
  });
}

type PutBackReply = { ok: true; outcome: PutBackOutcome } | { ok: false; error: string };

export async function requestPutBack(tradeIds: string[]): Promise<PutBackOutcome> {
  const reply = (await chrome.runtime.sendMessage({ type: PUT_BACK_REQUEST, tradeIds })) as PutBackReply;
  if (!reply.ok) throw new Error(reply.error);
  return reply.outcome;
}

export function handlePutBackRequests(putBack: (tradeIds: string[]) => Promise<PutBackOutcome>): void {
  chrome.runtime.onMessage.addListener((message: Message & { tradeIds?: unknown }, _sender, reply: (response: PutBackReply) => void) => {
    if (message.type !== PUT_BACK_REQUEST || !Array.isArray(message.tradeIds) || !message.tradeIds.every((id) => typeof id === 'string')) return false;
    putBack(message.tradeIds)
      .then((outcome) => reply({ ok: true, outcome }))
      .catch((cause: unknown) => reply({ ok: false, error: errorText(cause) }));
    return true;
  });
}

export function announceMarketChecking(progress: PricingProgress): void {
  chrome.runtime.sendMessage({ type: MARKET_CHECKING, ...progress }).catch(() => undefined);
}

export function onMarketChecking(listener: (progress: PricingProgress) => void): () => void {
  return listenForProgress(MARKET_CHECKING, listener);
}

export function announceJournalUpdated(): void {
  // With the dashboard closed nobody is listening; that's expected.
  chrome.runtime.sendMessage({ type: JOURNAL_UPDATED }).catch(() => undefined);
}

export function onJournalUpdated(listener: () => void): () => void {
  const handler = (message: Message) => {
    if (message.type === JOURNAL_UPDATED) listener();
  };
  chrome.runtime.onMessage.addListener(handler);
  return () => chrome.runtime.onMessage.removeListener(handler);
}

/** Sent after each price lands, so an open dashboard can fill in the row and turn a page. */
export function announcePricing(progress: PricingProgress): void {
  chrome.runtime.sendMessage({ type: PRICING, ...progress }).catch(() => undefined);
}

export function onPricing(listener: (progress: PricingProgress) => void): () => void {
  return listenForProgress(PRICING, listener);
}

function listenForProgress(type: string, listener: (progress: PricingProgress) => void): () => void {
  const handler = (message: Message & Partial<PricingProgress>) => {
    if (message.type === type && message.done !== undefined && message.total !== undefined) {
      listener({ done: message.done, total: message.total });
    }
  };
  chrome.runtime.onMessage.addListener(handler);
  return () => chrome.runtime.onMessage.removeListener(handler);
}

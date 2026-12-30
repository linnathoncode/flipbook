/**
 * Stands in for app/messages in the mobile build. There is no background worker here,
 * so the dashboard runs the same sync itself, one piece of market work at a time.
 */
import { autoBackup } from '../app/autoBackup';
import { putBackOrder, type PutBackOutcome } from '../app/buyOrders';
import { checkMarket, type MarketCheckOptions, type MarketCheckOutcome } from '../app/buyNext';
import {
  fetchFloatCurveFromCsfloat,
  priceItemFromCsfloat,
  syncFromCsfloat,
  type FloatCurveOutcome,
  type PricingProgress,
  type SyncOptions,
  type SyncOutcome,
} from '../app/sync';
import { updateSettings } from '../io/journalStore';
import type { PriceQuote } from '../domain/prices';
import type { Item } from '../domain/types';
import { isSignedIn, phoneFolder, showLogin } from './csfloatTab';
import { clearSample, usingSample } from './sample';

export { appUpdate } from './update';

const SIGNED_OUT = 'Not signed in to CSFloat.';

const journalListeners = new Set<() => void>();
const pricingListeners = new Set<(progress: PricingProgress) => void>();
const checkingListeners = new Set<(progress: PricingProgress) => void>();

let marketWork: Promise<unknown> = Promise.resolve();
let runningSync: Promise<SyncOutcome> | undefined;

function queueMarketWork<T>(run: () => Promise<T>): Promise<T> {
  const task = marketWork.then(run);
  marketWork = task.catch(() => undefined);
  return task;
}

async function signInIfNeeded(): Promise<void> {
  if (await isSignedIn()) return;
  await showLogin();
  if (!(await isSignedIn())) {
    await updateSettings({ lastSyncError: SIGNED_OUT });
    throw new Error(SIGNED_OUT);
  }
}

async function sync(options: SyncOptions): Promise<SyncOutcome> {
  await signInIfNeeded();
  await clearSample();
  const outcome = await syncFromCsfloat(options, (progress) => pricingListeners.forEach((listener) => listener(progress)));
  if (outcome.status === 'synced') {
    journalListeners.forEach((listener) => listener());
    void backUp();
  }
  return outcome;
}

/** Does nothing until a day has passed and something changed. */
export async function backUp(retry = false): Promise<void> {
  if (await autoBackup(phoneFolder, { retry })) journalListeners.forEach((listener) => listener());
}

export const retryAutoBackup = (): Promise<void> => backUp(true);

export function requestSync(options: SyncOptions): Promise<SyncOutcome> {
  runningSync ??= queueMarketWork(() => sync(options)).finally(() => {
    runningSync = undefined;
  });
  return runningSync;
}

export function requestItemPrice(item: Item): Promise<PriceQuote> {
  return queueMarketWork(() => priceItemFromCsfloat(item));
}

export function requestFloatCurve(
  item: Item,
  options: { openTabIfNeeded?: boolean; force?: boolean } = {},
): Promise<FloatCurveOutcome> {
  return queueMarketWork(() => fetchFloatCurveFromCsfloat(item, options));
}

/** Sample rows aren't trades, so looking around with them never asks CSFloat about anything. */
export function requestMarketCheck(options: MarketCheckOptions): Promise<MarketCheckOutcome> {
  return queueMarketWork(async () => {
    if (usingSample()) throw new Error('These are samples. Sync your own trades first, then check prices.');
    await signInIfNeeded();
    return checkMarket(options, (progress) => checkingListeners.forEach((listener) => listener(progress)));
  });
}

export function requestPutBack(tradeIds: string[]): Promise<PutBackOutcome> {
  return queueMarketWork(async () => {
    await signInIfNeeded();
    return putBackOrder(tradeIds);
  });
}

export function onMarketChecking(listener: (progress: PricingProgress) => void): () => void {
  checkingListeners.add(listener);
  return () => checkingListeners.delete(listener);
}

export function onJournalUpdated(listener: () => void): () => void {
  journalListeners.add(listener);
  return () => journalListeners.delete(listener);
}

export function onPricing(listener: (progress: PricingProgress) => void): () => void {
  pricingListeners.add(listener);
  return () => pricingListeners.delete(listener);
}

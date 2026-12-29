import type { CsfloatTrade, CsfloatTradesPage } from '../domain/csfloatTrades';
import type { Item } from '../domain/types';

export const CSFLOAT_ORIGIN = 'https://csfloat.com';
const PAGE_SIZE = 100;
const LISTINGS_PAGE_SIZE = 40;
const ORDERS_PAGE_SIZE = 40;
/** CSFloat allows 1,000 open purchases. */
const MAX_ORDER_PAGES = 30;
/** After this long without an answer nobody knows whether the order was placed. */
const PLACE_ORDER_TIMEOUT_MS = 30_000;
/** Spacing between price requests, so a full Holds page looks like someone browsing the market. */
export const PRICE_REQUEST_GAP_MS = 1000;
/** Hard stop so a misbehaving API can't loop forever. */
const MAX_PAGES = 100;
/** Reuse a recent `/me/inventory` snapshot across consecutive single-row price clicks. */
const INVENTORY_CACHE_MS = 2 * 60 * 1000;

let inventoryCache: { body: unknown; fetchedAt: number } | undefined;

export function clearInventoryCache(): void {
  inventoryCache = undefined;
}

export interface TradeFetchOptions {
  /** CSFloat trade IDs already stored as verified; pagination stops once it overlaps them. */
  knownVerifiedIds?: string[];
  /** CSFloat trade IDs stored as pending; pagination keeps going until all of them are seen. */
  pendingIds?: string[];
}

/** Requests made through the user's logged-in CSFloat tab. All of them only read, except placeBuyOrder. */
export interface CsfloatSession {
  steamId(): Promise<string>;
  /** The trade history, stopping early once it overlaps already-verified trades. */
  trades(options?: TradeFetchOptions): Promise<CsfloatTrade[]>;
  /** What the account has listed right now, as CSFloat sent it. */
  listings(steamId: string): Promise<unknown[]>;
  /** Cheapest buy-now listings (up to `limit`, default 50 for skin float curves; 1 for float-less items). */
  cheapestListing(name: string, limit?: number): Promise<CheapestListing>;
  /** Buy-now listings scoped to a float range, for estimating peer prices on extreme floats. */
  floatListings?(name: string, range: { min?: number; max?: number }): Promise<CheapestListing>;
  matchingBuyOrders(item: Item, listingId?: string): Promise<CheapestListing>;
  /** Buy-now listings with the biggest discount on CSFloat's own estimate, in a price range. */
  biggestDiscounts(minCents: number, maxCents: number): Promise<CheapestListing>;
  /** The latest sales of an item (CSFloat gives 40), each with its float. */
  recentSales(name: string): Promise<CheapestListing>;
  /** Sales count and average price per day. */
  dailySales(name: string): Promise<CheapestListing>;
  /** Who is signed in, and what they can spend if CSFloat says so. */
  account(): Promise<CsfloatAccount>;
  /** Every buy order the account has open, as CSFloat sent them. */
  myBuyOrders(): Promise<MyBuyOrders>;
  /** Spends real money. Only app/buyOrders may call this, on the user's own press. */
  placeBuyOrder(order: NewBuyOrder): Promise<PlacedOrder>;
}

export interface CsfloatAccount {
  steamId: string;
  balanceCents?: number;
}

export interface NewBuyOrder {
  name: string;
  priceCents: number;
  quantity: number;
}

/** All rows or none: a part of the list would make the other orders look gone. */
export type MyBuyOrders = { rows: unknown[] } | { rateLimited: true } | { failed: string };

/** `refused` means CSFloat surely has no new order. `unknown` means it might. */
export type PlacedOrder = { body: unknown } | { rateLimited: true } | { refused: string } | { unknown: true };

/** CSFloat's raw answer, or that it asked us to slow down, or that this one request failed. */
export type CheapestListing = { body: unknown } | { rateLimited: true } | { failed: true };

/**
 * Runs `use` with requests that execute inside a csfloat.com tab, so the browser attaches the
 * session cookie itself. No API key is ever read or stored by the extension.
 *
 * Returns undefined when no CSFloat tab is open and opening one isn't allowed,
 * so background syncs never pop up tabs on their own.
 */
export async function withCsfloatSession<T>(
  { openTabIfNeeded }: { openTabIfNeeded: boolean },
  use: (session: CsfloatSession) => Promise<T>,
): Promise<T | undefined> {
  const existingTabId = await findCsfloatTab();
  if (existingTabId === undefined && !openTabIfNeeded) return undefined;
  const { tabId, openedByUs } =
    existingTabId === undefined ? await openCsfloatTab() : { tabId: existingTabId, openedByUs: false };

  const run = async <R>(func: (...args: never[]) => Promise<PageResult<R>>, args: unknown[]): Promise<R> => {
    const serializedArgs = JSON.parse(JSON.stringify(args)) as [];
    const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func: func as () => Promise<PageResult<R>>, args: serializedArgs });
    const result = injection?.result as PageResult<R> | undefined;
    if (!result) throw new Error('CSFloat tab did not return a result.');
    if ('error' in result) throw new Error(result.error);
    return result.value;
  };

  try {
    let inventory: Promise<CheapestListing> | undefined;
    return await use({
      steamId: () => run(fetchSteamIdInPage, []),
      trades: (options) =>
        run(fetchTradePagesInPage, [PAGE_SIZE, MAX_PAGES, options?.knownVerifiedIds ?? [], options?.pendingIds ?? []]),
      listings: (steamId) => run(fetchListingPagesInPage, [steamId, LISTINGS_PAGE_SIZE, MAX_PAGES]),
      cheapestListing: (name, limit = 50) => run(fetchCheapestListingInPage, [name, limit]),
      floatListings: (name, range) => run(fetchFloatListingsInPage, [name, range.min, range.max]),
      matchingBuyOrders: async (item, listingId) => {
        if (listingId) return run(fetchMatchingBuyOrdersInPage, [item, listingId, undefined]);
        if (item.inspectLink && item.inspectSignature) return run(fetchMatchingBuyOrdersInPage, [item, undefined, undefined]);
        if (inventoryCache && Date.now() - inventoryCache.fetchedAt < INVENTORY_CACHE_MS && findInInventory(inventoryCache.body, item)) {
          return run(fetchMatchingBuyOrdersInPage, [item, undefined, inventoryCache.body]);
        }
        inventory ??= run(fetchInventoryInPage, []);
        const answer = await inventory;
        if (!('body' in answer)) return answer;
        inventoryCache = { body: answer.body, fetchedAt: Date.now() };
        await new Promise((resolve) => setTimeout(resolve, PRICE_REQUEST_GAP_MS));
        return run(fetchMatchingBuyOrdersInPage, [item, undefined, answer.body]);
      },
      biggestDiscounts: (minCents, maxCents) => run(fetchBiggestDiscountsInPage, [minCents, maxCents]),
      recentSales: (name) => run(fetchSalesHistoryInPage, [name, 'sales']),
      dailySales: (name) => run(fetchSalesHistoryInPage, [name, 'graph']),
      account: () => run(fetchAccountInPage, []),
      myBuyOrders: () => run(fetchMyBuyOrdersInPage, [ORDERS_PAGE_SIZE, MAX_ORDER_PAGES]),
      placeBuyOrder: ({ name, priceCents, quantity }) => run(placeBuyOrderInPage, [name, priceCents, quantity, PLACE_ORDER_TIMEOUT_MS]),
    });
  } finally {
    // The user may have closed it already; that must not turn a finished sync into an error.
    if (openedByUs) await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}

function findInInventory(inventory: unknown, item: Item): boolean {
  if (!Array.isArray(inventory)) return false;
  return inventory.some((candidate) => {
    if (!candidate || typeof candidate !== 'object') return false;
    const entry = candidate as {
      market_hash_name?: string;
      asset_id?: string;
      float_value?: number;
      paint_seed?: number;
      paint_index?: number;
    };
    if (entry.market_hash_name !== item.marketHashName) return false;
    if (item.assetId && entry.asset_id === item.assetId) return true;
    return item.floatValue !== undefined && entry.float_value === item.floatValue &&
      entry.paint_seed === item.paintSeed && entry.paint_index === item.paintIndex;
  });
}

type PageResult<T> = { value: T } | { error: string };

async function fetchSteamIdInPage(): Promise<PageResult<string>> {
  const response = await fetch('/api/v1/me', { credentials: 'include' });
  if (response.status === 401 || response.status === 403) {
    return { error: 'Not logged in to CSFloat. Log in at csfloat.com and sync again.' };
  }
  if (!response.ok) return { error: `CSFloat returned HTTP ${response.status} for your profile.` };

  const body = (await response.json()) as { user?: { steam_id?: unknown } } | null;
  const steamId = body?.user?.steam_id;
  if (typeof steamId !== 'string' || !/^\d{17}$/.test(steamId)) {
    return { error: 'Could not read the Steam account from your CSFloat profile. Check that you are logged in and sync again.' };
  }
  return { value: steamId };
}

/** Runs in the csfloat.com page context. Must stay self-contained: no imports or closures. */
async function fetchTradePagesInPage(
  pageSize: number,
  maxPages: number,
  knownVerifiedList: string[],
  pendingList: string[],
): Promise<PageResult<CsfloatTrade[]>> {
  const trades: CsfloatTrade[] = [];
  const knownVerified = new Set(knownVerifiedList);
  const remainingPending = new Set(pendingList);
  for (let page = 0; page < maxPages; page++) {
    const response = await fetch(`/api/v1/me/trades?page=${page}&limit=${pageSize}`, {
      credentials: 'include',
    });
    if (response.status === 401 || response.status === 403) {
      return { error: 'Not logged in to CSFloat. Log in at csfloat.com and sync again.' };
    }
    if (!response.ok) return { error: `CSFloat returned HTTP ${response.status}.` };

    const body = (await response.json()) as CsfloatTradesPage;
    trades.push(...body.trades);
    for (const trade of body.trades) remainingPending.delete(trade.id);
    const last = body.trades[body.trades.length - 1];
    const overlappedVerified = knownVerified.size > 0 && last !== undefined && knownVerified.has(last.id);
    const isLastPage = body.trades.length === 0 || trades.length >= body.count;
    if (isLastPage || (overlappedVerified && remainingPending.size === 0)) return { value: trades };
  }
  return { value: trades };
}

/**
 * Runs in the csfloat.com page context. Your stall is the list of your active listings.
 * Pages follow CSFloat's cursor; a bare array means it all came in one go.
 */
async function fetchListingPagesInPage(steamId: string, pageSize: number, maxPages: number): Promise<PageResult<unknown[]>> {
  const listings: unknown[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const query = `limit=${pageSize}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const response = await fetch(`/api/v1/users/${encodeURIComponent(steamId)}/stall?${query}`, { credentials: 'include' });
    if (!response.ok) return { error: `CSFloat returned HTTP ${response.status} for your listings.` };

    const body = (await response.json()) as unknown;
    if (Array.isArray(body)) return { value: [...listings, ...body] };
    const { data, cursor: next } = (body ?? {}) as { data?: unknown[]; cursor?: string };
    if (!Array.isArray(data)) return { error: 'CSFloat sent listings in a shape flipbook does not know.' };
    listings.push(...data);
    if (!next || next === cursor || data.length < pageSize) return { value: listings };
    cursor = next;
  }
  return { value: listings };
}

/** Runs in the csfloat.com page context. One price lookup (50 listings for skin float curves, 1 for float-less items). */
async function fetchCheapestListingInPage(name: string, limit: number): Promise<PageResult<CheapestListing>> {
  const query = `market_hash_name=${encodeURIComponent(name)}&sort_by=lowest_price&type=buy_now&limit=${limit}`;
  const response = await fetch(`/api/v1/listings?${query}`, { credentials: 'include' });
  if (response.status === 429) return { value: { rateLimited: true } };
  if (response.status === 401 || response.status === 403) {
    return { error: 'Not logged in to CSFloat. Log in at csfloat.com and sync again.' };
  }
  return { value: response.ok ? { body: await response.json() } : { failed: true } };
}

/** Runs in the csfloat.com page context. Float-scoped buy-now lookup for tail peer pricing. */
async function fetchFloatListingsInPage(name: string, minFloat?: number, maxFloat?: number): Promise<PageResult<CheapestListing>> {
  const params = new URLSearchParams({
    market_hash_name: name,
    sort_by: 'lowest_price',
    type: 'buy_now',
    limit: '25',
  });
  if (minFloat !== undefined) params.set('min_float', String(minFloat));
  if (maxFloat !== undefined) params.set('max_float', String(maxFloat));
  const response = await fetch(`/api/v1/listings?${params}`, { credentials: 'include' });
  if (response.status === 429) return { value: { rateLimited: true } };
  if (response.status === 401 || response.status === 403) {
    return { error: 'Not logged in to CSFloat. Log in at csfloat.com and sync again.' };
  }
  return { value: response.ok ? { body: await response.json() } : { failed: true } };
}

/** Runs in the csfloat.com page context. */
async function fetchBiggestDiscountsInPage(minCents: number, maxCents: number): Promise<PageResult<CheapestListing>> {
  const params = new URLSearchParams({
    sort_by: 'highest_discount',
    type: 'buy_now',
    min_price: String(minCents),
    max_price: String(maxCents),
    limit: '50',
  });
  const response = await fetch(`/api/v1/listings?${params}`, { credentials: 'include' });
  if (response.status === 429) return { value: { rateLimited: true } };
  if (response.status === 401 || response.status === 403) {
    return { error: 'Not logged in to CSFloat. Log in at csfloat.com and sync again.' };
  }
  return { value: response.ok ? { body: await response.json() } : { failed: true } };
}

/** Runs in the csfloat.com page context. `sales` lists single sales, `graph` has a count and an average per day. */
async function fetchSalesHistoryInPage(name: string, view: 'sales' | 'graph'): Promise<PageResult<CheapestListing>> {
  const response = await fetch(`/api/v1/history/${encodeURIComponent(name)}/${view}`, { credentials: 'include' });
  if (response.status === 429) return { value: { rateLimited: true } };
  return { value: response.ok ? { body: await response.json() } : { failed: true } };
}

async function fetchInventoryInPage(): Promise<PageResult<CheapestListing>> {
  const response = await fetch('/api/v1/me/inventory', { credentials: 'include' });
  if (response.status === 429) return { value: { rateLimited: true } };
  return { value: response.ok ? { body: await response.json() } : { failed: true } };
}

async function fetchMatchingBuyOrdersInPage(item: Item, listingId?: string, inventory?: unknown): Promise<PageResult<CheapestListing>> {
  let url: string;
  if (listingId) {
    url = `/api/v1/listings/${encodeURIComponent(listingId)}/buy-orders?limit=1&exclude_own=true`;
  } else {
    const candidates = Array.isArray(inventory) ? inventory : [];
    const current = candidates.find((candidate) => {
      if (candidate.market_hash_name !== item.marketHashName) return false;
      if (item.assetId && candidate.asset_id === item.assetId) return true;
      return item.floatValue !== undefined && candidate.float_value === item.floatValue &&
        candidate.paint_seed === item.paintSeed && candidate.paint_index === item.paintIndex;
    });
    const inspect = current?.serialized_inspect ?? current?.inspect_link ?? item.inspectLink;
    const signature = current?.gs_sig ?? item.inspectSignature;
    if (!inspect || !signature) return { value: { failed: true } };
    const params = new URLSearchParams({ url: inspect, market_hash_name: item.marketHashName, sig: signature, limit: '1', exclude_own: 'true' });
    url = `/api/v1/buy-orders/item?${params}`;
  }
  const response = await fetch(url, { credentials: 'include' });
  if (response.status === 429) return { value: { rateLimited: true } };
  return { value: response.ok ? { body: await response.json() } : { failed: true } };
}

/** Runs in the csfloat.com page context. */
async function fetchAccountInPage(): Promise<PageResult<CsfloatAccount>> {
  const response = await fetch('/api/v1/me', { credentials: 'include' });
  if (response.status === 401 || response.status === 403) {
    return { error: 'Not logged in to CSFloat. Log in at csfloat.com and try again.' };
  }
  if (!response.ok) return { error: `CSFloat returned HTTP ${response.status} for your profile.` };
  const { user } = ((await response.json()) ?? {}) as { user?: { steam_id?: unknown; balance?: unknown } };
  if (typeof user?.steam_id !== 'string') return { error: 'Could not read the Steam account from your CSFloat profile.' };
  return { value: { steamId: user.steam_id, ...(typeof user.balance === 'number' ? { balanceCents: user.balance } : {}) } };
}

/** Runs in the csfloat.com page context. Stops with nothing rather than handing back part of the list. */
async function fetchMyBuyOrdersInPage(pageSize: number, maxPages: number): Promise<PageResult<MyBuyOrders>> {
  // By id: an order placed while this runs pushes others onto the next page.
  const rows = new Map<unknown, unknown>();
  for (let page = 0; page < maxPages; page++) {
    const response = await fetch(`/api/v1/me/buy-orders?page=${page}&limit=${pageSize}&order=desc`, { credentials: 'include' });
    if (response.status === 429) return { value: { rateLimited: true } };
    if (!response.ok) return { value: { failed: `CSFloat returned HTTP ${response.status} for your buy orders.` } };

    const body = (await response.json()) as unknown;
    const { orders, buy_orders: buyOrders, data, count, total } = (Array.isArray(body) ? { data: body } : (body ?? {})) as Record<string, unknown>;
    const found = [orders, buyOrders, data].find(Array.isArray) as unknown[] | undefined;
    if (!found) return { value: { failed: 'CSFloat sent your buy orders in a shape flipbook does not know.' } };
    const before = rows.size;
    for (const row of found) rows.set((row as { id?: unknown } | null)?.id, row);
    const expected = [count, total].find((value) => typeof value === 'number') as number | undefined;
    // Without a count, a page that isn't exactly full, or that repeats the last one, is the end.
    const isEnd = expected === undefined ? found.length !== pageSize || rows.size === before : rows.size >= expected;
    if (isEnd) return { value: { rows: [...rows.values()] } };
    if (rows.size === before) break;
  }
  return { value: { failed: 'CSFloat did not send all of your buy orders.' } };
}

/**
 * Runs in the csfloat.com page context. Places a buy order, so it's never repeated on its own: a lost or
 * unreadable answer comes back as unknown.
 */
async function placeBuyOrderInPage(name: string, priceCents: number, quantity: number, timeoutMs: number): Promise<PageResult<PlacedOrder>> {
  let response: Response;
  try {
    response = await fetch('/api/v1/buy-orders', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ market_hash_name: name, max_price: priceCents, quantity }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { value: { unknown: true } };
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (response.ok) return { value: body === undefined ? { unknown: true } : { body } };
  if (response.status === 429) return { value: { rateLimited: true } };
  if (response.status >= 500 || response.status < 400 || response.status === 408) return { value: { unknown: true } };
  if (response.status === 401) return { value: { refused: 'you are not logged in. Log in at csfloat.com and try again.' } };
  const { message, error } = (body ?? {}) as { message?: unknown; error?: unknown };
  const why = [message, error].find((value) => typeof value === 'string' && value) as string | undefined;
  return { value: { refused: why ? why.slice(0, 200) : `HTTP ${response.status}.` } };
}

/** A loaded, awake tab can run the fetch; a discarded one can't. */
async function findCsfloatTab(): Promise<number | undefined> {
  const tabs = await chrome.tabs.query({ url: `${CSFLOAT_ORIGIN}/*`, status: 'complete', discarded: false });
  return tabs.find((tab) => tab.id !== undefined)?.id;
}

async function openCsfloatTab(): Promise<{ tabId: number; openedByUs: boolean }> {
  const created = await chrome.tabs.create({ url: CSFLOAT_ORIGIN, active: false });
  if (created.id === undefined) throw new Error('Could not open a CSFloat tab.');
  try {
    await waitForTabLoaded(created.id);
  } catch (error) {
    await chrome.tabs.remove(created.id).catch(() => undefined);
    throw error;
  }
  return { tabId: created.id, openedByUs: true };
}

const TAB_LOAD_TIMEOUT_MS = 45_000;

/**
 * Resolves when the tab finishes loading; rejects if it is closed or never loads.
 * Without the reject paths a closed or stuck tab left the sync pending forever, which
 * blocked every later sync and row pricing until the browser restarted.
 */
function waitForTabLoaded(tabId: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (error?: Error) => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      if (error) reject(error);
      else resolve();
    };
    const onUpdated = (updatedId: number, info: chrome.tabs.OnUpdatedInfo) => {
      if (updatedId === tabId && info.status === 'complete') done();
    };
    const onRemoved = (removedId: number) => {
      if (removedId === tabId) done(new Error('The CSFloat tab was closed before it loaded.'));
    };
    const timer = setTimeout(() => done(new Error('CSFloat took too long to load.')), TAB_LOAD_TIMEOUT_MS);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    // It may have finished loading before the listener was attached.
    void chrome.tabs.get(tabId).then((tab) => tab.status === 'complete' && done(), () => done(new Error('The CSFloat tab was closed before it loaded.')));
  });
}

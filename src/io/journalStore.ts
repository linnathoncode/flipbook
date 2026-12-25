import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Folder, FolderRule } from '../domain/folders';
import type { Listing } from '../domain/listings';
import type { PriceQuote } from '../domain/prices';
import type { Match, Trade } from '../domain/types';
import { DEFAULT_FEE_RATE } from '../domain/profit';

export interface Settings {
  ownerSteamId?: string;
  ownerSteamIdVerified?: boolean;
  /** Set once a full trade pass has run to backfill item collections onto older CSFloat trades. */
  collectionsBackfilled?: boolean;
  feeRate: number;
  lastSyncAt?: string;
  /** Why the most recent sync failed; cleared by the next success. */
  lastSyncError?: string;
  /** Why listings couldn't be read last time. Trades still sync when this is set. */
  listingsError?: string;
  /** Set when CSFloat asked Flipbook to slow down; no prices are fetched before then. */
  pricesPausedUntil?: string;
  rules: FolderRule[];
  orphansToOther: boolean;
}

const DEFAULT_SETTINGS: Settings = { feeRate: DEFAULT_FEE_RATE, rules: [], orphansToOther: true };
const SETTINGS_KEY = 'settings';

interface JournalSchema extends DBSchema {
  trades: { key: string; value: Trade };
  lockedMatches: { key: string; value: Match };
  meta: { key: string; value: Settings };
  folders: { key: string; value: Folder };
  placements: { key: string; value: Placement };
  listings: { key: string; value: Listing };
  prices: { key: string; value: PriceQuote };
}

interface Placement {
  tradeId: string;
  folderId: string;
}

const DB_NAME = 'flipbook';
const DB_VERSION = 4;

let dbPromise: Promise<IDBPDatabase<JournalSchema>> | undefined;

function db() {
  dbPromise ??= openDB<JournalSchema>(DB_NAME, DB_VERSION, {
    upgrade(database, oldVersion) {
      if (oldVersion < 1) {
        database.createObjectStore('trades', { keyPath: 'id' });
        database.createObjectStore('lockedMatches', { keyPath: 'sellId' });
        database.createObjectStore('meta');
      }
      if (oldVersion < 2) {
        database.createObjectStore('folders', { keyPath: 'id' });
        database.createObjectStore('placements', { keyPath: 'tradeId' });
      }
      if (oldVersion < 3) {
        database.createObjectStore('listings', { keyPath: 'id' });
      }
      if (oldVersion < 4) {
        database.createObjectStore('prices', { keyPath: 'name' });
      }
    },
  });
  return dbPromise;
}

export async function loadTrades(): Promise<Trade[]> {
  return (await db()).getAll('trades');
}

/** Inserts or replaces by trade id, so re-importing the same data never duplicates it. */
export async function saveTrades(trades: Trade[], removedIds: string[]): Promise<void> {
  const tx = (await db()).transaction('trades', 'readwrite');
  await Promise.all([
    ...removedIds.map((id) => tx.store.delete(id)),
    ...trades.map((trade) => tx.store.put(trade)),
    tx.done,
  ]);
}

export async function loadLockedMatches(): Promise<Match[]> {
  return (await db()).getAll('lockedMatches');
}

export async function lockMatch(match: Match): Promise<void> {
  await (await db()).put('lockedMatches', match);
}

export async function unlockMatch(sellId: string): Promise<void> {
  await (await db()).delete('lockedMatches', sellId);
}

export async function loadSettings(): Promise<Settings> {
  const stored = await (await db()).get('meta', SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...stored };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await (await db()).put('meta', settings, SETTINGS_KEY);
}

/**
 * Read-modify-write of the stored settings: merges `change` (or what it returns) over them.
 * One transaction, so a sync finishing in the background can't undo a change made in the dashboard.
 */
export async function updateSettings(change: Partial<Settings> | ((settings: Settings) => Partial<Settings>)): Promise<void> {
  const tx = (await db()).transaction('meta', 'readwrite');
  const settings = { ...DEFAULT_SETTINGS, ...(await tx.store.get(SETTINGS_KEY)) };
  await tx.store.put({ ...settings, ...(typeof change === 'function' ? change(settings) : change) }, SETTINGS_KEY);
  await tx.done;
}

export interface JournalWrite {
  trades: Trade[];
  lockedMatches: Match[];
  /** Sales whose hand-made match goes. */
  unlocked?: string[];
  folders: Folder[];
  /** [tradeId, folderId] */
  placements: [string, string][];
  /** Left out: saved prices stay as they are. */
  prices?: PriceQuote[];
  settings: (settings: Settings) => Settings;
}

/**
 * Writes a whole backup in one transaction: all of it lands, or none of it.
 * `replace` empties the stores first; otherwise the rows are put over what's there.
 */
export async function writeJournal(write: JournalWrite, { replace }: { replace: boolean }): Promise<void> {
  const tx = (await db()).transaction(['trades', 'lockedMatches', 'folders', 'placements', 'prices', 'meta'], 'readwrite');
  const [trades, lockedMatches, folders, placements, prices, meta] = [
    tx.objectStore('trades'), tx.objectStore('lockedMatches'), tx.objectStore('folders'),
    tx.objectStore('placements'), tx.objectStore('prices'), tx.objectStore('meta'),
  ];
  try {
    const settings = write.settings({ ...DEFAULT_SETTINGS, ...(await meta.get(SETTINGS_KEY)) });
    if (replace) {
      await Promise.all([trades.clear(), lockedMatches.clear(), folders.clear(), placements.clear(), write.prices && prices.clear()]);
    }
    await Promise.all([
      meta.put(settings, SETTINGS_KEY),
      ...write.trades.map((trade) => trades.put(trade)),
      ...(write.unlocked ?? []).map((sellId) => lockedMatches.delete(sellId)),
      ...write.lockedMatches.map((match) => lockedMatches.put(match)),
      ...write.folders.map((folder) => folders.put(folder)),
      ...write.placements.map(([tradeId, folderId]) => placements.put({ tradeId, folderId })),
      ...(write.prices ?? []).map((quote) => prices.put(quote)),
    ]);
  } catch (cause) {
    // A row the store refuses doesn't abort by itself, and half a journal is worse than none.
    tx.done.catch(() => undefined);
    try {
      tx.abort();
    } catch {
      // Already aborted by the failure.
    }
    throw cause;
  }
  await tx.done;
}

export async function loadFolders(): Promise<Folder[]> {
  return (await db()).getAll('folders');
}

export async function saveFolder(folder: Folder): Promise<void> {
  await (await db()).put('folders', folder);
}

/** Deleting a folder forgets where its trades were put, so they go back to where Flipbook would file them. */
export async function deleteFolder(folderId: string): Promise<void> {
  const tx = (await db()).transaction(['folders', 'placements'], 'readwrite');
  const placements = tx.objectStore('placements');
  const owned = (await placements.getAll()).filter((placement) => placement.folderId === folderId);
  await Promise.all([
    tx.objectStore('folders').delete(folderId),
    ...owned.map((placement) => placements.delete(placement.tradeId)),
    tx.done,
  ]);
}

export async function loadPlacements(): Promise<Map<string, string>> {
  const all = await (await db()).getAll('placements');
  return new Map(all.map((placement) => [placement.tradeId, placement.folderId]));
}

export async function placeTrades(tradeIds: string[], folderId: string): Promise<void> {
  const tx = (await db()).transaction('placements', 'readwrite');
  await Promise.all([...tradeIds.map((tradeId) => tx.store.put({ tradeId, folderId })), tx.done]);
}

export async function loadListings(): Promise<Listing[]> {
  return (await db()).getAll('listings');
}

/** Listings are a snapshot: anything not listed any more drops out. */
export async function replaceListings(listings: Listing[]): Promise<void> {
  const tx = (await db()).transaction('listings', 'readwrite');
  await Promise.all([tx.store.clear(), ...listings.map((listing) => tx.store.put(listing)), tx.done]);
}

export async function loadPrices(): Promise<Map<string, PriceQuote>> {
  const all = await (await db()).getAll('prices');
  return new Map(all.map((quote) => [quote.name, quote]));
}

/** Saves new quotes and drops ones fetched before `keepAfter`, which belong to items no longer held. */
export async function savePrices(quotes: PriceQuote[], keepAfter: string): Promise<void> {
  const tx = (await db()).transaction('prices', 'readwrite');
  const stale = (await tx.store.getAll()).filter((quote) => quote.fetchedAt < keepAfter);
  await Promise.all([...stale.map((quote) => tx.store.delete(quote.name)), ...quotes.map((quote) => tx.store.put(quote)), tx.done]);
}

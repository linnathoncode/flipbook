import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { MarketCheck } from '../domain/buyNext';

/**
 * The latest market check per item, for Buy next. It can all be asked for again, so it has a database
 * of its own: the journal's keeps its version, and backups leave this out.
 */
interface MarketSchema extends DBSchema {
  checks: { key: string; value: MarketCheck };
}

let dbPromise: Promise<IDBPDatabase<MarketSchema>> | undefined;

function db() {
  dbPromise ??= openDB<MarketSchema>('flipbook-market', 1, {
    upgrade(database) {
      database.createObjectStore('checks', { keyPath: 'name' });
    },
  });
  return dbPromise;
}

export async function loadChecks(): Promise<MarketCheck[]> {
  return (await db()).getAll('checks');
}

export async function saveCheck(check: MarketCheck): Promise<void> {
  await (await db()).put('checks', check);
}

export async function dropChecks(names: string[]): Promise<void> {
  const tx = (await db()).transaction('checks', 'readwrite');
  await Promise.all([...names.map((name) => tx.store.delete(name)), tx.done]);
}

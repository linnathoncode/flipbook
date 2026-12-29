/**
 * Stands in for the `idb` package in tests: databases kept in memory, with the parts of IndexedDB
 * that a backup depends on. Rows are cloned both ways, come back in key order, and a transaction
 * that is aborted leaves nothing behind. Transactions that write take turns, so a read followed by a
 * write in one of them can't be cut in half by another.
 */
interface Store {
  keyPath?: string;
  rows: Map<string, unknown>;
}

const databases = new Map<string, Map<string, Store>>();

/** Empties every store. The databases stay, since the app opens each one only once. */
export function clearDatabases(): void {
  for (const stores of databases.values()) for (const store of stores.values()) store.rows.clear();
}

/** Every row of every store of a database, for comparing before and after. */
export function dump(name: string): Record<string, unknown[]> {
  return Object.fromEntries([...databases.get(name) ?? []].map(([store, { rows }]) => [store, structuredClone(sorted(rows))]));
}

const sorted = (rows: Map<string, unknown>) => [...rows].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, value]) => value);

function access(store: Store, turn?: Promise<void>) {
  return {
    get: async (key: string) => {
      if (turn) await turn;
      return structuredClone(store.rows.get(key));
    },
    getAll: async () => {
      if (turn) await turn;
      return structuredClone(sorted(store.rows));
    },
    // Not async: IndexedDB throws right away for a row it can't clone or that has no key.
    put: (value: unknown, key?: string) => {
      const copy = structuredClone(value);
      const id = store.keyPath ? (copy as Record<string, unknown>)[store.keyPath] : key;
      if (typeof id !== 'string') throw new Error('This row has no key.');
      store.rows.set(id, copy);
      return Promise.resolve(id);
    },
    delete: async (key: string) => void store.rows.delete(key),
    clear: async () => store.rows.clear(),
  };
}

export async function openDB(name: string, _version: number, { upgrade }: { upgrade: (database: unknown, oldVersion: number) => void }) {
  if (!databases.has(name)) {
    const stores = new Map<string, Store>();
    databases.set(name, stores);
    upgrade({ createObjectStore: (store: string, options?: { keyPath: string }) => stores.set(store, { keyPath: options?.keyPath, rows: new Map() }) }, 0);
  }
  const stores = databases.get(name)!;
  let writing = Promise.resolve();
  const store = (storeName: string) => {
    const found = stores.get(storeName);
    if (!found) throw new Error(`No store called ${storeName}.`);
    return found;
  };
  return {
    get: (storeName: string, key: string) => access(store(storeName)).get(key),
    getAll: (storeName: string) => access(store(storeName)).getAll(),
    put: async (storeName: string, value: unknown, key?: string) => access(store(storeName)).put(value, key),
    delete: (storeName: string, key: string) => access(store(storeName)).delete(key),
    transaction: (names: string | string[], mode = 'readonly') => {
      const turn = writing;
      let finish: () => void = () => undefined;
      if (mode === 'readwrite') writing = new Promise((resolve) => { finish = resolve; });
      const touched = [names].flat().map((storeName) => ({ storeName, store: store(storeName), before: new Map(store(storeName).rows) }));
      return {
        store: access(touched[0]!.store, turn),
        objectStore: (storeName: string) => {
          const entry = touched.find((candidate) => candidate.storeName === storeName);
          if (!entry) throw new Error(`${storeName} is not part of this transaction.`);
          return access(entry.store, turn);
        },
        abort: () => {
          touched.forEach((entry) => { entry.store.rows = entry.before; });
          finish();
        },
        get done() {
          return Promise.resolve().then(finish);
        },
      };
    },
  };
}

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { EMPTY_BOOK, type Drop, type OrderBook, type OrderState } from '../domain/buyOrders';

/**
 * Your open buy orders as last read, and the units that cancelled sales took. It has a database of its own,
 * like the market checks: the journal's keeps its version, and backups leave this out.
 */
interface OrderSchema extends DBSchema {
  book: { key: string; value: OrderBook };
  drops: { key: string; value: Drop };
}

const BOOK_KEY = 'book';

let dbPromise: Promise<IDBPDatabase<OrderSchema>> | undefined;

function db() {
  dbPromise ??= openDB<OrderSchema>('flipbook-orders', 1, {
    upgrade(database) {
      database.createObjectStore('book');
      database.createObjectStore('drops', { keyPath: 'tradeId' });
    },
  });
  return dbPromise;
}

export async function loadOrderState(): Promise<OrderState> {
  const tx = (await db()).transaction(['book', 'drops'], 'readonly');
  const [book, drops] = await Promise.all([tx.objectStore('book').get(BOOK_KEY), tx.objectStore('drops').getAll()]);
  return { book: book ?? EMPTY_BOOK, drops };
}

/**
 * Read-modify-write in one transaction, so two presses, or a press and a sync, can't both act on the same
 * state. Returning undefined from `change` leaves everything as it was. Answers with the state after it.
 */
export async function updateOrderState(change: (state: OrderState) => OrderState | undefined): Promise<OrderState> {
  const tx = (await db()).transaction(['book', 'drops'], 'readwrite');
  const [books, rows] = [tx.objectStore('book'), tx.objectStore('drops')];
  const state = { book: (await books.get(BOOK_KEY)) ?? EMPTY_BOOK, drops: await rows.getAll() };
  const next = change(state);
  if (next) {
    const keep = new Set(next.drops.map((drop) => drop.tradeId));
    await Promise.all([
      books.put(next.book, BOOK_KEY),
      ...state.drops.filter((drop) => !keep.has(drop.tradeId)).map((drop) => rows.delete(drop.tradeId)),
      ...next.drops.map((drop) => rows.put(drop)),
    ]);
  }
  await tx.done;
  return next ?? state;
}

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AutoBackupStatus, CopyInfo } from '../domain/copies';

/**
 * Earlier copies of the journal, for restoring inside flipbook. They have their own database,
 * so nothing that happens to the journal's can touch them.
 */
interface CopySchema extends DBSchema {
  info: { key: string; value: CopyInfo };
  /** Copy id to the backup file's text. Apart from `info`, so listing copies doesn't read them all. */
  text: { key: string; value: string };
  status: { key: string; value: AutoBackupStatus };
}

const DB_NAME = 'flipbook-copies';
const DB_VERSION = 1;
const AUTO_KEY = 'auto';

let dbPromise: Promise<IDBPDatabase<CopySchema>> | undefined;

function db() {
  dbPromise ??= openDB<CopySchema>(DB_NAME, DB_VERSION, {
    upgrade(database) {
      database.createObjectStore('info', { keyPath: 'id' });
      database.createObjectStore('text');
      database.createObjectStore('status');
    },
  });
  return dbPromise;
}

export async function loadCopies(): Promise<CopyInfo[]> {
  return (await db()).getAll('info');
}

export async function loadCopyText(id: string): Promise<string | undefined> {
  return (await db()).get('text', id);
}

export async function saveCopy(info: CopyInfo, text: string): Promise<void> {
  const tx = (await db()).transaction(['info', 'text'], 'readwrite');
  await Promise.all([tx.objectStore('info').put(info), tx.objectStore('text').put(text, info.id), tx.done]);
}

export async function deleteCopy(id: string): Promise<void> {
  const tx = (await db()).transaction(['info', 'text'], 'readwrite');
  await Promise.all([tx.objectStore('info').delete(id), tx.objectStore('text').delete(id), tx.done]);
}

export async function loadAutoStatus(): Promise<AutoBackupStatus> {
  return (await (await db()).get('status', AUTO_KEY)) ?? {};
}

export async function saveAutoStatus(status: AutoBackupStatus): Promise<void> {
  await (await db()).put('status', status, AUTO_KEY);
}

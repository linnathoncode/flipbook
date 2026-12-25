import { autoBackup, type BackupFolder } from '../src/app/autoBackup';
import { loadSavedCopies, restoreBackup, restoreCopy } from '../src/app/backup';
import { backupFileName, copiesToDrop, type BackupFile, type CopyInfo } from '../src/domain/copies';
import * as copyStore from '../src/io/copyStore';
import { loadTrades, saveFolder, savePrices, saveTrades, updateSettings } from '../src/io/journalStore';
import { skin, trade } from './builders';
import { clearDatabases, dump } from './memoryIdb';

vi.mock('idb', () => import('./memoryIdb'));

const HOUR = 60 * 60 * 1000;
const START = Date.parse('2026-05-01T12:00:00Z');
const after = (hours: number) => new Date(START + hours * HOUR);

/** A download folder that also holds files flipbook didn't write. */
class FakeFolder implements BackupFolder {
  files = new Map<string, string>([['older', 'from another install']]);
  broken?: string;
  stuck = false;
  private next = 1;
  async save(name: string, text: string): Promise<BackupFile> {
    if (this.broken) throw new Error(this.broken);
    const ref = String(this.next++);
    this.files.set(ref, text);
    return { ref, name };
  }
  async remove({ ref }: BackupFile): Promise<void> {
    if (this.stuck) throw new Error('in use');
    this.files.delete(ref);
  }
}

let folder: FakeFolder;
beforeEach(() => {
  clearDatabases();
  folder = new FakeFolder();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const run = (hours: number, retry = false) => autoBackup(folder, { now: after(hours), retry });
const buy = () => trade('buy', skin(), '2026-01-01T00:00:00Z');
const written = () => folder.files.size - 1;
const fill = async (trades = 40) => {
  await saveTrades(Array.from({ length: trades }, buy), []);
  await saveFolder({ id: 'a', name: 'A' });
};

describe('when a backup is written', () => {
  it('writes a file that imports into an empty install', async () => {
    await fill();
    expect(await run(0)).toBe(true);
    const text = folder.files.get('1')!;
    const trades = await loadTrades();
    clearDatabases();
    expect(await restoreBackup(text)).toEqual({ added: 40, folders: 1, matches: 0 });
    expect(await loadTrades()).toEqual(trades);
  });

  it('writes nothing for an empty journal', async () => {
    expect(await run(0)).toBe(false);
    expect(written()).toBe(0);
  });

  it('writes at most one a day, and only after a change', async () => {
    await fill();
    await run(0);
    await saveFolder({ id: 'b', name: 'B' });
    expect(await run(5)).toBe(false);
    expect(await run(24)).toBe(true);
    expect(await run(48)).toBe(false);
    await updateSettings({ lastSyncAt: 'later' });
    await savePrices([{ name: 'x', priceCents: 1, fetchedAt: '2026-05-01T00:00:00Z' }], '');
    expect(await run(72)).toBe(false);
    expect(written()).toBe(2);
  });

  it('writes one file when several triggers fire together', async () => {
    await fill();
    await Promise.all([run(0), run(0), run(0)]);
    expect(written()).toBe(1);
  });

  it('can restore the journal of that day', async () => {
    await fill();
    const before = dump('flipbook').folders;
    await run(0);
    await saveFolder({ id: 'a', name: 'Spoiled' });
    await restoreCopy((await loadSavedCopies()).copies[0]!.id);
    expect(dump('flipbook').folders).toEqual(before);
  });
});

describe('a backup that fails', () => {
  it('is reported, not counted, and tried again later', async () => {
    await fill();
    folder.broken = 'The disk is full.';
    expect(await run(0)).toBe(true);
    expect(await loadSavedCopies()).toMatchObject({ copies: [], auto: { error: 'The disk is full.' } });

    folder.broken = undefined;
    expect(await run(1)).toBe(false);
    expect(await run(7)).toBe(true);
    expect(await loadSavedCopies()).toMatchObject({ copies: [{ reason: 'auto' }], auto: {} });
    expect((await loadSavedCopies()).auto.error).toBeUndefined();
  });

  it('can be tried again at once', async () => {
    await fill();
    folder.broken = 'The disk is full.';
    await run(0);
    folder.broken = undefined;
    await run(0.1, true);
    expect(written()).toBe(1);
  });

  it('takes its file back when the copy cannot be stored', async () => {
    await fill();
    vi.spyOn(copyStore, 'saveCopy').mockRejectedValueOnce(new Error('Quota exceeded'));
    await run(0);
    expect(written()).toBe(0);
    expect((await loadSavedCopies()).auto.error).toBe('Quota exceeded');
  });
});

describe('which files are cleaned up', () => {
  const daily = async (from: number, days: number) => {
    for (let day = from; day < from + days; day++) {
      await updateSettings({ feeRate: day / 1000 });
      await run(day * 24);
    }
  };

  it('keeps the last five and never touches other files', async () => {
    await fill();
    await daily(0, 9);
    expect([...folder.files.keys()]).toEqual(['older', '5', '6', '7', '8', '9']);
    expect((await loadSavedCopies()).copies).toHaveLength(5);
  });

  it('does not let a nearly empty journal push out full backups', async () => {
    await fill();
    await daily(0, 5);
    const kept = [...folder.files.keys()];
    await saveTrades([buy()], (await loadTrades()).map((entry) => entry.id));
    await daily(5, 9);
    expect([...folder.files.keys()]).toEqual(expect.arrayContaining(kept));
    expect(written()).toBe(10);
  });

  it('tries again when an old file could not be deleted', async () => {
    await fill();
    folder.stuck = true;
    await daily(0, 7);
    expect(written()).toBe(7);
    expect((await loadSavedCopies()).auto.error).toBeUndefined();
    folder.stuck = false;
    await daily(7, 1);
    expect(written()).toBe(5);
  });

  it('counts lost handwork as empty too: synced trades without folders replace nothing', () => {
    const copy = (id: number, handmade: number): CopyInfo => ({ id: String(id), reason: 'auto', savedAt: `2026-05-${10 + id}`, trades: 500, folders: 0, handmade, fingerprint: String(id) });
    const full = copy(0, 80);
    expect(copiesToDrop([full, ...[1, 2, 3, 4, 5, 6].map((id) => copy(id, 0))]).map(({ id }) => id)).toEqual(['1']);
    expect(copiesToDrop([full, ...[1, 2, 3, 4, 5].map((id) => copy(id, 70))])).toEqual([full]);
  });
});

it('names files so they sort by date', () => {
  expect(backupFileName(new Date(2026, 0, 5, 9, 3))).toBe('flipbook auto backup 2026-01-05 0903.json');
});

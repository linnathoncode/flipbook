import { createBackup, loadSavedCopies, restoreBackup, restoreCopy } from '../src/app/backup';
import { loadJournal } from '../src/app/actions';
import type { Backup } from '../src/domain/backup';
import { HOLDS_ID } from '../src/domain/folders';
import { loadCopyText } from '../src/io/copyStore';
import {
  loadLockedMatches, loadSettings, loadTrades, lockMatch, placeTrades, replaceListings, saveFolder, savePrices, saveSettings, saveTrades, unlockMatch, updateSettings, writeJournal,
} from '../src/io/journalStore';
import { skin, sticker, trade } from './builders';
import { clearDatabases, dump } from './memoryIdb';

vi.mock('idb', () => import('./memoryIdb'));

const OWNER = '76561198000000001';
const local = new Map<string, string>();

beforeEach(() => {
  clearDatabases();
  local.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => void local.set(key, value),
    removeItem: (key: string) => void local.delete(key),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A journal that uses every part of a backup, with every optional trade and price field filled in. */
async function fillJournal() {
  const buys = [
    { ...trade('buy', skin({ collection: 'The Snakebite Collection', fadePercent: 91.2, inspectLink: 'steam://x', assetId: '9', stickers: [{ name: 'Sticker | Lil Ava', slot: 2, wear: 0.4 }], charms: [{ name: 'Charm | Lil Ava', pattern: 7 }] }), '2026-01-01T00:00:00Z'), tradeHoldUntil: '2026-01-08T00:00:00Z' },
    trade('buy', sticker(), '2026-01-02T00:00:00Z', 50),
    trade('buy', sticker(), '2026-01-03T00:00:00Z', 60),
  ];
  const sells = [
    { ...trade('sell', sticker(), '2026-02-01T00:00:00Z', 90), feeRate: 0.05 },
    { ...trade('sell', skin({ marketHashName: '★ Ursus Knife™', floatValue: undefined }), '2026-02-02T00:00:00Z'), state: 'pending' as const, source: 'manual' as const },
  ];
  await saveTrades([...buys, ...sells], []);
  await saveFolder({ id: 'gifts', name: 'Gifts ü 礼物' });
  await placeTrades([buys[0]!.id], HOLDS_ID);
  await placeTrades([sells[1]!.id], 'gifts');
  await lockMatch({ sellId: sells[0]!.id, buyId: buys[2]!.id, confidence: 'manual' });
  await savePrices([{ name: buys[0]!.item.marketHashName, priceCents: 1200, fetchedAt: '2026-02-03T00:00:00Z', instantSell: { a: { priceCents: 1100, status: 'matched', fetchedAt: '2026-02-03T00:00:00Z' } } }], '');
  await saveSettings({
    ownerSteamId: OWNER, ownerSteamIdVerified: true, collectionsBackfilled: true, lastSyncAt: '2026-02-03T00:00:00Z',
    feeRate: 0.035, orphansToOther: false, rules: [{ kind: 'sticker', folderId: 'gifts', since: '2026-01-15T00:00:00Z' }],
  });
  return { buys, sells };
}

/** The journal's stores without what CSFloat says again on every sync. */
function journalRows() {
  const { listings: _listings, meta, ...rows } = dump('flipbook');
  const [{ ownerSteamId, feeRate, orphansToOther, rules }] = meta as [Awaited<ReturnType<typeof loadSettings>>];
  return { ...rows, settings: { ownerSteamId, feeRate, orphansToOther, rules } };
}

const newestCopy = async () => (await loadSavedCopies()).copies[0]!;

describe('importing a backup file', () => {
  it('restores everything into an empty install', async () => {
    await fillJournal();
    const rows = journalRows();
    const { shelved, folders } = await loadJournal();
    const file = JSON.stringify(await createBackup());

    clearDatabases();
    expect(await loadTrades()).toEqual([]);
    expect(await restoreBackup(file)).toEqual({ added: 5, folders: 1, matches: 1 });

    expect(journalRows()).toEqual(rows);
    const after = await loadJournal();
    expect(after.shelved).toEqual(shelved);
    expect(after.folders).toEqual(folders);
    // The next sync still checks whose journal this is, and reads the whole history.
    expect((await loadSettings()).ownerSteamIdVerified).toBeUndefined();
    expect((await loadSettings()).lastSyncAt).toBeUndefined();
  });

  it('puts every store of the journal in the file, so a new one is not forgotten', async () => {
    await fillJournal();
    const { exportedAt: _at, format: _format, version: _version, ...parts } = await createBackup();
    // Listings are left out on purpose: they are what CSFloat shows right now.
    expect(Object.keys(dump('flipbook')).sort()).toEqual(['folders', 'listings', 'lockedMatches', 'meta', 'placements', 'prices', 'trades']);
    expect(Object.keys(parts).sort()).toEqual([
      'feeRate', 'folders', 'lockedMatches', 'orphansToOther', 'ownerSteamId', 'placements', 'prices', 'rules', 'trades']);
  });

  it('still reads a file from version 0.2.0, with or without prices', async () => {
    const old = {
      format: 'flipbook-backup', version: 1, exportedAt: '2026-01-05T00:00:00Z', feeRate: 0.02, orphansToOther: true,
      rules: [{ kind: 'knife', folderId: 'holds', since: '2026-01-01T00:00:00Z' }], trades: [trade('buy', skin(), '2026-01-01T00:00:00Z')],
      lockedMatches: [], folders: [{ id: 'f', name: 'Kept' }], placements: [['t1', 'f']],
    };
    expect(await restoreBackup(JSON.stringify(old))).toEqual({ added: 1, folders: 1, matches: 0 });
    expect((await loadSettings()).rules).toEqual(old.rules);
  });

  it('adds to a journal without losing what only this device has', async () => {
    const { buys } = await fillJournal();
    const file = JSON.stringify(await createBackup());
    const extra = trade('buy', sticker('Sticker | Mine'), '2026-03-01T00:00:00Z');
    await saveTrades([extra], []);
    await saveFolder({ id: 'mine', name: 'Mine' });
    await placeTrades([extra.id], 'mine');

    await restoreBackup(file);
    expect(await loadTrades()).toHaveLength(6);
    expect((await createBackup()).placements).toContainEqual([extra.id, 'mine']);
    expect((await createBackup()).placements).toContainEqual([buys[0]!.id, HOLDS_ID]);
  });

  it('never leaves one buy paired with two sales', async () => {
    const { buys, sells } = await fillJournal();
    const file = JSON.stringify(await createBackup());
    const other = trade('sell', sticker(), '2026-02-05T00:00:00Z', 95);
    await saveTrades([other], []);
    await unlockMatch(sells[0]!.id);
    await lockMatch({ sellId: other.id, buyId: buys[2]!.id, confidence: 'manual' });

    await restoreBackup(file);
    expect(await loadLockedMatches()).toEqual([{ sellId: sells[0]!.id, buyId: buys[2]!.id, confidence: 'manual' }]);
  });
});

describe('restoring a saved copy', () => {
  it('undoes an import completely, and the undo can be undone', async () => {
    await fillJournal();
    const mine = journalRows();
    const theirs: Backup = {
      ...(await createBackup()), feeRate: 0.01, orphansToOther: true, rules: [{ kind: 'knife', folderId: 'x', since: '2026-01-01T00:00:00Z' }],
      trades: [trade('buy', skin(), '2026-04-01T00:00:00Z')], folders: [{ id: 'x', name: 'X' }, { id: 'gifts', name: 'Renamed' }], placements: [], prices: [],
    };
    await restoreBackup(JSON.stringify(theirs));
    const imported = journalRows();
    expect(imported).not.toEqual(mine);

    const copy = await newestCopy();
    expect(copy).toMatchObject({ reason: 'before-import', trades: 5, folders: 1, handmade: 5 });
    await restoreCopy(copy.id);
    expect(journalRows()).toEqual(mine);

    const undo = (await loadSavedCopies()).copies.find((candidate) => candidate.reason === 'before-restore')!;
    await restoreCopy(undo.id);
    expect(journalRows()).toEqual(imported);
  });

  it('makes the next sync read the whole history again', async () => {
    await fillJournal();
    await restoreBackup(JSON.stringify(await createBackup()));
    await restoreCopy((await newestCopy()).id);
    const settings = await loadSettings();
    expect(settings).toMatchObject({ ownerSteamId: OWNER, ownerSteamIdVerified: true });
    expect(settings.collectionsBackfilled).toBeUndefined();
    expect(settings.lastSyncAt).toBeUndefined();
  });

  it('leaves current listings alone', async () => {
    await fillJournal();
    await restoreBackup(JSON.stringify(await createBackup()));
    await replaceListings([{ id: 'l', priceCents: 1, listedAt: '2026-01-01T00:00:00Z', auction: false, item: skin() }]);
    await restoreCopy((await newestCopy()).id);
    expect(dump('flipbook').listings).toHaveLength(1);
  });

  it('changes nothing when a row cannot be written', async () => {
    await fillJournal();
    const file = await createBackup();
    const before = dump('flipbook');
    const broken = [{ buyId: 'b', confidence: 'manual' }] as unknown as Backup['lockedMatches'];
    await expect(writeJournal({ ...file, trades: [], lockedMatches: broken, settings: (settings) => ({ ...settings, feeRate: 0.5 }) }, { replace: true })).rejects.toThrow('no key');
    expect(dump('flipbook')).toEqual(before);
  });

  it('refuses a copy from another Steam account, or a damaged file, before touching anything', async () => {
    await fillJournal();
    const good = await createBackup();
    await restoreBackup(JSON.stringify(good));
    const copy = await newestCopy();
    await updateSettings({ ownerSteamId: 'someone else' });
    const before = [dump('flipbook'), dump('flipbook-copies')];
    await expect(restoreCopy(copy.id)).rejects.toThrow('different Steam account');
    await expect(restoreBackup(JSON.stringify(good))).rejects.toThrow('different Steam account');
    await expect(restoreBackup(JSON.stringify({ ...good, folders: [{ id: 1 }] }))).rejects.toThrow('incomplete or damaged');
    await expect(restoreBackup(JSON.stringify({ ...good, placements: [null] }))).rejects.toThrow('incomplete or damaged');
    await expect(restoreCopy('gone')).rejects.toThrow('no longer here');
    expect([dump('flipbook'), dump('flipbook-copies')]).toEqual(before);
  });

  it('keeps one copy per journal when going back and forth', async () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-05-01T00:00:00Z');
    await fillJournal();
    const mine = journalRows();
    await restoreBackup(JSON.stringify({ ...(await createBackup()), feeRate: 0.01 }));
    for (let i = 0; i < 12; i++) {
      vi.advanceTimersByTime(60_000);
      const { copies } = await loadSavedCopies();
      await restoreCopy(copies.at(-1)!.id);
    }
    const { copies } = await loadSavedCopies();
    expect(copies.length).toBeLessThanOrEqual(2);
    const texts = await Promise.all(copies.map((copy) => loadCopyText(copy.id)));
    expect(texts.map((text) => (JSON.parse(text!) as Backup).feeRate).sort()).toEqual([0.01, 0.035]);
    expect(journalRows()).toEqual(mine);
  });

  it('does not save a copy of an empty install', async () => {
    await restoreBackup(JSON.stringify({ ...(await createBackup()), feeRate: 0.01 }));
    expect((await loadSavedCopies()).copies).toEqual([]);
  });
});

describe('the copy older versions kept', () => {
  it('can be restored, and moves only once', async () => {
    await fillJournal();
    const mine = journalRows();
    local.set('flipbook:before-import', JSON.stringify(await createBackup()));
    await saveFolder({ id: 'new', name: 'Added since' });

    const [first] = await Promise.all([loadSavedCopies(), loadSavedCopies()]);
    expect(first.copies).toHaveLength(1);
    expect((await loadSavedCopies()).copies).toHaveLength(1);
    expect(local.size).toBe(0);
    await restoreCopy(first.copies[0]!.id);
    expect(journalRows()).toEqual(mine);
  });

  it('stays where it is when it cannot be read', async () => {
    local.set('flipbook:before-import', '{"half":');
    expect((await loadSavedCopies()).copies).toEqual([]);
    expect(local.size).toBe(1);
  });
});

it('never puts sample rows in a backup', async () => {
  const real = trade('buy', sticker(), '2026-01-01T00:00:00Z');
  await saveTrades([{ ...real, id: 'sample-buy-1' }, real], []);
  await placeTrades(['sample-buy-1'], HOLDS_ID);
  await savePrices([{ name: 'made up', priceCents: 1, fetchedAt: '2026-01-01T00:00:00Z' }], '');
  expect(await createBackup()).toMatchObject({ trades: [real], placements: [], prices: [] });
});

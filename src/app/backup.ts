import { BACKUP_FORMAT, BACKUP_VERSION, matchesToDrop, mergeRules, parseBackup, pricesToAdd, tradesToAdd, type Backup } from '../domain/backup';
import { copiesToDrop, countCopy, isEmptyCopy, newestFirst, type AutoBackupStatus, type CopyInfo, type CopyReason } from '../domain/copies';
import { deleteCopy, loadAutoStatus, loadCopies, loadCopyText, saveCopy } from '../io/copyStore';
import {
  loadFolders, loadLockedMatches, loadPlacements, loadPrices, loadSettings, loadTrades, writeJournal,
} from '../io/journalStore';

/** Where the copy made before an import was kept by versions up to 0.2.0. */
const OLD_IMPORT_COPY = 'flipbook:before-import';
/** The phone's made-up rows (mobile/sample) all have ids that start like this. */
const SAMPLE_ID = 'sample-';

/**
 * Everything but what CSFloat says afresh on every sync: listings, and when that last happened.
 * Sample rows are left out, so they can't end up in a real journal.
 */
export async function createBackup(now = new Date()): Promise<Backup> {
  const [settings, trades, lockedMatches, folders, placements, prices] = await Promise.all([
    loadSettings(), loadTrades(), loadLockedMatches(), loadFolders(), loadPlacements(), loadPrices(),
  ]);
  return withoutSample({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    ownerSteamId: settings.ownerSteamId,
    feeRate: settings.feeRate,
    orphansToOther: settings.orphansToOther,
    rules: settings.rules,
    trades,
    lockedMatches,
    folders,
    placements: [...placements],
    prices: [...prices.values()],
  });
}

function withoutSample(backup: Backup): Backup {
  const real = (id: string) => !id.startsWith(SAMPLE_ID);
  if (backup.trades.every((trade) => real(trade.id))) {
    return { ...backup, placements: backup.placements.filter(([tradeId]) => real(tradeId)) };
  }
  return {
    ...backup,
    trades: backup.trades.filter((trade) => real(trade.id)),
    lockedMatches: backup.lockedMatches.filter((match) => real(match.sellId) && real(match.buyId)),
    placements: backup.placements.filter(([tradeId]) => real(tradeId)),
    prices: [],
  };
}

/** The same for two backups that would restore the same journal. Prices don't count: they change by the hour. */
export async function fingerprint({ ownerSteamId, feeRate, orphansToOther, rules, trades, lockedMatches, folders, placements }: Backup): Promise<string> {
  const text = JSON.stringify([ownerSteamId, feeRate, orphansToOther, rules, trades, lockedMatches, folders, placements]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function copyInfo(backup: Backup, reason: CopyReason): Promise<CopyInfo> {
  return { id: crypto.randomUUID(), reason, savedAt: backup.exportedAt, ...countCopy(backup), fingerprint: await fingerprint(backup) };
}

export interface RestoreSummary {
  added: number;
  folders: number;
  matches: number;
}

/** Merges a backup file into this journal. The journal as it was is kept first, as a copy that can be restored. */
export async function restoreBackup(text: string): Promise<RestoreSummary> {
  const backup = parseBackup(text);
  await refuseOtherAccount(backup);
  const before = await createBackup();
  await keepCurrent(before, 'before-import');

  const added = tradesToAdd(await loadTrades(), backup.trades);
  await writeJournal({
    trades: added,
    lockedMatches: backup.lockedMatches,
    unlocked: matchesToDrop(before.lockedMatches, backup.lockedMatches),
    folders: backup.folders,
    placements: backup.placements,
    prices: pricesToAdd(await loadPrices(), backup.prices ?? []),
    settings: (settings) => ({
      ...settings,
      // Left unverified: the next sync checks it against the account signed in to CSFloat.
      ownerSteamId: settings.ownerSteamId ?? backup.ownerSteamId,
      feeRate: backup.feeRate,
      orphansToOther: backup.orphansToOther ?? settings.orphansToOther,
      rules: mergeRules(settings.rules, backup.rules),
    }),
  }, { replace: false });
  return { added: added.length, folders: backup.folders.length, matches: backup.lockedMatches.length };
}

/** Puts the journal back exactly as it was in a saved copy. The journal as it is now is kept first. */
export async function restoreCopy(id: string): Promise<void> {
  const text = await loadCopyText(id);
  if (text === undefined) throw new Error('This copy is no longer here.');
  const backup = withoutSample(parseBackup(text));
  await refuseOtherAccount(backup);
  await keepCurrent(await createBackup(), 'before-restore', id);

  await writeJournal({
    ...backup,
    settings: (settings) => ({
      ...settings,
      ownerSteamId: backup.ownerSteamId ?? settings.ownerSteamId,
      feeRate: backup.feeRate,
      orphansToOther: backup.orphansToOther ?? settings.orphansToOther,
      rules: backup.rules,
      // Trades made since the copy are missing now, so the next sync has to read the whole history.
      collectionsBackfilled: undefined,
      lastSyncAt: undefined,
    }),
  }, { replace: true });
}

async function refuseOtherAccount(backup: Backup): Promise<void> {
  const { ownerSteamId } = await loadSettings();
  if (ownerSteamId && backup.ownerSteamId && ownerSteamId !== backup.ownerSteamId) {
    throw new Error('This backup belongs to a different Steam account.');
  }
}

/** `restoring` is the copy about to be used, which must not be the one that makes room. */
async function keepCurrent(current: Backup, reason: CopyReason, restoring?: string): Promise<void> {
  const info = await copyInfo(current, reason);
  if (isEmptyCopy(info)) return;
  // Already as it is in that copy.
  if ((await loadCopies()).some((copy) => copy.id === restoring && copy.fingerprint === info.fingerprint)) return;
  try {
    await adoptOldImportCopy();
    await saveCopy(info, JSON.stringify(current));
  } catch {
    throw new Error('Could not save a copy of the current journal, so nothing was changed.');
  }
  const safety = (await loadCopies()).filter((copy) => copy.reason !== 'auto');
  // The same journal twice is one copy; going back and forth must not use up the places.
  const twins = safety.filter((copy) => copy.id !== info.id && copy.fingerprint === info.fingerprint);
  const rest = safety.filter((copy) => !twins.includes(copy));
  const drop = [...twins, ...copiesToDrop(rest)].filter((copy) => copy.id !== restoring);
  // The new copy is safe by now; one that won't go is only clutter.
  await Promise.allSettled(drop.map((copy) => deleteCopy(copy.id)));
}

export interface SavedCopies {
  /** Newest first. */
  copies: CopyInfo[];
  auto: AutoBackupStatus;
}

export async function loadSavedCopies(): Promise<SavedCopies> {
  // An unreadable old copy stays where it is; it must not hide the others.
  await adoptOldImportCopy().catch(() => undefined);
  const [copies, auto] = await Promise.all([loadCopies(), loadAutoStatus()]);
  return { copies: newestFirst(copies), auto };
}

/** Moves the one copy older versions kept in localStorage to where it can be restored. */
async function adoptOldImportCopy(): Promise<void> {
  const text = localStorage.getItem(OLD_IMPORT_COPY);
  if (text === null) return;
  let backup: Backup;
  try {
    backup = withoutSample(parseBackup(text));
  } catch {
    return;
  }
  const info = await copyInfo(backup, 'before-import');
  // The fixed id makes two pages doing this at once write the same copy.
  if (!isEmptyCopy(info)) await saveCopy({ ...info, id: `old-import-${info.savedAt}` }, JSON.stringify(backup));
  localStorage.removeItem(OLD_IMPORT_COPY);
}

import { BACKUP_FORMAT, BACKUP_VERSION, mergeRules, parseBackup, pricesToAdd, tradesToAdd, type Backup } from '../domain/backup';
import {
  loadFolders, loadLockedMatches, loadPlacements, loadPrices, loadSettings, loadTrades,
  lockMatch, placeTrades, saveFolder, savePrices, saveTrades, updateSettings,
} from '../io/journalStore';

export async function createBackup(now = new Date()): Promise<Backup> {
  const [settings, trades, lockedMatches, folders, placements, prices] = await Promise.all([
    loadSettings(), loadTrades(), loadLockedMatches(), loadFolders(), loadPlacements(), loadPrices(),
  ]);
  return {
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
  };
}

export interface RestoreSummary {
  added: number;
  folders: number;
  matches: number;
}

/** Merges a backup file into this journal. The journal as it was is kept first, under `flipbook:before-import`. */
export async function restoreBackup(text: string): Promise<RestoreSummary> {
  const backup = parseBackup(text);
  const settings = await loadSettings();
  if (settings.ownerSteamId && backup.ownerSteamId && settings.ownerSteamId !== backup.ownerSteamId) {
    throw new Error('This backup belongs to a different Steam account.');
  }
  const before = await createBackup();
  try {
    localStorage.setItem('flipbook:before-import', JSON.stringify(before));
  } catch {
    throw new Error('Could not save a copy of the current journal, so nothing was imported.');
  }

  const added = tradesToAdd(before.trades, backup.trades);
  await saveTrades(added, []);
  for (const folder of backup.folders) await saveFolder(folder);
  const byFolder = new Map<string, string[]>();
  for (const [tradeId, folderId] of backup.placements) byFolder.set(folderId, [...(byFolder.get(folderId) ?? []), tradeId]);
  for (const [folderId, tradeIds] of byFolder) await placeTrades(tradeIds, folderId);
  for (const match of backup.lockedMatches) await lockMatch(match);
  await savePrices(pricesToAdd(await loadPrices(), backup.prices ?? []), '');
  await updateSettings({
    feeRate: backup.feeRate,
    orphansToOther: backup.orphansToOther,
    rules: mergeRules(settings.rules, backup.rules),
  });
  return { added: added.length, folders: backup.folders.length, matches: backup.lockedMatches.length };
}

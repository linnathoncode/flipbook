/** The journal as one file, for moving what only lives in this browser (folders, rules, matches) to another device. */
import type { Folder, FolderRule } from './folders';
import type { PriceQuote } from './prices';
import type { Match, Trade } from './types';

export const BACKUP_FORMAT = 'flipbook-backup';
export const BACKUP_VERSION = 1;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  ownerSteamId?: string;
  feeRate: number;
  orphansToOther: boolean;
  rules: FolderRule[];
  trades: Trade[];
  lockedMatches: Match[];
  folders: Folder[];
  /** [tradeId, folderId] */
  placements: [string, string][];
  /** Saved market prices; each shows its age, so old ones are harmless. */
  prices?: PriceQuote[];
}

export function parseBackup(text: string): Backup {
  let data: Partial<Backup>;
  try {
    data = JSON.parse(text) as Partial<Backup>;
  } catch {
    throw new Error('This file is not a flipbook backup.');
  }
  if (data?.format !== BACKUP_FORMAT) throw new Error('This file is not a flipbook backup.');
  if (data.version !== BACKUP_VERSION) throw new Error('This backup is from a different flipbook version. Update both and export again.');
  const lists = [data.trades, data.lockedMatches, data.folders, data.placements, data.rules];
  const complete = lists.every(Array.isArray) && typeof data.feeRate === 'number'
    && data.trades!.every((trade) => typeof trade?.id === 'string' && typeof trade.priceCents === 'number' && typeof trade.item?.marketHashName === 'string');
  if (!complete) throw new Error('This backup is incomplete or damaged.');
  return data as Backup;
}

/**
 * Trades this device lacks are added; ones it has are kept, since its own sync is at least as fresh.
 * Everything the user arranged by hand comes from the backup.
 */
export function tradesToAdd(have: Trade[], incoming: Trade[]): Trade[] {
  const ids = new Set(have.map((trade) => trade.id));
  return incoming.filter((trade) => !ids.has(trade.id));
}

/** Whichever device priced an item last is right. */
export function pricesToAdd(have: Map<string, PriceQuote>, incoming: PriceQuote[]): PriceQuote[] {
  return incoming.filter((quote) => (have.get(quote.name)?.fetchedAt ?? '') < quote.fetchedAt);
}

export function mergeRules(have: FolderRule[], incoming: FolderRule[]): FolderRule[] {
  const kinds = new Set(incoming.map((rule) => rule.kind));
  return [...have.filter((rule) => !kinds.has(rule.kind)), ...incoming];
}

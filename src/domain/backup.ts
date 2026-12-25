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
  const texts = (...values: unknown[]) => values.every((value) => typeof value === 'string');
  const complete = lists.every(Array.isArray) && Number.isFinite(data.feeRate)
    && data.trades!.every((trade) => texts(trade?.id, trade?.at, trade?.item?.marketHashName) && Number.isFinite(trade.priceCents) && (trade.side === 'buy' || trade.side === 'sell'))
    && data.lockedMatches!.every((match) => texts(match?.sellId, match?.buyId))
    && data.folders!.every((folder) => texts(folder?.id, folder?.name))
    && data.placements!.every((placement) => Array.isArray(placement) && texts(placement[0], placement[1]))
    && data.rules!.every((rule) => texts(rule?.kind, rule?.folderId, rule?.since))
    && (data.prices === undefined || (Array.isArray(data.prices) && data.prices.every((quote) => texts(quote?.name, quote?.fetchedAt))));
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

/**
 * This device's hand-made matches that use a buy the backup pairs with another sale.
 * Keeping both would count that buy twice.
 */
export function matchesToDrop(have: Match[], incoming: Match[]): string[] {
  const sellByBuy = new Map(incoming.map((match) => [match.buyId, match.sellId]));
  return have.filter((match) => (sellByBuy.get(match.buyId) ?? match.sellId) !== match.sellId).map((match) => match.sellId);
}

/** Whichever device priced an item last is right. */
export function pricesToAdd(have: Map<string, PriceQuote>, incoming: PriceQuote[]): PriceQuote[] {
  return incoming.filter((quote) => (have.get(quote.name)?.fetchedAt ?? '') < quote.fetchedAt);
}

export function mergeRules(have: FolderRule[], incoming: FolderRule[]): FolderRule[] {
  const kinds = new Set(incoming.map((rule) => rule.kind));
  return [...have.filter((rule) => !kinds.has(rule.kind)), ...incoming];
}

/** Which saved copies of the journal are worth keeping, and when the next automatic one is due. */
import type { Backup } from './backup';

export type CopyReason = 'auto' | 'before-import' | 'before-restore';

/** A file an automatic backup wrote outside the app. `ref` is what the browser or phone knows it by. */
export interface BackupFile {
  ref: string;
  name: string;
}

export interface CopyInfo {
  id: string;
  reason: CopyReason;
  /** When the journal looked like this. */
  savedAt: string;
  trades: number;
  folders: number;
  /** Everything a sync can't bring back: folders, moved trades, hand-made matches and rules. */
  handmade: number;
  /** Equal for two copies that hold the same journal. */
  fingerprint: string;
  file?: BackupFile;
}

export interface AutoBackupStatus {
  /** Why the most recent automatic backup failed; cleared by the next one that works. */
  error?: string;
  failedAt?: string;
}

export const KEEP_COPIES = 5;

const HOUR_MS = 60 * 60 * 1000;
/** A little under a day, so opening flipbook at the same time every day gives a backup every day. */
export const BACKUP_EVERY_MS = 20 * HOUR_MS;
/** A backup that failed is tried again, but not at every sync. */
export const RETRY_AFTER_MS = 6 * HOUR_MS;

export function countCopy({ trades, folders, placements, lockedMatches, rules }: Backup): Pick<CopyInfo, 'trades' | 'folders' | 'handmade'> {
  return {
    trades: trades.length,
    folders: folders.length,
    handmade: folders.length + placements.length + lockedMatches.length + rules.length,
  };
}

/** A new install has nothing to lose, so there is nothing to save. */
export const isEmptyCopy = ({ trades, handmade }: Pick<CopyInfo, 'trades' | 'handmade'>): boolean => trades === 0 && handmade === 0;

export function newestFirst(copies: CopyInfo[]): CopyInfo[] {
  return [...copies].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/** The copies that have enough newer ones to stand in for them. */
export function copiesToDrop(copies: CopyInfo[], keep = KEEP_COPIES): CopyInfo[] {
  const sorted = newestFirst(copies);
  return sorted.filter((copy, index) => sorted.slice(0, index).filter((newer) => standsInFor(newer, copy)).length >= keep);
}

/** A nearly empty journal must not push out a full one, however many copies of it there are. */
function standsInFor(newer: CopyInfo, older: CopyInfo): boolean {
  return newer.trades * 2 >= older.trades && newer.handmade * 2 >= older.handmade;
}

export function isBackupDue(newest: CopyInfo | undefined, status: AutoBackupStatus, now: Date): boolean {
  if (status.failedAt && isWithin(status.failedAt, RETRY_AFTER_MS, now)) return false;
  return !newest || !isWithin(newest.savedAt, BACKUP_EVERY_MS, now);
}

/** A time in the future means the clock was changed; waiting for it could mean waiting for years. */
function isWithin(iso: string, span: number, now: Date): boolean {
  const age = now.getTime() - Date.parse(iso);
  return age >= 0 && age < span;
}

/** "flipbook auto backup 2026-12-25 1830.json", in local time. */
export function backupFileName(now: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
  return `flipbook auto backup ${day} ${two(now.getHours())}${two(now.getMinutes())}.json`;
}

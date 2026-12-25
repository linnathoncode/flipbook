import { backupFileName, copiesToDrop, isBackupDue, isEmptyCopy, newestFirst, type BackupFile, type CopyInfo } from '../domain/copies';
import { deleteCopy, loadAutoStatus, loadCopies, saveAutoStatus, saveCopy } from '../io/copyStore';
import { copyInfo, createBackup } from './backup';
import { errorText } from './sync';

/** Where automatic backups go: a folder that outlives the extension or the app. */
export interface BackupFolder {
  save(name: string, text: string): Promise<BackupFile>;
  /** Only ever gets files `save` returned. One that's already gone counts as removed. */
  remove(file: BackupFile): Promise<void>;
}

export interface AutoBackupOptions {
  /** Try again now after a failure, instead of waiting. */
  retry?: boolean;
  now?: Date;
}

let running: Promise<boolean> | undefined;

/**
 * Writes a backup file if a day has passed and something changed. Never throws: a failure is stored
 * for Settings to show, so it can't get in the way of a sync. Returns whether there's something new to show.
 */
export function autoBackup(folder: BackupFolder, options: AutoBackupOptions = {}): Promise<boolean> {
  running ??= backUp(folder, options)
    .catch(async (cause: unknown) => {
      await saveAutoStatus({ error: errorText(cause), failedAt: (options.now ?? new Date()).toISOString() }).catch(() => undefined);
      return true;
    })
    .finally(() => {
      running = undefined;
    });
  return running;
}

async function backUp(folder: BackupFolder, { retry = false, now = new Date() }: AutoBackupOptions): Promise<boolean> {
  const [copies, status] = await Promise.all([loadAutoCopies(), loadAutoStatus()]);
  if (!isBackupDue(copies[0], retry ? {} : status, now)) return false;

  const backup = await createBackup(now);
  const info = await copyInfo(backup, 'auto');
  if (isEmptyCopy(info) || info.fingerprint === copies[0]?.fingerprint) {
    if (!status.error) return false;
    // What failed to save is gone or back to how the last backup has it.
    await saveAutoStatus({});
    return true;
  }

  const text = JSON.stringify(backup);
  const file = await folder.save(backupFileName(now), text);
  try {
    await saveCopy({ ...info, file }, text);
  } catch (cause) {
    // Without a record of it, this file could never be cleaned up.
    await folder.remove(file).catch(() => undefined);
    throw cause;
  }
  await saveAutoStatus({});
  await dropOld(folder);
  return true;
}

/** The new backup is safe by now, so an old file that won't go is left for next time. */
async function dropOld(folder: BackupFolder): Promise<void> {
  for (const copy of copiesToDrop(await loadAutoCopies())) {
    try {
      if (copy.file) await folder.remove(copy.file);
      await deleteCopy(copy.id);
    } catch {
      // Tried again after the next backup.
    }
  }
}

async function loadAutoCopies(): Promise<CopyInfo[]> {
  return newestFirst((await loadCopies()).filter((copy) => copy.reason === 'auto'));
}

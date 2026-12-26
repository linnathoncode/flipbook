import { useCallback, useEffect, useState } from 'react';
import { loadSavedCopies, restoreCopy, type SavedCopies as Saved } from '../../app/backup';
import { onJournalUpdated } from '../../app/messages';
import { errorText } from '../../app/sync';
import type { CopyInfo, CopyReason } from '../../domain/copies';
import { formatDateTime, plural } from '../format';

const REASON: Record<CopyReason, string> = {
  auto: 'Automatic',
  'before-import': 'Before an import',
  'before-restore': 'Before a restore',
};

/** Loads the saved copies, and again whenever the journal or the backups change. */
export function useSavedCopies() {
  const [saved, setSaved] = useState<Saved>();
  const [error, setError] = useState<string>();
  const reload = useCallback(async () => {
    try {
      setSaved(await loadSavedCopies());
      setError(undefined);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);
  useEffect(() => {
    void reload();
    return onJournalUpdated(() => void reload());
  }, [reload]);
  return { saved, error, reload };
}

export function AutoBackupStatus({ saved, onRetry, onRetried }: { saved?: Saved; onRetry: () => Promise<void>; onRetried: () => Promise<void> }) {
  const [retrying, setRetrying] = useState(false);
  if (!saved) return null;
  const last = saved.copies.find((copy) => copy.reason === 'auto');

  const retry = async () => {
    setRetrying(true);
    // How it went is stored with the copies, so reloading them shows it.
    await onRetry().catch(() => undefined);
    await onRetried();
    setRetrying(false);
  };

  return (
    <div className="backup-status">
      <span className="hint">{last ? `Last file: ${formatDateTime(last.savedAt)}` : 'No file yet.'}</span>
      {saved.auto.error && (
        <>
          <span className="sync-error" role="status">The latest one failed: {saved.auto.error}</span>
          <button className="btn" onClick={() => void retry()} disabled={retrying}>Try again</button>
        </>
      )}
    </div>
  );
}

interface CopyListProps {
  saved?: Saved;
  error?: string;
  /** A sync writes to the journal too, so the two take turns. */
  blocked: boolean;
  onRestored: () => void;
}

export function CopyList({ saved, error, blocked, onRestored }: CopyListProps) {
  const [status, setStatus] = useState<string>();
  const [restoring, setRestoring] = useState(false);

  const restore = async (copy: CopyInfo) => {
    const when = formatDateTime(copy.savedAt);
    if (!window.confirm(`Put the journal back to ${when}, with ${contents(copy)}? What you have now is replaced, and kept in this list as a copy.`)) return;
    setRestoring(true);
    try {
      await restoreCopy(copy.id);
      setStatus(`Restored the copy from ${when}. The next sync adds any newer trades.`);
    } catch (cause) {
      setStatus(`Restore failed: ${errorText(cause)}`);
    }
    setRestoring(false);
    onRestored();
  };

  return (
    <div className="copies">
      {error && <p className="hint" role="alert">Could not read the saved copies: {error}</p>}
      {saved?.copies.length === 0 && <span className="hint">No copies yet.</span>}
      {saved && saved.copies.length > 0 && (
        <ul className="rules">
          {saved.copies.map((copy) => (
            <li key={copy.id}>
              <span>
                {formatDateTime(copy.savedAt)}
                <span className="hint copy-contents">{REASON[copy.reason]}, {contents(copy)}</span>
              </span>
              <button className="btn ghost" onClick={() => void restore(copy)} disabled={blocked || restoring} aria-label={`Restore the copy from ${formatDateTime(copy.savedAt)}`}>Restore</button>
            </li>
          ))}
        </ul>
      )}
      {status && <p className="hint" role="status">{status}</p>}
    </div>
  );
}

const contents = ({ trades, folders }: CopyInfo) => `${plural(trades, 'trade')}${folders > 0 ? ` and ${plural(folders, 'folder')}` : ''}`;

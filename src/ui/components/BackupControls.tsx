import { useRef, useState, type ChangeEvent } from 'react';
import { createBackup, restoreBackup } from '../../app/backup';
import { errorText } from '../../app/sync';
import { plural } from '../format';

export function BackupControls({ onChange }: { onChange: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string>();

  const download = async () => {
    try {
      const backup = await createBackup();
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
      Object.assign(document.createElement('a'), { href: url, download: `flipbook backup ${backup.exportedAt.slice(0, 10)}.json` }).click();
      URL.revokeObjectURL(url);
      setStatus(`Backed up ${plural(backup.trades.length, 'trade')}.`);
    } catch (cause) {
      setStatus(`Backup failed: ${errorText(cause)}`);
    }
  };

  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) return;
    try {
      const { added, folders, matches } = await restoreBackup(await chosen.text());
      setStatus(`Imported. Added ${plural(added, 'trade')}; applied ${plural(folders, 'folder')} and ${matches} hand-made ${matches === 1 ? 'match' : 'matches'}.`);
      onChange();
    } catch (cause) {
      setStatus(`Import failed: ${errorText(cause)}`);
    }
  };

  return (
    <>
      <button className="btn" onClick={download}>Download backup</button>{' '}
      <button className="btn" onClick={() => file.current?.click()}>Import backup</button>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={restore} />
      {status && <p className="hint" role="status">{status}</p>}
    </>
  );
}

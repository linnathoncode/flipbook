import type { ChangeEvent, ReactNode } from 'react';
import { retryAutoBackup } from '../../app/messages';
import { removeRule, setOrphansToOther, updateFeeRate } from '../../app/actions';
import type { Folder, FolderRule } from '../../domain/folders';
import { KIND_PLURAL } from '../../domain/itemKinds';
import { formatDate } from '../format';
import { TitleBar, type SyncProps } from './TitleBar';

const PERCENT = 100;

export type WideLayout = 'adaptive' | 'centered';
import { AppUpdateRow } from './AppUpdateRow';
import { useAppUpdate } from '../useAppUpdate';
import { BackupControls } from './BackupControls';
import { AutoBackupStatus, CopyList, useSavedCopies } from './SavedCopies';

interface Props {
  wideLayout: WideLayout;
  onWideLayoutChange: (layout: WideLayout) => void;
  feeRate: number;
  rules: FolderRule[];
  orphansToOther: boolean;
  listingsError?: string;
  ordersError?: string;
  folders: Folder[];
  sync: SyncProps;
  onChange: () => void;
}

export function SettingsPanel({ wideLayout, onWideLayoutChange, feeRate, rules, orphansToOther, listingsError, ordersError, folders, sync, onChange }: Props) {
  const onFeeChange = (event: ChangeEvent<HTMLInputElement>) => {
    const percent = Number(event.target.value);
    if (Number.isFinite(percent) && percent >= 0) void updateFeeRate(percent / PERCENT).then(onChange);
  };
  const phone = document.documentElement.dataset.mobile !== undefined;
  const copies = useSavedCopies();
  const update = useAppUpdate();
  const onJournalReplaced = () => {
    onChange();
    void copies.reload();
  };
  const folderName = (id: string) => folders.find((folder) => folder.id === id)?.name ?? 'a deleted folder';

  return (
    <>
      <header className="top">
        <TitleBar title="Settings" {...sync} />
      </header>
      <div className="page settings">
        {update && <AppUpdateRow state={update} />}
        {!phone && <Row title="Wide-screen layout" hint="Adaptive fills the window. Centered keeps the workspace within 1,680 px.">
          <div className="seg" role="group" aria-label="Wide-screen layout">
            <button type="button" aria-pressed={wideLayout === 'adaptive'} onClick={() => onWideLayoutChange('adaptive')}>Adaptive</button>
            <button type="button" aria-pressed={wideLayout === 'centered'} onClick={() => onWideLayoutChange('centered')}>Centered</button>
          </div>
        </Row>}
        <Row
          title="Sync with CSFloat"
          hint={phone
            ? "Happens when you open flipbook and when you tap Sync now. It reads your history through your CSFloat sign-in, which stays on this phone. You type your password only on Steam's own page."
            : "Happens on its own whenever a CSFloat tab loads, every 30 minutes while one is open, and when you open flipbook. It reads your history through the tab you're logged in to. flipbook never sees your password or an API key."}
        >
          <button className="btn" onClick={sync.onSync} disabled={sync.syncState.kind === 'syncing' || sync.rowPricing}>Sync now</button>
        </Row>
        {phone && (
          <Row title="CSFloat sign-in" hint="Signing out keeps your journal on this phone. With sample data showing, this removes the samples so you can sign in.">
            <button className="btn" onClick={() => window.dispatchEvent(new Event('flipbook:sign-out'))}>Sign out or remove samples</button>
          </Row>
        )}
        {listingsError && (
          <Row title="Listings" hint={`Your trades synced, but flipbook could not read what you have listed, so the Listed tags may be out of date. CSFloat said: ${listingsError}`}>
            <span className="hint">Tries again on the next sync.</span>
          </Row>
        )}
        {ordersError && (
          <Row title="Buy orders" hint={`Your trades synced, but flipbook could not read your buy orders, so it can't tell when a cancelled sale drops one. The reason: ${ordersError}`}>
            <span className="hint">Tries again on the next sync.</span>
          </Row>
        )}
        <Row title="Seller fee" hint="Taken off every sale. CSFloat charges 2% today; its terms allow up to 5%.">
          <label className="fee">
            <input className="search" type="number" min={0} max={50} step={0.1} key={feeRate} defaultValue={+(feeRate * PERCENT).toFixed(2)} onBlur={onFeeChange} aria-label="Seller fee in percent" />
            <span>%</span>
          </label>
        </Row>
        <Row
          title="Sales with no buy on record"
          hint="Things you got outside CSFloat or before your history starts. Putting them in Other keeps them out of your flip totals."
        >
          <label className="check">
            <input type="checkbox" checked={orphansToOther} onChange={(event) => void setOrphansToOther(event.target.checked).then(onChange)} />
            Put them in Other
          </label>
        </Row>
        <Row
          title="Folder rules"
          hint="After you move items of one type into a folder, flipbook offers to send new buys of that type there too. Items already on your sheets stay where they are."
        >
          {rules.length === 0 ? (
            <span className="hint">No rules yet.</span>
          ) : (
            <ul className="rules">
              {rules.map((rule) => (
                <li key={rule.kind}>
                  <span>
                    New {KIND_PLURAL[rule.kind].toLowerCase()} go to {folderName(rule.folderId)}
                    <span className="hint"> since {formatDate(rule.since)}</span>
                  </span>
                  <button className="btn ghost" onClick={() => void removeRule(rule.kind).then(onChange)}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row title="Backup" hint="One file with your trades, folders, rules, hand-made matches and seller fee, for moving to another device. Importing adds to what is here.">
          <BackupControls onChange={onJournalReplaced} />
        </Row>
        {retryAutoBackup && (
          <Row
            title="Automatic backups"
            hint={'At most once a day, when something changed, flipbook saves a backup file to "flipbook backups" in your phone\'s Download folder and keeps the last few. The files stay if you uninstall the app; use Import backup to read one back.'}
          >
            <AutoBackupStatus saved={copies.saved} onRetry={retryAutoBackup} onRetried={copies.reload} />
          </Row>
        )}
        <Row title="Restore a copy" hint={`Puts the whole journal back to ${phone ? 'an earlier day, or to just before an import' : 'how it was just before an import or a restore'}. These copies are kept ${phone ? 'on this phone' : 'in this browser'} and are deleted with flipbook.`}>
          <CopyList saved={copies.saved} error={copies.error} blocked={sync.syncState.kind === 'syncing'} onRestored={onJournalReplaced} />
        </Row>
        {!update && (
          <Row title="Version" hint={phone ? 'Installing a newer APK over this one keeps your journal.' : 'Updates from the Chrome Web Store install on their own and keep your journal.'}>
            <span className="count">{__APP_VERSION__}</span>
          </Row>
        )}
      </div>
    </>
  );
}

function Row({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="settings-row">
      <div>
        <h2>{title}</h2>
        <p className="note flush">{hint}</p>
      </div>
      <div className="settings-action">{children}</div>
    </section>
  );
}

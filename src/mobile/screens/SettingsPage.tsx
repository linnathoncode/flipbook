import { useState } from 'react';
import { exportWorkbook } from '../../app/actions';
import { errorText } from '../../app/sync';
import { SettingsPanel } from '../../ui/components/SettingsPanel';
import type { Journal } from '../../app/actions';
import type { SyncProps } from '../../ui/components/TitleBar';
import { Glyph } from '../../ui/components/Glyph';
import { Page } from './parts';

const EXPORT_FILE_NAME = 'cs trades.xlsx';

interface Props {
  journal: Journal;
  sync: SyncProps;
  onBack: () => void;
  onBuyNext: () => void;
  onChange: () => Promise<void>;
}

/** Settings, and the two things used too rarely for a tab: Buy next and the spreadsheet. */
export function SettingsPage({ journal, sync, onBack, onBuyNext, onChange }: Props) {
  const { settings, folders, orders } = journal;
  return (
    <Page label="Settings" onBack={onBack}>
      <SettingsPanel
        wideLayout="adaptive"
        onWideLayoutChange={() => undefined}
        feeRate={settings.feeRate}
        rules={settings.rules}
        orphansToOther={settings.orphansToOther}
        listingsError={settings.listingsError}
        ordersError={orders.error}
        folders={folders}
        sync={sync}
        onChange={() => void onChange()}
      />
      <div className="tools">
        <button type="button" className="line" onClick={onBuyNext}><span>Buy next <span className="quiet">items to put orders on or snipe</span></span><Glyph name="next" /></button>
        <ExportLine />
      </div>
    </Page>
  );
}

/** Shares the Flips sheet in the tracker's layout, with live formulas. */
function ExportLine() {
  const [status, setStatus] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const share = async () => {
    setStatus({ busy: true });
    try {
      const url = URL.createObjectURL(await exportWorkbook());
      Object.assign(document.createElement('a'), { href: url, download: EXPORT_FILE_NAME }).click();
      URL.revokeObjectURL(url);
      setStatus({ busy: false });
    } catch (cause) {
      setStatus({ busy: false, error: `Export failed: ${errorText(cause)}` });
    }
  };
  return (
    <>
      <button type="button" className="line" disabled={status.busy} onClick={() => void share()}><span>{status.busy ? 'Building the spreadsheet…' : 'Export your flips'} {!status.busy && <span className="quiet">as a spreadsheet</span>}</span><Glyph name="out" /></button>
      {status.error && <p className="export-error" role="alert">{status.error}</p>}
    </>
  );
}

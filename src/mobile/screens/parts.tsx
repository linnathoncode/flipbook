/** The pieces every phone screen is built from. */
import type { CSSProperties, ReactNode } from 'react';
import type { SheetRow } from '../../domain/listFilters';
import type { Item } from '../../domain/types';
import { Icon } from '../../ui/components/Icon';
import { Signal } from '../../ui/components/Signal';
import { SteamImage } from '../../ui/components/SheetCells';
import type { SyncProps } from '../../ui/components/TitleBar';
import { formatTimeAgo } from '../../ui/format';
import { rarityColor } from '../../ui/rarity';
import { phoneName, rowFigure, rowMark, rowStatus, shortAgo, type Figure } from '../../ui/itemWords';
import { RowMark } from '../../ui/components/RowMark';
import { Glyph } from '../../ui/components/Glyph';

export function Picture({ item, large = false }: { item: Item; large?: boolean }) {
  return (
    <span className={large ? 'pic large' : 'pic'} style={{ '--r': rarityColor(item) ?? 'var(--rule-strong)' } as CSSProperties} aria-hidden="true">
      <SteamImage iconUrl={item.iconUrl} width={large ? 512 : 128} height={large ? 384 : 96} />
    </span>
  );
}

interface ItemRowProps {
  row: SheetRow;
  now: Date;
  figure: Figure;
  isNew?: boolean;
  /** In Holds, where an item isn't waiting to be listed. */
  kept?: boolean;
  /** The longest hold in the list, which the others are measured against. */
  longest?: number;
  onOpen: () => void;
  /** Holding a row picks it, and then taps pick more. */
  onHold?: () => void;
  picking?: boolean;
  picked?: boolean;
}

export function ItemRow({ row, now, figure, isNew, kept, longest, onOpen, onHold, picking, picked }: ItemRowProps) {
  const name = phoneName(row.item, (row.sell ?? row.buy)?.source);
  const status = rowStatus(row, now, kept);
  const { text, tone, icon } = rowFigure(row, figure);
  return (
    <button type="button" className="item-row" aria-pressed={picking ? Boolean(picked) : undefined} onClick={onOpen}
      aria-label={[name.main, name.kind, status.text, icon ? `${icon} for ${text}` : text, isNew && 'new since you last looked'].filter(Boolean).join(', ')}
      onContextMenu={onHold && ((event) => {
        event.preventDefault();
        onHold();
      })}>
      <span className="pic-slot">
        <Picture item={row.item} />
        {picked && <span className="picked"><Glyph name="check" /></span>}
      </span>
      <span className="item-words">
        <span className="item-name">{name.main}{isNew && <i className="new-dot" />}</span>
        <span className="item-sub"><span>{name.kind}</span><RowMark mark={rowMark(row, now, kept)} share={(row.held ?? 0) / (longest || 1)} /></span>
      </span>
      <span className={`figure ${tone}`}>{icon && <Glyph name={icon} />}{text}</span>
    </button>
  );
}

/** How long ago it synced. Pressing it syncs. */
export function SyncButton({ sync, now }: { sync: SyncProps; now: Date }) {
  const { syncState, lastSyncAt, rowPricing, onSync } = sync;
  const busy = syncState.kind === 'syncing';
  return (
    <button type="button" className="sync-btn" onClick={onSync} disabled={busy || rowPricing}>
      <span className="sr" role="status">{busy ? 'Syncing with CSFloat' : lastSyncAt ? `Synced ${formatTimeAgo(lastSyncAt)}. Sync now` : 'Not synced yet. Sync now'}</span>
      {busy ? <Signal /> : <><Glyph name="sync" />{lastSyncAt && <span aria-hidden="true">{shortAgo(lastSyncAt, now)}</span>}</>}
    </button>
  );
}

/** Why the last sync didn't finish, which needs words. */
export function SyncProblem({ sync: { syncState, lastSyncError, onSync } }: { sync: SyncProps }) {
  const error = syncState.kind === 'syncing' ? undefined : syncState.kind === 'failed' ? syncState.error : lastSyncError;
  return error ? <button type="button" className="sync-problem" onClick={onSync}>Sync didn't finish: {error} Tap to try again.</button> : null;
}

/** A page that opens over the tabs. */
export function Page({ label, onBack, end, children }: { label: string; onBack: () => void; end?: ReactNode; children: ReactNode }) {
  return (
    <section className="over-page" aria-label={label}>
      <div className="page-bar">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back"><Glyph name="back" /></button>
        {end}
      </div>
      {children}
    </section>
  );
}

export function SettingsButton({ onClick, updateReady }: { onClick: () => void; updateReady: boolean }) {
  return (
    <button type="button" className="icon-btn" onClick={onClick} aria-label={updateReady ? 'Settings, update available' : 'Settings'}>
      <Icon name="settings" />
      {updateReady && <i className="update-dot" aria-hidden="true" />}
    </button>
  );
}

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
import { phoneName, rowFigure, rowStatus, type Figure } from '../words';

const glyphs = {
  today: <path d="M9 6h11M9 12h11M9 18h7M4.500 6h.01M4.500 12h.01M4.500 18h.01" />,
  items: <path d="m4 8 8-4 8 4v8l-8 4-8-4zm0 0 8 4 8-4m-8 4v8" />,
  profit: <path d="M4 20h16M7 16v-5m5 5V5m5 11V9" />,
  back: <path d="m15 5-7 7 7 7" />,
  out: <path d="M8 16 17 7M9 7h8v8" />,
  move: <path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm6 6h5m0 0-2-2m2 2-2 2" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12 5 5 9-10" />,
  next: <path d="m9 5 7 7-7 7" />,
  sync: <path d="M19 8a8 8 0 0 0-14-1m0-3v3.500h3.500M5 16a8 8 0 0 0 14 1m0 3v-3.500h-3.500" />,
} as const;

export function Glyph({ name }: { name: keyof typeof glyphs }) {
  return <svg className="glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{glyphs[name]}</svg>;
}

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
  onOpen: () => void;
  /** Holding a row picks it, and then taps pick more. */
  onHold?: () => void;
  picking?: boolean;
  picked?: boolean;
}

export function ItemRow({ row, now, figure, isNew, kept, onOpen, onHold, picking, picked }: ItemRowProps) {
  const name = phoneName(row.item, (row.sell ?? row.buy)?.source);
  const status = rowStatus(row, now, kept);
  const { text, tone } = rowFigure(row, figure);
  return (
    <button type="button" className="item-row" aria-pressed={picking ? Boolean(picked) : undefined} onClick={onOpen}
      onContextMenu={onHold && ((event) => {
        event.preventDefault();
        onHold();
      })}>
      <span className="pic-slot">
        <Picture item={row.item} />
        {picked && <span className="picked"><Glyph name="check" /></span>}
      </span>
      <span className="item-words">
        <span className="item-name">{name.main}{isNew && <i className="new-dot" role="img" aria-label="New since you last looked" />}</span>
        <span className="item-sub">{name.kind && `${name.kind}, `}<span className={status.tone}>{status.text}</span></span>
      </span>
      <span className={`figure ${tone}`}>{text}</span>
    </button>
  );
}

/** When it last synced, or why it couldn't. Pressing it syncs. */
export function SyncLine({ sync }: { sync: SyncProps }) {
  const { syncState, lastSyncAt, lastSyncError, rowPricing, onSync } = sync;
  if (syncState.kind === 'syncing') return <p className="sync-line has-signal" role="status"><Signal /> Syncing with CSFloat</p>;
  const error = syncState.kind === 'failed' ? syncState.error : lastSyncError;
  return (
    <button type="button" className={error ? 'sync-line failed' : 'sync-line'} onClick={onSync} disabled={rowPricing}>
      <Glyph name="sync" />
      <span role="status">{error ? `Sync didn't finish: ${error} Tap to try again.` : lastSyncAt ? `Synced ${formatTimeAgo(lastSyncAt)}` : 'Not synced with CSFloat yet'}</span>
    </button>
  );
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

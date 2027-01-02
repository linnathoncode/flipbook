import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { deleteFolder, renameFolder } from '../../app/actions';
import { HOLDS_ID, isDefaultFolder, OTHER_ID, type Folder } from '../../domain/folders';
import { activeFilterCount, EMPTY_FILTER, filterRows, isUnfiltered, selectionProfit, sortRows, totalRows, type ListFilter, type SheetRow, type Sort } from '../../domain/listFilters';
import { isWin } from '../../domain/profit';
import { byStage, stageOf } from '../../domain/today';
import { Icon } from '../../ui/components/Icon';
import { Filters, sheetSortAvailable, SORT_OPTIONS } from '../../ui/components/SheetScreen';
import { signClass } from '../../ui/components/shared';
import type { SyncProps } from '../../ui/components/TitleBar';
import { formatMoney, formatSignedMoney, formatTimeAgo, plural } from '../../ui/format';
import { usePreference } from '../../ui/usePreference';
import { useBack } from '../back';
import { FIGURE_LABEL, FIGURES, type Figure, type ListKind } from '../words';
import { Split } from './charts';
import { FlipTotals } from './FlipTotals';
import { RowList } from './RowList';
import { Glyph } from './Glyph';

/** Open and sold items of the Flips sheet are separate lists here; every folder is one list. */
export type ListId = 'open' | 'sold' | (string & {});

export interface ItemList {
  id: ListId;
  name: string;
  kind: ListKind;
  rows: SheetRow[];
  folder?: Folder;
}

/** What picking does to rows, shared with the item page. */
export interface RowActions {
  onMoveSoldToFlips: (rows: SheetRow[]) => void;
}

interface Props extends RowActions {
  lists: ItemList[];
  listId: ListId;
  onList: (id: ListId) => void;
  filter: ListFilter;
  onFilter: (filter: ListFilter) => void;
  now: Date;
  since?: string;
  sync: SyncProps;
  picked: ReadonlySet<string>;
  onPick: (keys: ReadonlySet<string>) => void;
  onMove: () => void;
  onOpen: (row: SheetRow) => void;
  onChange: () => Promise<void>;
}

/** `stage` is the phone's own order: listed, ready, then locked. */
type PhoneSort = Sort | 'stage';
const STAGE = 'stage';

const DEFAULT_SORT: Record<ListKind, PhoneSort> = {
  open: STAGE,
  sold: { key: 'sold', descending: true },
  holds: { key: 'bought', descending: true },
  mixed: { key: 'bought', descending: true },
};

export function ItemsScreen({ lists, listId, onList, filter, onFilter, now, since, sync, picked, onPick, onMove, onOpen, onMoveSoldToFlips, onChange }: Props) {
  const list = lists.find(({ id }) => id === listId) ?? lists[0]!;
  const [sorts, setSorts] = usePreference<Record<string, PhoneSort>>('phone-sorts', {});
  const [figures, setFigures] = usePreference<Record<string, Figure>>('phone-figures', {});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [excluding, setExcluding] = useState(false);
  const [searching, setSearching] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const hasSales = list.rows.some((row) => row.status !== 'open');
  const options = SORT_OPTIONS.filter(([key]) => sheetSortAvailable(key, list.kind === 'holds', hasSales)
    && (list.kind !== 'sold' || key !== 'nowNet') && (list.kind !== 'open' || key !== 'held'));
  const saved = sorts[list.id];
  const usable = saved === STAGE ? list.kind === 'open' : saved !== undefined && options.some(([key]) => key === saved.key);
  const sort = usable ? saved! : DEFAULT_SORT[list.kind];
  const figure = figures[list.id] ?? 'profit';
  const filtered = useMemo(() => filterRows(list.rows, filter), [list.rows, filter]);
  const shown = useMemo(() => (sort === STAGE ? byStage(filtered) : sortRows(filtered, sort)), [filtered, sort]);
  const narrowed = !isUnfiltered(filter);
  const activeFilters = activeFilterCount(filter);
  const picking = picked.size > 0;

  useBack(filtersOpen, () => setFiltersOpen(false));
  useBack(searching, () => search.current?.blur());
  useBack(picking, () => onPick(new Set()));
  useEffect(() => { scroller.current?.scrollTo(0, 0); }, [list.id, filter, sort]);

  const toggle = (row: SheetRow) => {
    const next = new Set(picked);
    if (!next.delete(row.key)) next.add(row.key);
    onPick(next);
  };
  const sortBy = (value: string) => {
    const next: PhoneSort = value === STAGE ? STAGE : { key: value as Sort['key'], descending: value !== 'name' };
    setSorts({ ...sorts, [list.id]: next });
  };

  return (
    <div className="screen items" ref={scroller} data-searching={searching || undefined}>
      <header className="items-head">
        <h1>Items</h1>
        <div className="lists" role="group" aria-label="Lists">
          {lists.map(({ id, name, rows }) => (
            <button key={id} type="button" aria-pressed={id === list.id} onClick={() => {
              onPick(new Set());
              onList(id);
            }}>{name} <span>{rows.length}</span></button>
          ))}
        </div>
      </header>
      <ListSummary list={list} sync={sync} onMoveSoldToFlips={onMoveSoldToFlips} onChange={onChange} onGone={() => onList('open')} />
      <div className="list-bar">
        <label>
          <span className="sr">Order</span>
          <select value={sort === STAGE ? STAGE : sort.key} onChange={(event) => sortBy(event.target.value)}>
            {list.kind === 'open' && <option value={STAGE}>By step</option>}
            {options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        {sort !== STAGE && (
          <button type="button" className="turn" aria-label={sort.descending ? 'Highest or newest first. Turn around' : 'Lowest or oldest first. Turn around'}
            onClick={() => setSorts({ ...sorts, [list.id]: { ...sort, descending: !sort.descending } })}>{sort.descending ? '↓' : '↑'}</button>
        )}
        <label className="end">
          <span className="sr">Show</span>
          <select value={figure} onChange={(event) => setFigures({ ...figures, [list.id]: event.target.value as Figure })}>
            {FIGURES.map((option) => <option key={option} value={option}>{FIGURE_LABEL[list.kind][option]}</option>)}
          </select>
        </label>
      </div>
      {narrowed && (
        <p className="found"><span role="status">{shown.length} of {plural(list.rows.length, 'item')}</span>
          <button type="button" className="more" onClick={() => onFilter(EMPTY_FILTER)}>Clear search and filters</button></p>
      )}
      {shown.length > 0 ? (
        <RowList key={`${list.id}:${JSON.stringify(sort)}`} rows={shown} now={now} since={since} figure={figure} kept={list.kind === 'holds'}
          byMonth={sort !== STAGE && sort.key === 'sold'} byStage={sort === STAGE} picked={picked}
          onOpen={(row) => (picking ? toggle(row) : onOpen(row))} onHold={toggle} />
      ) : (
        <p className="nothing">{narrowed ? 'Nothing matches.' : emptyWords(list)}</p>
      )}

      {picking ? (
        <PickBar rows={list.rows.filter((row) => picked.has(row.key))} all={shown} onAll={() => onPick(new Set(shown.map((row) => row.key)))}
          onMove={onMove} onClear={() => onPick(new Set())} />
      ) : (
        <div className="find">
          <label>
            <Icon name="search" />
            <input ref={search} type="search" value={filter.query} placeholder="Search items" aria-label="Search items" autoComplete="off" enterKeyHint="search"
              onFocus={() => setSearching(true)} onBlur={() => setSearching(false)}
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
              onChange={(event) => onFilter({ ...filter, query: event.target.value })} />
          </label>
          <button type="button" className="icon-btn" aria-expanded={filtersOpen} aria-label={activeFilters ? `Filters, ${activeFilters} on` : 'Filters'} onClick={() => setFiltersOpen(!filtersOpen)}>
            <Icon name="filter" />{activeFilters > 0 && <span className="badge">{activeFilters}</span>}
          </button>
        </div>
      )}
      {filtersOpen && (
        <>
          <button type="button" className="shade" aria-label="Close filters" onClick={() => setFiltersOpen(false)} />
          <Filters closedOnly={list.kind === 'sold'} filter={filter} onChange={onFilter} excluding={excluding} setExcluding={setExcluding} onDone={() => setFiltersOpen(false)} />
        </>
      )}
    </div>
  );
}

function emptyWords({ id, kind }: ItemList): string {
  if (kind === 'open') return 'Nothing unsold right now.';
  if (kind === 'sold') return 'No sales yet.';
  if (id === HOLDS_ID) return 'Nothing here yet. Hold an item in another list to pick it, then move it here to keep it out of your flips.';
  if (id === OTHER_ID) return 'Nothing here. Sales with no buy on record land here on their own.';
  return 'This folder is empty. Hold an item in another list to pick it, then move it here.';
}

/** Totals, drawn for the kind of list it is. */
function ListSummary({ list, sync, onMoveSoldToFlips, onChange, onGone }: {
  list: ItemList; sync: SyncProps; onChange: () => Promise<void>; onGone: () => void;
} & RowActions) {
  const { rows, kind, folder } = list;
  const totals = totalRows(rows);
  const open = rows.filter((row) => row.status === 'open');
  const sold = rows.filter((row) => row.status !== 'open');
  const cost = open.reduce((sum, row) => sum + (row.buyPrice ?? 0), 0);

  if (kind === 'open') {
    return (
      <div className="summary">
        <Big money={formatMoney(cost)} words="in unsold items" />
        <Split parts={(['listed', 'ready', 'locked'] as const).map((stage) => ({ tone: stage, size: open.filter((row) => stageOf(row) === stage).reduce((sum, row) => sum + (row.buyPrice ?? 0), 0) }))} />
      </div>
    );
  }
  if (kind === 'sold') {
    if (totals.net === undefined) return null;
    const wins = rows.filter((row) => row.net !== undefined && isWin(row.net)).length;
    return (
      <div className="summary">
        <FlipTotals net={totals.net} percent={totals.weightedPercent} wins={wins} flips={totals.closed} />
      </div>
    );
  }
  if (folder?.id === OTHER_ID) {
    return <p className="summary"><b className="n">{formatMoney(totals.sell ?? 0)}</b> from {plural(sold.length, 'sale')} that aren't flips</p>;
  }
  if (kind === 'holds') return <HoldsSummary open={open} sold={sold} cost={cost} sync={sync} onMoveSoldToFlips={onMoveSoldToFlips} />;
  return folder && !isDefaultFolder(folder.id) ? <FolderSummary folder={folder} rows={rows} net={totals.net} onChange={onChange} onGone={onGone} /> : null;
}

/** The list's main figure, with what it means for screen readers. */
function Big({ money, words, beside }: { money: string; words: string; beside?: ReactNode }) {
  return <p className="big-line"><b className="n big">{money}<span className="sr"> {words}</span></b>{beside}</p>;
}

function HoldsSummary({ open, sold, cost, sync, onMoveSoldToFlips }: { open: SheetRow[]; sold: SheetRow[]; cost: number; sync: SyncProps } & RowActions) {
  const { nowPrice, nowNet } = totalRows(open);
  const priced = open.filter((row) => row.quote);
  const oldest = priced.map((row) => row.quote!.fetchedAt).sort()[0];
  const paused = sync.pricesPausedUntil !== undefined && Date.parse(sync.pricesPausedUntil) > Date.now();
  const busy = sync.syncState.kind === 'syncing' || sync.pricing !== undefined || sync.rowPricing;
  const status = sync.pricing ? `Pricing ${sync.pricing.done} of ${sync.pricing.total}`
    : paused ? 'CSFloat asked for a break; prices resume soon'
      : !oldest ? 'Not priced yet'
        : `${priced.length === open.length ? 'Priced' : `${priced.length} of ${open.length} priced`} ${formatTimeAgo(oldest)}`;
  return (
    <div className="summary">
      {nowPrice === undefined ? <Big money={formatMoney(cost)} words="paid" /> : (
        <>
          <Big money={formatMoney(nowPrice)} words="worth now" beside={nowNet !== undefined && <span className={`n ${signClass(nowNet)}`}>{formatSignedMoney(nowNet)}<span className="sr"> if sold now</span></span>} />
          <div className="versus">
            {[{ label: 'Paid', amount: cost }, { label: 'Now', amount: nowPrice }].map(({ label, amount }) => (
              <div key={label}><span>{label}</span><i aria-hidden="true"><i className={label.toLowerCase()} style={{ width: `${(amount / Math.max(cost, nowPrice, 0.01)) * 100}%` }} /></i><span className="n">{formatMoney(amount)}</span></div>
            ))}
          </div>
        </>
      )}
      <div className="summary-actions">
        <span className="quiet" role="status">{status}</span>
        {open.length > 0 && <button type="button" className="more" disabled={busy || paused} onClick={sync.onRefreshPrices}>Refresh prices</button>}
      </div>
      {sold.length > 0 && <button type="button" className="btn" onClick={() => onMoveSoldToFlips(sold)}>Move {plural(sold.length, 'sold item')} to Flips</button>}
    </div>
  );
}

/** Folders you made can be renamed and deleted here. */
function FolderSummary({ folder, rows, net, onChange, onGone }: { folder: Folder; rows: SheetRow[]; net?: number; onChange: () => Promise<void>; onGone: () => void }) {
  const rename = async () => {
    const name = window.prompt('Folder name', folder.name)?.trim();
    if (!name || name === folder.name) return;
    await renameFolder(folder, name.slice(0, 32));
    await onChange();
  };
  const remove = async () => {
    if (!window.confirm(`Delete ${folder.name}? ${rows.length === 1 ? 'Its item goes' : `Its ${rows.length} items go`} back to Flips, Holds or Other.`)) return;
    await deleteFolder(folder.id);
    onGone();
    await onChange();
  };
  return (
    <div className="summary">
      <span>{net !== undefined && <><b className={`n ${signClass(net)}`}>{formatSignedMoney(net)}</b> here. </>}Nothing in this folder counts toward your flips.</span>
      <div className="summary-actions">
        <button type="button" className="more" onClick={() => void rename()}>Rename</button>
        <button type="button" className="more" onClick={() => void remove()}>Delete folder</button>
      </div>
    </div>
  );
}

function PickBar({ rows, all, onAll, onMove, onClear }: { rows: SheetRow[]; all: SheetRow[]; onAll: () => void; onMove: () => void; onClear: () => void }) {
  const { net, expectedNet, nowNet, uncounted } = selectionProfit(rows);
  return (
    <div className="pick-bar" role="region" aria-label="Picked items">
      <button type="button" className="icon-btn" onClick={onClear} aria-label="Stop picking"><Glyph name="close" /></button>
      <div>
        <strong>{rows.length} picked</strong>
        {net !== undefined && <span><b className={`n ${signClass(net)}`}>{formatSignedMoney(net)}</b><span className="sr"> made</span></span>}
        {expectedNet !== undefined && <span><b className="n expected">{formatSignedMoney(expectedNet)}</b><Glyph name="listed" /><span className="sr"> if listings sell</span></span>}
        {nowNet !== undefined && <span><b className="n">{formatSignedMoney(nowNet)}</b> if sold now</span>}
        {uncounted > 0 && <span className="quiet">{uncounted === rows.length ? 'No profit yet' : `${uncounted} with no profit yet`}</span>}
      </div>
      {rows.length < all.length && <button type="button" className="more" onClick={onAll}>All {all.length}</button>}
      <button type="button" className="btn pri" aria-haspopup="menu" onClick={onMove}>Move</button>
    </div>
  );
}

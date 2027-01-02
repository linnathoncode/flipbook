import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { addRule, moveTrades, releaseManualMatch, type Journal } from '../app/actions';
import { requestItemPrice } from '../app/messages';
import { errorText } from '../app/sync';
import { HOLDS_ID, OTHER_ID, sectionSize, type Folder, type Section } from '../domain/folders';
import { itemKind, KIND_PLURAL } from '../domain/itemKinds';
import { EMPTY_FILTER, filterRows, sectionRows, SORT_KEYS, sortRows, type ListFilter, type SheetRow, type Sort } from '../domain/listFilters';
import { AnalyticsScreen, type AnalyticsDrilldown, type AnalyticsPosition, type CapitalTarget } from './components/AnalyticsScreen';
import { DroppedOrders } from './components/DroppedOrders';
import { BuyNextScreen } from './components/BuyNextScreen';
import { MoveMenu, type MenuTarget } from './components/MoveMenu';
import { ReviewScreen } from './components/ReviewScreen';
import { SettingsPanel, type WideLayout } from './components/SettingsPanel';
import { PAGE_SIZES, SheetScreen, sheetSortAvailable, type PageSize, type SheetView } from './components/SheetScreen';
import { rowEntry, type RowDetail } from './components/SheetTable';
import { Sidebar, type PlaceCounts } from './components/Sidebar';
import { Signal } from './components/Signal';
import { itemTitle } from './components/shared';
import type { SyncProps } from './components/TitleBar';
import { plural } from './format';
import { isSheet, type Place } from './places';
import { useBuyNext } from './useBuyNext';
import { useJournal } from './useJournal';
import { useLastVisit } from './useLastVisit';
import { usePreference } from './usePreference';
import { useSelection, type Selection } from './useSelection';
import { useTheme } from './useTheme';
import { Toast, useToast } from './useToast';

// Newest buys on top, the way the tracker sheet reads.
const DEFAULT_SORT: Sort = { key: 'bought', descending: true };
const FLIPS: MenuTarget = { id: null, name: 'Flips' };

export function App() {
  const { journal, error, refresh, sync, refreshPrices, syncState, pricing } = useJournal();
  const [theme, toggleTheme] = useTheme();
  const lastVisit = useLastVisit();
  const market = useBuyNext();
  const [place, setPlace] = useState<Place>({ kind: 'flips' });
  const [filter, setFilterState] = useState<ListFilter>(EMPTY_FILTER);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [drilldown, setDrilldown] = useState<AnalyticsDrilldown>();
  const [analyticsPosition, setAnalyticsPosition] = useState<AnalyticsPosition>();
  const [expandedKey, setExpandedKey] = useState<string>();
  const detailsTrigger = useRef<HTMLButtonElement>(null);
  // The sort every sheet used before each kept its own; still the starting point for sheets never sorted.
  const [legacySort] = usePreference<Sort>('sheet-sort', DEFAULT_SORT);
  const [sorts, setSorts] = usePreference<Record<string, Sort>>('sheet-sorts', {});
  const [detail, setDetail] = usePreference<RowDetail>('row-detail', 'detailed');
  const [wideLayout, setWideLayout] = usePreference<WideLayout>('wide-layout', 'adaptive');
  const [storedPageSize, setStoredPageSize] = usePreference<PageSize>('page-size', 25);
  const [page, setPage] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; trigger?: HTMLButtonElement }>();
  const [pricedFlips, setPricedFlips] = usePreference<string[]>('priced-flips', []);
  const [pricingFlip, setPricingFlip] = useState<string>();
  const selection = useSelection();
  const { toast, show, dismiss } = useToast();

  // One price request at a time: a single row, a held-items batch, or a sync (which can price) never overlap.
  const batchPricing = pricing !== undefined || syncState.kind === 'syncing';
  const priceBusy = pricingFlip !== undefined || batchPricing;

  const pageSize = PAGE_SIZES.includes(storedPageSize) ? storedPageSize : 25;

  // A folder deleted elsewhere (or just now) falls back to Flips.
  const folder = place.kind === 'folder' ? journal?.folders.find((candidate) => candidate.id === place.folderId) : undefined;
  const current: Place = place.kind === 'folder' && journal && !folder ? { kind: 'flips' } : place;
  const section = journal && sectionAt(journal, current);
  const sheetKey = current.kind === 'folder' ? current.folderId : current.kind;
  // Preferences saved by an older version may name columns that no longer exist.
  const storedSort = sorts[sheetKey] ?? legacySort;
  // Only Holds gets priced; a price cached for the same item name would be stale anywhere else.
  const holds = current.kind === 'folder' && current.folderId === HOLDS_ID;
  const prices = holds ? journal?.prices : undefined;
  // Rows only change with the journal or the sheet; typing in the search box used to rebuild them.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (section && journal ? sectionRows(section, journal.settings.feeRate, new Date(), { listed: journal.listed, prices }) : []), [journal, sheetKey, current.kind]);
  const hasSales = rows.some((row) => row.status !== 'open');
  const sort = SORT_KEYS.includes(storedSort.key) && sheetSortAvailable(storedSort.key, holds, hasSales) ? storedSort : DEFAULT_SORT;
  const scopedRows = useMemo(() => (drilldown ? rows.filter((row) => row.status === 'closed' && row.sell && drilldown.sellIds.has(row.sell.id)) : rows), [rows, drilldown]);
  const filtered = useMemo(() => filterRows(scopedRows, filter), [scopedRows, filter]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shown = useMemo(() => sortRows(filtered, sort), [filtered, sort.key, sort.descending]);

  const closeDetails = () => {
    detailsTrigger.current?.focus();
    setExpandedKey(undefined);
  };

  useKeyboard({
    onEscape: () => {
      if (menu) {
        setMenu(undefined);
        menu.trigger?.focus();
      } else if (detailsTrigger.current) closeDetails();
      else selection.clear();
    },
    onSelectAll: isSheet(current) ? () => selection.setAll(shown.map(rowEntry), true) : undefined,
  });

  if (error) return <main className="boot"><p className="sync err" role="alert">{error}</p></main>;
  if (!journal) return <main className="boot"><p className="sync has-signal" role="status"><Signal /> Loading journal</p></main>;

  const navigate = (next: Place) => {
    selection.clear();
    setMenu(undefined);
    setPage(0);
    setFilterState(EMPTY_FILTER);
    setFiltersOpen(false);
    setDrilldown(undefined);
    setAnalyticsPosition(undefined);
    setExpandedKey(undefined);
    setPlace(next);
  };

  const openAnalyticsTrades = (next: AnalyticsDrilldown) => {
    navigate({ kind: 'flips' });
    setDrilldown(next);
    if (next.inspectSellId) setExpandedKey(`flip:${next.inspectSellId}`);
  };

  const openAnalyticsCapital = (target: CapitalTarget) => {
    if (target === 'holds') {
      navigate({ kind: 'folder', folderId: HOLDS_ID });
      return;
    }
    navigate({ kind: 'flips' });
    if (target === 'listed') setFilterState({ ...EMPTY_FILTER, result: 'listed' });
    else if (target === 'tradeHold') setFilterState({ ...EMPTY_FILTER, result: 'tradeHold' });
    else setFilterState({ ...EMPTY_FILTER, result: 'open' });
  };

  const view: SheetView = {
    filter,
    setFilter: (next) => {
      setFilterState(next);
      setPage(0);
      selection.clear();
      setExpandedKey(undefined);
    },
    filtersOpen,
    toggleFilters: () => setFiltersOpen(!filtersOpen),
    sort,
    setSort: (next) => {
      setSorts({ ...sorts, [sheetKey]: next });
      setPage(0);
      setExpandedKey(undefined);
    },
    detail,
    setDetail,
    page,
    setPage: (next) => {
      setPage(next);
      setExpandedKey(undefined);
    },
    pageSize,
    setPageSize: (next) => {
      setStoredPageSize(next);
      setPage(0);
      setExpandedKey(undefined);
    },
  };

  const syncProps: SyncProps = {
    lastSyncAt: journal.settings.lastSyncAt,
    lastSyncError: journal.settings.lastSyncError,
    syncState,
    // A sync can price held items, so it waits for a single-row price to finish.
    onSync: () => { if (pricingFlip === undefined) void sync(); },
    onRefreshPrices: () => { if (!priceBusy) void refreshPrices(); },
    pricesPausedUntil: journal.settings.pricesPausedUntil,
    pricing,
    rowPricing: pricingFlip !== undefined,
    theme,
    onToggleTheme: toggleTheme,
  };

  const selectedRows = () => {
    const keys = new Set(selection.keys());
    return rows.filter((row) => keys.has(row.key));
  };

  const move = async (target: MenuTarget) => {
    const moving = selectedRows();
    setMenu(undefined);
    if (moving.length === 0) return;
    try {
      await moveTrades(moving.flatMap((row) => row.tradeIds), target.id);
    } catch (cause) {
      show({ text: errorText(cause) });
      return;
    }
    selection.clear();
    await refresh();
    show({ text: `Moved ${plural(moving.length, 'item')} to ${target.name}.`, action: ruleOffer(moving, target, journal) });
  };

  const ruleOffer = (moved: SheetRow[], target: MenuTarget, { settings }: Journal) => {
    const kinds = new Set(moved.map((row) => itemKind(row.item)));
    const [kind] = kinds;
    const folderId = target.id;
    if (!folderId || folderId === OTHER_ID || kinds.size !== 1 || kind === 'other') return undefined;
    if (settings.rules.some((rule) => rule.kind === kind && rule.folderId === folderId)) return undefined;
    const kindName = KIND_PLURAL[kind].toLowerCase();
    return {
      label: `Always put ${kindName} in ${target.name}`,
      run: async () => {
        await addRule(kind, folderId);
        await refresh();
        show({ text: `Rule saved. New ${kindName} you buy will go to ${target.name}.` });
      },
    };
  };

  const moveTo = (folderId: string | null) => {
    const target = folderId === null ? FLIPS : journal.folders.find((candidate) => candidate.id === folderId);
    if (target) void move({ id: target.id, name: target.name });
  };

  const moveRowToFlips = async (row: SheetRow) => {
    await moveHoldRowsToFlips([row], itemTitle(row.item, (row.sell ?? row.buy)?.source).name);
  };

  const moveAllSoldToFlips = async () => {
    const sold = rows.filter((row) => row.status !== 'open');
    if (sold.length === 0) return;
    await moveHoldRowsToFlips(sold, plural(sold.length, 'sold item'));
  };

  const moveHoldRowsToFlips = async (moving: SheetRow[], label: string) => {
    setMenu(undefined);
    const tradeIds = moving.flatMap((row) => row.tradeIds);
    try {
      await moveTrades(tradeIds, null);
    } catch (cause) {
      show({ text: errorText(cause) });
      return;
    }
    if (moving.some((row) => selection.has(row.key))) selection.clear();
    if (moving.some((row) => row.key === expandedKey)) setExpandedKey(undefined);
    await refresh();
    show({
      text: `Moved ${label} to Flips.`,
      action: {
        label: 'Undo',
        run: async () => {
          try {
            await moveTrades(tradeIds, HOLDS_ID);
            await refresh();
            show({ text: `Moved ${label} back to Holds.` });
          } catch (cause) {
            show({ text: errorText(cause) });
          }
        },
      },
    });
  };

  const priceFlip = async (row: SheetRow) => {
    if (priceBusy) return;
    setPricingFlip(row.key);
    try {
      await requestItemPrice(row.item);
      if (!pricedFlips.includes(row.key)) setPricedFlips([...pricedFlips, row.key]);
      await refresh();
    } catch (cause) {
      show({ text: errorText(cause) });
    } finally {
      setPricingFlip(undefined);
    }
  };

  const unpair = async () => {
    const paired = selectedRows().filter((row) => row.match === 'manual' || row.match === 'tracker');
    setMenu(undefined);
    const results = await Promise.allSettled(paired.map((row) => releaseManualMatch(row.sell!.id)));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    selection.clear();
    if (failed) {
      await refresh();
      show({ text: errorText(failed.reason) });
      return;
    }
    await refresh();
    show({ text: `Unpaired ${plural(paired.length, 'sale')}. flipbook will match ${paired.length === 1 ? 'it' : 'them'} again.` });
  };

  const onRowMenu = (event: MouseEvent, row: SheetRow) => {
    event.preventDefault();
    selectRow(selection, row);
    setMenu({ x: event.clientX, y: event.clientY });
  };

  const onRowDrag = (event: DragEvent, row: SheetRow) => {
    const count = selectRow(selection, row);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', plural(count, 'row'));
  };

  const currentFolderId = current.kind === 'folder' ? current.folderId : undefined;
  const menuTargets: MenuTarget[] = [
    ...(current.kind === 'flips' ? [] : [FLIPS]),
    ...journal.folders.filter((candidate) => candidate.id !== currentFolderId),
  ];
  const selected = menu ? selectedRows() : [];

  return (
    <div className={`fb ${selection.count > 0 ? 'has-sel' : ''}`} data-rows={detail} data-wide-layout={wideLayout}>
      <Sidebar
        place={current}
        onNavigate={navigate}
        folders={journal.folders}
        counts={countPlaces(journal)}
        onDropRows={moveTo}
        onFolderCreated={(created) => {
          void refresh();
          show({ text: `Made ${created.name}. Drag rows onto it to fill it.` });
        }}
      />
      <main className="main">
        <DroppedOrders dropped={journal.orders.dropped} pictureOf={({ order }) => journal.trades.find((trade) => trade.item.marketHashName === order.name)?.item} onChange={refresh} onResult={(text) => show({ text })} />
        {isSheet(current) && (
          <SheetScreen
            key={currentFolderId ?? 'flips'}
            adaptive={wideLayout === 'adaptive'}
            expandedKey={expandedKey}
            detailsTrigger={detailsTrigger}
            onToggleDetails={(key) => setExpandedKey((current) => current === key ? undefined : key)}
            drilldown={drilldown}
            onBackToAnalytics={() => {
              navigate({ kind: 'analytics' });
              setAnalyticsPosition(drilldown?.position);
            }}
            onClearDrilldown={() => {
              setDrilldown(undefined);
              setExpandedKey(undefined);
              setPage(0);
              selection.clear();
            }}
            folder={folder}
            rows={rows}
            scopedRows={scopedRows}
            shown={shown}
            hasSales={hasSales}
            view={view}
            selection={selection}
            newSince={lastVisit}
            sync={syncProps}
            onMoveMenu={(trigger) => {
              const box = trigger.getBoundingClientRect();
              setMenu(menu?.trigger ? undefined : { x: box.left, y: box.bottom + 4, trigger });
            }}
            moveMenuOpen={Boolean(menu?.trigger)}
            flipPricing={current.kind === 'flips' || holds ? {
              active: pricingFlip, blocked: priceBusy, requested: pricedFlips, quotes: journal.prices, onPrice: (row) => void priceFlip(row),
            } : undefined}
            onRowMenu={onRowMenu}
            onRowDrag={onRowDrag}
            onMoveToFlips={holds ? (row) => void moveRowToFlips(row) : undefined}
            onMoveAllSoldToFlips={holds ? () => void moveAllSoldToFlips() : undefined}
            onPickBuy={() => navigate({ kind: 'review' })}
            onFolderDeleted={() => {
              navigate({ kind: 'flips' });
              void refresh();
            }}
            onChange={refresh}
          />
        )}
        {current.kind === 'review' && (
          <ReviewScreen
            review={journal.review}
            sentToOther={journal.settings.orphansToOther ? (journal.shelved.folders.get(OTHER_ID)?.sales.length ?? 0) : 0}
            feeRate={journal.settings.feeRate}
            sync={syncProps}
            onPaired={(name) => {
              void refresh();
              show({ text: `Paired. ${name} is a flip now.` });
            }}
            onOpenOther={() => navigate({ kind: 'folder', folderId: OTHER_ID })}
          />
        )}
        {current.kind === 'analytics' && (
          <AnalyticsScreen
            journal={journal}
            sync={syncProps}
            onOpenTrades={openAnalyticsTrades}
            onOpenCapital={openAnalyticsCapital}
            returnTo={analyticsPosition}
          />
        )}
        {current.kind === 'buyNext' && <BuyNextScreen journal={journal} sync={syncProps} market={market} />}
        {current.kind === 'settings' && (
          <SettingsPanel
            wideLayout={wideLayout}
            onWideLayoutChange={setWideLayout}
            feeRate={journal.settings.feeRate}
            rules={journal.settings.rules}
            orphansToOther={journal.settings.orphansToOther}
            listingsError={journal.settings.listingsError}
            ordersError={journal.orders.error}
            folders={journal.folders}
            sync={syncProps}
            onChange={refresh}
          />
        )}
        <Toast toast={toast} onDismiss={dismiss} />
      </main>
      {menu && (
        <MoveMenu
          x={menu.x}
          y={menu.y}
          count={selection.count}
          targets={menuTargets}
          canUnpair={selected.some((row) => row.match === 'manual' || row.match === 'tracker')}
          onMove={moveTo}
          onFolderCreated={(created: Folder) => void move({ id: created.id, name: created.name })}
          onUnpair={() => void unpair()}
          onClose={() => setMenu(undefined)}
        />
      )}
    </div>
  );
}

function sectionAt(journal: Journal, place: Place): Section | undefined {
  if (place.kind === 'flips') return journal.shelved.book;
  if (place.kind === 'folder') return journal.shelved.folders.get(place.folderId);
  return undefined;
}

/** Right-click or drag on a row outside the selection acts on that row alone, like a file manager. */
function selectRow(selection: Selection, row: SheetRow): number {
  if (selection.has(row.key)) return selection.count;
  selection.click(rowEntry(row), { add: false, range: false }, []);
  return 1;
}

function countPlaces({ shelved, review }: Journal): PlaceCounts {
  return {
    flips: sectionSize(shelved.book),
    review: review.length,
    folders: new Map([...shelved.folders].map(([id, section]) => [id, sectionSize(section)])),
  };
}

interface KeyboardHandlers {
  onEscape: () => void;
  /** Ctrl/Cmd+A: every row that passes the filters, on every page. */
  onSelectAll?: () => void;
}

/** Shortcuts stay out of the way while the user types in a field. */
function useKeyboard(handlers: KeyboardHandlers) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (event.target as Element).closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')) return;
      if (event.key === 'Escape') latest.current.onEscape();
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && latest.current.onSelectAll) {
        event.preventDefault();
        latest.current.onSelectAll();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

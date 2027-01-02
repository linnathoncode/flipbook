import { useCallback, useEffect, useMemo, useState } from 'react';
import { isSyncStale } from '../app/sync';
import { HOLDS_ID, OTHER_ID } from '../domain/folders';
import { EMPTY_FILTER, sectionRows, type ListFilter, type SheetRow } from '../domain/listFilters';
import { todayEvents } from '../domain/today';
import { BuyNextScreen } from '../ui/components/BuyNextScreen';
import { MoveMenu, type MenuTarget } from '../ui/components/MoveMenu';
import { Signal } from '../ui/components/Signal';
import type { SyncProps } from '../ui/components/TitleBar';
import { useAppUpdate } from '../ui/useAppUpdate';
import { useBuyNext } from '../ui/useBuyNext';
import { useJournal } from '../ui/useJournal';
import { useTheme } from '../ui/useTheme';
import { Toast, useToast } from '../ui/useToast';
import { useBack } from './back';
import { GroupPage } from './screens/GroupPage';
import { ItemPage } from './screens/ItemPage';
import { ItemsScreen, type ItemList, type ListId } from './screens/ItemsScreen';
import { PairCard } from './screens/PairCard';
import { Glyph } from './screens/Glyph';
import { Page } from './screens/parts';
import { ProfitScreen, type FlipGroup } from './screens/ProfitScreen';
import { SettingsPage } from './screens/SettingsPage';
import { TodayScreen } from './screens/TodayScreen';
import { isHandPaired, usePhoneActions } from './usePhoneActions';
import { useVisit } from './useVisit';

type Tab = 'today' | 'items' | 'profit';
type OverPage = { kind: 'item'; key: string } | ({ kind: 'group' } & FlipGroup) | { kind: 'settings' } | { kind: 'buyNext' };

const TABS: { id: Tab; label: string }[] = [{ id: 'today', label: 'Today' }, { id: 'items', label: 'Items' }, { id: 'profit', label: 'Profit' }];
const FLIPS: MenuTarget = { id: null, name: 'Flips' };
const NONE: ReadonlySet<string> = new Set();

/** Keeps taps and the keyboard out of what a page covers. React 18 passes `inert` on but doesn't have a type for it. */
const covered = (by: boolean) => (by ? { inert: '' } : {});

/** The phone app: three tabs, with pages that open over them. The extension has its own, in ui/App. */
export function PhoneApp() {
  const { journal, error, refresh, sync, refreshPrices, syncState, pricing: pricingHolds } = useJournal();
  const [theme, toggleTheme] = useTheme();
  const market = useBuyNext();
  const updateReady = Boolean(useAppUpdate()?.available);
  const { toast, show, dismiss } = useToast();
  const [tab, setTab] = useState<Tab>('today');
  const [pages, setPages] = useState<OverPage[]>([]);
  const [listId, setListId] = useState<ListId>('open');
  const [filter, setFilter] = useState<ListFilter>(EMPTY_FILTER);
  const [picked, setPicked] = useState(NONE);
  /** Rows waiting for a place to go. */
  const [moving, setMoving] = useState<{ rows: SheetRow[]; from: string | null }>();

  const marketBusy = pricingHolds !== undefined || syncState.kind === 'syncing';
  const actions = usePhoneActions(journal, refresh, show, marketBusy);

  // The app stays alive in the background, so coming back to it has to do what opening it does.
  const onReturn = useCallback(() => {
    void isSyncStale().then((stale) => (stale ? sync() : refresh()), () => undefined);
  }, [sync, refresh]);
  const since = useVisit(onReturn);

  const view = useMemo(() => {
    if (!journal) return undefined;
    const now = new Date();
    const { shelved, folders, listed, prices, settings } = journal;
    const flips = sectionRows(shelved.book, settings.feeRate, now, { listed });
    const shelves = folders.map((folder) => {
      const section = shelved.folders.get(folder.id);
      const holds = folder.id === HOLDS_ID;
      return { folder, rows: section ? sectionRows(section, settings.feeRate, now, { listed, prices: holds ? prices : undefined }) : [] };
    });
    const lists: ItemList[] = [
      { id: 'open', name: 'Open', kind: 'open', rows: flips.filter((row) => row.status === 'open') },
      { id: 'sold', name: 'Sold', kind: 'sold', rows: flips.filter((row) => row.status !== 'open') },
      ...shelves.map(({ folder, rows }): ItemList => ({ id: folder.id, name: folder.name, kind: folder.id === HOLDS_ID ? 'holds' : 'mixed', rows, folder })),
    ];
    const places = new Map<string, { row: SheetRow; folderId: string | null; folderName?: string }>();
    for (const row of flips) places.set(row.key, { row, folderId: null });
    for (const { folder, rows } of shelves) for (const row of rows) places.set(row.key, { row, folderId: folder.id, folderName: folder.name });
    const events = todayEvents([...places.values()].map(({ row, folderId }) => ({ row, counted: folderId === null })), now);
    return { now, flips, holds: shelves.find(({ folder }) => folder.id === HOLDS_ID)?.rows ?? [], lists, places, events };
  }, [journal]);

  const closePage = () => setPages(pages.slice(0, -1));
  useBack(tab !== 'today', () => setTab('today'));
  // One entry per page, so each press of the back button closes one.
  useBack(pages.length > 0, closePage);
  useBack(moving !== undefined, () => setMoving(undefined));

  useEffect(() => {
    // Anything picked that a sync or a move took away is no longer picked.
    if (view && [...picked].some((key) => !view.places.has(key))) setPicked(new Set([...picked].filter((key) => view.places.has(key))));
  }, [view, picked]);

  if (error) return <main className="boot"><p className="sync err" role="alert">{error}</p></main>;
  if (!journal || !view) return <main className="boot"><p className="sync has-signal" role="status"><Signal /> Loading journal</p></main>;

  const { now, flips, holds, lists, places, events } = view;
  const open = (page: OverPage) => setPages([...pages, page]);
  const openRow = (row: SheetRow) => open({ kind: 'item', key: row.key });
  const say = (text: string) => show({ text });

  const syncProps: SyncProps = {
    lastSyncAt: journal.settings.lastSyncAt,
    lastSyncError: journal.settings.lastSyncError,
    syncState,
    onSync: () => { if (actions.pricing === undefined && !marketBusy) void sync(); },
    onRefreshPrices: () => { if (actions.pricing === undefined && !marketBusy) void refreshPrices(); },
    pricesPausedUntil: journal.settings.pricesPausedUntil,
    pricing: pricingHolds,
    rowPricing: actions.pricing !== undefined,
    theme,
    onToggleTheme: toggleTheme,
  };

  const openStage = (stage: 'listed' | 'ready' | 'locked' | 'holds') => {
    setPicked(NONE);
    setListId(stage === 'holds' ? HOLDS_ID : 'open');
    setFilter(stage === 'holds' ? EMPTY_FILTER
      : stage === 'listed' ? { ...EMPTY_FILTER, result: 'listed' }
        : stage === 'locked' ? { ...EMPTY_FILTER, result: 'tradeHold', excludedResults: ['listed'] }
          : { ...EMPTY_FILTER, result: 'open', excludedResults: ['listed', 'tradeHold'] });
    setTab('items');
  };

  const startMove = (rows: SheetRow[], from: string | null) => setMoving({ rows, from });
  const finishMove = (target: MenuTarget) => {
    const rows = moving?.rows ?? [];
    setMoving(undefined);
    setPicked(NONE);
    void actions.move(rows, target);
  };

  const pairCard = (row: SheetRow) => {
    const entry = row.ambiguous ? journal.review.find(({ sell }) => sell.id === row.sell?.id) : undefined;
    return entry && (
      <PairCard entry={entry} feeRate={journal.settings.feeRate} onFailed={say} onPaired={(name) => {
        closePage();
        say(`Paired. ${name} is a flip now.`);
        void refresh();
      }} />
    );
  };

  const draw = (page: OverPage) => {
    if (page.kind === 'settings') return <SettingsPage journal={journal} sync={syncProps} onBack={closePage} onBuyNext={() => open({ kind: 'buyNext' })} onChange={refresh} />;
    if (page.kind === 'buyNext') return <Page label="Buy next" onBack={closePage}><BuyNextScreen journal={journal} sync={syncProps} market={market} /></Page>;
    if (page.kind === 'group') return <GroupPage group={page} flips={flips} now={now} onBack={closePage} onOpen={openRow} />;
    const place = places.get(page.key);
    // A sync can turn an open item into a flip while its page is open.
    if (!place) return <Page label="Item" onBack={closePage}><p className="nothing">This item just changed. Go back to find it in its new place.</p></Page>;
    const { row, folderId, folderName } = place;
    const inHolds = folderId === HOLDS_ID;
    return (
      <ItemPage row={row} now={now} folderName={folderName} holds={inHolds} pair={pairCard(row)}
        pricing={{ active: actions.pricing, blocked: marketBusy || actions.pricing !== undefined, requested: actions.priced, quotes: journal.prices, onPrice: (priced) => void actions.price(priced) }}
        onBack={closePage} onMove={() => startMove([row], folderId)} onChange={refresh}
        onMoveToFlips={inHolds && row.status !== 'open' ? () => void actions.moveSoldToFlips([row]) : undefined} />
    );
  };

  const needed = journal.orders.dropped.length + journal.review.length;
  return (
    <div className="phone">
      <main {...covered(pages.length > 0)}>
        {tab === 'today' && (
          <TodayScreen journal={journal} events={events} flips={flips} now={now} since={since} sync={syncProps} updateReady={updateReady}
            onOpen={openRow} onOpenStage={openStage} onSettings={() => open({ kind: 'settings' })} onChange={refresh} onSay={say} />
        )}
        {tab === 'items' && (
          <ItemsScreen lists={lists} listId={listId} filter={filter} onFilter={setFilter} now={now} since={since} sync={syncProps}
            onList={setListId} picked={picked} onPick={setPicked} onOpen={openRow} onChange={refresh}
            onMove={() => startMove([...picked].flatMap((key) => places.get(key)?.row ?? []), lists.find(({ id }) => id === listId)?.folder?.id ?? null)}
            onMoveSoldToFlips={(rows) => void actions.moveSoldToFlips(rows)} />
        )}
        {tab === 'profit' && (
          <ProfitScreen journal={journal} flips={flips} holds={holds} now={now} onOpenStage={openStage} onOpenGroup={(group) => open({ kind: 'group', ...group })} />
        )}
        <nav className="tabs" aria-label="Screens">
          {TABS.map(({ id, label }) => (
            <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => {
              if (tab === id) document.querySelector('.screen')?.scrollTo({ top: 0, behavior: 'smooth' });
              setPicked(NONE);
              setTab(id);
            }}>
              <Glyph name={id} />{label}
              {id === 'today' && needed > 0 && tab !== 'today' && <i className="count-dot" role="img" aria-label={`${needed} waiting for you`}>{needed}</i>}
            </button>
          ))}
        </nav>
      </main>
      {pages.map((page, index) => (
        <div key={index} className="over" {...covered(index < pages.length - 1)}>{draw(page)}</div>
      ))}
      {moving && (
        <>
          <div className="shade" />
          <MoveMenu x={0} y={0} count={moving.rows.length}
            targets={[...(moving.from === null ? [] : [FLIPS]), ...journal.folders.filter(({ id }) => id !== moving.from && (id !== OTHER_ID || moving.from !== OTHER_ID))]}
            canUnpair={moving.rows.some(isHandPaired)}
            onMove={(id) => finishMove(id === null ? FLIPS : journal.folders.find((folder) => folder.id === id) ?? FLIPS)}
            onFolderCreated={finishMove}
            onUnpair={() => {
              const { rows } = moving;
              setMoving(undefined);
              setPicked(NONE);
              void actions.unpair(rows);
            }}
            onClose={() => setMoving(undefined)} />
        </>
      )}
      <Toast toast={toast} onDismiss={dismiss} />
    </div>
  );
}

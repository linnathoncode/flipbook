import { useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';
import type { Journal } from '../../app/actions';
import {
  analyze, ANALYTICS_PERIODS,
  type Analytics, type AnalyticsPeriod, type CalendarDay, type CollectionRow, type RarityRow, type RepeatItemGroup, type RoiBucket, type SegmentRow, type SweetSpotRow, type TypeSpeedRow,
} from '../../domain/analytics';
import { HOLDS_ID } from '../../domain/folders';
import { KIND_PLURAL } from '../../domain/itemKinds';
import { centsToDollars, heldDays, type Flip } from '../../domain/profit';
import { formatDate, formatDays, formatMoney, formatMonth, formatPercent, formatSignedMoney, plural } from '../format';
import { rarityColor } from '../rarity';
import { usePreference } from '../usePreference';
import { SteamImage } from './SheetCells';
import { itemTitle, Kpi, signClass } from './shared';
import { TitleBar, type SyncProps } from './TitleBar';

const PERIOD_LABEL: Record<AnalyticsPeriod, string> = { '30d': '30 days', '90d': '90 days', all: 'All' };

export type CapitalTarget = 'holds' | 'listed' | 'tradeHold' | 'idle';

export interface AnalyticsDrilldown {
  label: string;
  period: string;
  sellIds: ReadonlySet<string>;
  position: AnalyticsPosition;
  inspectSellId?: string;
}

export interface AnalyticsPosition {
  scrollTop: number;
  controlId: string;
}

interface Props {
  journal: Journal;
  sync: SyncProps;
  onOpenTrades: (drilldown: AnalyticsDrilldown) => void;
  onOpenCapital: (target: CapitalTarget) => void;
  returnTo?: AnalyticsPosition;
}

export function AnalyticsScreen({ journal, sync, onOpenTrades, onOpenCapital, returnTo }: Props) {
  const page = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (!returnTo || !page.current) return;
    const control = document.getElementById(returnTo.controlId) as HTMLElement | SVGElement | null;
    page.current.scrollTop = control ? returnTo.scrollTop : 0;
    (control ?? heading.current)?.focus({ preventScroll: true });
  }, [returnTo]);
  const [period, setPeriod] = usePreference<AnalyticsPeriod>('analytics-period', '90d');
  const { book } = journal.shelved;
  const now = useMemo(() => new Date(), [journal, period]);
  const data = useMemo(() => analyze(book.flips, book.openBuys, period, now), [book.flips, book.openBuys, period, now]);
  const closed = data.closed.length;
  const columnsHaveNeg = hasNegativeBucket(data.holdRoiBuckets) || hasNegativeBucket(data.floatRoiBuckets);
  const defaultPeriod = period === 'all' ? 'All time' : `Last ${PERIOD_LABEL[period]}`;
  const openGroup = (label: string, sellIds: string[], controlId: string, inspectSellId?: string, periodOverride?: string) => onOpenTrades({
    label,
    period: periodOverride ?? defaultPeriod,
    sellIds: new Set(sellIds),
    position: { scrollTop: page.current?.scrollTop ?? 0, controlId },
    inspectSellId,
  });
  const openFlip = (flip: Flip, controlId: string) =>
    openGroup(itemTitle(flip.sell.item, flip.sell.source).name, [flip.sell.id], controlId, flip.sell.id);

  return (
    <>
      <header className="top">
        <TitleBar title="Analytics" {...sync}>
          <div className="seg" role="group" aria-label="Sale period">
            {ANALYTICS_PERIODS.map((option) => (
              <button key={option} aria-pressed={period === option} onClick={() => setPeriod(option)}>{PERIOD_LABEL[option]}</button>
            ))}
          </div>
        </TitleBar>
        <div className="kpis analytics-kpis">
          <Kpi label="Net profit" value={closed ? formatSignedMoney(data.net) : '\u2014'} sign={closed ? data.net : undefined} />
          <Kpi label="Weighted ROI" value={data.weightedReturn === undefined ? '\u2014' : formatPercent(data.weightedReturn)} sign={data.weightedReturn} />
          <Kpi label="Win rate" value={data.winRate === undefined ? '\u2014' : `${Math.round(data.winRate * 100)}%`} />
          <Kpi label="Return / day" value={data.returnPerDay === undefined ? '\u2014' : `${formatPercent(data.returnPerDay)}/d`} sign={data.returnPerDay} sub="Cost-weighted" />
          <Kpi label="Median hold" value={data.medianHeldDays === undefined ? '\u2014' : formatDays(Math.round(data.medianHeldDays))} />
        </div>
      </header>
      <div className="page analytics-page" ref={page}>
        <div className="an-sheet">
          {closed === 0 ? (
            <>
              <CapitalStrip journal={journal} now={now} onOpen={onOpenCapital} />
              <section className="an-empty">
                <h2 ref={heading} tabIndex={-1}>No dated sales in this period</h2>
                <p className="note flush">Pick a longer period.</p>
              </section>
            </>
          ) : (
            <div key={period} style={{ display: 'contents' }}>
              <div className="an-top-band">
                <div className="an-top-left">
                  <CapitalStrip journal={journal} now={now} onOpen={onOpenCapital} />
                  <ExtrasStrip data={data} onOpen={openGroup} />
                </div>
                <CalendarCell days={data.dailyCalendar} onOpen={(label, sellIds, id) => openGroup(label, sellIds, id, undefined, 'Last 90 days')} />
              </div>
              <div className="an-row">
                <SweetSpotCell headingRef={heading} tiers={data.priceTiers} rows={data.sweetSpot} onOpen={openGroup} />
                <TypeSpeedCell rows={data.byTypeSpeed} onOpen={openGroup} />
              </div>
              <div className="an-row">
                <RoiColumnCell title="Hold Days → ROI" drillLabel="Hold days" meta="from 0%" group="hold" buckets={data.holdRoiBuckets} sharedHasNeg={columnsHaveNeg} onOpen={openGroup} />
                <RoiColumnCell title="Float Rank → ROI" drillLabel="Float rank" meta="within wear cap" group="float" buckets={data.floatRoiBuckets} sharedHasNeg={columnsHaveNeg} onOpen={openGroup} />
              </div>
              <div className="an-row">
                <CollectionsCell collections={data.collections} onOpen={openGroup} />
                <RaritySpeedCell rows={data.byRarity} onOpen={openGroup} />
              </div>
              <div className="an-row-full">
                <RepeatTilesCell data={data} onOpenGroup={openGroup} onOpenFlip={openFlip} />
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function CapitalStrip({ journal, now, onOpen }: { journal: Journal; now: Date; onOpen: (target: CapitalTarget) => void }) {
  const { book, folders } = journal.shelved;
  const heldBuys = folders.get(HOLDS_ID)?.openBuys ?? [];
  const sumCost = (trades: typeof heldBuys) => centsToDollars(trades.reduce((sum, t) => sum + t.priceCents, 0));

  const listedBuys = book.openBuys.filter((buy) => journal.listed.has(buy.id));
  const isLocked = (buy: (typeof heldBuys)[number]) =>
    buy.tradeHoldUntil !== undefined && Date.parse(buy.tradeHoldUntil) > now.getTime();
  const holdLockedBuys = book.openBuys.filter((buy) => !journal.listed.has(buy.id) && isLocked(buy));
  const idleBuys = book.openBuys.filter((buy) => !journal.listed.has(buy.id) && !isLocked(buy));

  const allSegments: { key: CapitalTarget; label: string; amount: number; count: number; tone: string }[] = [
    { key: 'holds', label: 'Holds', amount: sumCost(heldBuys), count: heldBuys.length, tone: 'ink' },
    { key: 'listed', label: 'Listed', amount: sumCost(listedBuys), count: listedBuys.length, tone: 'pos' },
    { key: 'tradeHold', label: 'Trade hold', amount: sumCost(holdLockedBuys), count: holdLockedBuys.length, tone: 'signal' },
    { key: 'idle', label: 'Idle', amount: sumCost(idleBuys), count: idleBuys.length, tone: 'muted' },
  ];
  const segments = allSegments.filter((segment) => segment.count > 0);

  const total = segments.reduce((sum, segment) => sum + segment.amount, 0);
  if (segments.length === 0) return null;

  // Give tiny non-zero slices a small visible minimum share inside the groove.
  const minWeight = total * 0.035;
  return (
    <section className="an-capital" aria-label="Active capital">
      <div className="an-head">
        <h2>Capital</h2>
        <span className="an-meta">{formatMoney(total)} · {document.documentElement.dataset.mobile === undefined ? 'click' : 'tap'} to filter</span>
      </div>
      <div className="an-cap-groove" aria-hidden="true">
        {segments.map((segment, index) => (
          <button
            key={segment.key}
            type="button"
            tabIndex={-1}
            className={`an-cap-seg ${segment.tone}`}
            style={{ flexGrow: Math.max(segment.amount, minWeight), '--i': index } as CSSProperties}
            title={`${segment.label}: ${formatMoney(segment.amount)} (${plural(segment.count, 'item')})`}
            onClick={() => onOpen(segment.key)}
          />
        ))}
      </div>
      <div className="an-cap-legend">
        {segments.map((segment) => (
          <button key={segment.key} type="button" className="an-cap-item" onClick={() => onOpen(segment.key)}>
            <i className={`an-cap-dot ${segment.tone}`} aria-hidden="true" />
            <span>{segment.label}</span>
            <strong>{formatMoney(segment.amount)}</strong>
            <span className="an-cap-cnt">· {segment.count}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function SweetSpotCell({
  headingRef,
  tiers,
  rows,
  onOpen,
}: {
  headingRef: React.RefObject<HTMLHeadingElement>;
  tiers: string[];
  rows: SweetSpotRow[];
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  return (
    <section className="an-cell">
      <div className="an-head">
        <h2 ref={headingRef} tabIndex={-1}>Price × Wear</h2>
        <span className="an-meta">ROI · flips</span>
      </div>
      <div className="an-matrix" style={{ '--tier-count': tiers.length } as CSSProperties}>
        <span />
        {tiers.map((label) => <span key={label} className="an-m-hdr">{label}</span>)}
        {rows.map((row, rowIdx) => (
          <div className="an-m-row" key={row.wear}>
            <span className="an-m-wear">{row.wear}</span>
            {row.cells.map((cell, colIdx) => {
              const id = `analytics-sweet-${row.wear}-${cell.tier}`.replace(/[^a-zA-Z0-9_-]/g, '');
              if (cell.count === 0 || cell.roi === undefined) {
                return <span key={cell.tier} className="an-m-cell is-empty" aria-hidden="true">—</span>;
              }
              const tone = cell.roi < 0 ? 'r1' : cell.roi >= 18 ? 'g3' : cell.roi >= 10 ? 'g2' : 'g1';
              const roiText = `${cell.roi >= 0 ? '+' : ''}${Math.round(cell.roi)}%`;
              const lowSample = cell.count <= 2;
              return (
                <button
                  key={cell.tier}
                  id={id}
                  type="button"
                  className={`an-m-cell ${tone}${lowSample ? ' is-low-n' : ''}`}
                  style={{ '--i': rowIdx + colIdx } as CSSProperties}
                  title={`${row.wear} · ${cell.tier}: ${plural(cell.count, 'flip')}, ${formatPercent(cell.roi)} ROI, ${formatSignedMoney(cell.net)}`}
                  onClick={() => onOpen(`${row.wear} · ${cell.tier}`, cell.sellIds, id)}
                >
                  <span>{roiText}</span>
                  <small>{plural(cell.count, 'flip')}</small>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

function TypeSpeedCell({
  rows,
  onOpen,
}: {
  rows: TypeSpeedRow[];
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  const maxPos = Math.max(10, ...rows.map((row) => Math.max(0, row.roi)));
  const maxNeg = Math.max(0, ...rows.map((row) => Math.max(0, -row.roi)));
  const hasNeg = maxNeg > 0;
  // Allocate negative side proportionally when losses exist, bounded so positive bars keep plenty of room.
  const negShare = hasNeg ? Math.max(18, Math.min(42, (maxNeg / (maxNeg + maxPos)) * 100)) : 0;
  const posShare = 100 - negShare;
  const trackStyle = { '--neg-share': `${negShare}%`, '--pos-share': `${posShare}%` } as CSSProperties;

  return (
    <section className="an-cell">
      <div className="an-head">
        <h2>Type ROI &amp; Speed</h2>
        <span className="an-meta">{hasNeg ? '0% centered' : 'ROI · hold'}</span>
      </div>
      <div className="an-speed-hdr" style={trackStyle}>
        <span />
        {hasNeg ? (
          <span className="an-speed-axis">
            <span className="an-axis-l">← loss</span>
            <span className="an-axis-r">gain →</span>
          </span>
        ) : <span />}
        <span className="r">ROI</span>
        <span className="r">Hold</span>
      </div>
      <div className="an-speed-list">
        {rows.map((row, index) => {
          const id = `analytics-type-${row.kind}`;
          const negPct = row.roi < 0 && maxNeg > 0 ? Math.max(8, Math.min(100, (-row.roi / maxNeg) * 100)) : 0;
          const posPct = row.roi >= 0 ? Math.max(row.roi > 0 ? 5 : 0, Math.min(100, (row.roi / maxPos) * 100)) : 0;
          const lowSample = row.count <= 2;
          return (
            <button
              key={row.kind}
              id={id}
              type="button"
              className={`an-speed-row${lowSample ? ' is-low-n' : ''}`}
              title={`${KIND_PLURAL[row.kind]}: ${plural(row.count, 'flip')}, ${formatPercent(row.roi)} ROI, ${formatSignedMoney(row.net)}`}
              onClick={() => onOpen(KIND_PLURAL[row.kind], row.sellIds, id)}
            >
              <span className="an-speed-lbl">{KIND_PLURAL[row.kind]}</span>
              <span className="an-speed-groove" data-has-neg={hasNeg || undefined} style={trackStyle} aria-hidden="true">
                {hasNeg && (
                  <span className="an-sg-neg">
                    {negPct > 0 && <span className="an-sg-fill-n" style={{ width: `${negPct}%`, '--i': index } as CSSProperties} />}
                  </span>
                )}
                <span className="an-sg-pos">
                  {posPct > 0 && <span className="an-sg-fill-p" style={{ width: `${posPct}%`, '--i': index } as CSSProperties} />}
                </span>
              </span>
              <span className={`n pl ${signClass(row.roi)}`}>{formatPercent(row.roi)}</span>
              <span className="n m">{row.medianDays === undefined ? '—' : formatDays(Math.round(row.medianDays))}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function hasNegativeBucket(buckets: RoiBucket[]): boolean {
  return buckets.some((b) => b.count > 0 && b.roi !== undefined && b.roi < 0);
}

function RoiColumnCell({
  title,
  drillLabel,
  meta,
  group,
  buckets,
  sharedHasNeg,
  onOpen,
}: {
  title: string;
  drillLabel: string;
  meta: string;
  group: string;
  buckets: RoiBucket[];
  sharedHasNeg: boolean;
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  const populated = buckets.filter((b) => b.count > 0 && b.roi !== undefined);
  const maxPos = Math.max(10, ...populated.map((b) => Math.max(0, b.roi!)));
  const maxNeg = Math.max(0, ...populated.map((b) => Math.max(0, -b.roi!)));
  const hasNeg = sharedHasNeg;

  return (
    <section className="an-cell">
      <div className="an-head">
        <h2>{title}</h2>
        <span className="an-meta">{meta}</span>
      </div>
      {populated.length === 0 ? (
        <p className="note flush">No data in this period.</p>
      ) : (
        <div className="an-col-bars" data-has-neg={hasNeg || undefined}>
          {buckets.map((bucket, index) => {
            const id = `analytics-${group}-${bucket.label}`.replace(/[^a-zA-Z0-9_-]/g, '');
            const roi = bucket.roi;
            const empty = bucket.count === 0 || roi === undefined;
            const isNeg = !empty && roi < 0;
            const pct = empty ? 0 : isNeg
              ? Math.max(12, Math.min(100, (-roi / maxNeg) * 100))
              : Math.max(8, Math.min(100, (roi / maxPos) * 100));
            const roiText = empty ? '—' : `${roi >= 0 ? '+' : ''}${Math.round(roi)}%`;
            const lowSample = !empty && bucket.count <= 2;
            return (
              <button
                key={bucket.label}
                id={id}
                type="button"
                className={`an-col-item${lowSample ? ' is-low-n' : ''}`}
                disabled={empty}
                title={empty ? `${bucket.label}: no flips` : `${bucket.label}: ${plural(bucket.count, 'flip')}, ${formatPercent(roi)} ROI, ${formatSignedMoney(bucket.net)}`}
                onClick={() => !empty && onOpen(`${drillLabel} ${bucket.label}`, bucket.sellIds, id)}
              >
                <span className="an-col-stage">
                  <span className="an-col-zone-pos">
                    {!empty && !isNeg && (
                      <>
                        <span className={`an-col-val ${signClass(roi)}`}>{roiText}</span>
                        <span className="an-col-groove-p">
                          <span className="an-col-bar-p" style={{ height: `${pct}%`, '--i': index } as CSSProperties} />
                        </span>
                      </>
                    )}
                    {empty && <span className="an-col-val m">—</span>}
                  </span>
                  {hasNeg && (
                    <span className="an-col-zone-neg">
                      {isNeg && (
                        <>
                          <span className="an-col-groove-n">
                            <span className="an-col-bar-n" style={{ height: `${pct}%`, '--i': index } as CSSProperties} />
                          </span>
                          <span className={`an-col-val ${signClass(roi)}`}>{roiText}</span>
                        </>
                      )}
                    </span>
                  )}
                </span>
                <span className="an-col-lbl">{bucket.label}</span>
                <span className="an-col-cnt">{empty ? '' : bucket.count}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function RepeatTilesCell({
  data,
  onOpenGroup,
  onOpenFlip,
}: {
  data: Analytics;
  onOpenGroup: (label: string, sellIds: string[], controlId: string) => void;
  onOpenFlip: (flip: Flip, controlId: string) => void;
}) {
  const repeats = pickBalancedRepeats(data.repeatItems, 10);
  if (repeats.length > 0) {
    return (
      <section className="an-cell">
        <div className="an-head">
          <h2>Repeat Flips (2+×)</h2>
          <span className="an-meta">best → worst</span>
        </div>
        <div className="an-tiles">
          {repeats.map((group) => {
            const id = `analytics-repeat-${group.sellIds[0]}`;
            const color = rarityColor(group.item) ?? 'var(--rule)';
            const shortName = shortSkinName(group.name);
            const label = `${group.name}, ${group.count} flips, ${formatPercent(group.roi)} ROI, ${formatSignedMoney(group.net)}`;
            return (
              <button
                key={group.name}
                id={id}
                type="button"
                className="an-tile-btn"
                title={label}
                aria-label={label}
                onClick={() => onOpenGroup(group.name, group.sellIds, id)}
              >
                <span className="tile an-tile-img" style={{ '--r': color } as CSSProperties}>
                  <SteamImage iconUrl={group.item.iconUrl} width={128} height={96} fallback={shortName.slice(0, 4)} />
                </span>
                <span className="an-tile-name">{shortName}</span>
                <span className={`an-tile-roi ${signClass(group.roi)}`}>{formatPercent(group.roi)}</span>
                <span className="an-tile-sub">{group.count}×{group.medianDays !== undefined ? ` · ${formatDays(Math.round(group.medianDays))}` : ''}</span>
              </button>
            );
          })}
        </div>
      </section>
    );
  }

  const bestSwings = data.best.slice(0, 5);
  const bestIds = new Set(bestSwings.map((flip) => flip.sell.id));
  const worstSwings = data.worst.filter((flip) => !bestIds.has(flip.sell.id)).slice(0, 3);
  const swings = [...bestSwings, ...worstSwings];
  if (swings.length === 0) return null;
  return (
    <section className="an-cell">
      <div className="an-head">
        <h2>Biggest Swings</h2>
        <span className="an-meta">best → worst</span>
      </div>
      <div className="an-tiles">
        {swings.map((flip) => {
          const id = `analytics-swing-${flip.sell.id}`;
          const title = itemTitle(flip.sell.item, flip.sell.source);
          const color = rarityColor(flip.sell.item) ?? 'var(--rule)';
          const days = heldDays(flip);
          const shortName = shortSkinName(title.name);
          const label = `${title.name}, ${formatSignedMoney(flip.netProfit)} (${formatPercent(flip.profitPercent)})`;
          return (
            <button
              key={flip.sell.id}
              id={id}
              type="button"
              className="an-tile-btn"
              title={label}
              aria-label={label}
              onClick={() => onOpenFlip(flip, id)}
            >
              <span className="tile an-tile-img" style={{ '--r': color } as CSSProperties}>
                <SteamImage iconUrl={flip.sell.item.iconUrl} width={128} height={96} fallback={shortName.slice(0, 4)} />
              </span>
              <span className="an-tile-name">{shortName}</span>
              <span className={`an-tile-roi ${signClass(flip.profitPercent)}`}>{formatPercent(flip.profitPercent)}</span>
              <span className="an-tile-sub">{days === undefined ? formatSignedMoney(flip.netProfit) : formatDays(days)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Keeps the top winners and worst losers visible when there are more than `limit` repeat skins. */
function pickBalancedRepeats(items: RepeatItemGroup[], limit: number): RepeatItemGroup[] {
  if (items.length <= limit) return items;
  const tail = Math.min(2, Math.floor(limit / 3));
  return [...items.slice(0, limit - tail), ...items.slice(-tail)];
}

/** Strips weapon prefix so tile captions show "Black Nile" instead of truncating "AWP | Bl…". */
function shortSkinName(name: string): string {
  const split = name.lastIndexOf(' | ');
  return split >= 0 ? name.slice(split + 3) : name;
}

function CollectionsCell({
  collections,
  onOpen,
}: {
  collections: { best: CollectionRow[]; worst: CollectionRow[] };
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  const { best, worst } = collections;
  const hasAny = best.length > 0 || worst.length > 0;
  const maxBest = Math.max(10, ...best.map((r) => Math.max(0, r.roi)));
  const maxWorst = Math.max(10, ...worst.map((r) => Math.max(0, -r.roi)));

  const renderList = (rows: CollectionRow[], side: 'best' | 'worst', max: number) => (
    <div>
      <div className={`an-sub-hd ${side === 'best' ? 'pos' : 'neg'}`}>{side === 'best' ? 'Best' : 'Worst'}</div>
      {rows.length === 0 ? (
        <p className="an-sub-empty">None</p>
      ) : (
        <div className="an-clist">
          {rows.map((row, index) => {
            const id = `analytics-col-${side}-${row.key}`.replace(/[^a-zA-Z0-9_-]/g, '');
            const pct = Math.max(8, Math.min(100, (Math.abs(row.roi) / max) * 100));
            return (
              <button
                key={row.key}
                id={id}
                type="button"
                className="an-citem"
                title={`${row.label}: ${plural(row.count, 'flip')}, ${formatPercent(row.roi)} ROI, ${formatSignedMoney(row.net)}`}
                onClick={() => onOpen(row.label, row.sellIds, id)}
              >
                <span className="an-ctop">
                  <span className="an-cname">{row.label}</span>
                  <span className={`an-cval ${signClass(row.roi)}`}>{formatPercent(row.roi)}</span>
                </span>
                <span className={`an-cbar-bg${side === 'worst' ? ' r' : ''}`} aria-hidden="true">
                  <span
                    className={`an-cbar-f ${side === 'best' ? 'pos' : 'neg'}`}
                    style={{ width: `${pct}%`, '--i': index } as CSSProperties}
                  />
                </span>
                <span className="an-csub">
                  {plural(row.count, 'flip')}{row.medianDays !== undefined ? ` · ${formatDays(Math.round(row.medianDays))} med` : ''}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <section className="an-cell">
      <div className="an-head">
        <h2>Collections</h2>
        <span className="an-meta">ROI · flips · hold</span>
      </div>
      {!hasAny ? (
        <p className="note flush">Sync once with CSFloat to load collection data.</p>
      ) : (
        <div className="an-col-split">
          {renderList(best, 'best', maxBest)}
          {renderList(worst, 'worst', maxWorst)}
        </div>
      )}
    </section>
  );
}

function RaritySpeedCell({
  rows,
  onOpen,
}: {
  rows: RarityRow[];
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  const maxPos = Math.max(10, ...rows.map((row) => Math.max(0, row.roi)));
  const maxNeg = Math.max(0, ...rows.map((row) => Math.max(0, -row.roi)));
  const hasNeg = maxNeg > 0;
  const negShare = hasNeg ? Math.max(18, Math.min(42, (maxNeg / (maxNeg + maxPos)) * 100)) : 0;
  const posShare = 100 - negShare;
  const trackStyle = { '--neg-share': `${negShare}%`, '--pos-share': `${posShare}%` } as CSSProperties;

  return (
    <section className="an-cell">
      <div className="an-head">
        <h2>Rarity ROI &amp; Speed</h2>
        <span className="an-meta">{hasNeg ? '0% centered' : 'ROI · hold'}</span>
      </div>
      {rows.length === 0 ? (
        <p className="note flush">No rarity data in this period.</p>
      ) : (
        <div className="an-speed-list">
          {rows.map((row, index) => {
            const id = `analytics-rarity-${row.rarity}`.replace(/[^a-zA-Z0-9_-]/g, '');
            const negPct = row.roi < 0 && maxNeg > 0 ? Math.max(8, Math.min(100, (-row.roi / maxNeg) * 100)) : 0;
            const posPct = row.roi >= 0 ? Math.max(row.roi > 0 ? 5 : 0, Math.min(100, (row.roi / maxPos) * 100)) : 0;
            const color = rarityColor({ rarityName: row.rarity } as Parameters<typeof rarityColor>[0]) ?? 'var(--muted)';
            const lowSample = row.count <= 2;
            return (
              <button
                key={row.rarity}
                id={id}
                type="button"
                className={`an-speed-row an-rarity-row${lowSample ? ' is-low-n' : ''}`}
                title={`${row.rarity}: ${plural(row.count, 'flip')}, ${formatPercent(row.roi)} ROI, ${formatSignedMoney(row.net)}`}
                onClick={() => onOpen(row.rarity, row.sellIds, id)}
              >
                <span className="an-rarity-lbl">
                  <i className="an-rarity-dot" style={{ background: color }} aria-hidden="true" />
                  <span>{row.rarity}</span>
                </span>
                <span className="an-speed-groove" data-has-neg={hasNeg || undefined} style={trackStyle} aria-hidden="true">
                  {hasNeg && (
                    <span className="an-sg-neg">
                      {negPct > 0 && <span className="an-sg-fill-n" style={{ width: `${negPct}%`, '--i': index } as CSSProperties} />}
                    </span>
                  )}
                  <span className="an-sg-pos">
                    {posPct > 0 && <span className="an-sg-fill-p" style={{ width: `${posPct}%`, '--i': index } as CSSProperties} />}
                  </span>
                </span>
                <span className={`n pl ${signClass(row.roi)}`}>{formatPercent(row.roi)}</span>
                <span className="n m">{row.medianDays === undefined ? '—' : formatDays(Math.round(row.medianDays))}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ExtrasStrip({
  data,
  onOpen,
}: {
  data: Analytics;
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  const groups: { title: string; rows: SegmentRow[]; prefix: string }[] = [
    { title: 'Variant Edge', rows: data.byVariant, prefix: 'variant' },
    { title: 'Applied Stickers', rows: data.byStickers, prefix: 'stickers' },
    { title: 'Pattern / Charm', rows: data.byExtras, prefix: 'extras' },
  ].filter((g) => g.rows.length > 0);
  if (groups.length === 0) return null;

  return (
    <div className="an-ex-grid">
      {groups.map((group) => {
        const maxAbs = Math.max(10, ...group.rows.map((r) => Math.abs(r.roi)));
        return (
          <section className="an-ex-col" key={group.prefix}>
            <div className="an-head">
              <h2>{group.title}</h2>
              <span className="an-meta">ROI · n</span>
            </div>
            <div className="an-ex-list">
              {group.rows.map((row, index) => {
                const id = `analytics-${group.prefix}-${row.label}`.replace(/[^a-zA-Z0-9_-]/g, '');
                const pct = Math.max(8, Math.min(100, (Math.abs(row.roi) / maxAbs) * 100));
                const isNeg = row.roi < 0;
                return (
                  <button
                    key={row.label}
                    id={id}
                    type="button"
                    className="an-ex-row"
                    title={`${row.label}: ${plural(row.count, 'flip')}, ${formatPercent(row.roi)} ROI, ${formatSignedMoney(row.net)}`}
                    onClick={() => onOpen(row.label, row.sellIds, id)}
                  >
                    <span className="an-ex-lbl">{row.label}</span>
                    <span className="an-ex-groove" aria-hidden="true">
                      <span
                        className={`an-ex-fill ${isNeg ? 'neg' : 'pos'}`}
                        style={{ width: `${pct}%`, '--i': index } as CSSProperties}
                      />
                    </span>
                    <span className={`n ${signClass(row.roi)}`}>{formatPercent(row.roi)}</span>
                    <span className="n m">{row.count}</span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function CalendarCell({
  days,
  onOpen,
}: {
  days: CalendarDay[];
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  const active = days.filter((day) => day.count > 0);
  const flipCount = active.reduce((sum, day) => sum + day.count, 0);
  const maxPos = Math.max(1, ...active.filter((d) => d.net > 0).map((d) => d.net));
  const maxNeg = Math.max(1, ...active.filter((d) => d.net < 0).map((d) => Math.abs(d.net)));

  // Place each month label at the first week column containing a day from that month.
  const monthMarkers: { month: string; col: number }[] = [];
  for (let col = 0; col < 13; col++) {
    const firstOfWeek = days[col * 7];
    if (!firstOfWeek) continue;
    const month = firstOfWeek.date.slice(0, 7);
    if (monthMarkers.length === 0 || monthMarkers[monthMarkers.length - 1].month !== month) {
      monthMarkers.push({ month, col: col + 1 });
    }
  }

  const toneFor = (day: CalendarDay): string => {
    if (day.count === 0) return '';
    if (Math.round(day.net * 100) === 0) return 'even';
    if (day.net > 0) {
      const ratio = day.net / maxPos;
      return ratio >= 0.65 ? 'g3' : ratio >= 0.25 ? 'g2' : 'g1';
    }
    const ratio = Math.abs(day.net) / maxNeg;
    return ratio >= 0.5 ? 'r2' : 'r1';
  };

  return (
    <section className="an-cell">
      <div className="an-head">
        <h2>90d Calendar</h2>
        <span className="an-meta">{plural(flipCount, 'flip')}</span>
      </div>
      <div className="an-cal-wrap">
        <div className="an-cal-dow" aria-hidden="true">
          <span /><span >M</span><span /><span>W</span><span /><span>F</span><span />
        </div>
        <div className="an-cal-grid">
          {days.map((day, idx) => {
            const tone = toneFor(day);
            const dateLabel = formatDate(`${day.date}T12:00:00Z`);
            if (day.count === 0) {
              return <span key={day.date} className="an-cal-cell" title={`${dateLabel} · No sales`} />;
            }
            const id = `analytics-cal-${day.date}`;
            const diag = Math.floor(idx / 7) + (idx % 7);
            return (
              <button
                key={day.date}
                id={id}
                type="button"
                className={`an-cal-cell is-active ${tone}`}
                style={{ '--i': diag } as CSSProperties}
                title={`${dateLabel} · ${plural(day.count, 'flip')} · ${formatSignedMoney(day.net)}`}
                aria-label={`${dateLabel}, ${plural(day.count, 'flip')}, ${formatSignedMoney(day.net)}`}
                onClick={() => onOpen(dateLabel, day.sellIds, id)}
              />
            );
          })}
        </div>
      </div>
      <div className="an-cal-months" aria-hidden="true">
        {monthMarkers.map((marker, idx) => {
          const end = monthMarkers[idx + 1]?.col ?? 14;
          return (
            <span key={marker.month} style={{ gridColumn: `${marker.col} / ${end}` }}>
              {formatMonth(marker.month)}
            </span>
          );
        })}
      </div>
    </section>
  );
}

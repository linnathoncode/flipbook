import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { Journal } from '../../app/actions';
import {
  analyze, ANALYTICS_PERIODS, PRICE_TIERS,
  type Analytics, type AnalyticsPeriod, type CalendarDay, type RepeatItemGroup, type RoiBucket, type SweetSpotRow, type TypeSpeedRow,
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
  returnTo?: AnalyticsPosition;
}

export function AnalyticsScreen({ journal, sync, onOpenTrades, returnTo }: Props) {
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
  const now = new Date();
  const data = analyze(book.flips, book.openBuys, period, now);
  const closed = data.closed.length;
  const openGroup = (label: string, sellIds: string[], controlId: string, inspectSellId?: string) => onOpenTrades({
    label,
    period: period === 'all' ? 'All time' : `Last ${PERIOD_LABEL[period]}`,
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
          <Kpi label="Weighted return" value={data.weightedReturn === undefined ? '\u2014' : formatPercent(data.weightedReturn)} sign={data.weightedReturn} />
          <Kpi label="Win rate" value={data.winRate === undefined ? '\u2014' : `${Math.round(data.winRate * 100)}%`} />
          <Kpi label="Return / day" value={data.returnPerDay === undefined ? '\u2014' : `${formatPercent(data.returnPerDay)}/d`} sign={data.returnPerDay} />
          <Kpi label="Median hold" value={data.medianHeldDays === undefined ? '\u2014' : formatDays(Math.round(data.medianHeldDays))} />
        </div>
      </header>
      <div className="page analytics-page" ref={page}>
        <CapitalBar journal={journal} now={now} />
        {closed === 0 ? (
          <section className="viz-card">
            <h2 ref={heading} tabIndex={-1}>No dated sales in this period</h2>
            <p className="note flush">Pick a longer period.</p>
          </section>
        ) : (
          <div className="viz-layout">
            <div className="viz-row viz-row-eq">
              <SweetSpotCard headingRef={heading} rows={data.sweetSpot} onOpen={openGroup} />
              <TypeSpeedCard rows={data.byTypeSpeed} onOpen={openGroup} />
            </div>
            <div className="viz-row viz-row-eq">
              <RoiColumnCard title="Hold Days → ROI" meta="weighted ROI · flips" group="hold" buckets={data.holdRoiBuckets} onOpen={openGroup} />
              <RoiColumnCard title="Float Rank → ROI" meta="within wear cap" group="float" buckets={data.floatRoiBuckets} onOpen={openGroup} />
            </div>
            <div className="viz-row viz-row-wide">
              <RepeatTilesCard data={data} onOpenGroup={openGroup} onOpenFlip={openFlip} />
              <CalendarCard days={data.dailyCalendar} onOpen={openGroup} />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function CapitalBar({ journal, now }: { journal: Journal; now: Date }) {
  const { book, folders } = journal.shelved;
  const heldBuys = folders.get(HOLDS_ID)?.openBuys ?? [];
  const sumCost = (trades: typeof heldBuys) => centsToDollars(trades.reduce((sum, t) => sum + t.priceCents, 0));

  const listedBuys = book.openBuys.filter((buy) => journal.listed.has(buy.id));
  const holdLockedBuys = book.openBuys.filter((buy) =>
    !journal.listed.has(buy.id) && buy.tradeHoldUntil !== undefined && Date.parse(buy.tradeHoldUntil) > now.getTime(),
  );
  const idleBuys = book.openBuys.filter((buy) =>
    !journal.listed.has(buy.id) && !(buy.tradeHoldUntil !== undefined && Date.parse(buy.tradeHoldUntil) > now.getTime()),
  );

  const segments = [
    { key: 'holds', label: 'Holds', amount: sumCost(heldBuys), count: heldBuys.length, tone: 'ink' },
    { key: 'listed', label: 'Listed', amount: sumCost(listedBuys), count: listedBuys.length, tone: 'pos' },
    { key: 'locked', label: 'Trade hold', amount: sumCost(holdLockedBuys), count: holdLockedBuys.length, tone: 'signal' },
    { key: 'idle', label: 'Idle', amount: sumCost(idleBuys), count: idleBuys.length, tone: 'muted' },
  ].filter((segment) => segment.count > 0);

  const total = segments.reduce((sum, segment) => sum + segment.amount, 0);
  if (segments.length === 0) return null;

  return (
    <section className="viz-card viz-capital" aria-label="Active capital">
      <div className="viz-head">
        <h2>Capital</h2>
        <span className="viz-meta">{formatMoney(total)}</span>
      </div>
      <div className="cap-bar" aria-hidden="true">
        {segments.map((segment) => (
          <div key={segment.key} className={`cap-seg ${segment.tone}`} style={{ flexGrow: Math.max(segment.amount, 0.01) }} />
        ))}
      </div>
      <div className="cap-legend">
        {segments.map((segment) => (
          <span key={segment.key} className="cap-item">
            <i className={`cap-dot ${segment.tone}`} aria-hidden="true" />
            <span>{segment.label}</span>
            <strong className="n">{formatMoney(segment.amount)}</strong>
            <span className="m">· {segment.count}</span>
          </span>
        ))}
      </div>
    </section>
  );
}

function SweetSpotCard({
  headingRef,
  rows,
  onOpen,
}: {
  headingRef: React.RefObject<HTMLHeadingElement>;
  rows: SweetSpotRow[];
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  return (
    <section className="viz-card">
      <div className="viz-head">
        <h2 ref={headingRef} tabIndex={-1}>Price × Wear</h2>
        <span className="viz-meta">ROI · count</span>
      </div>
      <div className="sweet-matrix">
        <span />
        {PRICE_TIERS.map(({ label }) => <span key={label} className="sweet-hdr">{label}</span>)}
        {rows.map((row) => (
          <div className="sweet-row-group" key={row.wear}>
            <span className="sweet-wear">{row.wear}</span>
            {row.cells.map((cell) => {
              const id = `analytics-sweet-${row.wear}-${cell.tier}`.replace(/[^a-zA-Z0-9_-]/g, '');
              if (cell.count === 0 || cell.roi === undefined) {
                return <span key={cell.tier} className="sweet-cell is-empty" aria-hidden="true">—</span>;
              }
              const tone = cell.roi < 0 ? 'r1' : cell.roi >= 18 ? 'g3' : cell.roi >= 10 ? 'g2' : 'g1';
              const roiText = `${cell.roi >= 0 ? '+' : ''}${Math.round(cell.roi)}%`;
              return (
                <button
                  key={cell.tier}
                  id={id}
                  type="button"
                  className={`sweet-cell ${tone}`}
                  title={`${row.wear} · ${cell.tier}: ${plural(cell.count, 'flip')}, ${formatPercent(cell.roi)} ROI, ${formatSignedMoney(cell.net)}`}
                  onClick={() => onOpen(`${row.wear} · ${cell.tier}`, cell.sellIds, id)}
                >
                  <span>{roiText}</span>
                  <small>{cell.count}</small>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

function RoiColumnCard({
  title,
  meta,
  group,
  buckets,
  onOpen,
}: {
  title: string;
  meta: string;
  group: string;
  buckets: RoiBucket[];
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  const populated = buckets.filter((b) => b.count > 0 && b.roi !== undefined);
  const maxAbs = Math.max(10, ...populated.map((b) => Math.abs(b.roi!)));
  const hasNeg = populated.some((b) => b.roi! < 0);

  return (
    <section className="viz-card">
      <div className="viz-head">
        <h2>{title}</h2>
        <span className="viz-meta">{meta}</span>
      </div>
      {populated.length === 0 ? (
        <p className="note flush">No data in this period.</p>
      ) : (
        <div className="col-chart" data-has-neg={hasNeg || undefined}>
          <div className="col-grid-bg" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div className="col-bars">
            {buckets.map((bucket) => {
              const id = `analytics-${group}-${bucket.label}`.replace(/[^a-zA-Z0-9_-]/g, '');
              const roi = bucket.roi;
              const pct = roi === undefined ? 0 : Math.max(6, Math.min(100, (Math.abs(roi) / maxAbs) * 100));
              const empty = bucket.count === 0 || roi === undefined;
              const roiText = empty ? '—' : `${roi >= 0 ? '+' : ''}${Math.round(roi)}%`;
              return (
                <button
                  key={bucket.label}
                  id={id}
                  type="button"
                  className="col-item"
                  disabled={empty}
                  title={empty ? `${bucket.label}: no flips` : `${bucket.label}: ${plural(bucket.count, 'flip')}, ${formatPercent(roi)} ROI, ${formatSignedMoney(bucket.net)}`}
                  onClick={() => !empty && onOpen(`${title.split(' ')[0]} ${bucket.label}`, bucket.sellIds, id)}
                >
                  <span className={`col-val n ${empty ? 'm' : signClass(roi)}`}>{roiText}</span>
                  <span className="col-track">
                    {!empty && (
                      <span className={`col-bar ${roi < 0 ? 'neg' : 'pos'}`} style={{ height: `${pct}%` }} />
                    )}
                  </span>
                  <span className="col-lbl">{bucket.label}</span>
                  <span className="col-cnt">{empty ? '' : bucket.count}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function TypeSpeedCard({
  rows,
  onOpen,
}: {
  rows: TypeSpeedRow[];
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  const maxAbs = Math.max(10, ...rows.map((row) => Math.abs(row.roi)));
  return (
    <section className="viz-card">
      <div className="viz-head">
        <h2>Type ROI &amp; Speed</h2>
        <span className="viz-meta">ROI · med hold</span>
      </div>
      <div className="speed-list">
        {rows.map((row) => {
          const id = `analytics-type-${row.kind}`;
          const width = Math.max(6, Math.min(100, (Math.abs(row.roi) / maxAbs) * 100));
          return (
            <button
              key={row.kind}
              id={id}
              type="button"
              className="speed-row"
              title={`${KIND_PLURAL[row.kind]}: ${plural(row.count, 'flip')}, ${formatSignedMoney(row.net)}`}
              onClick={() => onOpen(KIND_PLURAL[row.kind], row.sellIds, id)}
            >
              <span className="speed-lbl">{KIND_PLURAL[row.kind]}</span>
              <span className="speed-track" aria-hidden="true">
                <span className={`speed-fill ${row.roi < 0 ? 'neg' : 'pos'}`} style={{ width: `${width}%` }} />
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



function RepeatTilesCard({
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
      <section className="viz-card">
        <div className="viz-head">
          <h2>Repeat Flips (2+×)</h2>
          <span className="viz-meta">best → worst</span>
        </div>
        <div className="viz-tiles">
          {repeats.map((group) => {
            const id = `analytics-repeat-${group.name}`.replace(/[^a-zA-Z0-9_-]/g, '');
            const color = rarityColor(group.item) ?? 'var(--rule)';
            return (
              <button
                key={group.name}
                id={id}
                type="button"
                className="viz-tile-btn"
                title={`${group.name} · ${group.count}× · ${Math.round(group.winRate * 100)}% win · ${formatSignedMoney(group.net)}`}
                onClick={() => onOpenGroup(group.name, group.sellIds, id)}
              >
                <span className="tile viz-tile-img" style={{ '--r': color } as CSSProperties}>
                  <SteamImage iconUrl={group.item.iconUrl} width={128} height={96} fallback={group.name.slice(0, 4)} />
                </span>
                <span className={`n pl ${signClass(group.roi)}`}>{formatPercent(group.roi)}</span>
                <span className="viz-tile-sub">{group.count}×{group.medianDays !== undefined ? ` · ${formatDays(Math.round(group.medianDays))}` : ''}</span>
              </button>
            );
          })}
        </div>
      </section>
    );
  }

  const swings = [...data.best.slice(0, 6), ...data.worst.slice(0, 4)];
  if (swings.length === 0) return null;
  return (
    <section className="viz-card">
      <div className="viz-head">
        <h2>Biggest Swings</h2>
        <span className="viz-meta">best → worst</span>
      </div>
      <div className="viz-tiles">
        {swings.map((flip) => {
          const id = `analytics-swing-${flip.sell.id}`;
          const title = itemTitle(flip.sell.item, flip.sell.source);
          const color = rarityColor(flip.sell.item) ?? 'var(--rule)';
          const days = heldDays(flip);
          return (
            <button
              key={flip.sell.id}
              id={id}
              type="button"
              className="viz-tile-btn"
              title={`${title.name} · ${formatSignedMoney(flip.netProfit)} (${formatPercent(flip.profitPercent)})`}
              onClick={() => onOpenFlip(flip, id)}
            >
              <span className="tile viz-tile-img" style={{ '--r': color } as CSSProperties}>
                <SteamImage iconUrl={flip.sell.item.iconUrl} width={128} height={96} fallback={title.name.slice(0, 4)} />
              </span>
              <span className={`n pl ${signClass(flip.profitPercent)}`}>{formatPercent(flip.profitPercent)}</span>
              <span className="viz-tile-sub">{days === undefined ? formatSignedMoney(flip.netProfit) : formatDays(days)}</span>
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
  const tail = Math.min(3, Math.floor(limit / 3));
  return [...items.slice(0, limit - tail), ...items.slice(-tail)];
}

function CalendarCard({
  days,
  onOpen,
}: {
  days: CalendarDay[];
  onOpen: (label: string, sellIds: string[], controlId: string) => void;
}) {
  const active = days.filter((day) => day.count > 0);
  const maxPos = Math.max(1, ...active.filter((d) => d.net > 0).map((d) => d.net));
  const maxNeg = Math.max(1, ...active.filter((d) => d.net < 0).map((d) => Math.abs(d.net)));
  // Unique months spanned by the 91-day window for the axis labels.
  const months = [...new Set(days.map((d) => d.date.slice(0, 7)))];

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
    <section className="viz-card">
      <div className="viz-head">
        <h2>90d Calendar</h2>
        <span className="viz-meta">{active.length} active</span>
      </div>
      <div className="cal-grid">
        {days.map((day) => {
          const tone = toneFor(day);
          const dateLabel = formatDate(`${day.date}T12:00:00Z`);
          if (day.count === 0) {
            return <span key={day.date} className="cal-cell" title={`${dateLabel} · No sales`} />;
          }
          const id = `analytics-cal-${day.date}`;
          return (
            <button
              key={day.date}
              id={id}
              type="button"
              className={`cal-cell active ${tone}`}
              title={`${dateLabel} · ${plural(day.count, 'flip')} · ${formatSignedMoney(day.net)}`}
              aria-label={`${dateLabel}, ${plural(day.count, 'flip')}, ${formatSignedMoney(day.net)}`}
              onClick={() => onOpen(dateLabel, day.sellIds, id)}
            />
          );
        })}
      </div>
      <div className="cal-axis">
        {months.map((month) => <span key={month}>{formatMonth(month)}</span>)}
      </div>
    </section>
  );
}

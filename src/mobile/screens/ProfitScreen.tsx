import { useMemo, type CSSProperties } from 'react';
import type { Journal } from '../../app/actions';
import { analyze, ANALYTICS_PERIODS, type Analytics, type AnalyticsPeriod } from '../../domain/analytics';
import { KIND_PLURAL } from '../../domain/itemKinds';
import type { SheetRow } from '../../domain/listFilters';
import { bestSpot, profitColumns } from '../../domain/profitColumns';
import { stageOf } from '../../domain/today';
import { CalendarCell, SweetSpotCell } from '../../ui/components/AnalyticsScreen';
import { signClass } from '../../ui/components/shared';
import { formatDays, formatMoney, formatPercent, formatSignedMoney, plural } from '../../ui/format';
import { usePreference } from '../../ui/usePreference';
import { phoneDate } from '../words';

const PERIOD_LABEL: Record<AnalyticsPeriod, string> = { '30d': '30 days', '90d': '90 days', all: 'All time' };

const QUESTIONS = {
  type: 'Item type', price: 'Price and wear', held: 'Days held', float: 'Float in its wear', rarity: 'Quality', collection: 'Collection',
  variant: 'StatTrak or not', stickers: 'Stickers', extras: 'Patterns and charms', repeats: 'Repeat flips', days: 'Day by day',
} as const;
type Question = keyof typeof QUESTIONS;

interface Bar {
  label: string;
  roi: number;
  net: number;
  count: number;
  medianDays?: number;
  sellIds: string[];
}

export interface FlipGroup {
  label: string;
  sellIds: string[];
}

interface Props {
  journal: Journal;
  flips: SheetRow[];
  holds: SheetRow[];
  now: Date;
  onOpenGroup: (group: FlipGroup) => void;
  onOpenStage: (stage: 'listed' | 'ready' | 'locked' | 'holds') => void;
}

export function ProfitScreen({ journal, flips, holds, now, onOpenGroup, onOpenStage }: Props) {
  const [period, setPeriod] = usePreference<AnalyticsPeriod>('analytics-period', '90d');
  const [question, setQuestion] = usePreference<Question>('phone-question', 'type');
  const { book } = journal.shelved;
  const data = useMemo(() => analyze(book.flips, book.openBuys, period, now), [book, period, now]);
  const asked = question in QUESTIONS ? question : 'type';
  const spot = bestSpot(data.sweetSpot);
  const open = (label: string, sellIds: string[]) => onOpenGroup({ label, sellIds });

  return (
    <div className="screen profit">
      <header className="items-head">
        <h1>Profit</h1>
        <div className="lists" role="group" aria-label="Period">
          {ANALYTICS_PERIODS.map((option) => <button key={option} type="button" aria-pressed={period === option} onClick={() => setPeriod(option)}>{PERIOD_LABEL[option]}</button>)}
        </div>
      </header>
      {data.closed.length === 0 ? <p className="nothing">No dated sales in this period. Pick a longer one.</p> : (
        <>
          <div className="summary">
            <b className={`n big ${signClass(data.net)}`}>{formatSignedMoney(data.net)}</b>
            <span>{plural(data.closed.length, 'flip')}{data.winRate !== undefined && `, ${Math.round(data.winRate * 100)}% won`}{data.weightedReturn !== undefined && `, ${formatPercent(data.weightedReturn)} on what they cost`}</span>
            {data.medianHeldDays !== undefined && <span className="quiet">Usually held {plural(Math.round(data.medianHeldDays), 'day')}{data.returnPerDay !== undefined && `, ${formatPercent(data.returnPerDay)} a day`}</span>}
          </div>
          <Columns data={data} period={period} now={now} onOpen={open} />
          <section className="day">
            <div className="section-head">
              <h2>What pays</h2>
              <label><span className="sr">By</span>
                <select value={asked} onChange={(event) => setQuestion(event.target.value as Question)}>
                  {(Object.keys(QUESTIONS) as Question[]).map((key) => <option key={key} value={key}>{QUESTIONS[key]}</option>)}
                </select>
              </label>
            </div>
            {asked === 'price' ? (
              <div className="analytics-page">
                {spot && <button type="button" className="line" onClick={() => open(`${spot.wear}, ${spot.tier}`, spot.sellIds)}><span>{spot.wear} at {spot.tier} pays best</span><span><span className="quiet">{plural(spot.count, 'flip')}</span> <span className="n pos">{formatPercent(spot.roi)}</span></span></button>}
                <SweetSpotCell headingRef={{ current: null }} tiers={data.priceTiers} rows={data.sweetSpot} onOpen={open} />
              </div>
            ) : asked === 'days' ? <div className="analytics-page"><CalendarCell days={data.dailyCalendar} onOpen={open} /></div> : <Bars bars={barsFor(asked, data)} onOpen={open} />}
          </section>
        </>
      )}
      <Money flips={flips} holds={holds} onOpenStage={onOpenStage} />
    </div>
  );
}

function barsFor(question: Exclude<Question, 'price' | 'days'>, data: Analytics): Bar[] {
  switch (question) {
    case 'type': return data.byTypeSpeed.map((row) => ({ ...row, label: KIND_PLURAL[row.kind] }));
    case 'held': return withSales(data.holdRoiBuckets);
    case 'float': return withSales(data.floatRoiBuckets);
    case 'rarity': return data.byRarity.map((row) => ({ ...row, label: row.rarity }));
    case 'collection': {
      const best = data.collections.best;
      return [...best, ...data.collections.worst.filter((row) => !best.some(({ key }) => key === row.key)).reverse()];
    }
    case 'variant': return data.byVariant;
    case 'stickers': return data.byStickers;
    case 'extras': return data.byExtras;
    case 'repeats': return data.repeatItems.map((row) => ({ ...row, label: row.name }));
  }
}

const withSales = (buckets: Analytics['holdRoiBuckets']): Bar[] =>
  buckets.flatMap((bucket) => (bucket.roi === undefined ? [] : [{ ...bucket, roi: bucket.roi }]));

function Bars({ bars, onOpen }: { bars: Bar[]; onOpen: (label: string, sellIds: string[]) => void }) {
  if (bars.length === 0) return <p className="nothing">Nothing to show for this period.</p>;
  const widest = Math.max(10, ...bars.map((bar) => Math.abs(bar.roi)));
  return (
    <div className="bars">
      {bars.map((bar) => (
        <button key={bar.label} type="button" onClick={() => onOpen(bar.label, bar.sellIds)}>
          <span className="bar-words"><span>{bar.label}</span><span className={`n ${signClass(bar.roi)}`}>{formatPercent(bar.roi)}</span></span>
          <span className="bar" aria-hidden="true"><i className={signClass(bar.roi)} style={{ width: `${Math.max(2, (Math.abs(bar.roi) / widest) * 100)}%` }} /></span>
          <span className="quiet">{[plural(bar.count, 'flip'), formatSignedMoney(bar.net), bar.medianDays === undefined ? undefined : `${formatDays(Math.round(bar.medianDays))} held`].filter(Boolean).join(', ')}</span>
        </button>
      ))}
    </div>
  );
}

const month = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });

function Columns({ data, period, now, onOpen }: { data: Analytics; period: AnalyticsPeriod; now: Date; onOpen: (label: string, sellIds: string[]) => void }) {
  const columns = profitColumns(data.closed, period, now);
  const top = Math.max(0, ...columns.map(({ net }) => net));
  const bottom = Math.max(0, ...columns.map(({ net }) => -net));
  const span = top + bottom || 1;
  const yearly = columns.length > 1 && columns[1]!.start.getMonth() === 0 && columns[0]!.start.getMonth() === 0 && columns[1]!.start.getFullYear() !== columns[0]!.start.getFullYear();
  const name = (start: Date) => (period !== 'all' ? `Week of ${phoneDate(start, now)}` : yearly ? String(start.getFullYear()) : month.format(start));
  const short = (start: Date) => (period !== 'all' ? phoneDate(start, now) : name(start));
  const last = columns.at(-1);
  if (!last) return null;
  return (
    <div className="columns-wrap">
      <div className="columns" style={{ '--zero': top / span } as CSSProperties}>
        {columns.map(({ start, net, sellIds }) => (
          <button key={start.getTime()} type="button" disabled={sellIds.length === 0} onClick={() => onOpen(name(start), sellIds)}
            aria-label={`${name(start)}, ${sellIds.length ? `${formatSignedMoney(net)} from ${plural(sellIds.length, 'flip')}` : 'no sales'}`}>
            {sellIds.length > 0 && <i className={signClass(net)} style={{ '--size': Math.abs(net) / span } as CSSProperties} />}
          </button>
        ))}
      </div>
      <div className="columns-foot"><span>{short(columns[0]!.start)}</span><span>{period === 'all' ? short(last.start) : 'This week'} <span className={`n ${signClass(last.net)}`}>{formatSignedMoney(last.net)}</span></span></div>
    </div>
  );
}

/** What unsold items cost, by where they are. */
function Money({ flips, holds, onOpenStage }: Pick<Props, 'flips' | 'holds' | 'onOpenStage'>) {
  const open = holds.filter((row) => row.status === 'open');
  const groups = [
    ...(['listed', 'ready', 'locked'] as const).map((stage) => ({ stage, rows: flips.filter((row) => stageOf(row) === stage) })),
    { stage: 'holds' as const, rows: open },
  ].filter(({ rows }) => rows.length > 0);
  if (groups.length === 0) return null;
  const cost = (rows: SheetRow[]) => rows.reduce((sum, row) => sum + (row.buyPrice ?? 0), 0);
  const label = { listed: 'Listed', ready: 'Ready to list', locked: 'Locked', holds: 'Holds' };
  return (
    <section className="day">
      <h2>Where your money is<span className="n">{formatMoney(groups.reduce((sum, { rows }) => sum + cost(rows), 0))}</span></h2>
      {groups.map(({ stage, rows }) => (
        <button key={stage} type="button" className="line" onClick={() => onOpenStage(stage)}>
          <span>{label[stage]} <span className="quiet">{plural(rows.length, 'item')}</span></span><span className="n">{formatMoney(cost(rows))}</span>
        </button>
      ))}
    </section>
  );
}

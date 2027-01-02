import type { CSSProperties } from 'react';
import type { AnalyticsPeriod } from '../../domain/analytics';
import type { Flip } from '../../domain/profit';
import { profitColumns } from '../../domain/profitColumns';
import { formatSignedMoney, plural } from '../format';
import { phoneDate } from '../itemWords';
import { signClass } from './shared';

const month = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });

/** Profit by week, or by month over all time. Each column opens its flips. */
export function ProfitColumns({ flips, period, now, onOpen }: { flips: Flip[]; period: AnalyticsPeriod; now: Date; onOpen: (label: string, sellIds: string[], controlId: string) => void }) {
  const columns = profitColumns(flips, period, now);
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
          <button key={start.getTime()} id={`profit-column-${start.getTime()}`} type="button" disabled={sellIds.length === 0}
            onClick={() => onOpen(name(start), sellIds, `profit-column-${start.getTime()}`)} title={sellIds.length ? `${name(start)}: ${formatSignedMoney(net)} from ${plural(sellIds.length, 'flip')}` : undefined}
            aria-label={`${name(start)}, ${sellIds.length ? `${formatSignedMoney(net)} from ${plural(sellIds.length, 'flip')}` : 'no sales'}`}>
            {sellIds.length > 0 && <i className={signClass(net)} style={{ '--size': Math.abs(net) / span } as CSSProperties} />}
          </button>
        ))}
      </div>
      <div className="columns-foot"><span>{short(columns[0]!.start)}</span><span>{period === 'all' ? short(last.start) : 'This week'} <span className={`num ${signClass(last.net)}`}>{formatSignedMoney(last.net)}</span></span></div>
    </div>
  );
}

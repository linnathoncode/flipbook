/** What a sheet adds up to, drawn. Each picture has the exact figures in its title. */
import { useMemo, type ReactNode } from 'react';
import { totalRows, type ListFilter, type SheetRow } from '../../domain/listFilters';
import { isWin } from '../../domain/profit';
import { STAGE_NAME, stageFilter, stageOf, todayEvents, type Stage } from '../../domain/today';
import { formatMoney, formatSignedMoney, plural } from '../format';
import { Split } from './charts';
import { FlipTotals } from './FlipTotals';
import { Glyph } from './Glyph';
import { NewsHeadline } from './NewsHeadline';
import { RollingNumber } from './RollingNumber';
import { signClass } from './shared';

const STAGES: Stage[] = ['listed', 'ready', 'locked'];
export const costOf = (rows: SheetRow[]) => rows.reduce((sum, row) => sum + (row.buyPrice ?? 0), 0);

/** Flips and folders you made: profit so far, profit lately, and what's still in items. */
export function FlipsSummary({ rows, since, onFilter }: { rows: SheetRow[]; since?: string; onFilter: (filter: ListFilter) => void }) {
  const { net, closed, weightedPercent } = totalRows(rows);
  const wins = rows.filter((row) => row.net !== undefined && isWin(row.net)).length;
  const [events, now] = useMemo(() => {
    const at = new Date();
    return [todayEvents(rows.map((row) => ({ row, counted: true })), at), at];
  }, [rows]);
  const open = rows.filter((row) => row.status === 'open');
  return (
    <div className="sums">
      {net !== undefined && <div className="sum" title={`Net profit from ${plural(closed, 'closed flip')}. The percentage is on what they cost.`}><FlipTotals net={net} percent={weightedPercent} wins={wins} flips={closed} rolling /></div>}
      <NewsHeadline events={events} since={since} now={now} />
      {open.length > 0 && <OpenMoney open={open} onFilter={onFilter} />}
    </div>
  );
}

/** Money in unsold items, cut by how far each is from a sale. Each part shows its rows. */
function OpenMoney({ open, onFilter }: { open: SheetRow[]; onFilter: (filter: ListFilter) => void }) {
  const stages = STAGES.map((stage) => ({ stage, rows: open.filter((row) => stageOf(row) === stage) })).filter(({ rows }) => rows.length > 0);
  const expected = open.reduce((sum, row) => sum + (row.listing?.net ?? 0), 0);
  return (
    <div className="sum">
      <p className="big-line">
        <b className="num big"><RollingNumber value={costOf(open)} text={formatMoney(costOf(open))} zero="$0.00" /></b>
        <span>in {plural(open.length, 'open item')}</span>
      </p>
      <Split parts={stages.map(({ stage, rows }) => ({ tone: stage, size: costOf(rows) }))} />
      <div className="sum-stages">
        {stages.map(({ stage, rows }) => (
          <button key={stage} type="button" onClick={() => onFilter(stageFilter(stage))} title={`${STAGE_NAME[stage]}: ${plural(rows.length, 'item')}, paid ${formatMoney(costOf(rows))}. Click to show ${rows.length === 1 ? 'it' : 'them'}.`}>
            <span className={`stage ${stage}`}><Glyph name={stage} />{STAGE_NAME[stage]}</span> <b>{rows.length}</b>
            {stage === 'listed' && <span className="num expected" title="Expected profit if every listing sells at its asking price, after the fee">{formatSignedMoney(expected)}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Items kept: what was paid against what they'd sell for now. */
export function HoldsSummary({ open, children }: { open: SheetRow[]; children: ReactNode }) {
  const { nowPrice, nowNet, pricedBuy } = totalRows(open);
  const cost = costOf(open);
  const longest = open.reduce((days, row) => Math.max(days, row.held ?? 0), 0);
  const priced = open.filter((row) => row.quote).length;
  return (
    <div className="sums">
      <div className="sum">
        <p className="big-line">
          <b className="num big" title={nowPrice === undefined ? 'What they cost' : 'What they sell for on CSFloat now'}><RollingNumber value={nowPrice ?? cost} text={formatMoney(nowPrice ?? cost)} zero="$0.00" /></b>
          {nowNet !== undefined && <span className={`num ${signClass(nowNet)}`} title="Profit if sold now, after fees"><RollingNumber value={nowNet} text={formatSignedMoney(nowNet)} zero="+$0.00" /></span>}
        </p>
        <Versus bars={[{ label: 'Paid', amount: cost }, ...(nowPrice === undefined ? [] : [{ label: 'Now' as const, amount: nowPrice }])]} />
        {pricedBuy !== undefined && priced < open.length && <p className="hint">Only {priced} of {open.length} are priced. Those cost {formatMoney(pricedBuy)}.</p>}
      </div>
      <div className="sum">
        <p className="big-line"><b className="num big">{open.length}</b><span>{open.length === 1 ? 'item held' : 'items held'}</span>
          {open.length > 0 && <span className="held-days" title="Longest held"><Glyph name="clock" />up to {plural(longest, 'day')}</span>}</p>
        {children}
      </div>
    </div>
  );
}

/** Two amounts to the same scale. */
export function Versus({ bars }: { bars: { label: 'Paid' | 'Now'; amount: number }[] }) {
  const most = Math.max(0.01, ...bars.map(({ amount }) => amount));
  return (
    <div className="versus">
      {bars.map(({ label, amount }) => (
        <div key={label}><span>{label}</span><i aria-hidden="true"><i className={label.toLowerCase()} style={{ width: `${(amount / most) * 100}%` }} /></i><span className="num">{formatMoney(amount)}</span></div>
      ))}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import type { SheetRow } from '../../domain/listFilters';
import { groupByMonth, type MonthGroup } from '../../domain/monthGroups';
import { stageOf, type Stage } from '../../domain/today';
import { isAfter, signClass } from '../../ui/components/shared';
import { formatMoney, formatSignedMoney, plural } from '../../ui/format';
import { phoneMonth, type Figure } from '../words';
import { Glyph } from './Glyph';
import { ItemRow } from './parts';

/** A bit over a screenful. The next ones are added before the end comes into view, so there are no pages to turn. */
const STEP = 30;
const AHEAD = '900px';

interface Props {
  rows: SheetRow[];
  now: Date;
  since?: string;
  figure: Figure;
  /** Under a heading for each month, with what that month made. */
  byMonth?: boolean;
  /** Under a heading for each step to a sale. The rows have to come in that order. */
  byStage?: boolean;
  kept?: boolean;
  picked?: ReadonlySet<string>;
  onOpen: (row: SheetRow) => void;
  onHold?: (row: SheetRow) => void;
}

export function RowList({ rows, now, since, figure, byMonth = false, byStage = false, kept, picked, onOpen, onHold }: Props) {
  const [limit, setLimit] = useState(STEP);
  const end = useRef<HTMLDivElement>(null);
  const more = limit < rows.length;

  useEffect(() => {
    if (!more || !end.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setLimit((current) => current + STEP);
    }, { root: end.current.closest('.screen, .over-page'), rootMargin: AHEAD });
    observer.observe(end.current);
    return () => observer.disconnect();
    // A new observer after each step, because one that is still in view doesn't report again.
  }, [more, limit]);

  const longest = kept ? Math.max(1, ...rows.map((row) => row.held ?? 0)) : undefined;
  const draw = (row: SheetRow) => (
    <ItemRow longest={longest} key={row.key} row={row} now={now} figure={figure} kept={kept} isNew={isAfter(row.soldAt ?? row.boughtAt, since)}
      picking={Boolean(picked?.size)} picked={picked?.has(row.key)} onOpen={() => onOpen(row)} onHold={onHold && (() => onHold(row))} />
  );

  const groups = byMonth ? groupByMonth(rows).map((group) => ({ key: group.month ?? 'undated', rows: group.rows, head: <MonthHead group={group} now={now} /> }))
    : byStage ? STAGES.map((stage) => ({ key: stage, rows: rows.filter((row) => stageOf(row) === stage) })).filter((group) => group.rows.length > 0).map((group) => ({ ...group, head: <StageHead stage={group.key} rows={group.rows} /> }))
      : undefined;

  // Groups are totalled from every row, not just the ones drawn so far.
  let left = limit;
  return (
    <div className="rows">
      {groups ? groups.map((group) => {
        if (left <= 0) return null;
        const part = group.rows.slice(0, left);
        left -= part.length;
        return (
          <section key={group.key}>
            {group.head}
            {part.map(draw)}
          </section>
        );
      }) : rows.slice(0, limit).map(draw)}
      {more && <div ref={end} className="rows-end" />}
    </div>
  );
}

const STAGES: Stage[] = ['listed', 'ready', 'locked'];
export const STAGE_NAME: Record<Stage, string> = { listed: 'Listed', ready: 'Ready to list', locked: 'Locked' };

function StageHead({ stage, rows }: { stage: Stage; rows: SheetRow[] }) {
  const paid = rows.reduce((sum, row) => sum + (row.buyPrice ?? 0), 0);
  return (
    <h2 className="month">
      <span className={`stage ${stage}`}><Glyph name={stage} />{STAGE_NAME[stage]} <span className="quiet">{rows.length}</span></span>
      {stage === 'listed' ? <span className="n expected">{formatSignedMoney(rows.reduce((sum, row) => sum + row.listing!.net, 0))}</span> : <span className="n quiet">{formatMoney(paid)}</span>}
    </h2>
  );
}

function MonthHead({ group: { month, flips, net }, now }: { group: MonthGroup; now: Date }) {
  const date = month === undefined ? undefined : new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1);
  return (
    <h2 className="month">
      <span>{date ? phoneMonth(date, now) : 'No sale date'}</span>
      {flips > 0 && <span><span className="quiet">{plural(flips, 'flip')}</span> <span className={`n ${signClass(net)}`}>{formatSignedMoney(net)}</span></span>}
    </h2>
  );
}

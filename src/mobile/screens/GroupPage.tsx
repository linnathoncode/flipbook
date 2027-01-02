import { useMemo } from 'react';
import { sortRows, totalRows, type SheetRow } from '../../domain/listFilters';
import { signClass } from '../../ui/components/shared';
import { formatPercent, formatSignedMoney, plural } from '../../ui/format';
import { Page } from './parts';
import type { FlipGroup } from './ProfitScreen';
import { RowList } from './RowList';

/** The flips behind a figure on Profit. */
export function GroupPage({ group, flips, now, onBack, onOpen }: { group: FlipGroup; flips: SheetRow[]; now: Date; onBack: () => void; onOpen: (row: SheetRow) => void }) {
  const rows = useMemo(() => {
    const ids = new Set(group.sellIds);
    return sortRows(flips.filter((row) => row.status === 'closed' && row.sell && ids.has(row.sell.id)), { key: 'sold', descending: true });
  }, [group, flips]);
  const { net, closed, weightedPercent } = totalRows(rows);
  return (
    <Page label={group.label} onBack={onBack}>
      <h1>{group.label}</h1>
      {net !== undefined && (
        <div className="summary"><b className={`n big ${signClass(net)}`}>{formatSignedMoney(net)}</b>
          <span>{plural(closed, 'flip')}{weightedPercent !== undefined && `, ${formatPercent(weightedPercent)} on what they cost`}</span></div>
      )}
      {rows.length > 0 ? <RowList rows={rows} now={now} figure="profit" onOpen={onOpen} /> : <p className="nothing">None of these trades are in Flips anymore.</p>}
    </Page>
  );
}

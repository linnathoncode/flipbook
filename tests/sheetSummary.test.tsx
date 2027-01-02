import { renderToStaticMarkup } from 'react-dom/server';
import { buildJournalView } from '../src/domain/journal';
import { filterRows, sectionRows } from '../src/domain/listFilters';
import { listedBuys } from '../src/domain/listings';
import { stageFilter, stageOf, type Stage } from '../src/domain/today';
import { FlipsSummary, HoldsSummary } from '../src/ui/components/SheetSummary';
import { skin, sticker, trade } from './builders';

const NOW = new Date('2026-10-15T12:00:00Z');
const nothing = () => {};
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

/** A win, a loss, and three unsold buys: one listed, one that can be listed, one still on trade hold. */
function rows() {
  const won = trade('buy', skin({ floatValue: 0.1 }), '2026-09-01', 1000);
  const lost = trade('buy', skin({ floatValue: 0.2 }), '2026-09-01', 1000);
  const listed = trade('buy', sticker('Sticker | Crown (Foil)'), '2026-10-01', 1000);
  const locked = trade('buy', skin({ floatValue: 0.3 }), '2026-10-14', 400);
  const view = buildJournalView([
    won, trade('sell', won.item, '2026-09-10', 1500), lost, trade('sell', lost.item, '2026-09-11', 800),
    listed, trade('buy', sticker('Sticker | Titan'), '2026-10-02', 600), locked,
  ], [], 0);
  return sectionRows({ flips: view.flips, openBuys: view.openBuys, sales: [] }, 0, NOW, {
    listed: listedBuys(view.openBuys, [{ id: 'l1', priceCents: 1500, listedAt: '2026-10-12T00:00:00Z', auction: false, item: listed.item }]),
  }).map((row) => (row.buy?.id === locked.id ? { ...row, tradeHold: { until: '2026-10-21T00:00:00Z', side: 'buy' as const } } : row));
}

// React warns that layout effects don't run in a plain render, which is what these tests want.
beforeAll(() => {
  const log = console.error;
  vi.spyOn(console, 'error').mockImplementation((...args) => String(args[0]).includes('useLayoutEffect does nothing') || log(...args));
});
afterAll(() => vi.restoreAllMocks());

describe('what a sheet adds up to', () => {
  it('draws wins against losses and keeps every figure', () => {
    const page = text(renderToStaticMarkup(<FlipsSummary rows={rows()} onFilter={nothing} />));
    expect(page).toContain('+$3.00');
    expect(page).toContain('+15.0%');
    expect(page).toMatch(/1 .*1 .*50%/);
    expect(page).toContain('$20.00 in 3 open items');
    expect(page).toMatch(/Listed 1 \+\$5\.00 .*Ready to list 1 .*Locked 1/);
  });

  it('shows the rows a stage counted when it\'s clicked', () => {
    const all = rows();
    for (const stage of ['listed', 'ready', 'locked'] as Stage[]) {
      expect(filterRows(all, stageFilter(stage)).map((row) => row.key)).toEqual(all.filter((row) => stageOf(row) === stage).map((row) => row.key));
      expect(filterRows(all, stageFilter(stage))).toHaveLength(1);
    }
  });

  it('leaves out profit and open money when there is none', () => {
    const page = text(renderToStaticMarkup(<FlipsSummary rows={[]} onFilter={nothing} />));
    expect(page).not.toContain('open item');
    expect(page).not.toContain('NaN');
  });

  it('shows what holds cost until they are priced', () => {
    const open = rows().filter((row) => row.status === 'open');
    const page = text(renderToStaticMarkup(<HoldsSummary open={open}>{null}</HoldsSummary>));
    expect(page).toContain('$20.00');
    expect(page).toContain('3 items held');
    expect(page).toContain('up to 14 days');
    expect(page).not.toContain('Now');
  });
});

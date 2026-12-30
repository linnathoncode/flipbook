import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildJournalView } from '../src/domain/journal';
import { sectionRows, type SheetRow } from '../src/domain/listFilters';
import { listedBuys, type Listing } from '../src/domain/listings';
import { SheetTable } from '../src/ui/components/SheetTable';
import { TradeDetails } from '../src/ui/components/TradeInspector';
import type { Selection } from '../src/ui/useSelection';
import { skin, sticker, trade } from './builders';

const NOW = new Date('2026-10-15T12:00:00Z');
const nothing = () => {};
const selection = { count: 0, has: () => false, click: nothing, setAll: nothing, clear: nothing } as unknown as Selection;

const crown = sticker('Sticker | Crown (Foil)');
const titan = sticker('Sticker | Titan');
const listing = (item: Listing['item'], priceCents: number): Listing => ({ id: `l${priceCents}`, priceCents, listedAt: '2026-10-14T00:00:00Z', auction: false, item });

/** One flip that made $1.80, a buy listed at a gain, one listed at a loss, and one not listed. */
function rows(): SheetRow[] {
  const bought = trade('buy', skin({ floatValue: 0.1 }), '2026-09-01', 1000);
  const sold = trade('sell', bought.item, '2026-09-10', 1204.0816);
  const buys = [trade('buy', crown, '2026-10-01', 1000), trade('buy', titan, '2026-10-02', 1000), trade('buy', sticker('Sticker | Howling Dawn'), '2026-10-03', 1000)];
  const view = buildJournalView([bought, sold, ...buys], [], 0.02);
  const listed = listedBuys(view.openBuys, [listing(crown, 1500), listing(titan, 700)]);
  return sectionRows({ flips: view.flips, openBuys: view.openBuys, sales: [] }, 0.02, NOW, { listed });
}

function draw(shown: SheetRow[]) {
  const html = renderToStaticMarkup(
    <SheetTable rows={shown} allRows={shown} hasSales detailsTrigger={createRef()} detailsId="details" inlineDetails
      onToggleDetails={nothing} detail="detailed" showMarketPrices={false} sort={{ key: 'bought', descending: true }} onSort={nothing}
      selection={selection} empty="" onRowMenu={nothing} onRowDrag={nothing} onPickBuy={nothing} />,
  );
  const cell = (name: string, column: string) => {
    const row = html.split('<tr').find((part) => part.includes(`Select ${name}`))!;
    return row.split('<td').find((part) => part.includes(`data-col="${column}"`))!;
  };
  return { cell, footer: html.slice(html.indexOf('<tfoot')) };
}

// React warns that layout effects don't run in a plain render, which is what these tests want.
beforeAll(() => {
  const log = console.error;
  vi.spyOn(console, 'error').mockImplementation((...args) => String(args[0]).includes('useLayoutEffect does nothing') || log(...args));
});
afterAll(() => vi.restoreAllMocks());

describe('expected profit on listed rows', () => {
  it('shows it as an estimate above the asking price, with its percent, for gains and losses', () => {
    const { cell } = draw(rows());
    expect(cell('Sticker | Crown (Foil)', 'net')).toMatch(/class="est pos".*\+\$4\.70.*class="tag listed".*\$15\.00/s);
    expect(cell('Sticker | Crown (Foil)', 'percent')).toMatch(/class="est pos".*\+47\.0%/s);
    expect(cell('Sticker | Titan', 'net')).toMatch(/class="est neg".*−\$3\.14.*class="tag listed".*\$7\.00/s);
    expect(cell('Sticker | Titan', 'percent')).toMatch(/class="est neg".*−31\.4%/s);
  });

  it('leaves sold rows and unlisted buys as they were', () => {
    const all = rows();
    const { cell } = draw(all);
    const sold = all.find((row) => row.status === 'closed')!.item.marketHashName;
    expect(cell(sold, 'net')).toContain('+$1.80');
    expect(cell(sold, 'net')).not.toContain('est ');
    expect(cell('Sticker | Howling Dawn', 'net')).toContain('Open');
    expect(cell('Sticker | Howling Dawn', 'net')).not.toContain('est ');
  });

  it('totals it only when everything shown is listed, and never into the net profit', () => {
    const all = rows();
    expect(draw(all).footer).toContain('+$1.80');
    expect(draw(all).footer).not.toContain('class="est');
    expect(draw(all.filter((row) => row.status === 'open')).footer).not.toContain('class="est');
    expect(draw(all.filter((row) => row.listing)).footer).toMatch(/class="est pos".*\+\$1\.56.*class="est pos".*\+7\.8%/s);
  });

  it('is named in the trade details', () => {
    const html = renderToStaticMarkup(<TradeDetails row={rows().find((row) => row.item === crown)!} />);
    expect(html).toMatch(/<dt>Expected profit<\/dt><dd>.*\+\$4\.70 \(\+47\.0%\)/s);
  });
});

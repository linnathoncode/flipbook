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
function rows({ auction = false } = {}): SheetRow[] {
  const bought = trade('buy', skin({ floatValue: 0.1 }), '2026-09-01', 1000);
  const sold = trade('sell', bought.item, '2026-09-10', 1204.0816);
  const buys = [trade('buy', crown, '2026-10-01', 1000), trade('buy', titan, '2026-10-02', 1000), trade('buy', sticker('Sticker | Howling Dawn'), '2026-10-03', 1000)];
  const view = buildJournalView([bought, sold, ...buys], [], 0.02);
  const listed = listedBuys(view.openBuys, [{ ...listing(crown, 1500), auction }, listing(titan, 700)]);
  return sectionRows({ flips: view.flips, openBuys: view.openBuys, sales: [] }, 0.02, NOW, { listed });
}

function draw(shown: SheetRow[]) {
  const html = renderToStaticMarkup(
    <SheetTable rows={shown} allRows={shown} hasSales detailsTrigger={createRef()} detailsId="details" inlineDetails
      onToggleDetails={nothing} detail="detailed" showMarketPrices={false} sort={{ key: 'bought', descending: true }} onSort={nothing}
      selection={selection} empty="" onRowMenu={nothing} onRowDrag={nothing} onPickBuy={nothing} />,
  );
  const row = (name: string) => html.split('<tr').find((part) => part.includes(`Select ${name}`))!;
  const cell = (name: string, column: string) => row(name).split('<td').find((part) => part.includes(`data-col="${column}"`))!;
  return { cell, row, footer: html.slice(html.indexOf('<tfoot')) };
}

/** What a cell shows on the page, leaving out its attributes. */
const text = (cell: string) => `<${cell}`.replace(/<[^>]*(>|$)/g, '');

// React warns that layout effects don't run in a plain render, which is what these tests want.
beforeAll(() => {
  const log = console.error;
  vi.spyOn(console, 'error').mockImplementation((...args) => String(args[0]).includes('useLayoutEffect does nothing') || log(...args));
});
afterAll(() => vi.restoreAllMocks());

describe('expected profit on listed rows', () => {
  it('puts the asking price on a tag with the expected profit behind it, for gains and losses', () => {
    const { cell } = draw(rows());
    const crownNet = cell('Sticker | Crown (Foil)', 'net');
    expect(crownNet).toMatch(/class="price-tag".*class="asking".*class="behind"/s);
    expect(crownNet).toContain('href="https://csfloat.com/item/l1500"');
    expect(text(crownNet)).toBe('$15.00+$4.70');
    expect(text(cell('Sticker | Titan', 'net'))).toBe('$7.00−$3.14');
    expect(cell('Sticker | Crown (Foil)', 'percent')).toContain('class="est expected"');
    expect(text(cell('Sticker | Crown (Foil)', 'percent'))).toBe('+47.0%');
    expect(text(cell('Sticker | Titan', 'percent'))).toBe('−31.4%');
  });

  it('says what both numbers are without words on the row', () => {
    const { cell } = draw(rows());
    const net = cell('Sticker | Crown (Foil)', 'net');
    expect(net).toContain('aria-label="Listed at $15.00. On CSFloat since Oct 14');
    expect(net).toContain('aria-label="Expected profit +$4.70. If it sells at $15.00, after the $0.30 fee"');
  });

  it('calls an auction an auction', () => {
    const { cell } = draw(rows({ auction: true }));
    expect(cell('Sticker | Crown (Foil)', 'net')).toContain('aria-label="Auction from $15.00.');
  });

  it('marks only listed rows', () => {
    const { row } = draw(rows());
    expect(row('Sticker | Crown (Foil)')).toContain('data-listed');
    expect(row('Sticker | Howling Dawn')).not.toContain('data-listed');
    expect(row(rows().find((each) => each.status === 'closed')!.item.marketHashName)).not.toContain('data-listed');
  });

  it('leaves sold rows and unlisted buys as they were', () => {
    const all = rows();
    const { cell } = draw(all);
    const sold = all.find((row) => row.status === 'closed')!.item.marketHashName;
    expect(cell(sold, 'net')).toContain('+$1.80');
    expect(cell(sold, 'net')).not.toMatch(/est |price-tag/);
    expect(cell('Sticker | Howling Dawn', 'net')).toContain('Open');
    expect(cell('Sticker | Howling Dawn', 'net')).not.toMatch(/est |price-tag/);
  });

  it('totals it only when everything shown is listed, and never into the net profit', () => {
    const all = rows();
    expect(draw(all).footer).toContain('+$1.80');
    expect(draw(all).footer).not.toContain('class="est');
    expect(draw(all.filter((row) => row.status === 'open')).footer).not.toContain('class="est');
    expect(draw(all.filter((row) => row.listing)).footer).toMatch(/class="est expected".*\+\$1\.56.*class="est expected".*\+7\.8%/s);
  });

  it('is named in the trade details', () => {
    const html = renderToStaticMarkup(<TradeDetails row={rows().find((row) => row.item === crown)!} />);
    expect(html).toMatch(/If it sells there<\/b>.*\+\$4\.70<small>\+47\.0%/s);
    // The $15.00 asked, taken apart.
    expect(text(html)).toContain('Paid $10.00Fee $0.30Yours $4.70');
  });
});

import { renderToStaticMarkup } from 'react-dom/server';
import type { Journal } from '../src/app/actions';
import { buildJournalView } from '../src/domain/journal';
import { sectionRows } from '../src/domain/listFilters';
import { listedBuys } from '../src/domain/listings';
import { todayEvents } from '../src/domain/today';
import type { Trade } from '../src/domain/types';
import { ItemPage } from '../src/mobile/screens/ItemPage';
import { TodayScreen } from '../src/mobile/screens/TodayScreen';
import { skin, sticker, trade } from './builders';

const NOW = new Date('2027-01-02T13:00:00');
const at = (local: string) => new Date(local).toISOString();
const nothing = () => {};
const later = async () => {};
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

const flip = (floatValue: number, sold: string) => {
  const item = skin({ floatValue });
  return [trade('buy', item, at('2026-12-01T10:00'), 1000), trade('sell', item, at(sold), 1500)];
};
const crown = trade('buy', sticker('Sticker | Crown (Foil)'), at('2026-12-20T10:00'), 1000);

function setup(trades: Trade[], since?: string, dropped: unknown[] = []) {
  const view = buildJournalView(trades, [], 0.02);
  const listed = listedBuys(view.openBuys, [{ id: 'l1', priceCents: 1500, listedAt: at('2026-12-22T10:00'), auction: false, item: crown.item }]);
  const rows = sectionRows({ flips: view.flips, openBuys: view.openBuys, sales: [] }, 0.02, NOW, { listed });
  const journal = { orders: { dropped }, review: view.unmatchedSells.filter((entry) => entry.reason === 'ambiguous'), settings: { feeRate: 0.02 } } as unknown as Journal;
  const html = renderToStaticMarkup(
    <TodayScreen journal={journal} events={todayEvents(rows.map((row) => ({ row, counted: true })), NOW)} flips={rows} now={NOW} since={since}
      sync={{ syncState: { kind: 'idle' }, onSync: nothing, onRefreshPrices: nothing } as unknown as Parameters<typeof TodayScreen>[0]['sync']}
      updateReady={false} onOpen={nothing} onOpenStage={nothing} onSettings={nothing} onChange={later} onSay={nothing} />,
  );
  return { rows, page: text(html) };
}

describe('the phone\'s Today screen', () => {
  it('opens on what sold since the last visit', () => {
    const { page } = setup([...flip(0.1, '2027-01-02T09:00'), crown], at('2027-01-01T22:00'));
    expect(page).toMatch(/^ \+\$4\.70 since last night New since last night: 1 sold\. /);
  });

  it('still has something to show on a quiet day', () => {
    const { page } = setup([...flip(0.1, '2026-12-29T09:00'), crown], at('2027-01-01T22:00'));
    expect(page).toMatch(/^ \+\$4\.70 in the last 7 days Nothing new since last night\. /);
    expect(page).toContain('1 Listed +$4.70 if all sell');
    expect(page).toContain('Tuesday');
  });

  it('asks which buy a sale came from, and doesn\'t call that nothing new', () => {
    const { page } = setup([trade('buy', skin({ floatValue: 0.3 }), at('2026-12-01T10:00'), 600), trade('buy', skin({ floatValue: 0.4 }), at('2026-12-02T10:00'), 700), trade('sell', skin({ floatValue: 0.5 }), at('2027-01-02T10:00'), 900)], at('2027-01-01T22:00'));
    expect(page).not.toContain('Nothing new');
    expect(page).toContain('Which one did you sell?');
  });

  it('explains itself before the first sync', () => {
    expect(setup([]).page).toContain('show up here after the first sync');
  });
});

describe('the phone\'s item page', () => {
  it('shows a listed item\'s story up to what it would make', () => {
    const row = setup([crown]).rows[0]!;
    const page = text(renderToStaticMarkup(
      <ItemPage row={row} now={NOW} holds={false} pricing={{ blocked: false, requested: [], quotes: new Map(), onPrice: nothing }} onBack={nothing} onMove={nothing} onChange={later} />,
    ));
    for (const part of ['Bought Dec 20 $10.00', 'Listed Dec 22 $15.00', 'If it sells there', '+$4.70']) expect(page).toContain(part);
  });
});

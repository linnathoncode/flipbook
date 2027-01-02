import { buildJournalView } from '../src/domain/journal';
import { sectionRows, type SheetRow } from '../src/domain/listFilters';
import { listedBuys } from '../src/domain/listings';
import { goBack, onBack } from '../src/mobile/back';
import { dayName, itemStory, moneyParts, newsWords, phoneDate, phoneName, rowFigure, rowMark, rowStatus, shortAgo, sinceWords, timeLeft, unlockWhen } from '../src/mobile/words';
import type { Trade } from '../src/domain/types';
import { skin, sticker, trade } from './builders';

const NOW = new Date('2027-01-02T13:00:00');
const at = (local: string) => new Date(local).toISOString();

function rows(trades: Trade[], listed?: Trade): SheetRow[] {
  const view = buildJournalView(trades, [], 0.02);
  const listings = listed ? [{ id: 'l1', priceCents: 1500, listedAt: at('2026-12-30T10:00'), auction: false, item: listed.item }] : [];
  return sectionRows({ flips: view.flips, openBuys: view.openBuys, sales: [] }, 0.02, NOW, { listed: listedBuys(view.openBuys, listings) });
}
const bought = (until?: string): Trade => ({ ...trade('buy', skin(), at('2026-12-20T10:00'), 1000), ...(until && { tradeHoldUntil: at(until) }) });

describe('phone dates', () => {
  it('doesn\'t add the year to last month just because it\'s January', () => {
    expect(phoneDate(at('2026-12-20T10:00'), NOW)).toBe('Dec 20');
    expect(phoneDate(at('2026-01-20T10:00'), NOW)).toBe('Jan 20, 2026');
  });

  it('names days the way people do', () => {
    expect(['2027-01-02T00:05', '2027-01-01T23:00', '2026-12-31T10:00', '2026-12-26T10:00'].map((day) => dayName(at(day), NOW))).toEqual(['Today', 'Yesterday', 'Thursday', 'Dec 26']);
    expect(sinceWords(at('2027-01-01T22:00'), NOW)).toBe('since last night');
    expect(sinceWords(at('2027-01-01T09:00'), NOW)).toBe('since yesterday');
    expect(sinceWords(at('2027-01-02T09:40'), NOW)).toMatch(/^since 9:40\sAM$/);
  });

  it('says when a lock ends', () => {
    expect(unlockWhen(at('2027-01-03T10:00'), NOW)).toBe('tomorrow');
    expect(unlockWhen(at('2027-01-06T10:00'), NOW)).toBe('Wednesday');
    expect(unlockWhen(at('2027-01-12T10:00'), NOW)).toBe('Jan 12');
    expect(unlockWhen(at('2027-01-02T18:05'), NOW)).toMatch(/^at 6:05\sPM$/);
  });

  it('mentions only what happened', () => {
    expect(newsWords({ sold: 2, unlocked: 0, bought: 1, listed: 0, quiet: false })).toBe('2 sold, 1 bought');
  });
});

describe('phoneName', () => {
  it('leads with the finish and keeps StatTrak and the wear', () => {
    expect(phoneName(skin())).toEqual({ main: 'Slate', kind: 'AK-47 MW' });
    expect(phoneName(skin({ isStatTrak: true, itemName: 'AK-47 | Slate', marketHashName: 'StatTrak™ AK-47 | Slate (Minimal Wear)' })).kind).toBe('ST AK-47 MW');
  });

  it('copes with names that have no finish', () => {
    expect(phoneName(sticker('Revolution Case')).main).toBe('Revolution Case');
  });
});

describe('a row on the phone', () => {
  it('says where an open item stands', () => {
    const buy = bought();
    expect(rowStatus(rows([buy])[0]!, NOW)).toEqual({ text: 'ready to list', tone: 'strong' });
    expect(rowStatus(rows([buy])[0]!, NOW, true)).toEqual({ text: 'held 13 days' });
    expect(rowStatus(rows([bought('2027-01-03T10:00')])[0]!, NOW)).toEqual({ text: 'unlocks tomorrow', tone: 'notice' });
    expect(rowStatus(rows([buy], buy)[0]!, NOW)).toEqual({ text: 'listed 3 days' });
  });

  it('keeps money made, money expected and money spent apart', () => {
    const buy = bought();
    const sell = trade('sell', buy.item, at('2026-12-30T10:00'), 900);
    expect(rowFigure(rows([buy, sell])[0]!, 'profit')).toEqual({ text: '−$1.18', tone: 'neg' });
    expect(rowFigure(rows([buy], buy)[0]!, 'profit')).toEqual({ text: '+$4.70', tone: 'expected' });
    expect(rowFigure(rows([buy])[0]!, 'profit')).toEqual({ text: '$10.00', tone: 'quiet', icon: 'bought' });
  });

  it('draws a hold as a ring that fills up over its week', () => {
    expect(rowMark(rows([bought('2027-01-04T01:00')])[0]!, NOW)).toEqual({ kind: 'locked', text: '2d', share: 1 - 36 / (7 * 24) });
    expect(rowMark(rows([bought('2027-01-20T13:00')])[0]!, NOW)).toMatchObject({ kind: 'locked', share: 0 });
  });

  it('draws the other steps to a sale', () => {
    const buy = bought();
    expect(rowMark(rows([buy], buy)[0]!, NOW)).toEqual({ kind: 'listed', text: '3d' });
    expect(rowMark(rows([buy])[0]!, NOW)).toEqual({ kind: 'ready' });
    expect(rowMark(rows([buy])[0]!, NOW, true)).toEqual({ kind: 'held', text: '13d' });
    expect(rowMark(rows([buy, trade('sell', buy.item, at('2026-12-30T10:00'), 900)])[0]!, NOW)).toEqual({ kind: 'trade', from: '$10.00', to: '$9.00' });
  });

  it('counts down in days, hours, then minutes', () => {
    expect(['2027-01-04T13:00', '2027-01-03T02:30', '2027-01-02T13:35', '2027-01-02T12:00'].map((until) => timeLeft(at(until), NOW))).toEqual(['2d', '14h', '35m', '1m']);
    expect(['2027-01-02T12:59:40', '2027-01-02T12:15', '2027-01-02T09:00', '2026-12-30T13:00'].map((then) => shortAgo(at(then), NOW))).toEqual(['now', '45m', '4h', '3d']);
  });

  it('splits a sale into what comes back, the fee and the rest', () => {
    const buy = bought();
    const sum = (row: SheetRow) => moneyParts(row)!.reduce((total, { amount }) => total + amount, 0);
    const won = rows([buy], buy)[0]!;
    expect(moneyParts(won)!.map(({ label, tone }) => [label, tone])).toEqual([['Paid', 'paid'], ['Fee', 'fee'], ['Yours', 'expected']]);
    expect(sum(won)).toBeCloseTo(15);
    const lost = rows([buy, trade('sell', buy.item, at('2026-12-30T10:00'), 900)])[0]!;
    expect(moneyParts(lost)!.map(({ label, amount }) => [label, Number(amount.toFixed(2))])).toEqual([['Back', 8.82], ['Lost', 1.18]]);
    expect(moneyParts(rows([buy])[0]!)).toBeUndefined();
  });

  it('tells a sold item and a listed one as a story', () => {
    const buy = bought('2026-12-27T10:00');
    expect(itemStory(rows([buy], buy)[0]!, NOW).map(({ label, value }) => [label, value])).toEqual([['Bought', '$10.00'], ['Unlocked', undefined], ['Listed', '$15.00'], ['If it sells there', '+$4.70']]);
    const sell = trade('sell', buy.item, at('2026-12-30T10:00'), 1500);
    expect(itemStory(rows([buy, sell])[0]!, NOW).map(({ label, detail }) => [label, detail])).toEqual([['Bought', 'Dec 20'], ['Sold', 'Dec 30, held 10 days'], ['You made', undefined]]);
  });
});

describe('the back button', () => {
  it('closes the last thing opened, one press at a time, then lets go', () => {
    const closed: string[] = [];
    const page = onBack(() => { closed.push('page'); page(); });
    const sheet = onBack(() => { closed.push('sheet'); sheet(); });
    expect([goBack(), goBack(), goBack()]).toEqual([true, true, false]);
    expect(closed).toEqual(['sheet', 'page']);
  });
});

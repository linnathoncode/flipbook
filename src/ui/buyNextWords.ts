/** Why an item is or isn't recommended, in plain words. Numbers come from `domain/buyNext`. */
import { pocketLabel, RECORD_MIN, type IdeaBase, type OrderIdea, type PassReason, type SnipeIdea, type Strength, type TrackRecord } from '../domain/buyNext';
import { centsToDollars } from '../domain/profit';
import { formatFloat, formatMoney, formatPercent, plural } from './format';

const money = (cents: number) => formatMoney(centsToDollars(cents));
const percent = (share: number) => formatPercent(share * 100);
const times = (count: number) => (count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`);
const pace = (perWeek: number) => (perWeek >= 10 ? `${Math.round(perWeek)} a week` : `${Math.max(1, Math.round(perWeek))} or so a week`);

export const STRENGTH: Record<Strength, { label: string; hint: string }> = {
  strong: { label: 'Strong', hint: 'Sells at least daily at a steady price, backed by your own flips or by plenty of close sales' },
  fair: { label: 'Fair', hint: 'Sells at least daily at a steady price, with less to back it up' },
  thin: { label: 'Thin', hint: 'Something is missing: few sales, a slipping price, a bad day lately, or you already hold several' },
};

export function recordWords(record: TrackRecord): string {
  const result = `${times(record.count)} for ${percent(record.roi)}`;
  return record.count < RECORD_MIN ? `${result}, too few to lean on` : `${result}, ${record.wins} of ${record.count} made money`;
}

function recordSentence({ record, pocket }: IdeaBase): string {
  if (record) return `You've flipped it ${recordWords(record)}.`;
  if (pocket && pocket.count >= 5 && pocket.expectedRoi > 0) return `New to you, but your ${pocketLabel(pocket)} have done well over ${plural(pocket.count, 'flip')}.`;
  return "You've never flipped it.";
}

export function orderWhy(idea: OrderIdea): string {
  const bid = idea.topBidCents === undefined
    ? 'Nobody has a buy order up, so you could start lower.'
    : `The top buy order is ${money(idea.topBidCents)}.`;
  return `${bid} Ordinary copies sell for about ${money(idea.resaleCents)}, ${pace(idea.demand.perWeek)}. ${recordSentence(idea)}`;
}

export function snipeWhy(idea: SnipeIdea): string {
  const basis = idea.floatValue === undefined
    ? `It usually sells for about ${money(idea.resaleCents)}`
    : idea.similarSales > 0
      ? `The last ${idea.similarSales} sold with a float near ${formatFloat(idea.floatValue)} point to ${money(idea.resaleCents)}`
      : `No close floats sold lately, so this goes by the cheaper sales, about ${money(idea.resaleCents)}`;
  return `${basis}, and ${pace(idea.demand.perWeek)} sell. ${recordSentence(idea)}`;
}

/** What could go wrong, worst first. */
export function cautions(idea: OrderIdea | SnipeIdea): string[] {
  const { demand, holding } = idea;
  return [
    ...(idea.kind === 'snipe' && idea.suspicious ? ['Unusually cheap. Look at it closely before you buy.'] : []),
    ...(demand.trend !== undefined && demand.trend < -0.03 ? [`The price slipped ${Math.round(-demand.trend * 100)}% this week. The figures allow for as much again.`] : []),
    ...(!idea.coversWorstDay ? [demand.worstDayCents === undefined ? 'Too few recent sale days to tell how steady it is.' : "On its worst day lately, this price wouldn't have paid off."] : []),
    ...(demand.perWeek < 7 ? ['It sells less than once a day, so getting out can take a while.'] : []),
    ...(holding > 0 ? [`You already hold ${holding}.`] : []),
  ];
}

export function passWords(reason: PassReason): string {
  switch (reason.kind) {
    case 'stale': return 'Checked too long ago. Check prices again.';
    case 'pattern': return 'Priced by its pattern, which flipbook cannot judge.';
    case 'few-sales': return `Too few sales to trust a price, ${pace(reason.perWeek)}.`;
    case 'falling': return `The price fell ${Math.round(-reason.trend * 100)}% this week.`;
    case 'bids-high': return `Buyers already offer ${money(reason.topCents)}. Past ${money(reason.capCents)} it misses your target.`;
    case 'no-bids-read': return "CSFloat didn't show its buy orders.";
    case 'over-budget': return 'Costs more than your limit.';
    case 'lost-before': return `You've flipped it ${times(reason.count)} for ${percent(reason.roi)}.`;
  }
}

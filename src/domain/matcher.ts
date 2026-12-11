import { nameKey } from './itemNames';
import { UNKNOWN_TYPE, type Item, type Match, type MatchResult, type Trade, type UnmatchedSell } from './types';

/**
 * Pairs each sell with the buy it closes.
 *
 * Steam reissues asset IDs on every trade, so they can't link a buy to its
 * later sell. A skin's float + paint seed + paint index + def index is unique
 * instead. Items without a float (stickers, cases, pins) are interchangeable
 * and are closed first-in-first-out.
 */
export function matchTrades(trades: Trade[], lockedMatches: Match[] = []): MatchResult {
  const byTime = [...trades].sort(compareByTime);
  const tradeIds = new Set(byTime.map((trade) => trade.id));
  const usedBuyIds = new Set<string>();
  const matchedSellIds = new Set<string>();
  const matches: Match[] = [];

  const accept = (match: Match) => {
    matches.push(match);
    usedBuyIds.add(match.buyId);
    matchedSellIds.add(match.sellId);
  };

  lockedMatches
    .filter((match) => tradeIds.has(match.sellId) && tradeIds.has(match.buyId))
    .forEach(accept);

  const sells = byTime.filter((trade) => trade.side === 'sell' && !matchedSellIds.has(trade.id));
  const buys = byTime.filter((trade) => trade.side === 'buy');

  // Buckets in time order, built once. Every lookup below used to scan all buys for every
  // sell (O(sells x buys), with a regex-heavy nameKey per comparison); now each sell only
  // looks at buys of the same skin or the same name. The candidate rule is unchanged:
  // a buy is open if it is unused and happened at or before the sell.
  const names = new Map<Item, string>();
  const keyOf = (item: Item) => {
    let key = names.get(item);
    if (key === undefined) names.set(item, (key = nameKey(item.marketHashName)));
    return key;
  };
  const byPrint = new Map<string, Trade[]>();
  const byName = new Map<string, Trade[]>();
  const commodityByName = new Map<string, { list: Trade[]; head: number }>();
  for (const buy of buys) {
    const print = fingerprint(buy.item);
    if (print) push(byPrint, print, buy);
    const name = keyOf(buy.item);
    push(byName, name, buy);
    if (isCommodity(buy.item)) {
      const bucket = commodityByName.get(name);
      if (bucket) bucket.list.push(buy);
      else commodityByName.set(name, { list: [buy], head: 0 });
    }
  }
  const isOpen = (buy: Trade, sell: Trade) => !usedBuyIds.has(buy.id) && buy.at <= sell.at;

  const unmatchedSells: UnmatchedSell[] = [];
  for (const sell of sells) {
    const match = exactMatch(sell) ?? fifoMatch(sell);
    if (match) {
      accept(match);
      continue;
    }
    const sameName = (byName.get(keyOf(sell.item)) ?? []).filter((buy) => isOpen(buy, sell));
    if (sameName.length === 1) {
      accept({ sellId: sell.id, buyId: sameName[0].id, confidence: 'suggested' });
      continue;
    }
    unmatchedSells.push({
      sellId: sell.id,
      reason: sameName.length > 1 ? 'ambiguous' : 'no-candidate',
      candidateBuyIds: sameName.map((buy) => buy.id),
    });
  }

  const openBuyIds = buys.filter((buy) => !usedBuyIds.has(buy.id)).map((buy) => buy.id);
  return { matches, unmatchedSells, openBuyIds };

  /** Same physical skin. If it was bought more than once, the latest buy is the one being sold. */
  function exactMatch(sell: Trade): Match | undefined {
    const print = fingerprint(sell.item);
    const list = print ? byPrint.get(print) : undefined;
    if (!list) return undefined;
    for (let i = list.length - 1; i >= 0; i--) {
      if (isOpen(list[i], sell)) return { sellId: sell.id, buyId: list[i].id, confidence: 'exact' };
    }
    return undefined;
  }

  function fifoMatch(sell: Trade): Match | undefined {
    if (!isCommodity(sell.item)) return undefined;
    const bucket = commodityByName.get(keyOf(sell.item));
    if (!bucket) return undefined;
    // Used buys never come back, so skip them for good; then the oldest open one wins.
    while (bucket.head < bucket.list.length && usedBuyIds.has(bucket.list[bucket.head].id)) bucket.head++;
    for (let i = bucket.head; i < bucket.list.length; i++) {
      const buy = bucket.list[i];
      if (buy.at > sell.at) break;
      if (!usedBuyIds.has(buy.id)) return { sellId: sell.id, buyId: buy.id, confidence: 'fifo' };
    }
    return undefined;
  }
}

function push<T>(map: Map<string, T[]>, key: string, value: T) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function fingerprint(item: Item): string | undefined {
  const { defIndex, paintIndex, paintSeed, floatValue } = item;
  if (floatValue === undefined || defIndex === undefined) return undefined;
  return [defIndex, paintIndex ?? '', paintSeed ?? '', floatValue].join(':');
}

/** Float-less items of a known type. Tracker rows have no type, so they're never assumed interchangeable. */
function isCommodity(item: Item): boolean {
  return item.floatValue === undefined && item.type !== UNKNOWN_TYPE;
}

function compareByTime(a: Trade, b: Trade): number {
  return a.at.localeCompare(b.at) || a.id.localeCompare(b.id);
}

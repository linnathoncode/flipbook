import { describe, expect, it } from 'vitest';
import { matchTrades } from '../src/domain/matcher';
import { listedBuys, type Listing } from '../src/domain/listings';
import { matchTrades as refMatch } from './reference/matcher';
import { listedBuys as refListed } from './reference/listings';
import type { Item, Match, Trade } from '../src/domain/types';

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Messy journals: repeated skins, shared timestamps, tracker names, unknown types, locked pairs. */
function journal(seed: number, n: number) {
  const r = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const items: Item[] = [];
  for (let i = 0; i < 12; i++) {
    const wear = pick(['Field-Tested', 'Minimal Wear']);
    items.push({ marketHashName: `AK-47 | Skin ${i % 5} (${wear})`, itemName: 'x', type: 'skin', isStarred: false, isStatTrak: false, isSouvenir: false, defIndex: 7, paintIndex: i % 3, paintSeed: i % 4, floatValue: [0.1, 0.2, 0.3][i % 3] });
  }
  for (let i = 0; i < 4; i++) items.push({ marketHashName: `AK-47 | Skin ${i} - FT`, itemName: 'x', type: 'unknown', isStarred: false, isStatTrak: false, isSouvenir: false });
  for (let i = 0; i < 4; i++) items.push({ marketHashName: `Sticker | S${i}`, itemName: 'x', type: 'sticker', isStarred: false, isStatTrak: false, isSouvenir: false });
  const trades: Trade[] = [];
  let t = 0;
  for (let i = 0; i < n; i++) {
    if (r() < 0.6) t += Math.floor(r() * 3);
    const at = `2024-01-01T00:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}.000Z`;
    trades.push({ id: `t${i}`, side: r() < 0.55 ? 'buy' : 'sell', state: 'verified', priceCents: 1, at, source: 'csfloat', item: { ...pick(items) } });
  }
  const locked: Match[] = [];
  for (let i = 0; i < n / 20; i++) {
    const s = pick(trades), b = pick(trades);
    if (s.side === 'sell' && b.side === 'buy') locked.push({ sellId: s.id, buyId: b.id, confidence: 'manual' as Match['confidence'] });
  }
  locked.push({ sellId: 'gone', buyId: trades[0].id, confidence: 'manual' as Match['confidence'] });
  return { trades: r() < 0.5 ? trades : [...trades].reverse(), locked };
}

describe('indexed matcher equals the reference scan', () => {
  it('on 400 random journals', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const { trades, locked } = journal(seed, 10 + (seed % 120));
      expect(matchTrades(trades, locked)).toEqual(refMatch(trades, locked));
    }
  });

  it('listedBuys on random open buys and listings', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const { trades } = journal(seed * 7, 10 + (seed % 80));
      const r = rng(seed);
      const buys = trades.filter((x) => x.side === 'buy');
      const listings: Listing[] = trades
        .filter(() => r() < 0.4)
        .map((x, i) => ({ id: `l${i}`, priceCents: 1, listedAt: x.at, auction: false, item: x.item }));
      expect([...listedBuys(buys, listings)]).toEqual([...refListed(buys, listings)]);
    }
  });
});

import { needsFloatCurveFetch } from '../src/domain/floatCurve';
import { skin } from './builders';
import { itemPriceKey } from '../src/domain/prices';

describe('float curve fetch', () => {
  it('does not refetch right away when CSFloat had no buy-now listings', () => {
    const now = new Date('2026-10-18T12:00:00Z');
    const item = skin();
    const fetchedAt = now.toISOString();
    const peers = { [itemPriceKey(item)]: { priceCents: undefined, peerCount: 0, fetchedAt } };
    // Before the fix an empty sample list read as "never fetched", so this returned true forever.
    expect(needsFloatCurveFetch(item, { name: 'x', fetchedAt, samples: [], floatPeers: peers } as never, now)).toBe(false);
  });

  it('still fetches for quotes saved before samples existed', () => {
    const now = new Date('2026-10-18T12:00:00Z');
    expect(needsFloatCurveFetch(skin(), { name: 'x', fetchedAt: now.toISOString() }, now)).toBe(true);
  });
});

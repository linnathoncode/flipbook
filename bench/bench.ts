// Matcher / listing benchmarks on synthetic journals. Run: npx tsx bench/bench.ts
import { matchTrades } from '../src/domain/matcher';
import { listedBuys, type Listing } from '../src/domain/listings';
import type { Item, Trade } from '../src/domain/types';

function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

function journal(n: number) {
  const r = rng(n);
  const trades: Trade[] = [];
  const names = Array.from({ length: 200 }, (_, i) => `AK-47 | Skin ${i} (Field-Tested)`);
  const stickers = Array.from({ length: 50 }, (_, i) => `Sticker | Team ${i}`);
  let t = Date.UTC(2024, 0, 1);
  const open: Trade[] = [];
  for (let i = 0; i < n; i++) {
    t += 60_000 + Math.floor(r() * 3_600_000);
    const at = new Date(t).toISOString();
    if (open.length && r() < 0.45) {
      const buy = open.splice(Math.floor(r() * open.length), 1)[0]!;
      trades.push({ id: `s${i}`, side: 'sell', state: 'verified', priceCents: 1000, at, source: 'csfloat', item: buy.item });
    } else {
      const isSkin = r() < 0.8;
      const name = isSkin ? names[Math.floor(r() * names.length)]! : stickers[Math.floor(r() * stickers.length)]!;
      const item: Item = isSkin
        ? { marketHashName: name, itemName: name, type: 'skin', isStarred: false, isStatTrak: false, isSouvenir: false, defIndex: 7, paintIndex: 1, paintSeed: Math.floor(r() * 1000), floatValue: r() }
        : { marketHashName: name, itemName: name, type: 'sticker', isStarred: false, isStatTrak: false, isSouvenir: false };
      const buy: Trade = { id: `b${i}`, side: 'buy', state: 'verified', priceCents: 900, at, source: 'csfloat', item };
      trades.push(buy);
      open.push(buy);
    }
  }
  return trades;
}

function time(fn: () => unknown, minMs = 600) {
  fn();
  let n = 0;
  const t0 = performance.now();
  let t = t0;
  while (t - t0 < minMs || n < 3) { fn(); n++; t = performance.now(); }
  return (t - t0) / n;
}

for (const n of [1000, 4000, 10000]) {
  const trades = journal(n);
  const res = matchTrades(trades);
  const openBuys = trades.filter((x) => res.openBuyIds.includes(x.id));
  const listings: Listing[] = openBuys.slice(0, Math.floor(openBuys.length / 2)).map((b, i) => ({ id: `l${i}`, priceCents: 1, listedAt: b.at, auction: false, item: b.item }));
  console.log(`n=${String(n).padEnd(6)} matchTrades ${time(() => matchTrades(trades)).toFixed(2).padStart(9)} ms   listedBuys(${openBuys.length} open, ${listings.length} listed) ${time(() => listedBuys(openBuys, listings)).toFixed(2).padStart(9)} ms   matches=${res.matches.length}`);
}

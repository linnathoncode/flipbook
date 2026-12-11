// The unavoidable part of matchTrades at n=10000: one sort plus one nameKey per distinct item.
import { nameKey } from '../src/domain/itemNames';
const n = 10000;
const trades = Array.from({ length: n }, (_, i) => ({ id: `t${i}`, at: new Date(1e12 + ((i * 7919) % n) * 60000).toISOString(), name: `AK-47 | Skin ${i % 200} (Field-Tested)` }));
const run = () => { const s = [...trades].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)); for (const t of s) nameKey(t.name); };
for (let i = 0; i < 5; i++) run();
const t0 = performance.now(); for (let i = 0; i < 20; i++) run();
console.log(`floor (sort + nameKey x${n}): ${((performance.now() - t0) / 20).toFixed(2)} ms`);

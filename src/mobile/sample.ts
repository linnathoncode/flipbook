/**
 * Made-up data for looking around before signing in. It stresses the layouts on purpose:
 * long names, big and negative numbers, many rows, holds, listings and sales to review.
 */
import { replaceListings, placeTrades, savePrices, saveTrades, updateSettings } from '../io/journalStore';
import { dropChecks, saveCheck } from '../io/marketStore';
import type { MarketCheck } from '../domain/buyNext';
import { HOLDS_ID } from '../domain/folders';
import type { Listing } from '../domain/listings';
import type { PriceQuote } from '../domain/prices';
import type { Item, Trade } from '../domain/types';

const DAY = 24 * 60 * 60 * 1000;
const SAMPLE_FLAG = 'flipbook:sample';

type Sample = [name: string, wear: string, float: number, cents: number, rarity: string, collection: string];

const SKINS: Sample[] = [
  ['AK-47 | Slate', 'Minimal Wear', 0.0921, 640, 'Restricted', 'The Snakebite Collection'],
  ['AWP | Asiimov', 'Field-Tested', 0.2412, 11800, 'Covert', 'The Phoenix Collection'],
  ['M4A1-S | Printstream', 'Field-Tested', 0.1734, 14250, 'Covert', 'The Fracture Collection'],
  ['★ Butterfly Knife | Gamma Doppler', 'Factory New', 0.0184, 318_500, 'Covert', 'The Gamma Collection'],
  ['USP-S | Cortex', 'Minimal Wear', 0.1102, 830, 'Classified', 'The Clutch Collection'],
  ['★ Specialist Gloves | Marble Fade', 'Well-Worn', 0.4102, 41_200, 'Extraordinary', 'The Clutch Collection'],
  ['Desert Eagle | Printstream', 'Field-Tested', 0.2055, 6100, 'Covert', 'The Prisma 2 Collection'],
  ['AK-47 | Redline', 'Field-Tested', 0.1628, 3400, 'Classified', 'The Phoenix Collection'],
  ['M4A4 | Neo-Noir', 'Minimal Wear', 0.0843, 4550, 'Covert', 'The Clutch Collection'],
  ['Glock-18 | Water Elemental', 'Battle-Scarred', 0.5311, 690, 'Classified', 'The Breakout Collection'],
  ['SSG 08 | Dragonfire', 'Factory New', 0.0311, 9900, 'Covert', 'The Glove Collection'],
  ['MP9 | Starlight Protector', 'Field-Tested', 0.2201, 420, 'Covert', 'The Dreams & Nightmares Collection'],
];

function item([name, wearName, float, , rarityName, collection]: Sample, index: number): Item {
  return {
    marketHashName: `${index % 9 === 2 ? 'StatTrak™ ' : ''}${name} (${wearName})`,
    itemName: name,
    wearName,
    type: 'skin',
    rarityName,
    collection,
    isStarred: name.startsWith('★'),
    isStatTrak: index % 9 === 2,
    isSouvenir: false,
    defIndex: 1 + SKINS.findIndex((skin) => skin[0] === name),
    paintIndex: 100 + SKINS.findIndex((skin) => skin[0] === name),
    paintSeed: 100 + index,
    floatValue: Number((float + index * 0.000007).toFixed(6)),
    stickers: index % 6 === 1 ? [{ name: 'Sticker | Titan (Holo) | Katowice 2015', slot: 0 }, { name: 'Sticker | Lil Ava', slot: 1 }] : undefined,
  };
}

function build(now: number) {
  const trades: Trade[] = [];
  const holds: string[] = [];
  const listings: Listing[] = [];
  const prices: PriceQuote[] = [];
  const iso = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
  for (let i = 0; i < 132; i++) {
    const sample = SKINS[(i * 5) % SKINS.length]!;
    const skin = item(sample, i);
    const boughtDaysAgo = 1 + Math.round((132 - i) * 0.95);
    const buyCents = Math.round(sample[3] * (0.9 + (i % 7) * 0.025));
    const base = { state: 'verified', source: 'csfloat', item: skin } as const;
    const held = i % 11 === 5;
    const open = held || i % 8 === 7;
    trades.push({ ...base, id: `sample-buy-${i}`, side: 'buy', priceCents: buyCents, at: iso(boughtDaysAgo),
      tradeHoldUntil: boughtDaysAgo < 7 ? iso(boughtDaysAgo - 7) : undefined });
    if (held) {
      holds.push(`sample-buy-${i}`);
      prices.push({ name: skin.marketHashName, priceCents: Math.round(buyCents * (i % 3 === 0 ? 0.82 : 1.19)), fetchedAt: iso(0.02) });
    }
    if (open) {
      if (!held && i % 16 === 7) listings.push({ id: `sample-listing-${i}`, priceCents: Math.round(buyCents * 1.12), listedAt: iso(1), auction: false, item: skin });
      continue;
    }
    // A few big losses, so negative numbers get room too.
    const factor = i % 23 === 4 ? 0.71 : i % 7 === 3 ? 0.97 : 1.05 + (i % 4) * 0.035;
    trades.push({ ...base, id: `sample-sell-${i}`, side: 'sell', priceCents: Math.round(buyCents * factor),
      at: iso(Math.max(0, boughtDaysAgo - 1 - (i % 12))) });
  }
  // Sales with no matching float, so Needs review has something to pair.
  for (let i = 0; i < 4; i++) {
    const sample = SKINS[i * 3]!;
    const skin = { ...item(sample, 200 + i), floatValue: undefined, paintSeed: undefined };
    trades.push({ id: `sample-orphan-${i}`, side: 'sell', state: 'verified', source: 'csfloat', item: skin, priceCents: Math.round(sample[3] * 1.04), at: iso(i + 1) });
  }
  return { trades, holds, listings, prices };
}

/** A finished market check for a few skins, so Buy next has something to show: some pay, some don't. */
function buildChecks(now: number): MarketCheck[] {
  const iso = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
  // [skin, sales a day, top buy order as a share of the usual price, a listing this far under it, weekly trend]
  const cases: [skin: number, perDay: number, bid: number, bargain: number, trend: number][] = [
    [0, 9, 0.8, 0, 0], [7, 14, 0.84, 0.17, 0], [6, 6, 0.78, 0, 0.02], [4, 5, 0.97, 0, 0], [8, 3, 0.75, 0.2, -0.06], [11, 0.2, 0.6, 0, 0], [2, 4, 0.7, 0, -0.2],
  ];
  return cases.map(([index, perDay, bid, bargain, trend]) => {
    const sample = SKINS[index]!;
    const usual = sample[3];
    const priceAt = (float: number) => Math.round(usual * (1.06 - (float - sample[2]) * 2.2));
    const floats = Array.from({ length: 40 }, (_, i) => Number((sample[2] + ((i * 7) % 40 - 18) * 0.0006).toFixed(4)));
    const listings = floats.slice(0, 20).map((floatValue, i) => ({
      id: `sample-ask-${index}-${i}`, priceCents: Math.round(priceAt(floatValue) * (1.05 + (i % 5) * 0.03)), floatValue, dressed: i % 4 === 0,
    }));
    if (bargain > 0) listings.push({ id: `sample-bargain-${index}`, priceCents: Math.round(usual * (1 - bargain)), floatValue: sample[2], dressed: false });
    return {
      name: `${sample[0]} (${sample[1]})`,
      item: item(sample, 0),
      checkedAt: iso(0.002),
      listings,
      sales: floats.slice(0, Math.max(3, Math.min(40, Math.round(perDay * 14)))).map((floatValue, i) => ({
        priceCents: Math.round(priceAt(floatValue) * (0.97 + (i % 4) * 0.02)), at: iso(i / perDay), floatValue, dressed: i % 5 === 0,
      })),
      days: Array.from({ length: 28 }, (_, day) => ({
        day: iso(day), count: Math.round(perDay) || (day % 6 === 0 ? 1 : 0), averageCents: Math.round(usual * (1.05 + (day % 3) * 0.015) * (day < 7 ? 1 + trend : 1)),
      })),
      bids: { known: true, topCents: Math.round(usual * bid) },
    };
  });
}

export function usingSample(): boolean {
  return localStorage.getItem(SAMPLE_FLAG) === '1';
}

export async function loadSample(): Promise<void> {
  const { trades, holds, listings, prices } = build(Date.now());
  localStorage.setItem(SAMPLE_FLAG, '1');
  await saveTrades(trades, []);
  await placeTrades(holds, HOLDS_ID);
  await replaceListings(listings);
  await savePrices(prices, '');
  for (const check of buildChecks(Date.now())) await saveCheck(check);
  // Counts as just synced, so opening the app doesn't go to CSFloat.
  await updateSettings({ lastSyncAt: new Date().toISOString(), lastSyncError: undefined });
}

/** Made-up rows must never mix with the real journal. */
export async function clearSample(): Promise<void> {
  if (!usingSample()) return;
  await saveTrades([], build(Date.now()).trades.map((trade) => trade.id));
  await replaceListings([]);
  await savePrices([], '\uffff');
  await dropChecks(buildChecks(Date.now()).map((check) => check.name));
  await updateSettings({ lastSyncAt: undefined });
  localStorage.removeItem(SAMPLE_FLAG);
}

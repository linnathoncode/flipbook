/** Float-price curve parsing, two-sided peer bracket estimation, and offline trade-up cutoffs. */
import { adjustedFloat, floatRange } from './floatRanges';
import {
  extractFloatPoints,
  itemPriceKey,
  priceAgeLimit,
  type FloatPeerQuote,
  type FloatPoint,
  type PeerBracket,
  type PriceQuote,
} from './prices';
import type { Item } from './types';

export { extractFloatPoints, type FloatPeerQuote, type FloatPoint, type PeerBracket };

export interface TradeUpCutoff {
  targetWear: 'FN' | 'MW' | 'FT';
  /** Raw float threshold on this skin that hits `maxAdjusted`. */
  maxFloat: number;
  maxAdjusted: number;
  clears: boolean;
}

export interface FloatCurveData {
  tierRange: [number, number];
  /** Raw listing points [floatValue, priceCents], sorted by float. */
  points: FloatPoint[];
  /** Cheapest listing per float bucket, so stickered/overpriced outliers never spike the line. */
  floorLine: FloatPoint[];
  bracket?: PeerBracket;
  peerPriceCents?: number;
  peerCount: number;
  cutoff?: TradeUpCutoff;
  shapeNote: string;
}

const WEAR_TIERS: Record<string, [number, number]> = {
  'Factory New': [0, 0.07],
  'Minimal Wear': [0.07, 0.15],
  'Field-Tested': [0.15, 0.38],
  'Well-Worn': [0.38, 0.45],
  'Battle-Scarred': [0.45, 1.0],
};

const TRADEABLE_RARITIES = new Set([
  'Consumer Grade',
  'Industrial Grade',
  'Mil-Spec Grade',
  'Restricted',
  'Classified',
]);

/** The float span of this skin's wear tier, clamped to the skin's own min/max float cap. */
export function wearTierRange(item: Item): [number, number] | undefined {
  if (item.floatValue === undefined) return undefined;
  const range = floatRange(item);
  if (!range) return undefined;
  const tier = (item.wearName ? WEAR_TIERS[item.wearName] : undefined) ?? inferTier(item.floatValue);
  const lo = Math.max(tier[0], range.min);
  const hi = Math.min(tier[1], range.max);
  return hi > lo ? [lo, hi] : undefined;
}

function inferTier(floatValue: number): [number, number] {
  if (floatValue < 0.07) return [0, 0.07];
  if (floatValue < 0.15) return [0.07, 0.15];
  if (floatValue < 0.38) return [0.15, 0.38];
  if (floatValue < 0.45) return [0.38, 0.45];
  return [0.45, 1.0];
}

/**
 * Picks a peer float window when the item sits in an extreme tail of its wear tier.
 * Mid-tier floats return undefined because they track the generic market floor.
 */
export function peerBracketFor(item: Item): PeerBracket | undefined {
  if (item.floatValue === undefined) return undefined;
  const tier = wearTierRange(item);
  const range = floatRange(item);
  if (!tier || !range) return undefined;

  const [lo, hi] = tier;
  const span = hi - lo;
  if (span <= 0.005) return undefined;
  const pos = (item.floatValue - lo) / span;

  // Low-float tail: bottom 25% of the wear tier.
  if (pos <= 0.25) {
    const step = span <= 0.08 ? 0.005 : span <= 0.25 ? 0.01 : 0.02;
    const rawMax = Math.ceil((item.floatValue + step * 0.4) / step) * step;
    const max = round4(Math.min(lo + span * 0.35, Math.max(item.floatValue + 0.002, rawMax)));
    return { min: lo, max, side: 'low', label: `≤ ${max.toFixed(3)}` };
  }

  // High-float tail: top 15% of Battle-Scarred or near the skin's max wear cap.
  const isHighCap = item.wearName === 'Battle-Scarred' || hi >= range.max - 0.001;
  if (isHighCap && pos >= 0.85) {
    const step = span >= 0.3 ? 0.02 : 0.01;
    const rawMin = Math.floor((item.floatValue - step * 0.4) / step) * step;
    const min = round4(Math.max(hi - span * 0.2, Math.min(item.floatValue - 0.002, rawMin)));
    return { min, max: hi, side: 'high', label: `≥ ${min.toFixed(3)}` };
  }

  return undefined;
}

/**
 * Offline trade-up wear cutoff: checks if this skin's adjusted float clears a 0-to-1
 * next-tier wear boundary (FN ≤ 0.07, MW ≤ 0.15, FT ≤ 0.38) inside its current wear tier.
 */
export function tradeUpCutoff(item: Item): TradeUpCutoff | undefined {
  if (item.floatValue === undefined || item.isStarred || item.isSouvenir) return undefined;
  if (item.rarityName && !TRADEABLE_RARITIES.has(item.rarityName)) return undefined;
  const range = floatRange(item);
  const tier = wearTierRange(item);
  const adj = adjustedFloat(item);
  if (!range || !tier || adj === undefined) return undefined;

  const span = range.max - range.min;
  if (span <= 0) return undefined;

  const candidates: { targetWear: 'FN' | 'MW' | 'FT'; maxAdjusted: number }[] = [
    { targetWear: 'FN', maxAdjusted: 0.07 },
    { targetWear: 'MW', maxAdjusted: 0.15 },
    { targetWear: 'FT', maxAdjusted: 0.38 },
  ];

  const [lo, hi] = tier;
  for (const candidate of candidates) {
    const maxFloat = round4(range.min + candidate.maxAdjusted * span);
    if (maxFloat > lo + 0.002 && maxFloat < hi - 0.002) {
      return {
        targetWear: candidate.targetWear,
        maxFloat,
        maxAdjusted: candidate.maxAdjusted,
        clears: item.floatValue <= maxFloat,
      };
    }
  }
  return undefined;
}

export function pointInBracket(floatValue: number, bracket: PeerBracket): boolean {
  if (bracket.min !== undefined && floatValue < bracket.min) return false;
  if (bracket.max !== undefined && floatValue > bracket.max) return false;
  return true;
}

export function estimatePeersFromPoints(
  points: readonly FloatPoint[],
  bracket: PeerBracket,
  floorCents?: number,
): { priceCents?: number; peerCount: number } {
  const matching = points.filter(([fl]) => pointInBracket(fl, bracket));
  if (matching.length === 0) return { peerCount: 0 };
  const cheapest = Math.min(...matching.map(([, price]) => price));
  // High-float skins only carry overpay when the tail actually trades above the generic floor.
  if (bracket.side === 'high' && floorCents !== undefined && cheapest <= Math.round(floorCents * 1.03)) {
    return { peerCount: matching.length };
  }
  return { priceCents: cheapest, peerCount: matching.length };
}

/** Returns the best float-peer quote for `item` when it adds a real premium over the generic floor. */
export function effectivePeerQuote(
  item: Item,
  quote?: PriceQuote,
): { priceCents: number; peerCount: number; bracket: PeerBracket; fetchedAt: string } | undefined {
  if (!quote || item.floatValue === undefined) return undefined;
  const key = itemPriceKey(item);
  const stored = quote.floatPeers?.[key];
  const bracket = stored?.bracket ?? peerBracketFor(item);
  if (!bracket) return undefined;

  const combined = mergePoints(quote.samples, stored?.points);
  const estimate = estimatePeersFromPoints(combined, bracket, quote.priceCents);
  const priceCents = stored?.priceCents ?? estimate.priceCents;
  const peerCount = Math.max(stored?.peerCount ?? 0, estimate.peerCount);
  if (priceCents === undefined || peerCount === 0) return undefined;
  if (quote.priceCents !== undefined && priceCents <= Math.round(quote.priceCents * 1.02)) return undefined;

  return {
    priceCents,
    peerCount,
    bracket,
    fetchedAt: stored?.fetchedAt ?? quote.fetchedAt,
  };
}

/** Whether opening this item's details should fetch fresh curve or peer-bracket data from CSFloat. */
export function needsFloatCurveFetch(item: Item, quote: PriceQuote | undefined, now: Date): boolean {
  if (item.floatValue === undefined) return false;
  // Quotes from before samples were recorded have none; an empty list means CSFloat had no listings.
  if (!quote?.samples) return true;
  if (now.getTime() - Date.parse(quote.fetchedAt) >= priceAgeLimit(quote, false)) return true;

  const bracket = peerBracketFor(item);
  if (!bracket) return false;
  const key = itemPriceKey(item);
  const stored = quote.floatPeers?.[key];
  if (stored && now.getTime() - Date.parse(stored.fetchedAt) < priceAgeLimit(quote, false)) return false;

  const inBracket = quote.samples.filter(([fl]) => pointInBracket(fl, bracket)).length;
  return inBracket < 3;
}

export function buildFloatCurve(item: Item, quote?: PriceQuote): FloatCurveData | undefined {
  const tierRange = wearTierRange(item);
  if (!tierRange || !quote) return undefined;

  const key = itemPriceKey(item);
  const stored = quote.floatPeers?.[key];
  const points = mergePoints(quote.samples, stored?.points);
  if (points.length === 0) return undefined;

  const peer = effectivePeerQuote(item, quote);
  const bracket = peer?.bracket ?? stored?.bracket ?? peerBracketFor(item);
  const cutoff = tradeUpCutoff(item);
  const peerCount = peer?.peerCount ?? (bracket ? points.filter(([fl]) => pointInBracket(fl, bracket)).length : 0);
  const floorLine = buildFloorEnvelope(points, tierRange);

  let shapeNote = `Live asks by float (${points.length})`;
  if (peer && bracket?.side === 'high') shapeNote += ` · high-float tail ${bracket.label}`;
  else if (peer && cutoff?.clears) shapeNote += ` · low-float step below ${cutoff.maxFloat.toFixed(3)}`;
  else if (peer && bracket) shapeNote += ` · peer bracket ${bracket.label}`;
  else shapeNote += ' · flat curve, no float premium';

  return {
    tierRange,
    points,
    floorLine,
    bracket: peer ? bracket : undefined,
    peerPriceCents: peer?.priceCents,
    peerCount,
    cutoff,
    shapeNote,
  };
}

/**
 * Bins listings across the wear span and keeps the cheapest ask per bucket,
 * then drops isolated spike buckets (>2.5x the median bucket floor) so stickered
 * or joke-priced listings never squash the Y-axis.
 */
export function buildFloorEnvelope(points: readonly FloatPoint[], [x0, x1]: [number, number], buckets = 14): FloatPoint[] {
  if (points.length === 0) return [];
  const span = x1 - x0;
  if (span <= 0) return [points[0]];

  const mins = new Map<number, FloatPoint>();
  for (const pt of points) {
    const idx = Math.max(0, Math.min(buckets - 1, Math.floor(((pt[0] - x0) / span) * buckets)));
    const current = mins.get(idx);
    if (!current || pt[1] < current[1]) mins.set(idx, pt);
  }

  const binned = [...mins.entries()].sort((a, b) => a[0] - b[0]).map(([, pt]) => pt);
  if (binned.length < 4) return binned;

  const sortedPrices = binned.map(([, price]) => price).sort((a, b) => a - b);
  const median = sortedPrices[Math.floor(sortedPrices.length / 2)];
  const cap = median * 2.5;
  const cleaned = binned.filter(([, price]) => price <= cap);
  return cleaned.length >= 2 ? cleaned : binned;
}

function mergePoints(base?: readonly FloatPoint[], extra?: readonly FloatPoint[]): FloatPoint[] {
  const seen = new Set<string>();
  const merged: FloatPoint[] = [];
  for (const list of [base, extra]) {
    if (!list) continue;
    for (const pt of list) {
      const id = `${pt[0]}:${pt[1]}`;
      if (seen.has(id)) continue;
      seen.add(id);
      merged.push(pt);
    }
  }
  return merged.sort((a, b) => a[0] - b[0]);
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

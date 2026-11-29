import { describe, expect, it } from 'vitest';
import {
  buildFloatCurve,
  buildFloorEnvelope,
  effectivePeerQuote,
  estimatePeersFromPoints,
  needsFloatCurveFetch,
  peerBracketFor,
  tradeUpCutoff,
} from '../src/domain/floatCurve';
import { itemPriceKey, quoteFromResponse, type PriceQuote } from '../src/domain/prices';
import type { Item } from '../src/domain/types';

function skin(overrides: Partial<Item> = {}): Item {
  return {
    marketHashName: 'AK-47 | Redline (Field-Tested)',
    itemName: 'AK-47 | Redline',
    wearName: 'Field-Tested',
    type: 'skin',
    rarityName: 'Classified',
    isStarred: false,
    defIndex: 7,
    paintIndex: 282,
    floatValue: 0.1518,
    isStatTrak: false,
    isSouvenir: false,
    ...overrides,
  };
}

describe('peerBracketFor', () => {
  it('picks a low-float bracket in the bottom 25% of a wear tier', () => {
    const bracket = peerBracketFor(skin({ floatValue: 0.1518 }));
    expect(bracket?.side).toBe('low');
    expect(bracket?.max).toBeCloseTo(0.16, 3);
    expect(bracket?.label).toBe('≤ 0.160');
  });

  it('flips to a high-float bracket on Battle-Scarred collector tails', () => {
    const asiimov = skin({
      marketHashName: 'AWP | Asiimov (Battle-Scarred)',
      itemName: 'AWP | Asiimov',
      wearName: 'Battle-Scarred',
      rarityName: 'Covert',
      defIndex: 9,
      paintIndex: 279,
      floatValue: 0.9742,
    });
    const bracket = peerBracketFor(asiimov);
    expect(bracket?.side).toBe('high');
    expect(bracket?.min).toBeCloseTo(0.96, 3);
    expect(bracket?.label).toBe('≥ 0.960');
  });

  it('returns undefined for mid-tier floats', () => {
    expect(peerBracketFor(skin({ floatValue: 0.264 }))).toBeUndefined();
  });
});

describe('tradeUpCutoff', () => {
  it('detects when a float clears a trade-up wear boundary inside its tier', () => {
    // Redline range is 0.10 to 0.70 (span 0.60); MW cutoff (adj 0.15) is 0.10 + 0.09 = 0.19.
    const low = tradeUpCutoff(skin({ floatValue: 0.1518 }));
    expect(low?.targetWear).toBe('MW');
    expect(low?.maxFloat).toBeCloseTo(0.19, 3);
    expect(low?.clears).toBe(true);

    const high = tradeUpCutoff(skin({ floatValue: 0.28 }));
    expect(high?.clears).toBe(false);
  });

  it('skips knives, souvenirs, and Covert skins', () => {
    expect(tradeUpCutoff(skin({ isStarred: true }))).toBeUndefined();
    expect(tradeUpCutoff(skin({ isSouvenir: true }))).toBeUndefined();
    expect(tradeUpCutoff(skin({ rarityName: 'Covert' }))).toBeUndefined();
  });
});

describe('float curve & peer estimation', () => {
  it('extracts float samples from a multi-listing CSFloat response', () => {
    const quote = quoteFromResponse(
      'AK-47 | Redline (Field-Tested)',
      {
        data: [
          { price: 2450, item: { float_value: 0.341 } },
          { price: 4200, item: { float_value: 0.154 } },
        ],
      },
      '2026-11-29T10:00:00Z',
    );
    expect(quote.priceCents).toBe(2450);
    expect(quote.samples).toEqual([
      [0.341, 2450],
      [0.154, 4200],
    ]);
  });

  it('ignores high-float peer price when it sits at the generic floor', () => {
    const bracket = { min: 0.96, max: 1.0, side: 'high' as const, label: '≥ 0.960' };
    const flat = estimatePeersFromPoints([[0.97, 385], [0.98, 390]], bracket, 380);
    expect(flat.priceCents).toBeUndefined();
    expect(flat.peerCount).toBe(2);

    const blackiimov = estimatePeersFromPoints([[0.965, 31000], [0.979, 34800]], bracket, 9400);
    expect(blackiimov.priceCents).toBe(31000);
    expect(blackiimov.peerCount).toBe(2);
  });

  it('merges floatPeers and samples in buildFloatCurve and effectivePeerQuote', () => {
    const item = skin({ floatValue: 0.1518 });
    const key = itemPriceKey(item);
    const quote: PriceQuote = {
      name: item.marketHashName,
      priceCents: 2450,
      fetchedAt: '2026-11-29T10:00:00Z',
      samples: [[0.25, 2480], [0.34, 2450]],
      floatPeers: {
        [key]: {
          priceCents: 4200,
          peerCount: 4,
          bracket: { min: 0.15, max: 0.16, side: 'low', label: '≤ 0.160' },
          fetchedAt: '2026-11-29T10:01:00Z',
          points: [[0.151, 4650], [0.154, 4200]],
        },
      },
    };

    const peer = effectivePeerQuote(item, quote);
    expect(peer?.priceCents).toBe(4200);
    expect(peer?.peerCount).toBe(4);

    const curve = buildFloatCurve(item, quote);
    expect(curve?.points.length).toBe(4);
    expect(curve?.peerPriceCents).toBe(4200);
    expect(needsFloatCurveFetch(item, quote, new Date('2026-11-29T11:00:00Z'))).toBe(false);
  });

  it('drops stickered/overpriced outliers from the binned floor envelope', () => {
    const envelope = buildFloorEnvelope(
      [
        [0.072, 420],
        [0.078, 390],
        [0.085, 380],
        [0.089, 16000], // single stickered outlier
        [0.105, 350],
        [0.122, 340],
        [0.145, 330],
      ],
      [0.07, 0.15],
    );
    expect(envelope.every(([, price]) => price < 1000)).toBe(true);
  });
});

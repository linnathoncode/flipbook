/** Reads CSFloat's listing, sale and daily-history answers into what `buyNext` works with. Odd rows are skipped. */
import type { MarketListing, MarketSale, SalesDay } from './buyNext';
import { listInResponse } from './csfloatResponse';
import { normalizeItem, type CsfloatItem } from './csfloatTrades';
import type { Item } from './types';

interface RawListing {
  id?: unknown;
  type?: string;
  state?: string;
  price?: unknown;
  sold_at?: unknown;
  item?: CsfloatItem;
  reference?: { predicted_price?: unknown };
}

const isCents = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const rows = (body: unknown) => (listInResponse(body) ?? []).filter((row): row is object => typeof row === 'object' && row !== null);

const isDressed = (item?: CsfloatItem) => Boolean(item?.stickers?.length || item?.keychains?.length);

function readListing(raw: RawListing): MarketListing | undefined {
  if (typeof raw.id !== 'string' || !isCents(raw.price) || raw.type === 'auction' || (raw.state !== undefined && raw.state !== 'listed')) return undefined;
  return {
    id: raw.id,
    priceCents: raw.price,
    floatValue: raw.item?.float_value,
    paintIndex: raw.item?.paint_index,
    dressed: isDressed(raw.item),
    ...(isCents(raw.reference?.predicted_price) ? { estimateCents: raw.reference.predicted_price } : {}),
  };
}

export function readListings(body: unknown): MarketListing[] {
  return rows(body).flatMap((row) => readListing(row as RawListing) ?? []);
}

export interface Discount {
  listing: MarketListing;
  item: Item;
  /** Share below CSFloat's estimate, 0.2 for 20%. */
  discount: number;
}

export function readDiscounts(body: unknown): Discount[] {
  return rows(body).flatMap((row) => {
    const raw = row as RawListing;
    const listing = readListing(raw);
    if (!listing?.estimateCents || typeof raw.item?.market_hash_name !== 'string') return [];
    return [{ listing, item: normalizeItem(raw.item), discount: 1 - listing.priceCents / listing.estimateCents }];
  });
}

export function readSales(body: unknown): MarketSale[] {
  return rows(body).flatMap((row) => {
    const { price, sold_at: soldAt, item } = row as RawListing;
    if (!isCents(price) || !isDate(soldAt)) return [];
    return [{ priceCents: price, at: soldAt, floatValue: item?.float_value, paintIndex: item?.paint_index, dressed: isDressed(item) }];
  });
}

/** CSFloat's graph goes back years; only the last `keepDays` matter here. */
export function readSalesDays(body: unknown, now: Date, keepDays = 31): SalesDay[] {
  const from = now.getTime() - keepDays * 24 * 60 * 60 * 1000;
  return rows(body).flatMap((row) => {
    const { day, count, avg_price: average } = row as { day?: unknown; count?: unknown; avg_price?: unknown };
    if (!isDate(day) || !isCents(count) || !isCents(average) || Date.parse(day) < from) return [];
    return [{ day, count, averageCents: Math.round(average) }];
  });
}

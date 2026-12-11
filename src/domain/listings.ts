import { listInResponse } from './csfloatResponse';
import { normalizeItem, type CsfloatItem } from './csfloatTrades';
import { nameKey } from './itemNames';
import { fingerprint } from './matcher';
import type { Item, Trade } from './types';

/** Something the user has up for sale on CSFloat right now. */
export interface Listing {
  id: string;
  priceCents: number;
  listedAt: string;
  auction: boolean;
  item: Item;
}

/** The part of a CSFloat listing we read. */
export interface CsfloatListing {
  id: string;
  created_at: string;
  type?: string;
  state?: string;
  price: number;
  item: CsfloatItem;
}

export function listingsInResponse(body: unknown): CsfloatListing[] {
  return (listInResponse(body) ?? []).filter(isListing);
}

function isListing(value: unknown): value is CsfloatListing {
  const listing = value as CsfloatListing;
  return typeof listing?.id === 'string' && typeof listing.price === 'number' && typeof listing.item?.market_hash_name === 'string';
}

export function normalizeCsfloatListings(raw: CsfloatListing[]): Listing[] {
  return raw
    .filter((listing) => listing.state === undefined || listing.state === 'listed')
    .map((listing) => ({
      id: listing.id,
      priceCents: listing.price,
      listedAt: listing.created_at,
      auction: listing.type === 'auction',
      item: normalizeItem(listing.item),
    }));
}

/**
 * Which open buy each listing is selling. Skins match on their float fingerprint, like sales do;
 * stickers, cases and other float-less items match by name, oldest buy first.
 */
export function listedBuys(openBuys: Trade[], listings: Listing[]): Map<string, Listing> {
  const listed = new Map<string, Listing>();
  const oldestFirst = [...openBuys].sort((a, b) => a.at.localeCompare(b.at));
  // One pass to index buys: the latest buy per float fingerprint, and float-less buys
  // per name (oldest first, with a cursor past the ones already listed).
  const latestByPrint = new Map<string, Trade>();
  const floatlessByName = new Map<string, { list: Trade[]; head: number }>();
  for (const buy of oldestFirst) {
    const print = fingerprint(buy.item);
    if (print) latestByPrint.set(print, buy);
    if (buy.item.floatValue === undefined) {
      const key = nameKey(buy.item.marketHashName);
      const bucket = floatlessByName.get(key);
      if (bucket) bucket.list.push(buy);
      else floatlessByName.set(key, { list: [buy], head: 0 });
    }
  }
  for (const listing of listings) {
    const print = fingerprint(listing.item);
    let buy: Trade | undefined;
    if (print) buy = latestByPrint.get(print);
    else {
      const bucket = floatlessByName.get(nameKey(listing.item.marketHashName));
      if (bucket) {
        while (bucket.head < bucket.list.length && listed.has(bucket.list[bucket.head].id)) bucket.head++;
        buy = bucket.list[bucket.head];
      }
    }
    if (buy && !listed.has(buy.id)) listed.set(buy.id, listing);
  }
  return listed;
}

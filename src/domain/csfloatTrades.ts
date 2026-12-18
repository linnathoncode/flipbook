import { UNKNOWN_TYPE, type AppliedSticker, type Charm, type Item, type Trade, type TradeState } from './types';

/** Shape of the subset of CSFloat's `/me/trades` response that we read. */
export interface CsfloatTrade {
  id: string;
  created_at: string;
  state: string;
  buyer_id: string;
  seller_id: string;
  accepted_at?: string;
  verify_sale_at?: string;
  trade_protection_ends_at?: string;
  verified_at?: string;
  steam_offer?: {
    state?: number;
    sent_at?: string;
    updated_at?: string;
  };
  contract: {
    price: number;
    item: CsfloatItem;
  };
}

export interface CsfloatItem {
  market_hash_name: string;
  item_name?: string;
  wear_name?: string;
  type?: string;
  rarity_name?: string;
  collection?: string;
  collection_name?: string;
  def_index?: number;
  paint_index?: number;
  paint_seed?: number;
  float_value?: number;
  is_stattrak?: boolean;
  is_souvenir?: boolean;
  icon_url?: string;
  serialized_inspect?: string;
  inspect_link?: string;
  gs_sig?: string;
  asset_id?: string;
  stickers?: { name?: string; slot?: number; icon_url?: string; wear?: number }[];
  keychains?: { name?: string; pattern?: number; icon_url?: string }[];
  fade?: { percentage?: number };
}

export interface CsfloatTradesPage {
  trades: CsfloatTrade[];
  count: number;
}

const STAR = '★';
const KEPT_STATES: ReadonlySet<string> = new Set<TradeState>(['verified', 'pending']);
/** Go's zero time.Time serializes as 0001-01-01; ignore anything before CS existed on Steam. */
const MIN_VALID_TIMESTAMP = Date.UTC(2012, 0, 1);
const STEAM_OFFER_ACCEPTED = 3;
const STEAM_TRADE_HOLD_MS = 7 * 24 * 60 * 60 * 1000;

function validIso(value?: string): string | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed >= MIN_VALID_TIMESTAMP ? value : undefined;
}

/**
 * When Steam trade protection ends for this CSFloat trade, if CSFloat reported it.
 * Reads `trade_protection_ends_at`, falls back to `verify_sale_at` while pending, and
 * finally estimates 7 days from offer acceptance if CSFloat omitted both timestamps.
 */
function tradeHoldUntil(trade: CsfloatTrade): string | undefined {
  const explicit = validIso(trade.trade_protection_ends_at);
  if (explicit) return explicit;
  if (trade.state !== 'pending') return undefined;
  const verifyAt = validIso(trade.verify_sale_at);
  if (verifyAt) return verifyAt;
  if (trade.steam_offer?.state === STEAM_OFFER_ACCEPTED) {
    const acceptedAt = validIso(trade.steam_offer.updated_at) ?? validIso(trade.accepted_at);
    if (acceptedAt) return new Date(Date.parse(acceptedAt) + STEAM_TRADE_HOLD_MS).toISOString();
  }
  return undefined;
}

/**
 * The account owner is the only Steam ID present on every trade,
 * either as buyer or seller.
 */
export function detectOwnerSteamId(trades: CsfloatTrade[]): string | undefined {
  if (trades.length === 0) return undefined;
  const [first, ...rest] = trades;
  return [first.buyer_id, first.seller_id].find((id) =>
    rest.every((trade) => trade.buyer_id === id || trade.seller_id === id),
  );
}

export function normalizeCsfloatTrades(raw: CsfloatTrade[], ownerSteamId: string): Trade[] {
  return raw
    .filter((trade) => KEPT_STATES.has(trade.state))
    .filter((trade) => trade.buyer_id === ownerSteamId || trade.seller_id === ownerSteamId)
    .map((trade) => {
      const holdUntil = tradeHoldUntil(trade);
      return {
        id: trade.id,
        side: trade.buyer_id === ownerSteamId ? 'buy' : 'sell',
        state: trade.state as TradeState,
        priceCents: trade.contract.price,
        at: trade.created_at,
        source: 'csfloat',
        item: normalizeItem(trade.contract.item),
        ...(holdUntil ? { tradeHoldUntil: holdUntil } : {}),
      };
    });
}

export function normalizeItem(raw: CsfloatItem): Item {
  return {
    marketHashName: raw.market_hash_name,
    itemName: raw.item_name ?? raw.market_hash_name,
    wearName: raw.wear_name,
    type: raw.type ?? UNKNOWN_TYPE,
    rarityName: raw.rarity_name,
    collection: raw.collection_name || raw.collection || undefined,
    isStarred: raw.market_hash_name.startsWith(STAR),
    defIndex: raw.def_index,
    paintIndex: raw.paint_index,
    paintSeed: raw.paint_seed,
    floatValue: raw.float_value,
    isStatTrak: raw.is_stattrak ?? false,
    isSouvenir: raw.is_souvenir ?? false,
    iconUrl: raw.icon_url,
    inspectLink: raw.serialized_inspect ?? raw.inspect_link,
    inspectSignature: raw.gs_sig,
    assetId: raw.asset_id,
    stickers: raw.stickers?.flatMap((sticker): AppliedSticker[] =>
      sticker.name ? [{ name: sticker.name, slot: sticker.slot ?? 0, iconUrl: sticker.icon_url, wear: sticker.wear }] : [],
    ),
    charms: raw.keychains?.flatMap((charm): Charm[] =>
      charm.name ? [{ name: charm.name, pattern: charm.pattern, iconUrl: charm.icon_url }] : [],
    ),
    fadePercent: raw.fade?.percentage,
  };
}

/**
 * A made-up CSFloat for the buy order tests. Orders and purchases live in memory and nothing leaves the
 * process. The shapes come from public client libraries, not from a real answer.
 */
import type { CsfloatTrade } from '../src/domain/csfloatTrades';

export const OWNER = '76561198000000001';
export const SELLER = '76561198000000002';
export const REDLINE = 'AK-47 | Redline (Field-Tested)';

export type RawOrder = { id: string; market_hash_name?: string; price: number; qty: number } & Record<string, unknown>;

/** How the next buy order request goes. Lost ones reach CSFloat, or not, but the answer never arrives. */
export type NextOrder = 'normal' | 'lost-but-placed' | 'lost' | 'placed-without-id' | 'server-error' | 'rate-limited' | { refused: number; message?: string };

export class FakeCsfloat {
  owner = OWNER;
  balance: number | undefined = 100_000;
  orders: RawOrder[] = [];
  trades: CsfloatTrade[] = [];
  next: NextOrder = 'normal';
  /** Answers the order list with this instead. */
  ordersAnswer?: () => Response;
  requests: string[] = [];
  /** What was sent for each buy order. */
  placed: unknown[] = [];
  private ids = 1;

  order(fields: Partial<RawOrder> = {}): RawOrder {
    const order = { id: `order-${this.ids++}`, created_at: new Date().toISOString(), market_hash_name: REDLINE, price: 3400, qty: 1, ...fields };
    if (fields.expression) delete (order as Partial<RawOrder>).market_hash_name;
    this.orders.unshift(order);
    return order;
  }

  /** Someone sells into the order: a unit goes, and a purchase appears. */
  sellInto(order: RawOrder, fields: { price?: number; name?: string; state?: string } = {}): CsfloatTrade {
    order.qty -= 1;
    if (order.qty === 0) this.remove(order);
    return this.purchase({ price: order.price, name: order.market_hash_name ?? REDLINE, state: 'queued', ...fields });
  }

  purchase({ price = 3400, name = REDLINE, state = 'queued' } = {}): CsfloatTrade {
    const trade = {
      id: `trade-${this.ids++}`, created_at: new Date().toISOString(), state, buyer_id: this.owner, seller_id: SELLER,
      contract: { price, item: { market_hash_name: name } },
    };
    this.trades.unshift(trade);
    return trade;
  }

  remove(order: RawOrder): void {
    this.orders = this.orders.filter(({ id }) => id !== order.id);
  }

  count(prefix: string): number {
    return this.requests.filter((request) => request.startsWith(prefix)).length;
  }

  fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? 'GET';
    this.requests.push(`${method} ${url}`);
    const { pathname, searchParams } = new URL(url, 'https://csfloat.com');
    if (method === 'POST' && pathname === '/api/v1/buy-orders') return this.place(JSON.parse(String(init!.body)));
    if (method !== 'GET') throw new Error(`Unexpected ${method} ${url}`);
    if (pathname === '/api/v1/me') return Response.json({ user: { steam_id: this.owner, balance: this.balance } });
    if (pathname === '/api/v1/me/trades') return Response.json({ trades: this.trades, count: this.trades.length });
    if (pathname.endsWith('/stall')) return Response.json({ data: [] });
    if (pathname === '/api/v1/me/buy-orders') {
      if (this.ordersAnswer) return this.ordersAnswer();
      const [page, limit] = [Number(searchParams.get('page')), Number(searchParams.get('limit'))];
      return Response.json({ orders: this.orders.slice(page * limit, (page + 1) * limit), count: this.orders.length });
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  private place(body: { market_hash_name: string; max_price: number; quantity: number }): Response {
    const next = this.next;
    this.next = 'normal';
    this.placed.push(body);
    if (next === 'lost') throw new TypeError('Failed to fetch');
    if (next === 'server-error') return new Response('oops', { status: 502 });
    if (next === 'rate-limited') return new Response(null, { status: 429 });
    if (typeof next === 'object') return Response.json({ code: 1, message: next.message }, { status: next.refused });
    const order = this.order({ market_hash_name: body.market_hash_name, price: body.max_price, qty: body.quantity });
    if (next === 'lost-but-placed') throw new TypeError('Failed to fetch');
    return Response.json(next === 'placed-without-id' ? { message: 'ok' } : order);
  }
}

/** Runs a page function from its text, the way the browser and the phone app do: anything it needs from outside is missing. */
export async function executeScript({ func, args }: { func: (...args: unknown[]) => unknown; args: unknown[] }) {
  const copy = new Function(`return (${func.toString()});`)() as (...args: unknown[]) => unknown;
  return [{ result: await copy(...(JSON.parse(JSON.stringify(args)) as unknown[])) }];
}

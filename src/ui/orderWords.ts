import type { DroppedOrder } from '../domain/buyOrders';
import { centsToDollars } from '../domain/profit';
import { formatDate, formatMoney } from './format';

const price = ({ order }: DroppedOrder) => formatMoney(centsToDollars(order.priceCents));

/** "AK-47 | Redline (Field-Tested), 2 at $34.00" */
export const orderSummary = (dropped: DroppedOrder) => `${dropped.itemName}, ${dropped.units} at ${price(dropped)}`;

/** What went wrong with the sale. CSFloat doesn't say who called it off, so neither does this. */
export function orderStory(dropped: DroppedOrder): string {
  const sales = dropped.units === 1 ? 'A sale' : `${dropped.units} sales`;
  const ended = dropped.tradeState === 'cancelled' ? (dropped.units === 1 ? 'was cancelled' : 'were cancelled') : 'failed';
  return `${sales} into this order ${ended}, and CSFloat didn't give the order back. Noticed ${formatDate(dropped.foundAt)}.`;
}

export const putBackLabel = (dropped: DroppedOrder) =>
  dropped.units === 1 ? `Put back at ${price(dropped)}` : `Put ${dropped.units} back at ${price(dropped)} each`;

/** flipbook only places plain orders again: an item name, a price and a quantity. */
export const canPutBack = ({ order }: DroppedOrder) => order.name !== undefined && order.conditions === undefined;

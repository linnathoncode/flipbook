/** Tells the user about dropped buy orders with a browser notification. Pressing it opens flipbook, where the button is. */
import { droppedOrders, type DroppedOrder } from '../domain/buyOrders';
import { loadOrderState, updateOrderState } from '../io/orderStore';
import { orderSummary } from '../ui/orderWords';

const PREFIX = 'flipbook/dropped-order/';

const noticeId = ({ order }: DroppedOrder) => `${PREFIX}${order.id}`;

/** Shows what's new and takes away what's dealt with. Each dropped unit is announced once. */
export async function refreshOrderNotices(): Promise<void> {
  const { drops } = await loadOrderState();
  const now = new Date().toISOString();
  const waiting = droppedOrders(drops, now);
  const announced = new Set(drops.filter((drop) => drop.notifiedAt).map((drop) => drop.tradeId));

  const shown = Object.keys(await chrome.notifications.getAll());
  const current = new Set(waiting.map(noticeId));
  await Promise.all(shown.filter((id) => id.startsWith(PREFIX) && !current.has(id)).map((id) => chrome.notifications.clear(id)));

  for (const dropped of waiting) {
    if (dropped.status !== 'open' || dropped.tradeIds.every((id) => announced.has(id))) continue;
    await chrome.notifications.create(noticeId(dropped), {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/128.png'),
      title: 'Your buy order dropped',
      message: `${orderSummary(dropped)}. The sale ${dropped.tradeState === 'cancelled' ? 'was cancelled' : 'failed'}. Open flipbook to put the order back.`,
      requireInteraction: true,
    });
    const ids = new Set(dropped.tradeIds);
    await updateOrderState((state) => ({
      ...state,
      drops: state.drops.map((drop) => (ids.has(drop.tradeId) ? { ...drop, notifiedAt: now } : drop)),
    }));
  }
}

/** Without the permission there's no such API, and that must not stop syncing. */
export function onOrderNoticeClicked(open: () => void): void {
  chrome.notifications?.onClicked.addListener((id) => {
    if (!id.startsWith(PREFIX)) return;
    void chrome.notifications.clear(id);
    open();
  });
}

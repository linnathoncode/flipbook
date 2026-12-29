/** The whole story through the extension's real background worker: alarm, notification, press, order back. */
import { requestPutBack } from '../src/app/messages';
import { dismissOrder, loadOrders } from '../src/app/buyOrders';
import { executeScript, FakeCsfloat, REDLINE } from './fakeCsfloat';

vi.mock('idb', () => import('./memoryIdb'));

const HALF_HOUR = 30 * 60 * 1000;

function event<Listener extends (...args: never[]) => unknown>() {
  const listeners: Listener[] = [];
  return { addListener: (listener: Listener) => listeners.push(listener), emit: (...args: Parameters<Listener>) => listeners.map((listener) => listener(...args)) };
}

const csfloat = new FakeCsfloat();
const alarm = event<(alarm: { name: string }) => void>();
const message = event<(message: unknown, sender: unknown, reply: (response: unknown) => void) => boolean | undefined>();
const noticeClicked = event<(id: string) => void>();
const notices = new Map<string, chrome.notifications.NotificationCreateOptions>();
const created = vi.fn(async (id: string, options: chrome.notifications.NotificationCreateOptions) => {
  notices.set(id, options);
  return id;
});
const openedTab = vi.fn(async () => ({ id: 2 }));

vi.stubGlobal('fetch', csfloat.fetch);
vi.stubGlobal('chrome', {
  runtime: {
    getURL: (path: string) => `chrome-extension://flipbook/${path}`,
    onInstalled: event(),
    onMessage: message,
    sendMessage: (sent: unknown) => new Promise((resolve) => {
      if (!message.emit(sent, {}, resolve).includes(true)) resolve(undefined);
    }),
  },
  alarms: { onAlarm: alarm, create: async () => undefined },
  action: { onClicked: event() },
  scripting: { executeScript },
  tabs: {
    onUpdated: event(),
    // A CSFloat tab is open; the dashboard isn't.
    query: async ({ url }: { url: string }) => (url.includes('csfloat.com') ? [{ id: 1 }] : []),
    create: openedTab,
  },
  notifications: {
    onClicked: noticeClicked,
    create: created,
    clear: async (id: string) => notices.delete(id),
    getAll: async () => Object.fromEntries([...notices.keys()].map((id) => [id, true])),
  },
});

async function halfAnHourLater() {
  await vi.advanceTimersByTimeAsync(HALF_HOUR);
  alarm.emit({ name: 'flipbook/periodic-sync' });
  await vi.advanceTimersByTimeAsync(5000);
}

async function press(tradeIds: string[]) {
  const pressed = requestPutBack(tradeIds);
  await vi.advanceTimersByTimeAsync(5000);
  return pressed;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.UTC(2026, 11, 29, 12) });
  await import('../src/background/index');
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('order open, someone sells, they cancel, one notification, one press, order back', async () => {
  const order = csfloat.order({ price: 3400, qty: 1 });
  await halfAnHourLater();
  const trade = csfloat.sellInto(order);
  await halfAnHourLater();
  expect(csfloat.orders).toEqual([]);
  expect(created).not.toHaveBeenCalled();

  trade.state = 'cancelled';
  await halfAnHourLater();
  expect([...notices.values()]).toMatchObject([{
    title: 'Your buy order dropped',
    message: `${REDLINE}, 1 at $34.00. The sale was cancelled. Open flipbook to put the order back.`,
  }]);

  // Not again on every sync.
  await halfAnHourLater();
  await halfAnHourLater();
  expect(created).toHaveBeenCalledTimes(1);
  expect(csfloat.count('POST')).toBe(0);

  // Pressing the notification opens flipbook and places nothing.
  noticeClicked.emit([...notices.keys()][0]!);
  await vi.advanceTimersByTimeAsync(100);
  expect(openedTab).toHaveBeenCalledWith({ url: 'chrome-extension://flipbook/dashboard.html' });
  expect(csfloat.count('POST')).toBe(0);

  const [dropped] = (await loadOrders()).dropped;
  const presses = Promise.all([requestPutBack(dropped!.tradeIds), requestPutBack(dropped!.tradeIds)]);
  await vi.advanceTimersByTimeAsync(5000);
  expect((await presses).map(({ status }) => status)).toEqual(['placed', 'already']);
  expect(csfloat.placed).toEqual([{ market_hash_name: REDLINE, max_price: 3400, quantity: 1 }]);
  expect(csfloat.orders).toMatchObject([{ market_hash_name: REDLINE, price: 3400, qty: 1 }]);

  await halfAnHourLater();
  expect((await loadOrders()).dropped).toEqual([]);
  expect(created).toHaveBeenCalledTimes(1);
});

it('takes the notification away once the order is back or dismissed', async () => {
  for (const settle of [press, dismissOrder]) {
    notices.clear();
    const trade = csfloat.sellInto(csfloat.orders[0] ?? csfloat.order(), { state: 'cancelled' });
    await halfAnHourLater();
    expect(notices.size).toBe(1);
    await settle([trade.id]);
    await halfAnHourLater();
    expect(notices.size).toBe(0);
  }
});

it('leaves other notifications alone, and tells of a drop even when the notification could not be shown at first', async () => {
  notices.set('something-else', {} as chrome.notifications.NotificationCreateOptions);
  const order = csfloat.order({ price: 5000 });
  await halfAnHourLater();
  created.mockRejectedValueOnce(new Error('no permission'));
  csfloat.sellInto(order, { state: 'failed' });
  await halfAnHourLater();
  expect(notices.size).toBe(1);
  await halfAnHourLater();
  expect([...notices.keys()]).toHaveLength(2);
  expect([...notices.values()].at(-1)!.message).toContain('The sale failed.');
});

it('answers only well-formed requests to put an order back', async () => {
  expect(await chrome.runtime.sendMessage({ type: 'flipbook/put-back-order', tradeIds: [1, 2] })).toBeUndefined();
  expect(await chrome.runtime.sendMessage({ type: 'flipbook/put-back-order' })).toBeUndefined();
});

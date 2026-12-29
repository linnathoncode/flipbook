import { announceJournalUpdated, announceMarketChecking, announcePricing, handleFloatCurveRequests, handleItemPriceRequests, handleMarketCheckRequests, handlePutBackRequests, handleSyncRequests } from '../app/messages';
import { checkMarket } from '../app/buyNext';
import { putBackOrder } from '../app/buyOrders';
import { fetchFloatCurveFromCsfloat, isSyncStale, priceItemFromCsfloat, syncFromCsfloat, type SyncOptions, type SyncOutcome } from '../app/sync';
import { CSFLOAT_ORIGIN } from '../io/csfloatSync';
import { onOrderNoticeClicked, refreshOrderNotices } from './orderNotices';

const DASHBOARD_URL = chrome.runtime.getURL('dashboard.html');
const SYNC_ALARM = 'flipbook/periodic-sync';
const SYNC_INTERVAL_MINUTES = 30;

let runningSync: Promise<SyncOutcome> | undefined;
let marketWork: Promise<unknown> = Promise.resolve();

function queueMarketWork<T>(run: () => Promise<T>): Promise<T> {
  const task = marketWork.then(run);
  marketWork = task.catch(() => undefined);
  return task;
}

/** One sync at a time, however many triggers fire together. */
function sync(options: SyncOptions): Promise<SyncOutcome> {
  runningSync ??= queueMarketWork(() => syncFromCsfloat(options, announcePricing))
    .then((outcome) => {
      if (outcome.status === 'synced') announceJournalUpdated();
      return outcome;
    })
    .finally(() => {
      runningSync = undefined;
      // Also after a failed sync: the orders may have been read before it failed.
      void refreshOrderNotices().catch(() => undefined);
    });
  return runningSync;
}

/** Background triggers only use a CSFloat tab the user already has open. */
async function syncIfStale(): Promise<void> {
  if (!(await isSyncStale())) return;
  // A failure is stored with the settings; telling the dashboard lets it show the error.
  await sync({ openTabIfNeeded: false }).catch(announceJournalUpdated);
}

handleSyncRequests(sync);
handleItemPriceRequests((name) => queueMarketWork(() => priceItemFromCsfloat(name)));
handleFloatCurveRequests((item, options) => queueMarketWork(() => fetchFloatCurveFromCsfloat(item, options)));
handlePutBackRequests((tradeIds) => queueMarketWork(() => putBackOrder(tradeIds)).finally(() => {
  announceJournalUpdated();
  void refreshOrderNotices().catch(() => undefined);
}));
handleMarketCheckRequests((options) => queueMarketWork(() => checkMarket(options, announceMarketChecking)));

chrome.runtime.onInstalled.addListener(() => {
  void chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SYNC_ALARM) void syncIfStale();
});

chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
  if (info.status === 'complete' && tab.url?.startsWith(CSFLOAT_ORIGIN)) void syncIfStale();
});

async function openDashboard(): Promise<void> {
  const [existing] = await chrome.tabs.query({ url: DASHBOARD_URL });
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true });
    // A notification can be pressed while another window is in front.
    await chrome.windows.update(existing.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: DASHBOARD_URL });
}

chrome.action.onClicked.addListener(openDashboard);
onOrderNoticeClicked(() => void openDashboard());

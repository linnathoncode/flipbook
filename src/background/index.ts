import { autoBackup } from '../app/autoBackup';
import { announceJournalUpdated, announceMarketChecking, announcePricing, handleBackupRetries, handleFloatCurveRequests, handleItemPriceRequests, handleMarketCheckRequests, handleSyncRequests } from '../app/messages';
import { checkMarket } from '../app/buyNext';
import { fetchFloatCurveFromCsfloat, isSyncStale, priceItemFromCsfloat, syncFromCsfloat, type SyncOptions, type SyncOutcome } from '../app/sync';
import { CSFLOAT_ORIGIN } from '../io/csfloatSync';
import { downloadsFolder } from './downloads';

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
      if (outcome.status === 'synced') {
        announceJournalUpdated();
        void backUp();
      }
      return outcome;
    })
    .finally(() => {
      runningSync = undefined;
    });
  return runningSync;
}

/** Background triggers only use a CSFloat tab the user already has open. */
async function syncIfStale(): Promise<void> {
  if (!(await isSyncStale())) return;
  // A failure is stored with the settings; telling the dashboard lets it show the error.
  await sync({ openTabIfNeeded: false }).catch(announceJournalUpdated);
}

/** Does nothing until a day has passed and something changed. */
async function backUp(retry = false): Promise<void> {
  if (await autoBackup(downloadsFolder, { retry })) announceJournalUpdated();
}

handleSyncRequests(sync);
handleBackupRetries(() => backUp(true));
handleItemPriceRequests((name) => queueMarketWork(() => priceItemFromCsfloat(name)));
handleFloatCurveRequests((item, options) => queueMarketWork(() => fetchFloatCurveFromCsfloat(item, options)));
handleMarketCheckRequests((options) => queueMarketWork(() => checkMarket(options, announceMarketChecking)));

chrome.runtime.onInstalled.addListener(() => {
  void chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  // Backing up here too catches changes made by hand, with or without a CSFloat tab.
  if (alarm.name === SYNC_ALARM) void syncIfStale().finally(() => backUp());
});

chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
  if (info.status === 'complete' && tab.url?.startsWith(CSFLOAT_ORIGIN)) void syncIfStale();
});

chrome.action.onClicked.addListener(async () => {
  const [existing] = await chrome.tabs.query({ url: DASHBOARD_URL });
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true });
    return;
  }
  await chrome.tabs.create({ url: DASHBOARD_URL });
});

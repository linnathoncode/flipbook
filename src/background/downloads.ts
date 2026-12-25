import type { BackupFolder } from '../app/autoBackup';
import type { BackupFile } from '../domain/copies';

/** Inside the browser's download folder. */
const FOLDER = 'flipbook backups';
const FILE_URL_REQUEST = 'flipbook/file-url';
const OFFSCREEN_PAGE = 'offscreen.html';
const DOWNLOAD_TIMEOUT_MS = 60_000;

type FileUrlRequest = { type?: string; text?: string };

/** Backup files as ordinary downloads: the browser leaves those alone when the extension goes. */
export const downloadsFolder: BackupFolder = {
  save: async (name, text) => {
    try {
      const url = await fileUrl(text);
      // Never over an existing file, whoever wrote it.
      const id = await chrome.downloads.download({ url, filename: `${FOLDER}/${name}`, conflictAction: 'uniquify', saveAs: false });
      return { ref: String(id), name: await finished(id) };
    } finally {
      await chrome.offscreen.closeDocument().catch(() => undefined);
    }
  },
  remove: async ({ ref, name }: BackupFile) => {
    const id = Number(ref);
    const [item] = await chrome.downloads.search({ id });
    // Gone from the download list, or the number now belongs to another download: not ours to delete.
    if (!item || item.byExtensionId !== chrome.runtime.id || item.filename !== name) return;
    if (item.exists) await chrome.downloads.removeFile(id);
    await chrome.downloads.erase({ id });
  },
};

/** A service worker can't make a file URL, and a data: URL stops working at 2 MB, so a hidden page makes one. */
async function fileUrl(text: string): Promise<string> {
  await chrome.offscreen.closeDocument().catch(() => undefined); // Left over if the worker was stopped halfway.
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PAGE,
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification: 'Makes the backup file that is saved to your downloads.',
  });
  const url = (await chrome.runtime.sendMessage({ type: FILE_URL_REQUEST, text })) as string | undefined;
  if (!url) throw new Error('Could not prepare the file.');
  return url;
}

/** Runs in the hidden page. */
export function answerFileUrlRequests(): void {
  chrome.runtime.onMessage.addListener((message: FileUrlRequest, _sender, reply: (url: string) => void) => {
    if (message.type !== FILE_URL_REQUEST || typeof message.text !== 'string') return false;
    reply(URL.createObjectURL(new Blob([message.text], { type: 'application/json' })));
    return false;
  });
}

/** Waits until the file is really on disk and returns its full path. */
function finished(id: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const settle = (act: () => void) => {
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(check);
      act();
    };
    const check = async () => {
      const [item] = await chrome.downloads.search({ id });
      if (item?.state === 'complete') settle(() => resolve(item.filename));
      else if (!item || item.state === 'interrupted') settle(() => reject(new Error(whyInterrupted(item?.error))));
    };
    const timer = setTimeout(() => {
      settle(() => reject(new Error('The browser did not finish saving the file.')));
      void chrome.downloads.cancel(id);
    }, DOWNLOAD_TIMEOUT_MS);
    chrome.downloads.onChanged.addListener(check);
    void check();
  });
}

function whyInterrupted(error?: string): string {
  if (error === 'USER_CANCELED') return 'The download was cancelled.';
  if (error === 'FILE_NO_SPACE') return 'The disk is full.';
  if (error === 'FILE_ACCESS_DENIED') return 'The browser may not write to your download folder.';
  return `The browser could not save the file${error ? ` (${error})` : ''}.`;
}

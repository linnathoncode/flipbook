/** The two things a WebView does differently from a desktop tab: the back button and downloads. */

declare global {
  interface Window {
    flipbookBack?: () => boolean;
  }
}

/** Closes whatever is open on top. Returns false when there is nothing to close. */
function back(): boolean {
  const done = document.querySelector<HTMLButtonElement>('.filters-done');
  if (done) {
    done.click();
    return true;
  }
  const picker = document.querySelector<HTMLButtonElement>('.sheet-picker-trigger[aria-expanded="true"]');
  if (picker) {
    picker.click();
    return true;
  }
  // The dashboard already closes its menu, details and selection on Escape.
  const menu = document.querySelector('.menu');
  if (menu || document.querySelector('.trade-detail-row, tr.row.sel')) {
    (menu ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return true;
  }
  return false;
}

export function installPhoneControls(share: (name: string, data: string) => Promise<void>): void {
  window.flipbookBack = back;
  // Pages share one scroller, so a new page would otherwise open halfway down.
  document.addEventListener('click', (event) => {
    if ((event.target as Element).closest('.nav .nav-item:not(.sheet-picker-trigger)')) {
      requestAnimationFrame(() => {
        const main = document.querySelector('.main');
        // Scrolling forces a layout, so only when there is something to scroll back.
        if (main && main.scrollTop > 0) main.scrollTop = 0;
      });
    }
    // The pager sits under the last card; the next page should start at its first one.
    if ((event.target as Element).closest('.pager button')) {
      requestAnimationFrame(() => {
        const main = document.querySelector('.main');
        const cards = document.querySelector('.tablewrap');
        const bar = document.querySelector('.toolbar');
        if (main && cards && bar) main.scrollTop += cards.getBoundingClientRect().top - main.getBoundingClientRect().top - bar.clientHeight;
      });
    }
  });
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!this.download || !this.href.startsWith('blob:')) return click.call(this);
    const name = this.download;
    // Read now: the caller revokes the URL as soon as click() returns.
    void fetch(this.href)
      .then((response) => response.blob())
      .then(toBase64)
      .then((data) => share(name, data))
      .catch((cause: unknown) => window.alert(`Export failed: ${cause instanceof Error ? cause.message : String(cause)}`));
  };
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** The two things a WebView does differently from a desktop tab: the back button and downloads. */
import { goBack } from './back';

declare global {
  interface Window {
    flipbookBack?: () => boolean;
  }
}

export function installPhoneControls(share: (name: string, data: string) => Promise<void>): void {
  window.flipbookBack = goBack;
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

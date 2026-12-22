/**
 * Lets the extension's sync code (io/csfloatSync) run unchanged on the phone: the "CSFloat tab"
 * it asks Chrome for is a hidden csfloat.com WebView owned by the native Csfloat plugin.
 */
import { registerPlugin } from '@capacitor/core';

interface CsfloatPlugin {
  login(): Promise<void>;
  signOut(): Promise<void>;
  share(options: { name: string; data: string }): Promise<void>;
  run(options: { func: string; args: string }): Promise<{ json: string }>;
}

const Csfloat = registerPlugin<CsfloatPlugin>('Csfloat');

export const showLogin = (): Promise<void> => Csfloat.login();
export const signOut = (): Promise<void> => Csfloat.signOut();
export const shareFile = (name: string, data: string): Promise<void> => Csfloat.share({ name, data });

async function executeScript({ func, args = [] }: { func: (...args: never[]) => unknown; args?: unknown[] }) {
  const { json } = await Csfloat.run({ func: func.toString(), args: JSON.stringify(args) });
  const out = JSON.parse(json) as { value?: unknown; error?: string };
  if (out.error !== undefined) throw new Error(out.error);
  return [{ result: out.value }];
}

/** Must stay self-contained: it is turned into text and run on csfloat.com. */
async function profileStatus(): Promise<number> {
  return (await fetch('/api/v1/me', { credentials: 'include' })).status;
}

export async function isSignedIn(): Promise<boolean> {
  const [answer] = await executeScript({ func: profileStatus });
  const status = answer!.result as number;
  if (status === 401 || status === 403) return false;
  if (status !== 200) throw new Error(`CSFloat returned HTTP ${status} for your profile.`);
  return true;
}

/** Only the calls io/csfloatSync makes. */
export function installCsfloatTab(): void {
  Object.assign(globalThis, {
    chrome: {
      scripting: { executeScript },
      tabs: {
        query: async () => [{ id: 1 }],
        remove: async () => undefined,
      },
    },
  });
}

/** The Android app's own update, as UpdatePlugin.java reports it, and what Settings says about it. */

export interface AppUpdateState {
  phase: 'idle' | 'permission' | 'downloading' | 'installing' | 'confirming';
  installed: string;
  /** The newer version on offer. */
  available: string | null;
  bytes: number;
  percent: number;
  checking: boolean;
  /** GitHub was asked not long ago and had nothing newer. */
  newest: boolean;
  error: string | null;
}

export type AppUpdatePress = 'check' | 'update' | 'cancel' | 'openPermission';

export interface AppUpdate {
  /** Undefined until the phone has answered. */
  state(): AppUpdateState | undefined;
  onChange(listener: () => void): () => void;
  press(button: AppUpdatePress): void;
}

interface Button {
  label: string;
  press: AppUpdatePress;
  disabled?: boolean;
}

export interface AppUpdateWords {
  title: string;
  hint: string;
  /** The one that moves the update along. */
  main?: Button;
  other?: Button;
}

const BYTES_PER_MB = 1024 * 1024;

const megabytes = (bytes: number): string => `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;

export function appUpdateWords(state: AppUpdateState): AppUpdateWords {
  const offer = `flipbook ${state.available}`;
  switch (state.phase) {
    case 'permission':
      return {
        title: 'Android needs your OK',
        hint: "Allow flipbook to install apps, then come back. It's only asked once.",
        main: { label: 'Open the setting', press: 'openPermission' },
        other: { label: 'Not now', press: 'cancel' },
      };
    case 'downloading':
      return { title: `Getting ${offer}`, hint: `${state.percent}% of ${megabytes(state.bytes)}`, other: { label: 'Cancel', press: 'cancel' } };
    case 'installing':
      return { title: `Installing ${offer}`, hint: "flipbook closes when it's done. Open it again after that." };
    case 'confirming':
      return {
        title: 'Android is asking',
        hint: 'Say yes in its window and flipbook closes to update. If the window is gone, ask again.',
        main: { label: 'Ask again', press: 'update' },
      };
    case 'idle':
      if (state.available) {
        return {
          title: `${offer} is out`,
          hint: `You have ${state.installed}. Your journal and your CSFloat sign-in stay.`,
          main: { label: `${state.error ? 'Try again' : 'Update'} \u00b7 ${megabytes(state.bytes)}`, press: 'update' },
        };
      }
      return {
        title: `flipbook ${state.installed}`,
        hint: state.checking ? 'Checking\u2026' : state.newest && !state.error ? "That's the newest version." : '',
        other: { label: 'Check for updates', press: 'check', disabled: state.checking },
      };
  }
}

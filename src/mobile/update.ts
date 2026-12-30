/** The app updating itself. The work is native (android/.../update); this keeps its latest state for the page. */
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { AppUpdate, AppUpdatePress, AppUpdateState } from '../domain/appUpdate';

interface AppUpdatePlugin extends Record<AppUpdatePress, () => Promise<void>> {
  state(): Promise<AppUpdateState>;
  addListener(name: 'state', listener: (state: AppUpdateState) => void): Promise<PluginListenerHandle>;
}

export function watchAppUpdate(native: AppUpdatePlugin): AppUpdate {
  let state: AppUpdateState | undefined;
  const listeners = new Set<() => void>();
  const set = (next: AppUpdateState) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  // Outside the app (a browser during development) there's no plugin, and Settings leaves the row out.
  const ignore = () => undefined;
  native.addListener('state', set).catch(ignore);
  native.state().then(set, ignore);
  return {
    state: () => state,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    press: (button) => void native[button]().catch(ignore),
  };
}

export const appUpdate: AppUpdate = watchAppUpdate(registerPlugin<AppUpdatePlugin>('AppUpdate'));

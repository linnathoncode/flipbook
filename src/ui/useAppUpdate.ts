import { useSyncExternalStore } from 'react';
import { appUpdate } from '../app/messages';
import type { AppUpdateState } from '../domain/appUpdate';

const never = () => () => undefined;
const nothing = () => undefined;

/** The Android app's own update. Always undefined in the extension, which Chrome updates. */
export function useAppUpdate(): AppUpdateState | undefined {
  return useSyncExternalStore(appUpdate?.onChange ?? never, appUpdate?.state ?? nothing);
}

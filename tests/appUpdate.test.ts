import { describe, expect, it, vi } from 'vitest';
import * as extension from '../src/app/messages';
import { appUpdateWords, type AppUpdateState } from '../src/domain/appUpdate';
import { watchAppUpdate } from '../src/mobile/update';

const idle: AppUpdateState = { phase: 'idle', installed: '0.2.0', available: null, bytes: 0, percent: 0, checking: false, newest: true, error: null };
const offer: AppUpdateState = { ...idle, available: '0.3.0', bytes: 4.25 * 1024 * 1024, newest: false };

describe('what Settings says about the app and its update', () => {
  it('claims the newest version only when GitHub said so', () => {
    expect(appUpdateWords(idle)).toMatchObject({ title: 'flipbook 0.2.0', hint: "That's the newest version." });
    expect(appUpdateWords({ ...idle, newest: false }).hint).toBe('');
    expect(appUpdateWords({ ...idle, error: 'No connection.' }).hint).toBe('');
  });

  it('checks once at a time', () => {
    expect(appUpdateWords(idle).other).toEqual({ label: 'Check for updates', press: 'check', disabled: false });
    expect(appUpdateWords({ ...idle, checking: true })).toMatchObject({ hint: 'Checking\u2026', other: { disabled: true } });
  });

  it('offers an update with both versions and its size', () => {
    const words = appUpdateWords(offer);
    expect(words.title).toBe('flipbook 0.3.0 is out');
    expect(words.hint).toContain('0.2.0');
    expect(words.main).toEqual({ label: 'Update \u00b7 4.3 MB', press: 'update' });
    expect(appUpdateWords({ ...offer, error: 'It broke.' }).main?.label).toMatch(/^Try again/);
  });

  it('gives every step the right way on and out', () => {
    expect(appUpdateWords({ ...offer, phase: 'permission' })).toMatchObject({ main: { press: 'openPermission' }, other: { press: 'cancel' } });
    expect(appUpdateWords({ ...offer, phase: 'downloading', percent: 40 })).toMatchObject({ hint: '40% of 4.3 MB', other: { press: 'cancel' } });
    const installing = appUpdateWords({ ...offer, phase: 'installing' });
    expect(installing.main ?? installing.other).toBeUndefined();
    expect(appUpdateWords({ ...offer, phase: 'confirming' }).main?.press).toBe('update');
  });
});

describe('the phone side', () => {
  function phone(first: Promise<AppUpdateState>) {
    let send: (state: AppUpdateState) => void = () => undefined;
    const pressed: string[] = [];
    const press = (name: string) => async () => void pressed.push(name);
    const native = {
      state: () => first,
      addListener: async (_name: 'state', listener: (state: AppUpdateState) => void) => {
        send = listener;
        return { remove: async () => undefined };
      },
      check: press('check'),
      update: press('update'),
      cancel: press('cancel'),
      openPermission: press('openPermission'),
    };
    return { update: watchAppUpdate(native), send: (state: AppUpdateState) => send(state), pressed };
  }

  it('starts with what the phone says and follows its changes', async () => {
    const { update, send } = phone(Promise.resolve(idle));
    const changed = vi.fn();
    const stop = update.onChange(changed);
    expect(update.state()).toBeUndefined();
    await vi.waitFor(() => expect(update.state()).toBe(idle));
    send(offer);
    expect(update.state()).toBe(offer);
    expect(changed).toHaveBeenCalledTimes(2);
    stop();
    send(idle);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('passes presses on', () => {
    const { update, pressed } = phone(Promise.resolve(offer));
    update.press('update');
    update.press('cancel');
    expect(pressed).toEqual(['update', 'cancel']);
  });

  it('stays out of the way where there is no plugin', async () => {
    const { update } = phone(Promise.reject(new Error('not implemented')));
    await Promise.resolve();
    expect(update.state()).toBeUndefined();
  });
});

it('leaves the extension alone: Chrome updates that', () => {
  expect(extension.appUpdate).toBeUndefined();
});

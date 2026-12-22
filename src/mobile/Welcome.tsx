import { useState } from 'react';
import { errorText } from '../app/sync';
import { Signal } from '../ui/components/Signal';
import { requestSync } from './messages';
import { loadSample } from './sample';

type Step = { kind: 'idle' } | { kind: 'working' } | { kind: 'empty' } | { kind: 'failed'; error: string };

/** What a phone shows until there is a journal: signed out, signing in, first sync, failed, or nothing to show. */
export function Welcome({ onReady }: { onReady: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);
  const working = step.kind === 'working';

  const signIn = async () => {
    setStep({ kind: 'working' });
    setCopied(false);
    try {
      const outcome = await requestSync({ openTabIfNeeded: true });
      if (outcome.status === 'synced' && outcome.total === 0) setStep({ kind: 'empty' });
      else onReady();
    } catch (cause) {
      setStep({ kind: 'failed', error: errorText(cause) });
    }
  };

  const trySample = async () => {
    await loadSample();
    onReady();
  };

  return (
    <main className="welcome">
      <img src="./icons/128.png" alt="" width="72" height="72" />
      <h1>flipbook</h1>
      {step.kind === 'idle' && <p>Your CSFloat flips, holds and profit after fees. Everything stays on this phone.</p>}
      {working && (
        <p className="has-signal" role="status"><Signal /> Signing in and reading your trades. The first sync can take a minute; keep flipbook open.</p>
      )}
      {step.kind === 'empty' && <p role="status">You're signed in. CSFloat has no finished trades for this account yet.</p>}
      {step.kind === 'failed' && (
        <div className="welcome-error" role="alert">
          <strong>Sync didn't finish</strong>
          <p>{step.error}</p>
          <button className="btn ghost" onClick={() => {
            void navigator.clipboard.writeText(`flipbook ${__APP_VERSION__} sync failed: ${step.error}`).then(() => setCopied(true));
          }}>{copied ? 'Copied' : 'Copy details'}</button>
        </div>
      )}
      <div className="welcome-actions">
        <button className="btn pri" onClick={signIn} disabled={working}>
          {step.kind === 'idle' ? 'Sign in to CSFloat' : working ? 'Working…' : 'Try again'}
        </button>
        {!working && <button className="btn" onClick={trySample}>Look around with sample data</button>}
      </div>
      <p className="hint">You sign in on Steam's own page. flipbook only reads your trades.</p>
    </main>
  );
}

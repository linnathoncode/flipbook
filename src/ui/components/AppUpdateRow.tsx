import { appUpdate } from '../../app/messages';
import { appUpdateWords, type AppUpdateState } from '../../domain/appUpdate';

/** Settings' first row in the Android app: its version, and the update when there is one. */
export function AppUpdateRow({ state }: { state: AppUpdateState }) {
  const { title, hint, main, other } = appUpdateWords(state);
  return (
    <section className="settings-row app-update">
      <div>
        <h2>{title}</h2>
        {state.error && <p className="note flush app-update-error" role="alert">{state.error}</p>}
        {hint && !(state.error && state.available) && <p className="note flush">{hint}</p>}
        {state.phase === 'downloading' && (
          <div className="app-update-track" aria-hidden="true"><div style={{ width: `${state.percent}%` }} /></div>
        )}
      </div>
      {(main ?? other) && (
        <div className="settings-action">
          {main && <button className="btn pri" onClick={() => appUpdate?.press(main.press)}>{main.label}</button>}
          {other && <button className="btn" disabled={other.disabled} onClick={() => appUpdate?.press(other.press)}>{other.label}</button>}
        </div>
      )}
    </section>
  );
}

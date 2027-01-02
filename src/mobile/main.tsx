import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/fonts';
import '../ui/styles.css';
import '../ui/visuals.css';
import './mobile.css';
import { loadSettings, loadTrades } from '../io/journalStore';
import { installCsfloatTab, shareFile, signOut } from './csfloatTab';
import { backUp } from './messages';
import { installPhoneControls } from './phone';
import { PhoneApp } from './PhoneApp';
import { clearSample, usingSample } from './sample';
import { Welcome } from './Welcome';

installCsfloatTab();
installPhoneControls(shareFile);
window.addEventListener('flipbook:sign-out', () => {
  void signOut().then(clearSample).then(() => location.reload());
});
// No background worker here, so backups happen when flipbook is opened, left or synced.
void backUp();
document.addEventListener('visibilitychange', () => void backUp());
document.documentElement.dataset.mobile = '';
// The welcome screen comes before useTheme, so set the saved or system theme here.
const saved = localStorage.getItem('flipbook:theme');
document.documentElement.dataset.theme = saved ? (JSON.parse(saved) as string | null) ?? systemTheme() : systemTheme();

function systemTheme(): string {
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function Root({ hasJournal }: { hasJournal: boolean }) {
  const [ready, setReady] = useState(hasJournal);
  return ready ? <PhoneApp /> : <Welcome onReady={() => setReady(true)} />;
}

void Promise.all([loadSettings(), loadTrades()]).then(([settings, trades]) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Root hasJournal={usingSample() || Boolean(settings.ownerSteamId) || trades.length > 0} />
    </StrictMode>,
  );
});

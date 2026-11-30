import { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardList, Home as HomeIcon, Menu, Mic, Users } from 'lucide-react';
import { api, type Config } from './api';
import { AppContext, ErrorNote, go, Toast, useRoute } from './ui';
import { Assistant } from './screens/Assistant';
import { Home } from './screens/Home';
import { OrderDetailScreen, Orders } from './screens/Orders';
import { CustomerDetailScreen, Customers } from './screens/Customers';
import { Followups, More, Payments, Profile, Settings, Tasks } from './screens/More';
import { Onboarding, Welcome } from './screens/Onboarding';

export function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [assistant, setAssistant] = useState<null | { text?: string; listen?: boolean; key: number }>(null);
  const [toastState, setToast] = useState<null | { message: string; kind: 'ok' | 'error'; key: number }>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const route = useRoute();

  const reloadConfig = useCallback(async () => {
    try {
      setConfig(await api<Config>('/api/config'));
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, []);
  useEffect(() => { reloadConfig(); }, [reloadConfig]);

  const toast = useCallback((message: string, kind: 'ok' | 'error' = 'ok') => {
    window.clearTimeout(toastTimer.current);
    setToast({ message, kind, key: Date.now() });
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);
  const openAssistant = useCallback((opts: { text?: string; listen?: boolean } = {}) => setAssistant({ ...opts, key: Date.now() }), []);

  if (loadError && !config) return <div className="app"><div className="page"><ErrorNote message={loadError} onRetry={reloadConfig} /></div></div>;
  if (!config) return <div className="app" aria-busy="true" />;

  const ctx = { config, reloadConfig, openAssistant, toast };
  const b = config.business;

  // First visit, or explicit setup: welcome and onboarding.
  if (!b || !b.onboarded || route[0] === 'setup') {
    const showSetup = route[0] === 'setup';
    return (
      <AppContext.Provider value={ctx}>
        <div className="app">
          {showSetup
            ? <Onboarding onBack={() => go(b?.onboarded ? '/more/settings' : '/welcome')} onDone={() => { go('/home'); toast('Your business is set up'); }} />
            : <Welcome onSetup={() => go('/setup')} onDemo={async () => { await api('/api/business/settings', { method: 'PATCH', body: { onboarded: true } }); await reloadConfig(); go('/home'); }} />}
        </div>
        {toastState && <Toast key={toastState.key} message={toastState.message} kind={toastState.kind} />}
      </AppContext.Provider>
    );
  }

  const [section, sub] = route;
  let screen;
  if (section === 'orders' && sub) screen = <OrderDetailScreen key={sub} id={Number(sub)} />;
  else if (section === 'orders') screen = <Orders />;
  else if (section === 'customers' && sub) screen = <CustomerDetailScreen key={sub} id={Number(sub)} />;
  else if (section === 'customers') screen = <Customers />;
  else if (section === 'more' && sub === 'tasks') screen = <Tasks />;
  else if (section === 'more' && sub === 'payments') screen = <Payments />;
  else if (section === 'more' && sub === 'followups') screen = <Followups />;
  else if (section === 'more' && sub === 'profile') screen = <Profile />;
  else if (section === 'more' && sub === 'settings') screen = <Settings />;
  else if (section === 'more') screen = <More />;
  else screen = <Home />;

  const tab = ['orders', 'customers', 'more'].includes(section) ? section : 'home';
  const hi = ['hindi', 'hinglish'].includes(b.language);

  return (
    <AppContext.Provider value={ctx}>
      <div className="app">
        <main>{screen}</main>
        <nav className="nav" aria-label="Main">
          <a className="nav-item" href="#/home" aria-current={tab === 'home' ? 'page' : undefined}><HomeIcon size={22} />Home</a>
          <a className="nav-item" href="#/customers" aria-current={tab === 'customers' ? 'page' : undefined}><Users size={22} />Customers</a>
          <button className="nav-mic" onClick={() => openAssistant({ listen: true })} aria-label="Speak to SabSet">
            <span className="orb-sm"><Mic size={26} /></span>{hi ? 'Boliye' : 'Speak'}
          </button>
          <a className="nav-item" href="#/orders" aria-current={tab === 'orders' ? 'page' : undefined}><ClipboardList size={22} />Orders</a>
          <a className="nav-item" href="#/more" aria-current={tab === 'more' ? 'page' : undefined}><Menu size={22} />More</a>
        </nav>
      </div>
      {assistant && <Assistant key={assistant.key} initialText={assistant.text} listen={assistant.listen} onClose={() => setAssistant(null)} />}
      {toastState && <Toast key={toastState.key} message={toastState.message} kind={toastState.kind} />}
    </AppContext.Provider>
  );
}

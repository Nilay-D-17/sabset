import { useState } from 'react';
import { ArrowLeft, Cake, Gift, Mic, Scissors, Soup } from 'lucide-react';
import { api, type Business } from '../api';
import { Field, useApp } from '../ui';
import { useVoice } from '../voice';

export type ProfileValue = Pick<Business, 'owner_name' | 'business_name' | 'category' | 'language'>;

export const CATEGORIES = [
  { key: 'baker', title: 'Home bakery', sub: 'Cakes, cupcakes, bakes', icon: Cake },
  { key: 'tailor', title: 'Tailoring or boutique', sub: 'Stitching, alterations', icon: Scissors },
  { key: 'gifting', title: 'Custom gifts', sub: 'Hampers, handmade items', icon: Gift },
  { key: 'tiffin', title: 'Tiffin or home food', sub: 'Daily meals, orders', icon: Soup },
] as const;
export const LANGS = [
  { key: 'hinglish', title: 'Hinglish', sub: 'Hindi + English mix' },
  { key: 'hindi', title: 'हिन्दी', sub: 'Hindi' },
  { key: 'english', title: 'English', sub: 'English' },
  { key: 'marathi', title: 'मराठी', sub: 'Marathi speech, replies in English for now' },
] as const;

export function ProfileFields({ value, onChange }: { value: ProfileValue; onChange: (v: ProfileValue) => void }) {
  return (
    <>
      <Field label="Your name"><input className="input" value={value.owner_name} maxLength={60} onChange={(e) => onChange({ ...value, owner_name: e.target.value })} /></Field>
      <Field label="Business name"><input className="input" value={value.business_name} maxLength={80} onChange={(e) => onChange({ ...value, business_name: e.target.value })} /></Field>
      <div className="field"><span className="field-label">What do you make?</span><CategoryChoice value={value.category} onChange={(category) => onChange({ ...value, category })} /></div>
      <div className="field"><span className="field-label">Language</span><LanguageChoice value={value.language} onChange={(language) => onChange({ ...value, language })} /></div>
    </>
  );
}

function CategoryChoice({ value, onChange }: { value: string; onChange: (v: any) => void }) {
  return (
    <div className="choice-grid" role="radiogroup" aria-label="Business type">
      {CATEGORIES.map((c) => (
        <button type="button" key={c.key} className="choice" role="radio" aria-checked={value === c.key} aria-pressed={value === c.key} onClick={() => onChange(c.key)}>
          <c.icon size={24} color="#203B32" aria-hidden="true" />
          <span className="choice-title">{c.title}</span>
          <span className="choice-sub">{c.sub}</span>
        </button>
      ))}
    </div>
  );
}
function LanguageChoice({ value, onChange }: { value: string; onChange: (v: any) => void }) {
  return (
    <div className="choice-grid" role="radiogroup" aria-label="Language">
      {LANGS.map((l) => (
        <button type="button" key={l.key} className="choice" style={{ minHeight: 72 }} role="radio" aria-checked={value === l.key} aria-pressed={value === l.key} onClick={() => onChange(l.key)}>
          <span className="choice-title">{l.title}</span>
          <span className="choice-sub">{l.sub}</span>
        </button>
      ))}
    </div>
  );
}

export function Welcome({ onDemo, onSetup }: { onDemo: () => void; onSetup: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="welcome">
      <img className="welcome-logo" src="/brand/logo-inline-lime.svg" alt="SabSet" />
      <h1>From all alone to all set.</h1>
      <p>You run your business. SabSet remembers the rest: customers, orders, payments and the little details, just by talking.</p>
      <div className="welcome-actions">
        <button className="btn btn-lime btn-block" disabled={busy} onClick={async () => { setBusy(true); await onDemo(); }}>{busy && <span className="spinner" />}Explore the demo bakery</button>
        <button className="btn btn-on-dark btn-block" onClick={onSetup}>Set up my business</button>
      </div>
      <p className="welcome-foot">Built by Outliers</p>
    </div>
  );
}

/** Conversational setup: one question at a time, answerable by voice or by tapping. */
export function Onboarding({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const { config, reloadConfig } = useApp();
  const [step, setStep] = useState(0);
  const [v, setV] = useState<ProfileValue>({ owner_name: '', business_name: '', category: 'baker', language: 'hinglish' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = step === 0 ? 'owner_name' : step === 1 ? 'business_name' : null;
  const voice = useVoice({
    serverStt: !!config.providers.stt,
    language: v.language,
    onResult: (t) => {
      const clean = t.replace(/^(mera naam|my name is|main|i am|naam)\s+/i, '').replace(/\s+(hai|hoon|hun)\.?$/i, '').replace(/[.?!]$/, '').trim();
      if (field) setV((x) => ({ ...x, [field]: clean.slice(0, field === 'owner_name' ? 60 : 80) }));
    },
  });
  const questions = [
    { q: 'Namaste! What should I call you?', hint: 'Your first name is enough.' },
    { q: 'What is your business called?', hint: 'For example, “Priya’s Bake House”.' },
    { q: 'What do you make or sell?', hint: 'SabSet adapts order details to your work.' },
    { q: 'Which language do you speak in most?', hint: 'You can mix languages while talking.' },
  ];

  async function next() {
    if (field && !v[field].trim()) return setErr(field === 'owner_name' ? 'Tell me your name to continue.' : 'Tell me your business name to continue.');
    setErr(null);
    if (step < 3) return setStep(step + 1);
    setBusy(true);
    try {
      await api('/api/business/reset', { body: { mode: 'fresh', business: { ...v, owner_name: v.owner_name.trim(), business_name: v.business_name.trim() } } });
      await reloadConfig();
      onDone();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <div className="onboard">
      <button className="icon-btn" aria-label="Back" onClick={() => (step === 0 ? onBack() : setStep(step - 1))}><ArrowLeft size={22} /></button>
      <p className="onboard-step">Step {step + 1} of 4</p>
      <div className="progress" aria-hidden="true"><div style={{ width: `${((step + 1) / 4) * 100}%` }} /></div>
      <div style={{ marginTop: 24 }}>
        <h1>{questions[step].q}</h1>
        {field && (
          <>
            <Field label={field === 'owner_name' ? 'Your name' : 'Business name'} hint={questions[step].hint} error={err}>
              <input className="input" autoFocus value={v[field]} aria-invalid={!!err} maxLength={field === 'owner_name' ? 60 : 80} onChange={(e) => setV({ ...v, [field]: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && next()} />
            </Field>
            {voice.mode && (
              <button type="button" className="btn btn-secondary" style={{ marginTop: 16 }} onClick={voice.toggle} aria-pressed={voice.state === 'listening'} disabled={voice.state === 'processing'}>
                <Mic size={18} />{voice.state === 'listening' ? 'Listening… tap to finish' : voice.state === 'processing' ? 'Getting text…' : 'Say it instead'}
              </button>
            )}
            {voice.error && <p className="field-error" role="alert">{voice.error}</p>}
          </>
        )}
        {step === 2 && <><p className="muted" style={{ marginBottom: 12 }}>{questions[2].hint}</p><CategoryChoice value={v.category} onChange={(category) => setV({ ...v, category })} /></>}
        {step === 3 && <><p className="muted" style={{ marginBottom: 12 }}>{questions[3].hint}</p><LanguageChoice value={v.language} onChange={(language) => setV({ ...v, language })} /></>}
        {step >= 2 && err && <p className="field-error" role="alert">{err}</p>}
        {step === 3 && config.business?.is_demo === false && <p className="muted" style={{ marginTop: 12 }}>Finishing setup replaces the data currently in SabSet.</p>}
      </div>
      <div className="onboard-actions">
        <button className="btn btn-primary" onClick={next} disabled={busy}>{busy && <span className="spinner" />}{step < 3 ? 'Continue' : 'Start using SabSet'}</button>
      </div>
    </div>
  );
}

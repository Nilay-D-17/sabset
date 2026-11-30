import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, CheckCircle2, CircleAlert, Info, Mic, Pencil, Square, X } from 'lucide-react';
import { api, type Reply } from '../api';
import { speak, stopSpeaking, useVoice } from '../voice';
import { Field, OrderRow, Slip, useApp } from '../ui';

type Turn =
  | { id: number; role: 'user'; text: string; via: 'voice' | 'typed' | 'choice' }
  | { id: number; role: 'bot'; reply: Reply; status?: 'pending' | 'saving' | 'saved' | 'cancelled' | 'editing'; error?: string };

let nextId = 1;
const UNITS = ['kg', 'g', 'dozen', 'pcs', 'box', 'm'];
const STATUSES = ['New', 'Confirmed', 'In Progress', 'Ready', 'Delivered', 'Cancelled'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function Assistant({ initialText, listen, onClose }: { initialText?: string; listen?: boolean; onClose: () => void }) {
  const { config } = useApp();
  const business = config.business!;
  const hi = ['hindi', 'hinglish'].includes(business.language);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [context, setContext] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const threadRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  const voice = useVoice({ serverStt: !!config.providers.stt, language: business.language, onResult: (t) => send(t, 'voice') });

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, busy]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (initialText) send(initialText, 'typed');
    else if (listen) voice.start();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  function close() {
    voice.stop();
    stopSpeaking();
    onClose();
  }

  const updateTurn = (id: number, patch: Partial<Extract<Turn, { role: 'bot' }>>) =>
    setTurns((ts) => ts.map((t) => (t.id === id && t.role === 'bot' ? { ...t, ...patch } : t)));

  async function send(text: string, via: 'voice' | 'typed' | 'choice', label?: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    stopSpeaking();
    if (voice.state === 'error') voice.reset();
    // Any older unconfirmed slip is left unsaved once the owner moves on.
    setTurns((ts) => [...ts.map((t) => (t.role === 'bot' && t.status === 'pending' ? { ...t, status: 'cancelled' as const } : t)), { id: nextId++, role: 'user', text: label || clean, via }]);
    setDraft('');
    setBusy(true);
    try {
      const reply = await api<Reply>('/api/assistant/message', { body: { text: clean, context: context ?? undefined } });
      setContext(reply.type === 'clarify' ? reply.context : null);
      setTurns((ts) => [...ts, { id: nextId++, role: 'bot', reply, status: reply.type === 'proposal' ? 'pending' : undefined }]);
      if (via === 'voice' && business.speak_replies) speak(reply.text, business.language, !!config.providers.tts);
    } catch (e) {
      setTurns((ts) => [...ts, { id: nextId++, role: 'bot', reply: { type: 'error', text: (e as Error).message } }]);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(turn: Extract<Turn, { role: 'bot' }>) {
    updateTurn(turn.id, { status: 'saving', error: undefined });
    try {
      const reply = await api<Reply>('/api/assistant/confirm', { body: { proposal: turn.reply.proposal } });
      updateTurn(turn.id, { status: 'saved' });
      setTurns((ts) => [...ts, { id: nextId++, role: 'bot', reply }]);
    } catch (e) {
      updateTurn(turn.id, { status: 'pending', error: (e as Error).message });
    }
  }

  function cancel(turn: Extract<Turn, { role: 'bot' }>) {
    updateTurn(turn.id, { status: 'cancelled' });
    setTurns((ts) => [...ts, { id: nextId++, role: 'bot', reply: { type: 'answer', text: hi ? 'Theek hai, save nahi kiya.' : 'Okay, nothing was saved.' } }]);
  }

  async function applyEdit(turn: Extract<Turn, { role: 'bot' }>, proposal: any) {
    try {
      const { proposal: p, slip } = await api<{ proposal: any; slip: any }>('/api/assistant/preview', { body: { proposal } });
      updateTurn(turn.id, { reply: { ...turn.reply, proposal: p, slip }, status: 'pending', error: undefined });
    } catch (e) {
      updateTurn(turn.id, { error: (e as Error).message });
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(draft, 'typed');
  }

  const statusText =
    voice.state === 'listening' ? (hi ? 'Sun raha hai… bolna khatam ho to mic dabaiye' : 'Listening… tap the mic when you finish')
      : voice.state === 'processing' ? (hi ? 'Aawaz ko text mein badal rahe hain…' : 'Turning your voice into text…')
        : busy ? (hi ? 'Samajh rahe hain…' : 'Understanding…')
          : context ? (hi ? 'Jawab boliye, type kijiye, ya upar se chuniye' : 'Answer by speaking, typing, or tapping a choice')
            : (hi ? 'Mic dabakar boliye, ya type kijiye' : 'Tap the mic to speak, or type below');
  const orbState = voice.state === 'listening' ? 'listening' : voice.state === 'processing' || busy ? 'processing' : 'idle';

  return (
    <div className="assistant" role="dialog" aria-modal="true" aria-label="SabSet assistant">
      <div className="assistant-head">
        <button className="icon-btn" onClick={close} aria-label="Close assistant"><X size={22} /></button>
        <h2>Assistant</h2>
        <span className={`mode-badge ${config.providers.llm ? 'ai' : ''}`} title={config.providers.llm ? `Understanding by ${config.providers.llm.name} (${config.providers.llm.model})` : 'No AI key is set, so SabSet uses its built-in rules. Add GEMINI_API_KEY to enable AI understanding.'}>
          {config.providers.llm ? 'AI understanding' : 'Demo understanding'}
        </span>
      </div>

      <div className="thread" ref={threadRef} aria-live="polite">
        {turns.length === 0 && (
          <div className="intro">
            <h2>{hi ? 'Boliye, kya note karna hai?' : 'What should I note down?'}</h2>
            <p className="muted">{hi ? 'Order, payment, delivery date, customer ka birthday, ya koi sawaal. Apni bhasha mein boliye.' : 'An order, a payment, a delivery change, a customer’s birthday, or a question. Say it the way you normally would.'}</p>
            <div className="options" style={{ marginTop: 16 }}>
              {config.examples.map((ex) => (
                <button key={ex} className="option" onClick={() => send(ex, 'typed')}>{ex}</button>
              ))}
            </div>
          </div>
        )}

        {turns.map((t) =>
          t.role === 'user' ? (
            <div key={t.id} className="msg-user">
              {t.via === 'voice' && <span className="via">You said</span>}
              {t.text}
            </div>
          ) : (
            <BotTurn key={t.id} turn={t} onSend={send} onConfirm={confirm} onCancel={cancel} onEdit={(p) => applyEdit(t, p)} onStartEdit={() => updateTurn(t.id, { status: 'editing' })} onClose={close} hi={hi} busy={busy} />
          ),
        )}
        {busy && <p className="muted" aria-label="Working">{hi ? 'Samajh rahe hain…' : 'Understanding…'}</p>}
      </div>

      <div className="dock">
        <div className={`dock-status ${voice.state === 'listening' ? 'live' : ''}`} aria-live="polite">
          {voice.interim ? <span className="interim">“{voice.interim}”</span> : voice.error ? <span className="tag tag-error">{voice.error}</span> : statusText}
        </div>
        <div className="dock-row">
          <div className="orb-wrap" data-state={voice.state === 'error' ? 'error' : orbState}>
            <span className="halo" aria-hidden="true" />
            <button
              className="orb"
              onClick={() => (voice.state === 'error' ? (voice.reset(), voice.start()) : voice.toggle())}
              disabled={busy || voice.state === 'processing'}
              aria-label={voice.state === 'listening' ? 'Stop listening' : 'Start speaking'}
              aria-pressed={voice.state === 'listening'}
            >
              {voice.state === 'listening' ? <Square size={22} fill="currentColor" /> : <Mic size={26} />}
            </button>
          </div>
          <form onSubmit={onSubmit}>
            <label className="sr-only" htmlFor="assistant-input">Type a message</label>
            <input id="assistant-input" className="input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={hi ? 'Ya yahan type kijiye…' : 'Or type here…'} autoComplete="off" maxLength={1000} disabled={voice.state === 'listening'} />
            <button className="send" type="submit" disabled={!draft.trim() || busy} aria-label="Send"><ArrowUp size={22} /></button>
          </form>
        </div>
      </div>
    </div>
  );
}

function BotTurn({ turn, onSend, onConfirm, onCancel, onEdit, onStartEdit, onClose, hi, busy }: {
  turn: Extract<Turn, { role: 'bot' }>; onSend: (text: string, via: 'choice', label?: string) => void; onConfirm: (t: any) => void; onCancel: (t: any) => void;
  onEdit: (p: any) => void; onStartEdit: () => void; onClose: () => void; hi: boolean; busy: boolean;
}) {
  const r = turn.reply;
  return (
    <div className="msg-bot">
      {r.notice && <p className="msg-notice"><Info size={16} />{r.notice}</p>}
      {r.type === 'done' ? (
        <p className="msg-done"><CheckCircle2 size={20} /><span>{r.text}</span></p>
      ) : r.type === 'error' ? (
        <p className="msg-error"><CircleAlert size={20} /><span>{r.text}</span></p>
      ) : (
        <p>{r.text}</p>
      )}

      {r.type === 'clarify' && r.options && r.options.length > 0 && (
        <div className="options">
          {r.options.map((o) => (
            <button key={o.value} className="option" disabled={busy} onClick={() => onSend(o.value, 'choice', o.label)}>
              <span>{o.label}</span>
              {o.sub && <span className="sub">{o.sub}</span>}
            </button>
          ))}
        </div>
      )}
      {r.type === 'answer' && r.options && r.options.length > 0 && (
        <div className="options">
          {r.options.map((o) => <button key={o.value} className="option" disabled={busy} onClick={() => onSend(o.value, 'choice')}>{o.label}</button>)}
        </div>
      )}

      {r.type === 'proposal' && r.slip && (
        turn.status === 'editing' ? (
          <EditSlip proposal={r.proposal} onApply={onEdit} onCancel={() => onEdit(r.proposal)} />
        ) : (
          <Slip slip={r.slip} source={r.proposal?.source}
            stamp={turn.status === 'saved' ? <span className="slip-stamp"><CheckCircle2 size={18} />Saved</span> : turn.status === 'cancelled' ? <span className="muted" style={{ fontSize: 15 }}>Not saved</span> : null}>
            {turn.error && <p className="field-error" role="alert"><CircleAlert size={16} />{turn.error}</p>}
            {(turn.status === 'pending' || turn.status === 'saving') && (
              <div className="slip-actions">
                <button className="btn btn-primary btn-block" onClick={() => onConfirm(turn)} disabled={turn.status === 'saving'}>
                  {turn.status === 'saving' && <span className="spinner" />}{r.slip.confirmLabel}
                </button>
                <div className="btn-row" style={{ marginTop: 8 }}>
                  <button className="btn btn-secondary" onClick={onStartEdit} disabled={turn.status === 'saving'}><Pencil size={18} />{hi ? 'Badlein' : 'Edit'}</button>
                  <button className="btn btn-ghost" onClick={() => onCancel(turn)} disabled={turn.status === 'saving'}>{hi ? 'Rehne dein' : 'Cancel'}</button>
                </div>
              </div>
            )}
          </Slip>
        )
      )}

      {r.orders && r.orders.length > 0 && (
        <div className="list">{r.orders.map((o) => <OrderRow key={o.id} o={o} onOpen={onClose} />)}</div>
      )}
      {r.customer && (
        <a className="btn btn-secondary btn-sm" href={`#/customers/${r.customer.id}`} onClick={onClose}>Open {r.customer.name}</a>
      )}
    </div>
  );
}

/** Lets the owner correct what the assistant understood before anything is saved. */
function EditSlip({ proposal, onApply, onCancel }: { proposal: any; onApply: (p: any) => void; onCancel: () => void }) {
  const [p, setP] = useState<any>(() => structuredClone(proposal));
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: any) => setP((x: any) => ({ ...x, [k]: v }));
  const setIn = (k: string, v: any) => setP((x: any) => ({ ...x, set: { ...x.set, [k]: v } }));
  const num = (v: string) => (v.trim() === '' ? null : Number(v));

  function apply() {
    if (p.action === 'create_order' && !String(p.item || '').trim()) return setErr('Item is required.');
    if (p.action === 'record_payment' && !(p.amount > 0 && Number.isInteger(p.amount))) return setErr('Enter the amount in whole rupees.');
    if (p.action === 'create_task' && !String(p.title || '').trim()) return setErr('Describe the task.');
    setErr(null);
    onApply(p);
  }

  return (
    <div className="slip slip-edit">
      <div className="slip-head"><span className="slip-title">Correct the details</span></div>
      {p.action === 'create_order' && (
        <>
          {!p.customer.id && <Field label="Customer name" hint="Leave empty to save without a name"><input className="input" value={p.customer.newName || ''} onChange={(e) => set('customer', { id: null, newName: e.target.value.trim() ? e.target.value : null })} /></Field>}
          <Field label="Item"><input className="input" value={p.item} onChange={(e) => set('item', e.target.value)} /></Field>
          <div className="input-row">
            <Field label="Quantity"><input className="input" inputMode="decimal" value={p.quantity ?? ''} onChange={(e) => set('quantity', num(e.target.value))} /></Field>
            <Field label="Unit"><select className="select" value={p.unit ?? ''} onChange={(e) => set('unit', e.target.value || null)}><option value="">None</option>{UNITS.map((u) => <option key={u}>{u}</option>)}</select></Field>
          </div>
          <Field label="Delivery date"><input className="input" type="date" value={p.dueDate ?? ''} onChange={(e) => set('dueDate', e.target.value || null)} /></Field>
          <Field label="Order amount (₹)" hint="Leave empty if not agreed yet"><input className="input" inputMode="numeric" value={p.totalAmount ?? ''} onChange={(e) => set('totalAmount', num(e.target.value.replace(/\D/g, '')))} /></Field>
          <Field label="Requirements" hint="Separate with commas"><input className="input" value={p.requirements.join(', ')} onChange={(e) => set('requirements', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} /></Field>
        </>
      )}
      {p.action === 'update_order' && (
        <>
          {'due_date' in p.set && <Field label="New delivery date"><input className="input" type="date" value={p.set.due_date ?? ''} onChange={(e) => setIn('due_date', e.target.value || null)} /></Field>}
          {'quantity' in p.set && <Field label="New quantity"><input className="input" inputMode="decimal" value={p.set.quantity ?? ''} onChange={(e) => setIn('quantity', num(e.target.value))} /></Field>}
          {'item' in p.set && <Field label="New item"><input className="input" value={p.set.item} onChange={(e) => setIn('item', e.target.value)} /></Field>}
          {'total_amount' in p.set && <Field label="New amount (₹)"><input className="input" inputMode="numeric" value={p.set.total_amount ?? ''} onChange={(e) => setIn('total_amount', num(e.target.value.replace(/\D/g, '')))} /></Field>}
          {'status' in p.set && <Field label="New status"><select className="select" value={p.set.status} onChange={(e) => setIn('status', e.target.value)}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></Field>}
        </>
      )}
      {p.action === 'record_payment' && (
        <>
          <Field label="Amount (₹)"><input className="input" inputMode="numeric" value={p.amount || ''} onChange={(e) => set('amount', Number(e.target.value.replace(/\D/g, '')))} /></Field>
          <Field label="Type"><select className="select" value={p.kind} onChange={(e) => set('kind', e.target.value)}><option value="advance">Advance</option><option value="payment">Payment</option></select></Field>
          <Field label="Received on"><input className="input" type="date" value={p.receivedOn} max={new Date().toISOString().slice(0, 10)} onChange={(e) => set('receivedOn', e.target.value)} /></Field>
        </>
      )}
      {p.action === 'save_occasion' && (
        <>
          <Field label="Occasion"><select className="select" value={p.type} onChange={(e) => set('type', e.target.value)}><option value="birthday">Birthday</option><option value="anniversary">Anniversary</option><option value="other">Other</option></select></Field>
          <div className="input-row">
            <Field label="Day"><input className="input" inputMode="numeric" value={p.day} onChange={(e) => set('day', Number(e.target.value.replace(/\D/g, '')) || 1)} /></Field>
            <Field label="Month"><select className="select" value={p.month} onChange={(e) => set('month', Number(e.target.value))}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></Field>
          </div>
        </>
      )}
      {p.action === 'create_task' && (
        <>
          <Field label="Task"><input className="input" value={p.title} onChange={(e) => set('title', e.target.value)} /></Field>
          <div className="input-row">
            <Field label="Date"><input className="input" type="date" value={p.dueDate ?? ''} onChange={(e) => set('dueDate', e.target.value || null)} /></Field>
            <Field label="Time"><input className="input" type="time" value={p.dueTime ?? ''} onChange={(e) => set('dueTime', e.target.value || null)} /></Field>
          </div>
        </>
      )}
      {p.action === 'add_preference' && <Field label="Preference"><input className="input" value={p.text} onChange={(e) => set('text', e.target.value)} /></Field>}
      {err && <p className="field-error" role="alert"><CircleAlert size={16} />{err}</p>}
      <div className="btn-row slip-actions">
        <button className="btn btn-secondary" onClick={onCancel}>Back</button>
        <button className="btn btn-primary" onClick={apply}>Update slip</button>
      </div>
    </div>
  );
}

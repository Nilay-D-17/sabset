import { useState, type FormEvent } from 'react';
import { Bell, Briefcase, CheckSquare, Settings as Cog, Wallet } from 'lucide-react';
import { api, rupees, todayLocal, useApi, type Business, type Followup, type Home as HomeT, type Order, type Task } from '../api';
import { ConfirmDialog, Empty, ErrorNote, Field, go, InfoBanner, LinkRow, Loading, OrderRow, TopBar, useApp } from '../ui';
import { FollowupItem, TaskRow } from './Home';
import { ProfileFields, type ProfileValue } from './Onboarding';

export function More() {
  const { data } = useApi<HomeT>('/api/home');
  const { data: tasks } = useApi<Task[]>('/api/tasks');
  const { config } = useApp();
  const openTasks = tasks?.filter((t) => !t.done).length ?? 0;
  return (
    <div className="page">
      <div className="page-title"><h1>More</h1></div>
      <div className="list">
        <LinkRow href="#/more/tasks" icon={<CheckSquare size={20} />} title="Things to do" sub={openTasks ? `${openTasks} open` : 'All done'} />
        <LinkRow href="#/more/payments" icon={<Wallet size={20} />} title="Payments pending" sub={data ? (data.payments.count ? `${rupees(data.payments.total_due)} to collect` : 'Nothing pending') : ' '} />
        <LinkRow href="#/more/followups" icon={<Bell size={20} />} title="Follow-ups" sub={data ? (data.followups.length ? `${data.followups.length} coming up` : 'None coming up') : ' '} />
      </div>
      <div className="list" style={{ marginTop: 16 }}>
        <LinkRow href="#/more/profile" icon={<Briefcase size={20} />} title="Business profile" sub={config.business?.business_name} />
        <LinkRow href="#/more/settings" icon={<Cog size={20} />} title="Settings" sub="Voice, language and data" />
      </div>
      <div className="about">
        <img src="/brand/logo-inline-tulsi.svg" alt="SabSet" />
        <p>From all alone to all set.</p>
        <p>Built by Outliers for the Wispr Scaler Hackathon</p>
      </div>
    </div>
  );
}

export function Tasks() {
  const { data, error, loading, reload } = useApi<Task[]>('/api/tasks');
  const { toast } = useApp();
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [time, setTime] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  async function add(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setErr('Describe what needs to be done.');
    try {
      await api('/api/tasks', { body: { title: title.trim(), due_date: date || null, due_time: time || null } });
      setTitle(''); setTime(''); setErr(null);
      toast('Added to things to do');
    } catch (e2) { setErr((e2 as Error).message); }
  }
  const today = todayLocal();
  const groups = data ? [
    { title: 'Overdue', items: data.filter((t) => !t.done && t.due_date && t.due_date < today) },
    { title: 'Today', items: data.filter((t) => !t.done && t.due_date === today) },
    { title: 'Upcoming', items: data.filter((t) => !t.done && t.due_date && t.due_date > today) },
    { title: 'No date', items: data.filter((t) => !t.done && !t.due_date) },
  ].filter((g) => g.items.length) : [];
  const done = data?.filter((t) => t.done) ?? [];
  return (
    <div className="page">
      <TopBar title="Things to do" back="/more" />
      <form className="card card-pad" onSubmit={add} noValidate>
        <Field label="New task" error={err}><input className="input" value={title} placeholder="e.g. Buy cake boxes" maxLength={120} onChange={(e) => setTitle(e.target.value)} aria-invalid={!!err} /></Field>
        <div className="input-row" style={{ marginTop: 12 }}>
          <Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Time (optional)"><input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
        </div>
        <button className="btn btn-primary btn-block" style={{ marginTop: 16 }}>Add task</button>
      </form>
      {loading && !data ? <div className="section"><Loading /></div> : error && !data ? <ErrorNote message={error} onRetry={reload} /> : (
        <>
          {groups.length === 0 && <div className="section card"><Empty title="Nothing to do right now">Add a task above, or say “Kal subah Sunita ko call karna hai”.</Empty></div>}
          {groups.map((g) => (
            <section className="section" key={g.title}>
              <h2 style={{ marginBottom: 8 }} className={g.title === 'Overdue' ? 'tag-error' : ''}>{g.title}</h2>
              <div className="list">{g.items.map((t) => <TaskRow key={t.id} t={t} />)}</div>
            </section>
          ))}
          {done.length > 0 && (
            <section className="section">
              <button className="btn btn-ghost" onClick={() => setShowDone((s) => !s)} aria-expanded={showDone}>{showDone ? 'Hide' : 'Show'} {done.length} done</button>
              {showDone && <div className="list" style={{ marginTop: 8 }}>{done.map((t) => <TaskRow key={t.id} t={t} />)}</div>}
            </section>
          )}
        </>
      )}
    </div>
  );
}

export function Payments() {
  const { data, error, loading, reload } = useApi<{ due: Order[]; unknown_total: Order[]; total_due: number }>('/api/payments/pending');
  return (
    <div className="page">
      <TopBar title="Payments pending" back="/more" />
      {loading && !data ? <Loading /> : error && !data ? <ErrorNote message={error} onRetry={reload} /> : data && (
        <>
          <div className="card card-pad">
            <div className="muted">To collect</div>
            <div className="num" style={{ fontSize: 32, lineHeight: '40px', fontWeight: 700, color: 'var(--brand-primary)' }}>{rupees(data.total_due)}</div>
            <div className="muted">from {data.due.length} order{data.due.length === 1 ? '' : 's'} with a recorded amount</div>
          </div>
          <section className="section">
            <h2 style={{ marginBottom: 8 }}>Balances</h2>
            {data.due.length ? (
              <div className="list">
                {data.due.map((o) => (
                  <a key={o.id} className="row" href={`#/orders/${o.id}`}>
                    <div className="row-main"><div className="row-title">{o.customer?.name || 'No customer name'}</div><div className="row-sub">{o.title}, {rupees(o.paid)} of {rupees(o.total_amount!)} received</div></div>
                    <span className="num" style={{ fontWeight: 700, color: 'var(--brand-primary)' }}>{rupees(o.balance!)}</span>
                  </a>
                ))}
              </div>
            ) : <div className="card"><Empty title="No balances pending" /></div>}
          </section>
          {data.unknown_total.length > 0 && (
            <section className="section">
              <h2 style={{ marginBottom: 8 }}>Amount not recorded</h2>
              <InfoBanner warning>These orders have no agreed amount yet, so SabSet can’t tell what is due. Add the amount on the order.</InfoBanner>
              <div className="list" style={{ marginTop: 12 }}>{data.unknown_total.map((o) => <OrderRow key={o.id} o={o} />)}</div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

export function Followups() {
  const up = useApi<Followup[]>('/api/followups');
  const all = useApi<Followup[]>('/api/followups?scope=all');
  const past = all.data?.filter((f) => f.status !== 'upcoming') ?? [];
  return (
    <div className="page">
      <TopBar title="Follow-ups" back="/more" />
      <p className="muted" style={{ marginBottom: 16 }}>Customer birthdays and anniversaries in the next 30 days, with what they ordered before. You decide whether to reach out.</p>
      {up.loading && !up.data ? <Loading /> : up.error && !up.data ? <ErrorNote message={up.error} onRetry={up.reload} /> : (
        up.data?.length ? <div className="list">{up.data.map((f) => <FollowupItem key={f.id} f={f} />)}</div>
          : <div className="card"><Empty title="No occasions coming up">Save a birthday by saying “Rahul ka birthday 15 December ko hai”.</Empty></div>
      )}
      {past.length > 0 && (
        <section className="section">
          <h2 style={{ marginBottom: 8 }}>Earlier</h2>
          <div className="list">
            {past.map((f) => (
              <a key={f.id} className="row" href={`#/customers/${f.customer_id}`}>
                <div className="row-main"><div className="row-title">{f.reason}</div><div className="row-sub">{f.date_text}</div></div>
                <span className={`tag ${f.status === 'done' ? 'tag-success' : ''}`}>{f.status === 'done' ? 'Followed up' : 'Dismissed'}</span>
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function Profile() {
  const { config, reloadConfig, toast } = useApp();
  const b = config.business!;
  const [v, setV] = useState<ProfileValue>({ owner_name: b.owner_name, business_name: b.business_name, category: b.category, language: b.language });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!v.owner_name.trim() || !v.business_name.trim()) return setErr('Your name and business name are both needed.');
    setBusy(true);
    try {
      await api('/api/business', { method: 'PUT', body: { ...v, owner_name: v.owner_name.trim(), business_name: v.business_name.trim() } });
      await reloadConfig();
      toast('Profile saved');
      go('/more');
    } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="page">
      <TopBar title="Business profile" back="/more" />
      <form onSubmit={save} noValidate>
        <ProfileFields value={v} onChange={setV} />
        {err && <p className="field-error" role="alert" style={{ marginTop: 12 }}>{err}</p>}
        <button className="btn btn-primary btn-block" style={{ marginTop: 24 }} disabled={busy}>{busy && <span className="spinner" />}Save profile</button>
      </form>
    </div>
  );
}

export function Settings() {
  const { config, reloadConfig, toast } = useApp();
  const b = config.business!;
  const [confirm, setConfirm] = useState<null | 'demo' | 'fresh'>(null);
  async function setSpeak(on: boolean) {
    await api('/api/business/settings', { method: 'PATCH', body: { speak_replies: on } });
    await reloadConfig();
    toast(on ? 'Spoken replies on' : 'Spoken replies off');
  }
  const p = config.providers;
  return (
    <div className="page">
      <TopBar title="Settings" back="/more" />
      <div className="card card-pad">
        <label className="switch">
          <span><strong>Speak replies aloud</strong><br /><span className="muted">When you speak to SabSet, it answers out loud too.</span></span>
          <input type="checkbox" role="switch" checked={b.speak_replies} onChange={(e) => setSpeak(e.target.checked)} />
        </label>
      </div>

      <section className="section">
        <h2 style={{ marginBottom: 8 }}>Voice and understanding</h2>
        <div className="list">
          <div className="row"><div className="row-main"><div className="row-title">Understanding</div><div className="row-sub">{p.llm ? `${p.llm.name}, ${p.llm.model}` : 'Demo mode: built-in rules for common sentences'}</div></div></div>
          <div className="row"><div className="row-main"><div className="row-title">Listening</div><div className="row-sub">{p.stt ? `${p.stt.name}, ${p.stt.model}` : 'Your browser’s speech recognition (works best in Chrome)'}</div></div></div>
          <div className="row"><div className="row-main"><div className="row-title">Speaking</div><div className="row-sub">{p.tts ? `${p.tts.name}, ${p.tts.model}` : 'Your browser’s built-in voice'}</div></div></div>
        </div>
        {(!p.llm || !p.stt) && <div style={{ marginTop: 12 }}><InfoBanner>To switch on AI understanding and Indian-language voice, add GEMINI_API_KEY and SARVAM_API_KEY to the server’s .env file and restart. The README explains how.</InfoBanner></div>}
      </section>

      <section className="section">
        <h2 style={{ marginBottom: 8 }}>Data</h2>
        {b.is_demo && <div style={{ marginBottom: 12 }}><InfoBanner>You are looking at demo data for “{b.business_name}”. Nothing here is a real customer.</InfoBanner></div>}
        <div className="stack">
          <button className="btn btn-secondary btn-block" onClick={() => setConfirm('demo')}>Restore demo data</button>
          <button className="btn btn-danger btn-block" onClick={() => setConfirm('fresh')}>Start fresh with my own business</button>
        </div>
      </section>

      {confirm === 'demo' && <ConfirmDialog title="Restore demo data?" danger confirmLabel="Replace with demo data" body="All customers, orders, payments and reminders will be replaced with the demo bakery. This cannot be undone." onCancel={() => setConfirm(null)} onConfirm={async () => { await api('/api/business/reset', { body: { mode: 'demo' } }); await reloadConfig(); setConfirm(null); toast('Demo data restored'); go('/home'); }} />}
      {confirm === 'fresh' && <ConfirmDialog title="Start fresh?" danger confirmLabel="Continue to setup" body="You’ll set up your own business next. When you finish, all current data (including the demo data) is permanently removed." onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); go('/setup'); }} />}
    </div>
  );
}

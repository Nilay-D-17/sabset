import { useState } from 'react';
import { Check, Mic, Phone, Settings, Wallet } from 'lucide-react';
import { api, dueLine, fmtDate, relDays, rupees, timeAgo, useApi, type Followup, type Home as HomeT, type Task } from '../api';
import { Empty, ErrorNote, LinkRow, Loading, StatusPill, useApp } from '../ui';

export function Home() {
  const { config, openAssistant } = useApp();
  const b = config.business!;
  const hi = ['hindi', 'hinglish'].includes(b.language);
  const { data, error, loading, reload } = useApi<HomeT>('/api/home');

  return (
    <div className="page">
      <div className="home-top">
        <img src="/brand/logo-inline-tulsi.svg" alt="SabSet" />
        <a className="icon-btn" href="#/more/profile" aria-label="Business profile and settings"><Settings size={22} /></a>
      </div>
      <div className="greeting">
        <h1>Namaste, {b.owner_name}</h1>
        <p>{b.business_name}</p>
      </div>

      <section className="voice-panel" aria-label="Talk to SabSet">
        <p className="voice-prompt">{hi ? 'Boliye, aaj kya yaad rakhna hai?' : 'What should I remember today?'}</p>
        <div className="orb-wrap" data-state="idle">
          <span className="halo" aria-hidden="true" />
          <button className="orb" onClick={() => openAssistant({ listen: true })} aria-label="Tap to speak">
            <Mic size={34} />
          </button>
        </div>
        <p className="orb-label">{hi ? 'Bolne ke liye dabaiye' : 'Tap to speak'}</p>
        <div style={{ textAlign: 'center' }}>
          <button className="btn btn-ghost btn-sm" onClick={() => openAssistant()}>{hi ? 'Ya type kijiye' : 'Type instead'}</button>
        </div>
        <div className="examples">
          <p className="examples-label">{hi ? 'Aise boliye' : 'Try saying'}</p>
          <div className="chips">
            {config.examples.slice(0, 5).map((ex) => (
              <button key={ex} className="example" onClick={() => openAssistant({ text: ex })}>{ex}</button>
            ))}
          </div>
        </div>
      </section>

      {loading && !data ? <div className="section"><Loading /></div> : error && !data ? <div className="section"><ErrorNote message={error} onRetry={reload} /></div> : data && (
        <>
          <section className="section" aria-labelledby="today-h">
            <div className="section-head"><h2 id="today-h">Today</h2><span className="muted">{data.today_text}</span></div>
            <TodayList data={data} />
          </section>

          {data.followups.length > 0 && (
            <section className="section" aria-labelledby="fu-h">
              <div className="section-head"><h2 id="fu-h">Reach out</h2><a href="#/more/followups" className="btn btn-ghost btn-sm">See all</a></div>
              <div className="list">{data.followups.map((f) => <FollowupItem key={f.id} f={f} />)}</div>
            </section>
          )}

          <section className="section" aria-labelledby="up-h">
            <div className="section-head"><h2 id="up-h">Coming up</h2><a href="#/orders" className="btn btn-ghost btn-sm">All orders</a></div>
            {data.upcoming.length ? (
              <div className="list">
                {data.upcoming.map((o) => (
                  <a key={o.id} className="row" href={`#/orders/${o.id}`}>
                    <div className="row-main">
                      <div className="row-title">{o.customer?.name || 'No customer name'}</div>
                      <div className="row-sub">{o.title}</div>
                      <div className="row-sub">{dueLine(o)}</div>
                    </div>
                    <StatusPill status={o.status} kind={o.kind} />
                  </a>
                ))}
              </div>
            ) : <div className="list"><Empty title="Nothing due in the next 7 days" /></div>}
          </section>

          {data.activity.length > 0 && (
            <section className="section" aria-labelledby="act-h">
              <div className="section-head"><h2 id="act-h">Recently recorded</h2></div>
              <div>
                {data.activity.map((a) => (
                  <div key={a.id} className="activity-item"><span>{a.text}</span><time dateTime={a.created_at}>{timeAgo(a.created_at)}</time></div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function TodayList({ data }: { data: HomeT }) {
  const nothing = !data.due_today.length && !data.tasks_today.length && !data.payments.count;
  if (nothing) return <div className="list"><Empty title="Nothing needs attention today.">New orders and reminders will show up here.</Empty></div>;
  return (
    <div className="list">
      {data.due_today.map((o) => {
        const late = (o.days_until_due ?? 0) < 0;
        return (
          <a key={`o${o.id}`} className="row" href={`#/orders/${o.id}`}>
            <div className="row-main">
              <div className="row-title">{o.customer?.name || 'No customer name'}</div>
              <div className="row-sub">{o.title}</div>
              <div className={`row-sub ${late ? 'tag-error' : ''}`}>{late ? `Late: was due ${fmtDate(o.due_date)}` : 'Due today'}</div>
            </div>
            <StatusPill status={o.status} kind={o.kind} />
          </a>
        );
      })}
      {data.tasks_today.map((t) => <TaskRow key={`t${t.id}`} t={t} />)}
      {data.payments.count > 0 && (
        <LinkRow href="#/more/payments" icon={<Wallet size={20} />} title="Payments to collect" sub={`${rupees(data.payments.total_due)} across ${data.payments.count} order${data.payments.count > 1 ? 's' : ''}`} />
      )}
    </div>
  );
}

export function TaskRow({ t }: { t: Task }) {
  const { toast } = useApp();
  const [done, setDone] = useState(t.done);
  async function toggle() {
    const next = !done;
    setDone(next);
    try {
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { done: next } });
      if (next) toast('Marked done');
    } catch (e) {
      setDone(!next);
      toast((e as Error).message, 'error');
    }
  }
  return (
    <div className={`row ${done ? 'task-done' : ''}`}>
      <button className="check" role="checkbox" aria-checked={done} onClick={toggle} aria-label={`Mark "${t.title}" ${done ? 'not done' : 'done'}`}>
        {done && <Check size={16} strokeWidth={3} />}
      </button>
      <div className="row-main">
        <div className="row-title">{t.title}</div>
        <div className={`row-sub ${t.overdue && !done ? 'tag-error' : ''}`}>
          {[t.due_date ? (t.overdue ? `Overdue since ${fmtDate(t.due_date)}` : fmtDate(t.due_date)) : 'No date', t.due_time].filter(Boolean).join(', ')}
          {t.customer_name ? `, for ${t.customer_name}` : ''}
        </div>
      </div>
    </div>
  );
}

export function FollowupItem({ f }: { f: Followup }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  async function setStatus(status: 'done' | 'dismissed') {
    setBusy(true);
    try {
      await api(`/api/followups/${f.id}`, { method: 'PATCH', body: { status } });
      toast(status === 'done' ? `Marked as followed up with ${f.customer_name}` : 'Follow-up dismissed');
    } catch (e) {
      toast((e as Error).message, 'error');
      setBusy(false);
    }
  }
  const label = f.occasion?.label || 'Occasion';
  return (
    <div className="followup">
      <a href={`#/customers/${f.customer_id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
        <h3>{f.customer_name}’s {label.toLowerCase()}</h3>
      </a>
      <p className="followup-when">{relDays(f.days_away)}, {f.date_text}</p>
      <div className="followup-context">
        {f.last_order ? (
          <>Last order: <strong>{f.last_order.title}</strong>{f.last_order.requirements.length ? ` (${f.last_order.requirements.map((r) => r.text.toLowerCase()).join(', ')})` : ''}.</>
        ) : 'No earlier orders recorded.'}
        {f.preferences.length > 0 && <> Prefers: {f.preferences.map((p) => p.replace(/^prefers\s+/i, '')).join(', ')}.</>}
        <div className="muted" style={{ marginTop: 4 }}>A good time to wish them and ask if they’d like to order.</div>
      </div>
      <div className="btn-row">
        {f.phone && <a className="btn btn-secondary btn-sm" href={`tel:${f.phone}`}><Phone size={18} />Call</a>}
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => setStatus('done')}>Mark done</button>
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setStatus('dismissed')}>Dismiss</button>
      </div>
    </div>
  );
}

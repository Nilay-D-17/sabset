import { useState, type FormEvent } from 'react';
import { Cake, Heart, Phone, Plus, Search, X } from 'lucide-react';
import { api, ApiError, fmtDate, initials, MONTHS, relDays, rupees, useApi, type CustomerDetail, type CustomerListItem } from '../api';
import { ConfirmDialog, Empty, ErrorNote, Field, go, Loading, OrderRow, Sheet, TopBar, useApp } from '../ui';
import { TaskRow } from './Home';

export function Customers() {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const { data, error, loading, reload } = useApi<CustomerListItem[]>(`/api/customers${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`);
  return (
    <div className="page">
      <div className="page-title">
        <h1>Customers</h1>
        <button className="btn btn-secondary btn-sm" onClick={() => setAdding(true)}><Plus size={18} />Add customer</button>
      </div>
      <div className="search" style={{ marginBottom: 16 }}>
        <Search size={20} aria-hidden="true" />
        <label className="sr-only" htmlFor="cust-search">Search customers</label>
        <input id="cust-search" className="input" type="search" placeholder="Search by name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {loading && !data ? <Loading /> : error && !data ? <ErrorNote message={error} onRetry={reload} /> : data && (
        data.length ? (
          <div className="list">
            {data.map((c) => (
              <a key={c.id} className="row" href={`#/customers/${c.id}`}>
                <span className="avatar" aria-hidden="true">{initials(c.name)}</span>
                <div className="row-main">
                  <div className="row-title">{c.name}</div>
                  <div className="row-sub">{[c.phone, c.order_count ? `${c.order_count} order${c.order_count === 1 ? '' : 's'}` : null, c.enquiry_count ? `${c.enquiry_count} enquir${c.enquiry_count === 1 ? 'y' : 'ies'}` : null, !c.order_count && !c.enquiry_count ? 'No orders yet' : null].filter(Boolean).join(', ')}</div>
                  {c.last_order && <div className="row-sub">Last: {c.last_order.title}</div>}
                </div>
                {c.next_occasion && (
                  <span className="tag tag-warning" title={`${c.next_occasion.label} on ${c.next_occasion.date_text}`}>
                    {c.next_occasion.label === 'Anniversary' ? <Heart size={16} /> : <Cake size={16} />}
                    {relDays(c.next_occasion.days_away)}
                  </span>
                )}
              </a>
            ))}
          </div>
        ) : <div className="card"><Empty title={q ? `No customer matches “${q}”` : 'No customers yet'}>{q ? 'Check the spelling, or add them as a new customer.' : 'Customers are added automatically when you record an order.'}</Empty></div>
      )}
      {adding && <CustomerForm onClose={() => setAdding(false)} />}
    </div>
  );
}

function CustomerForm({ onClose, existing }: { onClose: () => void; existing?: CustomerDetail }) {
  const { toast } = useApp();
  const [name, setName] = useState(existing?.name ?? '');
  const [phone, setPhone] = useState(existing?.phone ?? '');
  const [errors, setErrors] = useState<{ name?: string; phone?: string; form?: string; existingId?: number }>({});
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!name.trim()) next.name = 'Enter the customer’s name.';
    if (phone.trim() && !/^[+\d][\d\s-]{6,15}$/.test(phone.trim())) next.phone = 'Enter a valid phone number, for example 98201 45678.';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      if (existing) {
        await api(`/api/customers/${existing.id}`, { method: 'PATCH', body: { name: name.trim(), phone: phone.trim() || null } });
        toast('Customer updated');
        onClose();
      } else {
        const r = await api<{ id: number }>('/api/customers', { body: { name: name.trim(), phone: phone.trim() || null } });
        toast(`Added ${name.trim()}`);
        onClose();
        go(`/customers/${r.id}`);
      }
    } catch (err) {
      const e2 = err as ApiError;
      setErrors({ form: e2.message, existingId: e2.data?.existing_id });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title={existing ? 'Edit customer' : 'Add customer'} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <Field label="Name" error={errors.name}><input className="input" autoFocus value={name} aria-invalid={!!errors.name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Phone (optional)" error={errors.phone}><input className="input" type="tel" inputMode="tel" value={phone} aria-invalid={!!errors.phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        {errors.form && (
          <p className="field-error" role="alert" style={{ marginTop: 12 }}>
            {errors.form} {errors.existingId && <a href={`#/customers/${errors.existingId}`} onClick={onClose}>Open them</a>}
          </p>
        )}
        <div className="btn-row">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy && <span className="spinner" />}{existing ? 'Save changes' : 'Add customer'}</button>
        </div>
      </form>
    </Sheet>
  );
}

export function CustomerDetailScreen({ id }: { id: number }) {
  const { toast } = useApp();
  const { data: c, error, loading, reload } = useApi<CustomerDetail>(`/api/customers/${id}`);
  const [editing, setEditing] = useState(false);
  const [addOcc, setAddOcc] = useState(false);
  const [pref, setPref] = useState('');
  const [removeOcc, setRemoveOcc] = useState<number | null>(null);

  if (loading && !c) return <div className="page"><TopBar title="Customer" back="/customers" /><Loading /></div>;
  if (error && !c) return <div className="page"><TopBar title="Customer" back="/customers" /><ErrorNote message={error} onRetry={reload} /></div>;
  if (!c) return null;

  const orders = c.orders;
  const totalPaid = c.payments.reduce((s, p) => s + p.amount, 0);

  async function addPref(e: FormEvent) {
    e.preventDefault();
    if (!pref.trim()) return;
    try {
      await api(`/api/customers/${id}/preferences`, { body: { text: pref.trim() } });
      setPref('');
      toast('Preference saved');
    } catch (err) { toast((err as Error).message, 'error'); }
  }

  return (
    <div className="page">
      <TopBar title="" back="/customers" action={<button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Edit</button>} />
      <div className="detail-head" style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
        <span className="avatar" style={{ width: 56, height: 56, fontSize: 20 }} aria-hidden="true">{initials(c.name)}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1>{c.name}</h1>
          <p className="muted">{c.phone || 'No phone number saved'}</p>
        </div>
        {c.phone && <a className="btn btn-secondary btn-sm" href={`tel:${c.phone}`}><Phone size={18} />Call</a>}
      </div>

      <section>
        <div className="section-head"><h2>Occasions</h2><button className="btn btn-ghost btn-sm" onClick={() => setAddOcc(true)}><Plus size={18} />Add</button></div>
        {c.occasions.length ? (
          <div className="list">
            {c.occasions.map((o) => (
              <div key={o.id} className="row">
                <span className="row-icon">{o.type === 'anniversary' ? <Heart size={20} /> : <Cake size={20} />}</span>
                <div className="row-main"><div className="row-title">{o.label}, {o.date_text}</div><div className={`row-sub ${o.days_away <= 30 ? 'tag-warning' : ''}`}>Next: {fmtDate(o.next_date)} ({relDays(o.days_away).toLowerCase()})</div></div>
                <button className="icon-btn" aria-label={`Remove ${o.label}`} onClick={() => setRemoveOcc(o.id)}><X size={20} /></button>
              </div>
            ))}
          </div>
        ) : <p className="muted">No birthdays or anniversaries saved. Add one so SabSet can remind you to reach out.</p>}
      </section>

      <section className="section">
        <h2 style={{ marginBottom: 8 }}>Preferences</h2>
        {c.preferences.length > 0 && (
          <div className="req-list" style={{ marginBottom: 12 }}>
            {c.preferences.map((p) => (
              <span key={p.id} className="req">{p.text}<button aria-label={`Remove ${p.text}`} onClick={async () => { await api(`/api/preferences/${p.id}`, { method: 'DELETE' }); toast('Preference removed'); }}><X size={16} /></button></span>
            ))}
          </div>
        )}
        <form onSubmit={addPref} style={{ display: 'flex', gap: 8 }}>
          <label className="sr-only" htmlFor="pref">Add a preference</label>
          <input id="pref" className="input" placeholder="e.g. Prefers eggless" value={pref} maxLength={120} onChange={(e) => setPref(e.target.value)} />
          <button className="btn btn-secondary" disabled={!pref.trim()}>Save</button>
        </form>
      </section>

      <section className="section">
        <div className="section-head"><h2>Orders</h2><span className="muted">{orders.length} total, {rupees(totalPaid)} paid</span></div>
        {orders.length ? <div className="list">{orders.map((o) => <OrderRow key={o.id} o={o} showCustomer={false} />)}</div> : <p className="muted">No orders recorded yet.</p>}
      </section>

      {c.tasks.length > 0 && (
        <section className="section">
          <h2 style={{ marginBottom: 8 }}>Things to do</h2>
          <div className="list">{c.tasks.map((t) => <TaskRow key={t.id} t={t} />)}</div>
        </section>
      )}

      {c.followups.length > 0 && (
        <section className="section">
          <h2 style={{ marginBottom: 8 }}>Follow-up history</h2>
          <div className="card card-pad">
            {c.followups.map((f) => (
              <div key={f.id} className="history-item">{f.reason}, {fmtDate(f.occasion_date)}: <strong>{f.status === 'done' ? 'Followed up' : f.status === 'dismissed' ? 'Dismissed' : 'Upcoming'}</strong></div>
            ))}
          </div>
        </section>
      )}

      {editing && <CustomerForm existing={c} onClose={() => setEditing(false)} />}
      {addOcc && <OccasionForm customerId={id} onClose={() => setAddOcc(false)} />}
      {removeOcc && <ConfirmDialog title="Remove this occasion?" danger confirmLabel="Remove" body="SabSet will stop reminding you about it." onCancel={() => setRemoveOcc(null)} onConfirm={async () => { await api(`/api/occasions/${removeOcc}`, { method: 'DELETE' }); toast('Occasion removed'); setRemoveOcc(null); }} />}
    </div>
  );
}

function OccasionForm({ customerId, onClose }: { customerId: number; onClose: () => void }) {
  const { toast } = useApp();
  const [type, setType] = useState<'birthday' | 'anniversary' | 'other'>('birthday');
  const [label, setLabel] = useState('');
  const [day, setDay] = useState('');
  const [month, setMonth] = useState(String(new Date().getMonth() + 1));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const d = Number(day);
    if (!Number.isInteger(d) || d < 1 || d > 31) return setErr('Enter a day between 1 and 31.');
    if (type === 'other' && !label.trim()) return setErr('Name the occasion, for example "Daughter’s birthday".');
    setBusy(true);
    try {
      await api(`/api/customers/${customerId}/occasions`, { body: { type, label: label.trim() || null, day: d, month: Number(month) } });
      toast('Occasion saved');
      onClose();
    } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet title="Add occasion" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="chips" role="group" aria-label="Occasion type" style={{ marginBottom: 16 }}>
          {(['birthday', 'anniversary', 'other'] as const).map((t) => <button type="button" key={t} className="chip" aria-pressed={type === t} onClick={() => setType(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
        </div>
        {type === 'other' && <Field label="Occasion name"><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} /></Field>}
        <div className="input-row">
          <Field label="Day"><input className="input" inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value.replace(/\D/g, '').slice(0, 2))} aria-invalid={!!err} /></Field>
          <Field label="Month"><select className="select" value={month} onChange={(e) => setMonth(e.target.value)}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></Field>
        </div>
        {err && <p className="field-error" role="alert" style={{ marginTop: 8 }}>{err}</p>}
        <div className="btn-row">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy && <span className="spinner" />}Save occasion</button>
        </div>
      </form>
    </Sheet>
  );
}

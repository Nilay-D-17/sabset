import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { api, fmtDate, rupees, todayLocal, useApi, type Order, type OrderDetail, type Status } from '../api';
import { ConfirmDialog, Empty, ErrorNote, Field, go, Loading, OrderCard, StatusPill, TopBar, useApp } from '../ui';

const FILTERS = [
  { key: 'active', label: 'Active' },
  { key: 'today', label: 'Due today' },
  { key: 'all', label: 'All' },
  { key: 'completed', label: 'Completed' },
] as const;

export function Orders() {
  const { openAssistant } = useApp();
  const [filter, setFilter] = useState<string>(() => sessionStorage.getItem('orders-filter') || 'active');
  useEffect(() => { try { sessionStorage.setItem('orders-filter', filter); } catch { /* storage unavailable */ } }, [filter]);
  const { data, error, loading, reload } = useApi<Order[]>(`/api/orders?filter=${filter}`);
  const empty: Record<string, string> = { active: 'No active orders', today: 'Nothing due today', all: 'No orders yet', completed: 'No completed orders yet' };
  return (
    <div className="page">
      <div className="page-title">
        <h1>Orders</h1>
        <button className="btn btn-secondary btn-sm" onClick={() => openAssistant({ listen: true })}><Plus size={18} />Add order</button>
      </div>
      <div className="chips" role="group" aria-label="Filter orders" style={{ marginBottom: 16 }}>
        {FILTERS.map((f) => <button key={f.key} className="chip" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>)}
      </div>
      {loading && !data ? <Loading /> : error && !data ? <ErrorNote message={error} onRetry={reload} /> : data && (
        data.length ? <div className="stack">{data.map((o) => <OrderCard key={o.id} o={o} />)}</div>
          : <div className="card"><Empty title={empty[filter]}>Say “Order add karo…” or tap Add order.</Empty></div>
      )}
    </div>
  );
}

const STATUS_FLOW: Status[] = ['New', 'Confirmed', 'In Progress', 'Ready', 'Delivered', 'Cancelled'];

export function OrderDetailScreen({ id }: { id: number }) {
  const { toast, config } = useApp();
  const { data: o, error, loading, reload } = useApi<OrderDetail>(`/api/orders/${id}`);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmStatus, setConfirmStatus] = useState<Status | null>(null);

  if (loading && !o) return <div className="page"><TopBar title="Order" back="/orders" /><Loading /></div>;
  if (error && !o) return <div className="page"><TopBar title="Order" back="/orders" /><ErrorNote message={error} onRetry={reload} /></div>;
  if (!o) return null;

  async function setStatus(s: Status) {
    try {
      await api(`/api/orders/${id}`, { method: 'PATCH', body: { status: s } });
      toast(`Status changed to ${s}`);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
    setConfirmStatus(null);
  }
  const fields = categoryFields(config.business!.category);

  return (
    <div className="page">
      <TopBar title={o.kind === 'enquiry' ? 'Enquiry' : 'Order'} back="/orders" action={!editing && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Edit</button>} />
      <div className="detail-head">
        {o.customer ? <a href={`#/customers/${o.customer.id}`} style={{ fontWeight: 600 }}>{o.customer.name}</a> : <span className="muted">No customer name</span>}
        <h1 style={{ marginTop: 2 }}>{o.title}</h1>
        <div className="meta">
          <StatusPill status={o.status} kind={o.kind} />
          <span className={o.days_until_due != null && o.days_until_due < 0 && !['Delivered', 'Cancelled'].includes(o.status) ? 'tag tag-error' : 'muted'}>
            {o.due_date ? `${o.kind === 'enquiry' ? 'Needed by' : 'Delivery'} ${fmtDate(o.due_date)}` : 'No delivery date yet'}
          </span>
        </div>
      </div>

      {editing ? <EditOrder o={o} fields={fields} onDone={() => setEditing(false)} /> : (
        <>
          <section>
            <h2 style={{ marginBottom: 8 }}>Status</h2>
            <div className="chips" role="group" aria-label="Order status">
              {STATUS_FLOW.map((s) => (
                <button key={s} className="chip" aria-pressed={o.status === s} onClick={() => o.status !== s && (s === 'Cancelled' ? setConfirmStatus(s) : setStatus(s))}>{s}</button>
              ))}
            </div>
            {o.kind === 'enquiry' && o.status === 'New' && (
              <button className="btn btn-secondary btn-block" style={{ marginTop: 12 }} onClick={async () => { await api(`/api/orders/${id}`, { method: 'PATCH', body: { kind: 'order', status: 'Confirmed' } }); toast('Enquiry turned into an order'); }}>Turn into a confirmed order</button>
            )}
          </section>

          <section className="section">
            <h2 style={{ marginBottom: 8 }}>Requirements</h2>
            {o.requirements.length ? <div className="req-list">{o.requirements.map((r) => <span key={r.id} className="req">{r.text}</span>)}</div> : <p className="muted">None recorded.</p>}
            {Object.keys(o.details).length > 0 && (
              <div className="card card-pad" style={{ marginTop: 12 }}>
                {Object.entries(o.details).map(([k, v]) => (
                  <div key={k} className="slip-row"><span className="slip-label">{labelFor(k, fields)}</span><span className="slip-leader" /><span className="slip-value">{v}</span></div>
                ))}
              </div>
            )}
            {o.notes && <p className="muted" style={{ marginTop: 8 }}>{o.notes}</p>}
          </section>

          <section className="section">
            <h2 style={{ marginBottom: 8 }}>Payment</h2>
            <div className="money">
              <div><div className="label">Total</div><div className={`value ${o.total_amount == null ? 'unknown' : ''}`}>{o.total_amount == null ? 'Not recorded' : rupees(o.total_amount)}</div></div>
              <div><div className="label">Received</div><div className="value">{rupees(o.paid)}</div></div>
              <div><div className="label">Balance</div><div className={`value ${o.balance == null ? 'unknown' : ''}`}>{o.balance == null ? 'Unknown' : rupees(o.balance)}</div></div>
            </div>
            {o.payments.length > 0 && (
              <div className="list" style={{ marginTop: 12 }}>
                {o.payments.map((p) => (
                  <div key={p.id} className="row">
                    <div className="row-main"><div className="row-title num">{rupees(p.amount)}</div><div className="row-sub">{p.kind === 'advance' ? 'Advance' : 'Payment'}, {fmtDate(p.received_on)}</div></div>
                    <RemovePayment id={p.id} amount={p.amount} />
                  </div>
                ))}
              </div>
            )}
            <PaymentForm orderId={o.id} balance={o.balance} hasPayments={o.paid > 0} />
          </section>

          {o.changes.length > 0 && (
            <section className="section">
              <h2 style={{ marginBottom: 8 }}>Change history</h2>
              <div className="card card-pad">
                {o.changes.map((c) => (
                  <div key={c.id} className="history-item">
                    <strong>{c.field === 'requirement' ? (c.new_value ? 'Added requirement' : 'Removed requirement') : labelFor(c.field)}</strong>
                    {c.field === 'requirement' ? `: ${c.new_value || c.old_value}` : `: ${c.old_value} → ${c.new_value}`}
                    <div className="muted" style={{ fontSize: 14 }}>{new Date(c.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}{c.source_text ? `, from “${c.source_text}”` : ''}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {o.source_text && (
            <section className="section">
              <h2 style={{ marginBottom: 8 }}>What you said</h2>
              <p className="muted">“{o.source_text}”</p>
            </section>
          )}

          <section className="section">
            <button className="btn btn-danger btn-block" onClick={() => setConfirmDelete(true)}><Trash2 size={18} />Delete {o.kind === 'enquiry' ? 'enquiry' : 'order'}</button>
          </section>
        </>
      )}

      {confirmDelete && (
        <ConfirmDialog title="Delete this order?" danger confirmLabel="Delete order"
          body={`${o.title}${o.customer ? ` for ${o.customer.name}` : ''} and its ${o.payments.length} payment record(s) will be removed permanently. This cannot be undone.`}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={async () => { await api(`/api/orders/${id}`, { method: 'DELETE' }); toast('Order deleted'); go('/orders'); }} />
      )}
      {confirmStatus && (
        <ConfirmDialog title="Cancel this order?" confirmLabel="Mark cancelled" body="The order stays in your records as cancelled. You can change the status back later." onCancel={() => setConfirmStatus(null)} onConfirm={() => setStatus(confirmStatus)} />
      )}
    </div>
  );
}

function RemovePayment({ id, amount }: { id: number; amount: number }) {
  const { toast } = useApp();
  const [ask, setAsk] = useState(false);
  return (
    <>
      <button className="icon-btn" aria-label={`Remove payment of ${rupees(amount)}`} onClick={() => setAsk(true)}><X size={20} /></button>
      {ask && <ConfirmDialog title="Remove this payment?" danger confirmLabel="Remove payment" body={`The ${rupees(amount)} entry will be removed and the balance recalculated.`} onCancel={() => setAsk(false)} onConfirm={async () => { await api(`/api/payments/${id}`, { method: 'DELETE' }); toast('Payment removed'); setAsk(false); }} />}
    </>
  );
}

function PaymentForm({ orderId, balance, hasPayments }: { orderId: number; balance: number | null; hasPayments: boolean }) {
  const { toast } = useApp();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<'advance' | 'payment'>(hasPayments ? 'payment' : 'advance');
  const [date, setDate] = useState(todayLocal());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return <button className="btn btn-secondary btn-block" style={{ marginTop: 12 }} onClick={() => setOpen(true)}><Plus size={18} />Record a payment</button>;
  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = Number(amount);
    if (!Number.isInteger(n) || n <= 0) return setErr('Enter the amount in whole rupees, for example 500.');
    setBusy(true);
    try {
      await api(`/api/orders/${orderId}/payments`, { body: { amount: n, kind, received_on: date } });
      toast(`Saved ${rupees(n)}`);
      setOpen(false); setAmount(''); setErr(null);
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card card-pad" style={{ marginTop: 12 }} onSubmit={submit} noValidate>
      <Field label="Amount received (₹)" error={err} hint={balance != null ? `Balance is ${rupees(balance)}` : 'Order amount not recorded, so the balance is unknown'}>
        <input className="input" inputMode="numeric" autoFocus value={amount} aria-invalid={!!err} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} />
      </Field>
      <div className="input-row" style={{ marginTop: 16 }}>
        <Field label="Type"><select className="select" value={kind} onChange={(e) => setKind(e.target.value as any)}><option value="advance">Advance</option><option value="payment">Payment</option></select></Field>
        <Field label="Date"><input className="input" type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <div className="btn-row" style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-secondary" onClick={() => { setOpen(false); setErr(null); }}>Cancel</button>
        <button className="btn btn-primary" disabled={busy}>{busy && <span className="spinner" />}Save payment</button>
      </div>
    </form>
  );
}

// Category-specific optional fields: one shared order model, adapted per business type.
export function categoryFields(category: string): Array<[string, string]> {
  return ({
    baker: [['flavour', 'Flavour'], ['theme', 'Theme / design'], ['message', 'Message on cake'], ['occasion', 'Occasion']],
    tailor: [['garment', 'Garment'], ['measurements', 'Measurements'], ['fabric', 'Fabric'], ['trial_date', 'Trial date']],
    gifting: [['recipient', 'Recipient'], ['personalisation', 'Personalised text'], ['packaging', 'Packaging'], ['occasion', 'Occasion']],
    tiffin: [['meal_plan', 'Meal plan'], ['schedule', 'Delivery schedule'], ['diet', 'Diet preference'], ['pauses', 'Pauses / changes']],
  } as Record<string, Array<[string, string]>>)[category] || [];
}
const BASE_LABELS: Record<string, string> = { item: 'Item', quantity: 'Quantity', unit: 'Unit', due_date: 'Delivery date', status: 'Status', total_amount: 'Order amount', kind: 'Type', customer_id: 'Customer', notes: 'Notes' };
function labelFor(key: string, fields: Array<[string, string]> = []) {
  return BASE_LABELS[key] || fields.find(([k]) => k === key)?.[1] || key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function EditOrder({ o, fields, onDone }: { o: OrderDetail; fields: Array<[string, string]>; onDone: () => void }) {
  const { toast } = useApp();
  const [f, setF] = useState({ item: o.item, quantity: o.quantity?.toString() ?? '', unit: o.unit ?? '', due_date: o.due_date ?? '', total_amount: o.total_amount?.toString() ?? '', notes: o.notes ?? '' });
  const [details, setDetails] = useState<Record<string, string>>({ ...o.details });
  const [newReq, setNewReq] = useState('');
  const [removeIds, setRemoveIds] = useState<number[]>([]);
  const [addReqs, setAddReqs] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!f.item.trim()) return setErr('Item cannot be empty.');
    const qty = f.quantity.trim() ? Number(f.quantity) : null;
    if (qty != null && !(qty > 0)) return setErr('Quantity must be a number above zero.');
    const total = f.total_amount.trim() ? Number(f.total_amount) : null;
    if (total != null && !(Number.isInteger(total) && total > 0)) return setErr('Order amount must be whole rupees above zero.');
    setBusy(true);
    try {
      const cleanDetails = Object.fromEntries(Object.entries(details).filter(([, v]) => v.trim()));
      await api(`/api/orders/${o.id}`, { method: 'PATCH', body: { item: f.item.trim(), quantity: qty, unit: f.unit || null, due_date: f.due_date || null, total_amount: total, notes: f.notes.trim() || null, details: cleanDetails, add_requirements: addReqs, remove_requirement_ids: removeIds } });
      toast('Order updated');
      onDone();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const reqs = [...o.requirements.filter((r) => !removeIds.includes(r.id)).map((r) => ({ key: `r${r.id}`, text: r.text, remove: () => setRemoveIds((x) => [...x, r.id]) })), ...addReqs.map((t, i) => ({ key: `n${i}`, text: t, remove: () => setAddReqs((x) => x.filter((_, j) => j !== i)) }))];
  return (
    <form className="card card-pad" onSubmit={save} noValidate>
      <Field label="Item"><input className="input" value={f.item} onChange={(e) => set('item', e.target.value)} /></Field>
      <div className="input-row" style={{ marginTop: 16 }}>
        <Field label="Quantity"><input className="input" inputMode="decimal" value={f.quantity} onChange={(e) => set('quantity', e.target.value)} /></Field>
        <Field label="Unit"><select className="select" value={f.unit} onChange={(e) => set('unit', e.target.value)}><option value="">None</option>{['kg', 'g', 'dozen', 'pcs', 'box', 'm'].map((u) => <option key={u}>{u}</option>)}</select></Field>
      </div>
      <Field label="Delivery date"><input className="input" type="date" value={f.due_date} onChange={(e) => set('due_date', e.target.value)} /></Field>
      <Field label="Order amount (₹)" hint="Leave empty if the price is not agreed yet"><input className="input" inputMode="numeric" value={f.total_amount} onChange={(e) => set('total_amount', e.target.value.replace(/\D/g, ''))} /></Field>
      {fields.map(([k, label]) => (
        <Field key={k} label={label}><input className="input" value={details[k] ?? ''} onChange={(e) => setDetails((d) => ({ ...d, [k]: e.target.value }))} /></Field>
      ))}
      <div className="field">
        <span className="field-label">Requirements</span>
        <div className="req-list" style={{ marginBottom: 8 }}>
          {reqs.map((r) => <span key={r.key} className="req">{r.text}<button type="button" onClick={r.remove} aria-label={`Remove ${r.text}`}><X size={16} /></button></span>)}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="input" value={newReq} placeholder="e.g. Eggless" onChange={(e) => setNewReq(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (newReq.trim()) { setAddReqs((x) => [...x, newReq.trim()]); setNewReq(''); } } }} />
          <button type="button" className="btn btn-secondary" onClick={() => { if (newReq.trim()) { setAddReqs((x) => [...x, newReq.trim()]); setNewReq(''); } }}>Add</button>
        </div>
      </div>
      <Field label="Notes"><textarea className="textarea" value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      {err && <p className="field-error" role="alert" style={{ marginTop: 12 }}>{err}</p>}
      <div className="btn-row" style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-secondary" onClick={onDone}>Cancel</button>
        <button className="btn btn-primary" disabled={busy}>{busy && <span className="spinner" />}Save changes</button>
      </div>
    </form>
  );
}

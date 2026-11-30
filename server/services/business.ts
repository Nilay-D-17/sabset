// Deterministic business operations. Every write to the database goes through here,
// whether it comes from a screen or from the voice assistant.
import { all, get, run, tx } from '../db.js';
import { addDays, daysBetween, formatDate, formatDayMonth, nextOccurrence, nowISO, todayISO } from '../dates.js';

export const STATUSES = ['New', 'Confirmed', 'In Progress', 'Ready', 'Delivered', 'Cancelled'] as const;
export type Status = (typeof STATUSES)[number];
export const ACTIVE_STATUSES: Status[] = ['New', 'Confirmed', 'In Progress', 'Ready'];
export const CATEGORIES = ['baker', 'tailor', 'gifting', 'tiffin'] as const;
export const LANGUAGES = ['english', 'hindi', 'hinglish', 'marathi'] as const;
export const FOLLOWUP_WINDOW_DAYS = 30; // occasions show up this many days ahead (assumption, documented)

export class NotFound extends Error {}
export class Invalid extends Error {}

const ACTIVE_SQL = `('New','Confirmed','In Progress','Ready')`;

// ---------- formatting helpers ----------
export function formatQty(quantity: number | null, unit: string | null): string {
  if (quantity == null) return '';
  const q = Number.isInteger(quantity) ? String(quantity) : String(Math.round(quantity * 100) / 100);
  if (!unit || unit === 'pcs') return q;
  return `${q} ${unit}`;
}
export function orderTitle(o: { quantity: number | null; unit: string | null; item: string }): string {
  const q = formatQty(o.quantity, o.unit);
  return q ? `${q} ${o.item}` : o.item;
}
export const rupees = (n: number) => '₹' + n.toLocaleString('en-IN');
const titleCase = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/(^|\s)(\p{Ll})/gu, (_m, sp, c) => sp + c.toUpperCase());

export function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, ' ')
    .replace(/\b(ji|didi|di|aunty|auntie|bhabhi|bhaiya|bhai|madam|mam|sir|mrs|mr|ms)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- business profile ----------
export function getBusiness() {
  const b = get(`SELECT * FROM business WHERE id = 1`);
  if (!b) return null;
  return { ...b, speak_replies: !!b.speak_replies, onboarded: !!b.onboarded, is_demo: !!b.is_demo };
}

export function upsertBusiness(input: { owner_name: string; business_name: string; category: string; language: string; is_demo?: boolean; onboarded?: boolean }) {
  const now = nowISO();
  const existing = get(`SELECT id FROM business WHERE id = 1`);
  if (existing) {
    run(`UPDATE business SET owner_name=?, business_name=?, category=?, language=?, updated_at=? WHERE id=1`, input.owner_name, input.business_name, input.category, input.language, now);
  } else {
    run(
      `INSERT INTO business (id, owner_name, business_name, category, language, onboarded, is_demo, created_at, updated_at) VALUES (1,?,?,?,?,?,?,?,?)`,
      input.owner_name, input.business_name, input.category, input.language, input.onboarded ? 1 : 0, input.is_demo ? 1 : 0, now, now,
    );
  }
  return getBusiness();
}

export function updateBusinessSettings(patch: { language?: string; speak_replies?: boolean; onboarded?: boolean }) {
  const b = getBusiness();
  if (!b) throw new NotFound('Business profile not set up');
  run(
    `UPDATE business SET language=?, speak_replies=?, onboarded=?, updated_at=? WHERE id=1`,
    patch.language ?? b.language, (patch.speak_replies ?? b.speak_replies) ? 1 : 0, (patch.onboarded ?? b.onboarded) ? 1 : 0, nowISO(),
  );
  return getBusiness();
}

// ---------- activity ----------
export function logActivity(kind: string, text: string, refType?: string, refId?: number) {
  run(`INSERT INTO activity (kind, text, ref_type, ref_id, created_at) VALUES (?,?,?,?,?)`, kind, text, refType ?? null, refId ?? null, nowISO());
}
export const recentActivity = (limit = 8) => all(`SELECT * FROM activity ORDER BY id DESC LIMIT ?`, limit);

// ---------- customers ----------
export function findCustomersByName(name: string) {
  const q = normalizeName(name);
  if (!q) return [];
  const customers = all<{ id: number; name: string; phone: string | null }>(`SELECT id, name, phone FROM customers`);
  const exact = customers.filter((c) => normalizeName(c.name) === q);
  if (exact.length) return exact;
  const qFirst = q.split(' ')[0];
  return customers.filter((c) => {
    const n = normalizeName(c.name);
    return n.split(' ')[0] === qFirst || n.startsWith(q);
  });
}

export function createCustomer(input: { name: string; phone?: string | null; notes?: string | null }) {
  const name = titleCase(input.name);
  if (!name) throw new Invalid('Customer name is required');
  const now = nowISO();
  const { id } = run(`INSERT INTO customers (name, phone, notes, created_at, updated_at) VALUES (?,?,?,?,?)`, name, input.phone || null, input.notes || null, now, now);
  logActivity('customer', `Added customer ${name}`, 'customer', id);
  return id;
}

export function updateCustomer(id: number, input: { name?: string; phone?: string | null; notes?: string | null }) {
  const c = get(`SELECT * FROM customers WHERE id=?`, id);
  if (!c) throw new NotFound('Customer not found');
  const name = input.name !== undefined ? titleCase(input.name) : c.name;
  if (!name) throw new Invalid('Customer name is required');
  run(`UPDATE customers SET name=?, phone=?, notes=?, updated_at=? WHERE id=?`, name, input.phone !== undefined ? input.phone || null : c.phone, input.notes !== undefined ? input.notes || null : c.notes, nowISO(), id);
  logActivity('customer', `Updated ${name}'s details`, 'customer', id);
}

export function listCustomers(search?: string) {
  const rows = all(`
    SELECT c.*,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id AND o.kind='order') AS order_count,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id AND o.kind='enquiry') AS enquiry_count,
      (SELECT o.id FROM orders o WHERE o.customer_id = c.id ORDER BY COALESCE(o.due_date, o.created_at) DESC, o.id DESC LIMIT 1) AS last_order_id
    FROM customers c ORDER BY c.name COLLATE NOCASE`);
  const q = search ? normalizeName(search) : '';
  const today = todayISO();
  return rows
    .filter((c) => !q || normalizeName(c.name).includes(q) || (c.phone || '').replace(/\D/g, '').includes(search!.replace(/\D/g, '') || '§'))
    .map((c) => {
      const last = c.last_order_id ? orderSummary(get(`SELECT * FROM orders WHERE id=?`, c.last_order_id)!) : null;
      const occ = upcomingOccasionsFor(c.id, today)[0] || null;
      return { id: c.id, name: c.name, phone: c.phone, order_count: c.order_count, enquiry_count: c.enquiry_count, last_order: last, next_occasion: occ };
    });
}

function upcomingOccasionsFor(customerId: number, today: string) {
  return all(`SELECT * FROM occasions WHERE customer_id=?`, customerId)
    .map((o) => occasionView(o, today))
    .filter((o) => o.days_away <= FOLLOWUP_WINDOW_DAYS)
    .sort((a, b) => a.days_away - b.days_away);
}

export function occasionView(o: any, today = todayISO()) {
  const next = nextOccurrence(o.month, o.day, today);
  return { id: o.id, customer_id: o.customer_id, type: o.type, label: o.label || occasionLabel(o.type), month: o.month, day: o.day, year: o.year, next_date: next, days_away: daysBetween(today, next), date_text: formatDayMonth(o.day, o.month) };
}
export const occasionLabel = (type: string) => ({ birthday: 'Birthday', anniversary: 'Anniversary' } as Record<string, string>)[type] || 'Occasion';

export function getCustomerDetail(id: number) {
  const c = get(`SELECT * FROM customers WHERE id=?`, id);
  if (!c) throw new NotFound('Customer not found');
  const today = todayISO();
  syncFollowups();
  return {
    ...c,
    preferences: all(`SELECT * FROM preferences WHERE customer_id=? ORDER BY id`, id),
    occasions: all(`SELECT * FROM occasions WHERE customer_id=? ORDER BY month, day`, id).map((o) => occasionView(o, today)),
    orders: all(`SELECT * FROM orders WHERE customer_id=? ORDER BY COALESCE(due_date, created_at) DESC, id DESC`, id).map(orderSummary),
    payments: all(`SELECT p.*, o.item, o.quantity, o.unit FROM payments p LEFT JOIN orders o ON o.id=p.order_id WHERE p.customer_id=? ORDER BY p.received_on DESC, p.id DESC`, id).map((p) => ({ ...p, order_title: p.item ? orderTitle(p) : null })),
    followups: all(`SELECT * FROM followups WHERE customer_id=? ORDER BY occasion_date DESC`, id),
    tasks: all(`SELECT * FROM tasks WHERE customer_id=? ORDER BY done, COALESCE(due_date,'9999')`, id),
  };
}

export function addPreference(customerId: number, text: string) {
  const t = text.trim();
  if (!t) throw new Invalid('Preference text is required');
  const c = get(`SELECT name FROM customers WHERE id=?`, customerId);
  if (!c) throw new NotFound('Customer not found');
  const dup = all(`SELECT text FROM preferences WHERE customer_id=?`, customerId).some((p) => p.text.toLowerCase() === t.toLowerCase());
  if (dup) return null;
  const { id } = run(`INSERT INTO preferences (customer_id, text, created_at) VALUES (?,?,?)`, customerId, t, nowISO());
  logActivity('customer', `Saved preference for ${c.name}: ${t}`, 'customer', customerId);
  return id;
}
export function deletePreference(id: number) {
  run(`DELETE FROM preferences WHERE id=?`, id);
}

/** Adds an occasion, or returns the existing one if the same occasion is already saved. */
export function addOccasion(customerId: number, input: { type: string; label?: string | null; month: number; day: number; year?: number | null }) {
  const c = get(`SELECT name FROM customers WHERE id=?`, customerId);
  if (!c) throw new NotFound('Customer not found');
  const existing = get(`SELECT id FROM occasions WHERE customer_id=? AND type=? AND month=? AND day=?`, customerId, input.type, input.month, input.day);
  if (existing) return { id: existing.id as number, created: false };
  const sameType = input.type !== 'other' ? get(`SELECT id, month, day FROM occasions WHERE customer_id=? AND type=?`, customerId, input.type) : undefined;
  if (sameType) {
    // A person has one birthday: treat a new date as a correction.
    run(`UPDATE occasions SET month=?, day=?, year=? WHERE id=?`, input.month, input.day, input.year ?? null, sameType.id);
    run(`DELETE FROM followups WHERE occasion_id=? AND status='upcoming'`, sameType.id);
    logActivity('occasion', `Updated ${c.name}'s ${occasionLabel(input.type).toLowerCase()} to ${formatDayMonth(input.day, input.month)}`, 'customer', customerId);
    syncFollowups();
    return { id: sameType.id as number, created: false, corrected: true };
  }
  const { id } = run(`INSERT INTO occasions (customer_id, type, label, month, day, year, created_at) VALUES (?,?,?,?,?,?,?)`, customerId, input.type, input.label ?? null, input.month, input.day, input.year ?? null, nowISO());
  logActivity('occasion', `Saved ${c.name}'s ${(input.label || occasionLabel(input.type)).toLowerCase()}: ${formatDayMonth(input.day, input.month)}`, 'customer', customerId);
  syncFollowups();
  return { id, created: true };
}
export function deleteOccasion(id: number) {
  run(`DELETE FROM occasions WHERE id=?`, id);
}

// ---------- orders ----------
export function paymentTotals(orderId: number) {
  const r = get<{ paid: number }>(`SELECT COALESCE(SUM(amount),0) AS paid FROM payments WHERE order_id=?`, orderId)!;
  return r.paid;
}

export function orderSummary(o: any) {
  const customer = o.customer_id ? get(`SELECT id, name, phone FROM customers WHERE id=?`, o.customer_id) : null;
  const paid = paymentTotals(o.id);
  const total: number | null = o.total_amount;
  const today = todayISO();
  return {
    id: o.id,
    kind: o.kind,
    item: o.item,
    quantity: o.quantity,
    unit: o.unit,
    title: orderTitle(o),
    due_date: o.due_date,
    due_text: o.due_date ? formatDate(o.due_date) : null,
    days_until_due: o.due_date ? daysBetween(today, o.due_date) : null,
    status: o.status,
    total_amount: total,
    paid,
    balance: total == null ? null : Math.max(total - paid, 0),
    details: JSON.parse(o.details || '{}'),
    notes: o.notes,
    requirements: all<{ id: number; text: string }>(`SELECT id, text FROM requirements WHERE order_id=? ORDER BY id`, o.id),
    customer,
    created_at: o.created_at,
    updated_at: o.updated_at,
  };
}
export type OrderSummary = ReturnType<typeof orderSummary>;

export function listOrders(filter: string = 'all') {
  const today = todayISO();
  let where = '1=1';
  if (filter === 'active') where = `status IN ${ACTIVE_SQL}`;
  else if (filter === 'today') where = `status IN ${ACTIVE_SQL} AND due_date IS NOT NULL AND due_date <= '${today}'`;
  else if (filter === 'completed') where = `status IN ('Delivered','Cancelled')`;
  const order = filter === 'completed' ? 'updated_at DESC' : `CASE WHEN status IN ${ACTIVE_SQL} THEN 0 ELSE 1 END, COALESCE(due_date,'9999-12-31'), id`;
  return all(`SELECT * FROM orders WHERE ${where} ORDER BY ${order}`).map(orderSummary);
}

export function getOrderDetail(id: number) {
  const o = get(`SELECT * FROM orders WHERE id=?`, id);
  if (!o) throw new NotFound('Order not found');
  return {
    ...orderSummary(o),
    source_text: o.source_text,
    payments: all(`SELECT * FROM payments WHERE order_id=? ORDER BY received_on, id`, id),
    changes: all(`SELECT * FROM order_changes WHERE order_id=? ORDER BY id DESC`, id),
    tasks: all(`SELECT * FROM tasks WHERE order_id=? ORDER BY done, due_date`, id),
  };
}

export function activeOrdersFor(customerId: number) {
  return all(`SELECT * FROM orders WHERE customer_id=? AND status IN ${ACTIVE_SQL} ORDER BY COALESCE(due_date,'9999'), id`, customerId).map(orderSummary);
}
/** Orders a payment could belong to: active ones, plus delivered ones that still have a balance. */
export function payableOrdersFor(customerId: number) {
  return all(`SELECT * FROM orders WHERE customer_id=? AND status != 'Cancelled' ORDER BY COALESCE(due_date,'9999'), id`, customerId)
    .map(orderSummary)
    .filter((o) => ACTIVE_STATUSES.includes(o.status) || (o.balance != null && o.balance > 0));
}

export interface NewOrder {
  customer_id: number | null;
  kind: 'order' | 'enquiry';
  item: string;
  quantity: number | null;
  unit: string | null;
  due_date: string | null;
  status?: Status;
  total_amount: number | null;
  requirements: string[];
  details?: Record<string, string>;
  notes?: string | null;
  source_text?: string | null;
}

export function createOrder(input: NewOrder): number {
  const item = input.item.trim();
  if (!item) throw new Invalid('What is being ordered is required');
  const now = nowISO();
  const status: Status = input.status ?? (input.kind === 'enquiry' ? 'New' : 'Confirmed');
  const { id } = run(
    `INSERT INTO orders (customer_id, kind, item, quantity, unit, due_date, status, total_amount, details, notes, source_text, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    input.customer_id, input.kind, item, input.quantity, input.unit, input.due_date, status, input.total_amount, JSON.stringify(input.details || {}), input.notes ?? null, input.source_text ?? null, now, now,
  );
  for (const r of uniq(input.requirements)) run(`INSERT INTO requirements (order_id, text, created_at) VALUES (?,?,?)`, id, r, now);
  const who = input.customer_id ? get(`SELECT name FROM customers WHERE id=?`, input.customer_id)?.name : null;
  logActivity('order', `${input.kind === 'enquiry' ? 'New enquiry' : 'New order'}: ${orderTitle({ ...input, item })}${who ? ` for ${who}` : ''}`, 'order', id);
  return id;
}
const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];

export interface OrderPatch {
  item?: string;
  quantity?: number | null;
  unit?: string | null;
  due_date?: string | null;
  status?: Status;
  total_amount?: number | null;
  kind?: 'order' | 'enquiry';
  customer_id?: number | null;
  notes?: string | null;
  details?: Record<string, string>;
  add_requirements?: string[];
  remove_requirement_ids?: number[];
}

const FIELD_LABELS: Record<string, string> = { item: 'Item', quantity: 'Quantity', unit: 'Unit', due_date: 'Delivery date', status: 'Status', total_amount: 'Order amount', kind: 'Type', customer_id: 'Customer', notes: 'Notes' };
const show = (field: string, v: any) => (v == null || v === '' ? '—' : field === 'due_date' ? formatDate(v) : field === 'total_amount' ? rupees(Number(v)) : String(v));

/** Updates an order and records what changed (old and new values) in its history. */
export function updateOrder(id: number, patch: OrderPatch, sourceText?: string | null) {
  const o = get(`SELECT * FROM orders WHERE id=?`, id);
  if (!o) throw new NotFound('Order not found');
  const now = nowISO();
  return tx(() => {
    const changes: string[] = [];
    for (const field of ['item', 'quantity', 'unit', 'due_date', 'status', 'total_amount', 'kind', 'customer_id', 'notes'] as const) {
      if (patch[field] === undefined) continue;
      const next = patch[field];
      if (field === 'item' && !String(next ?? '').trim()) throw new Invalid('Item cannot be empty');
      if (field === 'status' && !STATUSES.includes(next as Status)) throw new Invalid('Unknown status');
      if ((o as any)[field] === next) continue;
      run(`UPDATE orders SET ${field}=?, updated_at=? WHERE id=?`, next as any, now, id);
      run(`INSERT INTO order_changes (order_id, field, old_value, new_value, source_text, created_at) VALUES (?,?,?,?,?,?)`, id, field, show(field, (o as any)[field]), show(field, next), sourceText ?? null, now);
      changes.push(`${FIELD_LABELS[field].toLowerCase()} ${show(field, (o as any)[field])} → ${show(field, next)}`);
    }
    if (patch.details) {
      run(`UPDATE orders SET details=?, updated_at=? WHERE id=?`, JSON.stringify(patch.details), now, id);
    }
    for (const r of uniq(patch.add_requirements || [])) {
      run(`INSERT INTO requirements (order_id, text, created_at) VALUES (?,?,?)`, id, r, now);
      run(`INSERT INTO order_changes (order_id, field, old_value, new_value, source_text, created_at) VALUES (?,?,?,?,?,?)`, id, 'requirement', null, r, sourceText ?? null, now);
      changes.push(`added "${r}"`);
    }
    for (const rid of patch.remove_requirement_ids || []) {
      const r = get(`SELECT text FROM requirements WHERE id=? AND order_id=?`, rid, id);
      if (!r) continue;
      run(`DELETE FROM requirements WHERE id=?`, rid);
      run(`INSERT INTO order_changes (order_id, field, old_value, new_value, source_text, created_at) VALUES (?,?,?,?,?,?)`, id, 'requirement', r.text, null, sourceText ?? null, now);
      changes.push(`removed "${r.text}"`);
    }
    if (changes.length) logActivity('order', `Updated ${orderTitle(o)}: ${changes.join(', ')}`, 'order', id);
    return changes;
  });
}

export function deleteOrder(id: number) {
  const o = get(`SELECT * FROM orders WHERE id=?`, id);
  if (!o) throw new NotFound('Order not found');
  run(`DELETE FROM orders WHERE id=?`, id);
  logActivity('order', `Deleted order: ${orderTitle(o)}`);
}

// ---------- payments ----------
export function recordPayment(input: { order_id: number | null; customer_id: number | null; amount: number; kind: 'advance' | 'payment'; received_on?: string; note?: string | null }) {
  if (!Number.isFinite(input.amount) || input.amount <= 0 || !Number.isInteger(input.amount)) throw new Invalid('Amount must be a whole number of rupees above zero');
  let customerId = input.customer_id;
  if (input.order_id) {
    const o = get(`SELECT * FROM orders WHERE id=?`, input.order_id);
    if (!o) throw new NotFound('Order not found');
    customerId = o.customer_id;
  }
  const { id } = run(
    `INSERT INTO payments (order_id, customer_id, amount, kind, received_on, note, created_at) VALUES (?,?,?,?,?,?,?)`,
    input.order_id, customerId, input.amount, input.kind, input.received_on || todayISO(), input.note ?? null, nowISO(),
  );
  const who = customerId ? get(`SELECT name FROM customers WHERE id=?`, customerId)?.name : 'a customer';
  logActivity('payment', `${input.kind === 'advance' ? 'Advance' : 'Payment'} of ${rupees(input.amount)} from ${who}`, input.order_id ? 'order' : 'customer', input.order_id ?? customerId ?? undefined);
  return id;
}

export function deletePayment(id: number) {
  const p = get(`SELECT * FROM payments WHERE id=?`, id);
  if (!p) throw new NotFound('Payment not found');
  run(`DELETE FROM payments WHERE id=?`, id);
  logActivity('payment', `Removed a payment of ${rupees(p.amount)}`, p.order_id ? 'order' : undefined, p.order_id ?? undefined);
}

/** A matching payment recorded in the last 15 minutes, used to catch accidental repeats. */
export function recentDuplicatePayment(orderId: number | null, customerId: number | null, amount: number) {
  const since = new Date(Date.now() - 15 * 60000).toISOString();
  return get(`SELECT * FROM payments WHERE amount=? AND created_at>=? AND (order_id IS ? ) AND (customer_id IS ?)`, amount, since, orderId, customerId);
}

export function pendingPayments() {
  const orders = all(`SELECT * FROM orders WHERE status != 'Cancelled' AND kind='order'`).map(orderSummary);
  const due = orders.filter((o) => o.balance != null && o.balance > 0).sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));
  const unknown = orders.filter((o) => o.total_amount == null && ACTIVE_STATUSES.includes(o.status));
  return { due, unknown_total: unknown, total_due: due.reduce((s, o) => s + (o.balance || 0), 0) };
}

// ---------- tasks ----------
export function createTask(input: { title: string; due_date?: string | null; due_time?: string | null; customer_id?: number | null; order_id?: number | null }) {
  const title = input.title.trim();
  if (!title) throw new Invalid('Describe what needs to be done');
  const { id } = run(`INSERT INTO tasks (title, due_date, due_time, customer_id, order_id, created_at) VALUES (?,?,?,?,?,?)`, title, input.due_date ?? null, input.due_time ?? null, input.customer_id ?? null, input.order_id ?? null, nowISO());
  logActivity('task', `Added to do: ${title}${input.due_date ? ` (${formatDate(input.due_date)})` : ''}`, 'task', id);
  return id;
}
export function setTaskDone(id: number, done: boolean) {
  const t = get(`SELECT * FROM tasks WHERE id=?`, id);
  if (!t) throw new NotFound('Task not found');
  run(`UPDATE tasks SET done=?, done_at=? WHERE id=?`, done ? 1 : 0, done ? nowISO() : null, id);
  if (done) logActivity('task', `Done: ${t.title}`, 'task', id);
}
export function deleteTask(id: number) {
  run(`DELETE FROM tasks WHERE id=?`, id);
}
export function listTasks() {
  const rows = all(`SELECT t.*, c.name AS customer_name FROM tasks t LEFT JOIN customers c ON c.id=t.customer_id ORDER BY t.done, COALESCE(t.due_date,'9999'), COALESCE(t.due_time,'99'), t.id`);
  const today = todayISO();
  return rows.map((t) => ({ ...t, done: !!t.done, due_text: t.due_date ? formatDate(t.due_date) : null, overdue: !t.done && t.due_date != null && t.due_date < today }));
}

// ---------- follow-ups ----------
/** Creates a follow-up for every occasion falling within the window. Safe to call repeatedly. */
export function syncFollowups() {
  const today = todayISO();
  for (const o of all(`SELECT oc.*, c.name FROM occasions oc JOIN customers c ON c.id=oc.customer_id`)) {
    const next = nextOccurrence(o.month, o.day, today);
    if (daysBetween(today, next) > FOLLOWUP_WINDOW_DAYS) continue;
    run(
      `INSERT OR IGNORE INTO followups (customer_id, occasion_id, occasion_date, reason, status, created_at) VALUES (?,?,?,?, 'upcoming', ?)`,
      o.customer_id, o.id, next, `${o.name}'s ${(o.label || occasionLabel(o.type)).toLowerCase()}`, nowISO(),
    );
  }
}

export function lastOrderContext(customerId: number) {
  const o = get(`SELECT * FROM orders WHERE customer_id=? AND kind='order' AND status != 'Cancelled' ORDER BY COALESCE(due_date, created_at) DESC, id DESC LIMIT 1`, customerId);
  return o ? orderSummary(o) : null;
}

export function listFollowups(scope: 'upcoming' | 'all' = 'upcoming') {
  syncFollowups();
  const today = todayISO();
  const rows = scope === 'upcoming'
    ? all(`SELECT f.*, c.name AS customer_name, c.phone FROM followups f JOIN customers c ON c.id=f.customer_id WHERE f.status='upcoming' AND f.occasion_date >= ? ORDER BY f.occasion_date`, today)
    : all(`SELECT f.*, c.name AS customer_name, c.phone FROM followups f JOIN customers c ON c.id=f.customer_id ORDER BY f.occasion_date DESC`);
  return rows.map((f) => {
    const occ = f.occasion_id ? get(`SELECT * FROM occasions WHERE id=?`, f.occasion_id) : null;
    return {
      ...f,
      occasion: occ ? occasionView(occ, today) : null,
      days_away: daysBetween(today, f.occasion_date),
      date_text: formatDate(f.occasion_date),
      last_order: lastOrderContext(f.customer_id),
      preferences: all(`SELECT text FROM preferences WHERE customer_id=?`, f.customer_id).map((p) => p.text),
    };
  });
}

export function setFollowupStatus(id: number, status: 'done' | 'dismissed' | 'upcoming') {
  const f = get(`SELECT f.*, c.name FROM followups f JOIN customers c ON c.id=f.customer_id WHERE f.id=?`, id);
  if (!f) throw new NotFound('Follow-up not found');
  run(`UPDATE followups SET status=?, resolved_at=? WHERE id=?`, status, status === 'upcoming' ? null : nowISO(), id);
  if (status !== 'upcoming') logActivity('followup', `${status === 'done' ? 'Followed up with' : 'Dismissed follow-up for'} ${f.name} (${f.reason})`, 'customer', f.customer_id);
}

// ---------- home ----------
export function homeSummary() {
  const today = todayISO();
  const active = all(`SELECT * FROM orders WHERE status IN ${ACTIVE_SQL} ORDER BY COALESCE(due_date,'9999'), id`).map(orderSummary);
  const tasks = listTasks().filter((t) => !t.done);
  const payments = pendingPayments();
  return {
    today,
    today_text: formatDate(today),
    due_today: active.filter((o) => o.due_date != null && o.due_date <= today),
    upcoming: active.filter((o) => o.due_date != null && o.due_date > today && o.due_date <= addDays(today, 7)),
    enquiries: active.filter((o) => o.kind === 'enquiry'),
    tasks_today: tasks.filter((t) => t.due_date != null && t.due_date <= today),
    tasks_upcoming: tasks.filter((t) => t.due_date == null || t.due_date > today).slice(0, 3),
    payments: { total_due: payments.total_due, count: payments.due.length, top: payments.due.slice(0, 3) },
    followups: listFollowups('upcoming').slice(0, 3),
    activity: recentActivity(4),
  };
}

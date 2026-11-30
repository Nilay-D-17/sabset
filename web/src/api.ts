import { useCallback, useEffect, useState } from 'react';

export type Status = 'New' | 'Confirmed' | 'In Progress' | 'Ready' | 'Delivered' | 'Cancelled';
export interface Business { owner_name: string; business_name: string; category: 'baker' | 'tailor' | 'gifting' | 'tiffin'; language: 'english' | 'hindi' | 'hinglish' | 'marathi'; speak_replies: boolean; onboarded: boolean; is_demo: boolean }
export interface Provider { name: string; model: string }
export interface Config { business: Business | null; providers: { llm: Provider | null; stt: Provider | null; tts: Provider | null }; examples: string[]; statuses: Status[] }
export interface CustomerRef { id: number; name: string; phone: string | null }
export interface Order {
  id: number; kind: 'order' | 'enquiry'; item: string; quantity: number | null; unit: string | null; title: string;
  due_date: string | null; due_text: string | null; days_until_due: number | null; status: Status;
  total_amount: number | null; paid: number; balance: number | null; details: Record<string, string>; notes: string | null;
  requirements: { id: number; text: string }[]; customer: CustomerRef | null; created_at: string; updated_at: string;
}
export interface Payment { id: number; order_id: number | null; amount: number; kind: 'advance' | 'payment'; received_on: string; order_title?: string | null }
export interface OrderDetail extends Order { source_text: string | null; payments: Payment[]; changes: { id: number; field: string; old_value: string | null; new_value: string | null; source_text: string | null; created_at: string }[]; tasks: Task[] }
export interface Task { id: number; title: string; due_date: string | null; due_time: string | null; due_text: string | null; done: boolean; overdue: boolean; customer_id: number | null; customer_name?: string | null }
export interface Occasion { id: number; type: string; label: string; day: number; month: number; next_date: string; days_away: number; date_text: string }
export interface Followup {
  id: number; customer_id: number; customer_name: string; phone: string | null; reason: string; status: 'upcoming' | 'done' | 'dismissed';
  occasion_date: string; date_text: string; days_away: number; occasion: Occasion | null; last_order: Order | null; preferences: string[];
}
export interface CustomerListItem { id: number; name: string; phone: string | null; order_count: number; enquiry_count: number; last_order: Order | null; next_occasion: Occasion | null }
export interface CustomerDetail extends CustomerRef {
  notes: string | null; preferences: { id: number; text: string }[]; occasions: Occasion[]; orders: Order[]; payments: Payment[];
  followups: { id: number; reason: string; status: string; occasion_date: string }[]; tasks: Task[];
}
export interface Activity { id: number; kind: string; text: string; ref_type: string | null; ref_id: number | null; created_at: string }
export interface Home {
  today: string; today_text: string; due_today: Order[]; upcoming: Order[]; enquiries: Order[]; tasks_today: Task[]; tasks_upcoming: Task[];
  payments: { total_due: number; count: number; top: Order[] }; followups: Followup[]; activity: Activity[];
}
export interface SlipRow { label: string; value: string | null; from?: string | null; note?: string }
export interface Slip { title: string; rows: SlipRow[]; warning?: string | null; confirmLabel: string }
export interface Reply {
  type: 'answer' | 'clarify' | 'proposal' | 'done' | 'error'; text: string; understoodBy?: 'ai' | 'rules'; notice?: string;
  options?: { label: string; sub?: string; value: string }[]; freeText?: { placeholder: string } | null; context?: unknown;
  proposal?: any; slip?: Slip; orders?: Order[]; customer?: CustomerRef | null; ref?: { type: 'order' | 'customer' | 'task'; id: number } | null;
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public data?: any) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
      headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError('Could not reach SabSet. Check your internet connection and try again.', 0);
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  if (opts.method && opts.method !== 'GET') notifyChanged();
  else if (opts.body !== undefined && !path.startsWith('/api/assistant/message') && !path.startsWith('/api/assistant/preview')) notifyChanged();
  return data as T;
}

export const notifyChanged = () => window.dispatchEvent(new Event('sabset:changed'));

/** Loads data and reloads it whenever anything in the app changes. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api<T>(path);
      setData(d);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    setLoading(true);
    load();
    const on = () => load();
    window.addEventListener('sabset:changed', on);
    return () => window.removeEventListener('sabset:changed', on);
  }, [load]);
  return { data, error, loading, reload: load };
}

// ---------- formatting ----------
export const rupees = (n: number) => '₹' + n.toLocaleString('en-IN');
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function fmtDate(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00Z');
  const y = d.getUTCFullYear();
  return `${WD[d.getUTCDay()]}, ${d.getUTCDate()} ${MN[d.getUTCMonth()]}${String(y) !== todayLocal().slice(0, 4) ? ` ${y}` : ''}`;
}
export function relDays(n: number | null | undefined) {
  if (n == null) return '';
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return n > 0 ? `In ${n} days` : `${-n} days late`;
}
export function dueLine(o: Pick<Order, 'due_date' | 'days_until_due' | 'status'>) {
  if (!o.due_date) return 'No date yet';
  const active = !['Delivered', 'Cancelled'].includes(o.status);
  if (!active) return fmtDate(o.due_date);
  if (o.days_until_due != null && Math.abs(o.days_until_due) <= 1) return `${relDays(o.days_until_due)}, ${fmtDate(o.due_date)}`;
  if (o.days_until_due != null && o.days_until_due < 0) return `Overdue since ${fmtDate(o.due_date)}`;
  return fmtDate(o.due_date);
}
export function paymentLine(o: Pick<Order, 'total_amount' | 'paid' | 'balance'>) {
  if (o.total_amount == null) return o.paid ? `${rupees(o.paid)} received, amount not recorded` : 'Amount not recorded';
  if (o.balance === 0) return 'Paid in full';
  if (o.paid > 0) return `${rupees(o.balance!)} due of ${rupees(o.total_amount)}`;
  return `${rupees(o.total_amount)} due`;
}
export function timeAgo(iso: string) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
export const todayLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

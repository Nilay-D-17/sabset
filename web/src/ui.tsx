import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, Check, ChevronRight, CircleAlert, Info, X } from 'lucide-react';
import { dueLine, paymentLine, type Config, type Order, type Slip as SlipT, type Status } from './api';

// ---------- app context ----------
export interface AppCtx {
  config: Config;
  reloadConfig: () => Promise<void>;
  openAssistant: (opts?: { text?: string; listen?: boolean }) => void;
  toast: (message: string, kind?: 'ok' | 'error') => void;
}
export const AppContext = createContext<AppCtx>(null!);
export const useApp = () => useContext(AppContext);

// ---------- routing (hash based, so it works from any static host) ----------
export function useRoute() {
  const [hash, setHash] = useState(() => location.hash.slice(1) || '/home');
  useEffect(() => {
    const on = () => { setHash(location.hash.slice(1) || '/home'); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash.split('?')[0].split('/').filter(Boolean);
}
export const go = (path: string) => { location.hash = path; };

// ---------- small components ----------
const STATUS_CLASS: Record<Status, string> = { New: 'pill-new', Confirmed: 'pill-confirmed', 'In Progress': 'pill-progress', Ready: 'pill-ready', Delivered: 'pill-delivered', Cancelled: 'pill-cancelled' };
export function StatusPill({ status, kind }: { status: Status; kind?: 'order' | 'enquiry' }) {
  if (kind === 'enquiry' && status === 'New') return <span className="pill pill-enquiry">Enquiry</span>;
  return <span className={`pill ${STATUS_CLASS[status]}`}>{status}</span>;
}

export function TopBar({ title, back, action }: { title: string; back?: string; action?: ReactNode }) {
  return (
    <div className="topbar">
      {back && (
        <button className="icon-btn" onClick={() => (history.length > 1 ? history.back() : go(back))} aria-label="Back">
          <ArrowLeft size={22} />
        </button>
      )}
      <h1 style={{ flex: 1 }}>{title}</h1>
      {action}
    </div>
  );
}

export function OrderRow({ o, showCustomer = true, onOpen }: { o: Order; showCustomer?: boolean; onOpen?: () => void }) {
  const overdue = o.days_until_due != null && o.days_until_due < 0 && !['Delivered', 'Cancelled'].includes(o.status);
  return (
    <a className="row" href={`#/orders/${o.id}`} onClick={onOpen}>
      <div className="row-main">
        <div className="row-title">{showCustomer ? o.customer?.name || 'No customer name' : o.title}</div>
        <div className="row-sub">{showCustomer ? o.title : dueLine(o)}</div>
        {showCustomer && <div className={`row-sub ${overdue ? 'tag-error' : ''}`}>{dueLine(o)}</div>}
      </div>
      <div className="row-trail"><StatusPill status={o.status} kind={o.kind} /></div>
    </a>
  );
}

export function OrderCard({ o }: { o: Order }) {
  const overdue = o.days_until_due != null && o.days_until_due < 0 && !['Delivered', 'Cancelled'].includes(o.status);
  const pay = paymentLine(o);
  return (
    <a className="card card-pad" href={`#/orders/${o.id}`} style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0 }}>
          <h3>{o.customer?.name || 'No customer name'}</h3>
          <div style={{ fontWeight: 500 }}>{o.title}</div>
        </div>
        <StatusPill status={o.status} kind={o.kind} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 10, fontSize: 15 }}>
        <span className={overdue ? 'tag tag-error' : 'muted'}>{dueLine(o)}</span>
        <span className={o.total_amount == null ? 'tag tag-warning' : o.balance === 0 ? 'tag tag-success' : 'muted'}>{pay}</span>
      </div>
    </a>
  );
}

export function LinkRow({ href, icon, title, sub, trail }: { href: string; icon?: ReactNode; title: string; sub?: string; trail?: ReactNode }) {
  return (
    <a className="row" href={href}>
      {icon && <span className="row-icon">{icon}</span>}
      <div className="row-main">
        <div className="row-title">{title}</div>
        {sub && <div className="row-sub">{sub}</div>}
      </div>
      <div className="row-trail">{trail}<ChevronRight size={20} /></div>
    </a>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children}</div>;
}

export function Loading() {
  return <div className="stack" aria-busy="true" aria-label="Loading"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>;
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="banner warning" role="alert">
      <CircleAlert size={20} />
      <div style={{ flex: 1 }}>{message}{onRetry && <> <button className="btn btn-ghost btn-sm" onClick={onRetry}>Try again</button></>}</div>
    </div>
  );
}

// ---------- order slip ----------
export function Slip({ slip, source, stamp, children }: { slip: SlipT; source?: string; stamp?: ReactNode; children?: ReactNode }) {
  return (
    <div className="slip">
      <div className="slip-head">
        <span className="slip-title">{slip.title}</span>
        {stamp}
      </div>
      {source && <p className="slip-source">You said: “{source}”</p>}
      {slip.rows.map((r, i) => (
        <div className="slip-row" key={i}>
          <span className="slip-label">{r.label}</span>
          <span className="slip-leader" aria-hidden="true" />
          <span className="slip-value">
            {r.from != null && <span className="from"><span className="sr-only">was </span>{r.from}</span>}
            {r.value ?? <span className="slip-missing"><AlertTriangle size={14} aria-hidden="true" />Not told yet</span>}
            {r.note && <span className="slip-note">{r.note}</span>}
          </span>
        </div>
      ))}
      {slip.warning && <div className="slip-warning" role="note"><AlertTriangle size={18} />{slip.warning}</div>}
      {children}
    </div>
  );
}

// ---------- sheets, dialogs, toast ----------
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button></div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({ title, body, confirmLabel, danger, onConfirm, onCancel }: { title: string; body: string; confirmLabel: string; danger?: boolean; onConfirm: () => void | Promise<void>; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={title} onClose={onCancel}>
      <p>{body}</p>
      <div className="btn-row">
        <button className="btn btn-secondary" onClick={onCancel} disabled={busy}>Keep it</button>
        <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>
          {busy && <span className="spinner" />}{confirmLabel}
        </button>
      </div>
    </Sheet>
  );
}

export function Toast({ message, kind }: { message: string; kind: 'ok' | 'error' }) {
  return (
    <div className={`toast ${kind === 'error' ? 'error' : ''}`} role="status" aria-live="polite">
      {kind === 'error' ? <CircleAlert size={20} /> : <Check size={20} />}
      <span>{message}</span>
    </div>
  );
}

export function InfoBanner({ children, warning }: { children: ReactNode; warning?: boolean }) {
  return <div className={`banner ${warning ? 'warning' : ''}`}>{warning ? <AlertTriangle size={20} /> : <Info size={20} />}<div>{children}</div></div>;
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error"><CircleAlert size={16} />{error}</span>}
    </label>
  );
}

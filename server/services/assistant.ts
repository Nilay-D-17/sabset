// The assistant's decision layer: Capture → Understand → (match, clarify, confirm) → Organise → Retrieve.
// Language understanding produces an Intent; everything after that is deterministic and grounded in the database.
import { AsyncLocalStorage } from 'node:async_hooks';
import { all, get, run } from '../db.js';
import { addDays, daysBetween, findDayMonth, formatDate, formatDayMonth, isValidDayMonth, nextOccurrence, nowISO, resolveDate, todayISO } from '../dates.js';
import * as B from './business.js';
import { ContextSchema, ProposalSchema, type Context, type Intent, type Proposal } from './intents.js';
import { describeOrderForLlm, llmConfig, understandWithLlm } from './llm.js';
import { findName, parseRules } from './rules.js';

type By = 'ai' | 'rules';
type Option = { label: string; sub?: string; value: string };
export interface SlipRow { label: string; value: string | null; from?: string | null; note?: string }
export interface Slip { title: string; rows: SlipRow[]; warning?: string | null; confirmLabel: string }
export interface Reply {
  type: 'answer' | 'clarify' | 'proposal' | 'done' | 'error';
  text: string;
  understoodBy?: By;
  notice?: string;
  options?: Option[];
  freeText?: { placeholder: string } | null;
  context?: Context;
  proposal?: Proposal;
  slip?: Slip;
  orders?: B.OrderSummary[];
  customer?: { id: number; name: string; phone: string | null } | null;
  ref?: { type: 'order' | 'customer' | 'task'; id: number } | null;
}

interface Extra { customerId?: number; orderId?: number; allowNoCustomer?: boolean; forceNewCustomer?: boolean }

const lang = () => B.getBusiness()?.language || 'hinglish';
const say = (en: string, hin: string) => (['hindi', 'hinglish'].includes(lang()) ? hin : en);
const titleCase = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/(^|\s)(\p{Ll})/gu, (_m, sp, c) => sp + c.toUpperCase());
const customerNames = () => all<{ name: string }>(`SELECT name FROM customers`).map((r) => r.name);
const reqText = (rs: { text: string }[] | string[]) => rs.map((r) => (typeof r === 'string' ? r : r.text).toLowerCase()).join(', ');

export const EXAMPLES = [
  'Ek customer ko Saturday tak 2 kg chocolate cake chahiye, less sugar. Order add karo.',
  'Riya ka previous order kya tha?',
  'Meera ke cake ki delivery Saturday kar do.',
  'Aaj kaunse orders pending hain?',
  'Meera ne 500 rupaye advance diye.',
  'Rahul ka birthday 15 December ko hai. Last year usne 1 kg less-sugar chocolate cake order kiya tha.',
];

function saveMessage(role: 'user' | 'assistant', text: string) {
  run(`INSERT INTO messages (role, text, created_at) VALUES (?,?,?)`, role, text, nowISO());
}
export const recentMessages = () => all(`SELECT * FROM (SELECT * FROM messages ORDER BY id DESC LIMIT 40) ORDER BY id`);

// ---------- understanding ----------
// The route sets this per request so a public demo can switch off live AI for visitors over their limit.
export const aiBudget = new AsyncLocalStorage<{ aiAllowed: boolean }>();

async function understand(text: string): Promise<{ intent: Intent; by: By; notice?: string }> {
  const names = customerNames();
  if (llmConfig().provider && aiBudget.getStore()?.aiAllowed === false) {
    return { intent: parseRules(text, names), by: 'rules', notice: say('The live AI limit for this public demo is reached, so SabSet used basic understanding.', 'Is public demo ki live AI limit poori ho gayi, isliye basic samajh use ki gayi.') };
  }
  if (llmConfig().provider) {
    try {
      const intent = await understandWithLlm(text, {
        businessCategory: B.getBusiness()?.category || 'baker',
        customers: names,
        activeOrders: B.listOrders('active').map(describeOrderForLlm),
      });
      return { intent, by: 'ai' };
    } catch (err) {
      console.warn('[llm] falling back to rules:', (err as Error).message);
      return { intent: parseRules(text, names), by: 'rules', notice: say('AI understanding is unavailable right now, so SabSet used basic understanding.', 'AI abhi available nahi hai, isliye basic samajh use ki gayi.') };
    }
  }
  return { intent: parseRules(text, names), by: 'rules' };
}

export async function handleMessage(rawText: string, rawContext?: unknown): Promise<Reply> {
  const text = rawText.trim().slice(0, 1000);
  if (!text) return { type: 'error', text: say('Say or type something to get started.', 'Kuch boliye ya type kijiye.') };
  saveMessage('user', text);
  let reply: Reply;
  if (rawContext) {
    const ctx = ContextSchema.parse(rawContext);
    reply = await continueWith(ctx, text);
    reply.understoodBy ??= ctx.understoodBy;
  } else {
    const { intent, by, notice } = await understand(text);
    reply = plan(intent, text, by, {});
    reply.understoodBy = by;
    if (notice) reply.notice = notice;
  }
  saveMessage('assistant', reply.text);
  return reply;
}

async function continueWith(ctx: Context, answer: string): Promise<Reply> {
  if (/^(cancel|rehne do|rehnedo|chhodo|chodo|no|nahi|band karo)$/i.test(answer.trim())) {
    return { type: 'answer', text: say('Okay, I have not saved anything.', 'Theek hai, kuch save nahi kiya.') };
  }
  const intent: Intent = { ...ctx.intent };
  const extra: Extra = { customerId: ctx.customerId ?? undefined, orderId: ctx.orderId ?? undefined, allowNoCustomer: ctx.allowNoCustomer };
  const by = ctx.understoodBy || 'rules';
  const pick = (prefix: string) => answer.match(new RegExp(`^${prefix}:(\\d+)$`))?.[1];
  switch (ctx.awaiting) {
    case 'customer':
    case 'customer_choice': {
      const id = pick('customer');
      if (id) extra.customerId = Number(id);
      else if (answer === '__none__') extra.allowNoCustomer = true;
      else if (answer === '__new__') extra.forceNewCustomer = true;
      else intent.customerName = cleanName(answer);
      break;
    }
    case 'order_choice': {
      const id = pick('order');
      if (!id) return handleFresh(answer);
      extra.orderId = Number(id);
      break;
    }
    case 'item': {
      const p = parseRules(answer, []);
      intent.item = (p.item || answer).toLowerCase().slice(0, 80);
      intent.quantity ??= p.quantity;
      intent.unit ??= p.unit;
      break;
    }
    case 'amount': {
      const n = Number(answer.replace(/[^\d]/g, ''));
      if (!n) return ask(say('Please say the amount in rupees, for example "500".', 'Rupaye mein amount boliye, jaise "500".'), 'amount', intent, ctx.source, by, extra, undefined, { placeholder: 'Amount in ₹' });
      intent.amount = n;
      break;
    }
    case 'date': {
      const dm = findDayMonth(answer);
      const iso = dm ? null : resolveDate(answer);
      if (dm) { intent.occasionDay = dm.day; intent.occasionMonth = dm.month; }
      else if (iso) { intent.occasionDay = Number(iso.slice(8)); intent.occasionMonth = Number(iso.slice(5, 7)); }
      else return ask(say('Please say the date, for example "15 December".', 'Date boliye, jaise "15 December".'), 'date', intent, ctx.source, by, extra, undefined, { placeholder: 'e.g. 15 December' });
      break;
    }
  }
  return plan(intent, ctx.source, by, extra);
}

async function handleFresh(text: string): Promise<Reply> {
  const { intent, by, notice } = await understand(text);
  const r = plan(intent, text, by, {});
  r.understoodBy = by;
  if (notice) r.notice = notice;
  return r;
}

function cleanName(answer: string) {
  const words = answer.trim().split(/\s+/);
  if (words.length <= 3) return titleCase(B.normalizeName(answer) || answer).slice(0, 60);
  return findName(answer, customerNames()) || titleCase(words.slice(0, 2).join(' '));
}

// ---------- helpers ----------
function ask(text: string, awaiting: Context['awaiting'], intent: Intent, source: string, by: By, extra: Extra, options?: Option[], freeText?: { placeholder: string } | null): Reply {
  return {
    type: 'clarify', text, options, freeText: freeText ?? null,
    context: { intent, awaiting, source, customerId: extra.customerId ?? null, orderId: extra.orderId ?? null, allowNoCustomer: extra.allowNoCustomer, understoodBy: by },
  };
}
const answer = (text: string, more: Partial<Reply> = {}): Reply => ({ type: 'answer', text, ...more });

type CustomerResult =
  | { kind: 'found'; customer: { id: number; name: string; phone: string | null } }
  | { kind: 'new'; name: string }
  | { kind: 'none' }
  | { kind: 'reply'; reply: Reply };

function resolveCustomer(intent: Intent, source: string, by: By, extra: Extra, opts: { allowNew: boolean; allowNoName: boolean; question: string }): CustomerResult {
  if (extra.customerId) {
    const c = get(`SELECT id, name, phone FROM customers WHERE id=?`, extra.customerId);
    if (c) return { kind: 'found', customer: c as any };
  }
  const name = intent.customerName?.trim();
  if (extra.forceNewCustomer && name) return { kind: 'new', name: titleCase(name) };
  if (!name) {
    if (extra.allowNoCustomer && opts.allowNoName) return { kind: 'none' };
    const options = opts.allowNoName ? [{ label: say('Save without a name', 'Bina naam ke save karein'), value: '__none__' }] : [];
    return { kind: 'reply', reply: ask(opts.question, 'customer', intent, source, by, extra, options, { placeholder: say('Customer name', 'Customer ka naam') }) };
  }
  const matches = B.findCustomersByName(name);
  if (matches.length === 1) return { kind: 'found', customer: matches[0] };
  if (matches.length > 1) {
    const options: Option[] = matches.slice(0, 6).map((c) => {
      const last = B.lastOrderContext(c.id);
      return { label: c.name, sub: [c.phone, last ? `last: ${last.title}` : null].filter(Boolean).join(', '), value: `customer:${c.id}` };
    });
    if (opts.allowNew) options.push({ label: say(`A new customer called ${titleCase(name)}`, `Naya customer: ${titleCase(name)}`), value: '__new__' });
    return { kind: 'reply', reply: ask(say(`I found ${matches.length} customers called ${titleCase(name)}. Which one do you mean?`, `${titleCase(name)} naam ke ${matches.length} customers hain. Kaunse wale?`), 'customer_choice', intent, source, by, extra, options) };
  }
  if (opts.allowNew) return { kind: 'new', name: titleCase(name) };
  return { kind: 'reply', reply: answer(say(`I couldn't find a customer called ${titleCase(name)}. Check the name, or add them from Customers.`, `${titleCase(name)} naam ka koi customer nahi mila. Naam check kijiye, ya Customers mein add kijiye.`)) };
}

function proposalReply(p: Proposal, by: By, text: string): Reply {
  const proposal = ProposalSchema.parse(p);
  return { type: 'proposal', text, proposal, slip: buildSlip(proposal), understoodBy: by };
}

function replaceFlavour(item: string, flavour: string) {
  const known = ['dark chocolate', 'chocolate truffle', 'red velvet', 'black forest', 'white forest', 'butterscotch', 'chocolate', 'vanilla', 'pineapple', 'truffle', 'strawberry', 'mango', 'rasmalai', 'coffee', 'blueberry', 'lemon', 'oreo', 'kitkat', 'fruit'];
  let base = item.toLowerCase();
  for (const k of known) base = base.replace(new RegExp(`\\b${k}\\b`, 'g'), ' ');
  return `${flavour.toLowerCase()} ${base.replace(/\s+/g, ' ').trim()}`.trim();
}

// ---------- planning ----------
function plan(intent: Intent, source: string, by: By, extra: Extra): Reply {
  const today = todayISO();
  switch (intent.intent) {
    case 'create_order': {
      if (!intent.item) return ask(say('What is the order? For example, "1 kg chocolate cake".', 'Order kya hai? Jaise "1 kg chocolate cake".'), 'item', intent, source, by, extra, undefined, { placeholder: 'e.g. 1 kg chocolate cake' });
      const cr = resolveCustomer(intent, source, by, extra, { allowNew: true, allowNoName: true, question: say('Who is this order for?', 'Ye order kis customer ka hai?') });
      if (cr.kind === 'reply') return cr.reply;
      return proposalReply({
        action: 'create_order', source,
        customer: cr.kind === 'found' ? { id: cr.customer.id, newName: null } : cr.kind === 'new' ? { id: null, newName: cr.name } : { id: null, newName: null },
        kind: intent.kind || 'order',
        item: intent.item.toLowerCase(),
        quantity: intent.quantity ?? null,
        unit: intent.unit ?? null,
        dueDate: intent.dueDate ?? null,
        totalAmount: intent.totalAmount ?? null,
        advance: intent.paymentKind === 'advance' ? intent.amount ?? null : null,
        requirements: intent.requirements ?? [],
        details: intent.details ?? {},
      }, by, say('Check the details before I save this.', 'Save karne se pehle details check kar lijiye.'));
    }

    case 'update_order': {
      const cr = resolveCustomer(intent, source, by, extra, { allowNew: false, allowNoName: false, question: say('Whose order should I change?', 'Kis customer ka order badalna hai?') });
      if (cr.kind !== 'found') return cr.kind === 'reply' ? cr.reply : answer(say('Tell me the customer name.', 'Customer ka naam boliye.'));
      const c = cr.customer;
      let orders = B.activeOrdersFor(c.id);
      if (extra.orderId) orders = [B.orderSummary(get(`SELECT * FROM orders WHERE id=?`, extra.orderId))].filter((o) => o.customer?.id === c.id);
      else if (intent.orderHint) {
        const hinted = orders.filter((o) => o.item.toLowerCase().includes(intent.orderHint!.toLowerCase()));
        if (hinted.length) orders = hinted;
      }
      if (!orders.length) return answer(say(`${c.name} has no open orders to change.`, `${c.name} ka koi open order nahi hai.`), { customer: c });
      if (orders.length > 1) {
        return ask(say(`${c.name} has ${orders.length} open orders. Which one?`, `${c.name} ke ${orders.length} open orders hain. Kaunsa?`), 'order_choice', intent, source, by, { ...extra, customerId: c.id },
          orders.map((o) => ({ label: o.title, sub: `${o.due_text ? `Due ${o.due_text}` : 'No date'}, ${o.status}`, value: `order:${o.id}` })));
      }
      const o = orders[0];
      const set: Extract<Proposal, { action: 'update_order' }>['set'] = {};
      if (intent.dueDate && intent.dueDate !== o.due_date) set.due_date = intent.dueDate;
      if (intent.quantity && intent.quantity !== o.quantity) {
        set.quantity = intent.quantity;
        if (intent.unit && intent.unit !== o.unit) set.unit = intent.unit;
      }
      if (intent.item && intent.item.toLowerCase() !== o.item.toLowerCase()) set.item = intent.item.toLowerCase();
      else if (intent.details?.flavour) {
        const next = replaceFlavour(o.item, intent.details.flavour);
        if (next !== o.item.toLowerCase()) set.item = next;
      }
      if (intent.totalAmount && intent.totalAmount !== o.total_amount) set.total_amount = intent.totalAmount;
      if (intent.newStatus && intent.newStatus !== o.status) set.status = intent.newStatus;
      const add = (intent.requirements || []).filter((r) => !o.requirements.some((x) => x.text.toLowerCase() === r.toLowerCase()));
      if (!Object.keys(set).length && !add.length) {
        return answer(say(`I found ${c.name}'s ${o.title}, but didn't catch what to change. Say the new date, quantity, flavour or status.`, `${c.name} ka ${o.title} mil gaya, par kya badalna hai ye samajh nahi aaya. Nayi date, quantity, flavour ya status boliye.`), { orders: [o] });
      }
      return proposalReply({ action: 'update_order', source, orderId: o.id, set, addRequirements: add }, by, say(`This will change ${c.name}'s order.`, `${c.name} ke order mein ye badlega.`));
    }

    case 'record_payment': {
      if (!intent.amount) return ask(say('How much was paid?', 'Kitne rupaye mile?'), 'amount', intent, source, by, extra, undefined, { placeholder: 'Amount in ₹' });
      const cr = resolveCustomer(intent, source, by, extra, { allowNew: false, allowNoName: false, question: say('Who paid?', 'Payment kisne kiya?') });
      if (cr.kind !== 'found') return cr.kind === 'reply' ? cr.reply : answer(say('Tell me who paid.', 'Kisne payment kiya, ye boliye.'));
      const c = cr.customer;
      let orders = extra.orderId ? [B.orderSummary(get(`SELECT * FROM orders WHERE id=?`, extra.orderId))] : B.payableOrdersFor(c.id);
      if (!extra.orderId && intent.orderHint) {
        const hinted = orders.filter((o) => o.item.toLowerCase().includes(intent.orderHint!.toLowerCase()));
        if (hinted.length) orders = hinted;
      }
      if (orders.length > 1) {
        return ask(say(`Which of ${c.name}'s orders is this payment for?`, `Ye payment ${c.name} ke kaunse order ka hai?`), 'order_choice', intent, source, by, { ...extra, customerId: c.id },
          orders.map((o) => ({ label: o.title, sub: o.balance != null ? `Balance ${B.rupees(o.balance)}` : 'Amount not recorded', value: `order:${o.id}` })));
      }
      const o = orders[0] || null;
      return proposalReply({
        action: 'record_payment', source, orderId: o?.id ?? null, customerId: c.id, amount: intent.amount,
        kind: intent.paymentKind || (o && o.paid === 0 && o.status !== 'Delivered' ? 'advance' : 'payment'),
        receivedOn: intent.receivedOn && intent.receivedOn <= today ? intent.receivedOn : today,
      }, by, say('Check the payment before I save it.', 'Payment save karne se pehle check kar lijiye.'));
    }

    case 'customer_history': {
      const cr = resolveCustomer(intent, source, by, extra, { allowNew: false, allowNoName: false, question: say('Which customer?', 'Kaunse customer ke baare mein?') });
      if (cr.kind !== 'found') return cr.kind === 'reply' ? cr.reply : answer(say('Tell me the customer name.', 'Customer ka naam boliye.'));
      const d = B.getCustomerDetail(cr.customer.id);
      const orders = d.orders.filter((o: B.OrderSummary) => o.kind === 'order' && o.status !== 'Cancelled');
      const done = orders.filter((o: B.OrderSummary) => o.status === 'Delivered');
      const open = orders.filter((o: B.OrderSummary) => B.ACTIVE_STATUSES.includes(o.status));
      const prev = done[0];
      const prefs = d.preferences.map((p: any) => p.text);
      let text: string;
      if (!prev) {
        text = say(`${d.name} has no completed orders recorded yet.`, `${d.name} ka abhi tak koi completed order record nahi hai.`);
      } else {
        const r = prev.requirements.length ? reqText(prev.requirements) : '';
        const when = prev.due_date ? formatDate(prev.due_date) : null;
        text = say(
          `${d.name}'s last order was ${prev.title}${r ? ` (${r})` : ''}${when ? `, delivered ${when}` : ''}.`,
          `${d.name} ne pichhli baar ${prev.title}${r ? `, ${r} ke saath,` : ''} order kiya tha${when ? ` (${when} ko deliver hua)` : ''}.`,
        );
      }
      if (open.length) text += say(` Open now: ${open.map((o: B.OrderSummary) => `${o.title}${o.due_text ? ` due ${o.due_text}` : ''}`).join('; ')}.`, ` Abhi open: ${open.map((o: B.OrderSummary) => `${o.title}${o.due_text ? `, ${o.due_text} tak` : ''}`).join('; ')}.`);
      if (prefs.length) text += say(` Saved preference: ${prefs.join(', ')}.`, ` Yaad rakhne wali baat: ${prefs.join(', ')}.`);
      return answer(text, { orders: [...open, ...done].slice(0, 4), customer: { id: d.id, name: d.name, phone: d.phone } });
    }

    case 'pending_today': {
      const h = B.homeSummary();
      const due = h.due_today;
      let text: string;
      let orders = due;
      if (!due.length) {
        const next = h.upcoming[0];
        text = say(`Nothing is due today.${next ? ` Next up: ${next.customer?.name || 'an order'}'s ${next.title} on ${next.due_text}.` : ''}`, `Aaj koi order due nahi hai.${next ? ` Agla: ${next.customer?.name || 'ek order'} ka ${next.title}, ${next.due_text} ko.` : ''}`);
        orders = h.upcoming.slice(0, 3);
      } else {
        const list = due.map((o) => `${o.customer?.name || say('no name', 'bina naam')}: ${o.title}${o.due_date! < today ? say(' (overdue)', ' (late)') : ''}`).join('; ');
        text = say(`${due.length} order${due.length > 1 ? 's' : ''} due today: ${list}.`, `Aaj ${due.length} order due ${due.length > 1 ? 'hain' : 'hai'}: ${list}.`);
      }
      if (h.tasks_today.length) text += say(` Also to do: ${h.tasks_today.map((t: any) => t.title).join('; ')}.`, ` Saath mein karna hai: ${h.tasks_today.map((t: any) => t.title).join('; ')}.`);
      return answer(text, { orders });
    }

    case 'pending_payments': {
      if (intent.customerName) {
        const cr = resolveCustomer(intent, source, by, extra, { allowNew: false, allowNoName: false, question: '' });
        if (cr.kind === 'reply') return cr.reply;
        if (cr.kind === 'found') {
          const orders = B.payableOrdersFor(cr.customer.id);
          const known = orders.filter((o) => o.balance != null);
          const due = known.reduce((s, o) => s + (o.balance || 0), 0);
          const unknown = orders.length - known.length;
          let text = due > 0 ? say(`${cr.customer.name} owes ${B.rupees(due)}.`, `${cr.customer.name} ka ${B.rupees(due)} baaki hai.`) : say(`${cr.customer.name} has nothing pending on orders with a recorded amount.`, `${cr.customer.name} ka koi baaki payment nahi hai (jin orders ka amount record hai).`);
          if (unknown) text += say(` ${unknown} order has no amount recorded, so its balance is unknown.`, ` ${unknown} order ka amount record nahi hai, isliye uska balance pata nahi.`);
          return answer(text, { orders });
        }
      }
      const p = B.pendingPayments();
      let text = p.due.length
        ? say(`${B.rupees(p.total_due)} is pending across ${p.due.length} order${p.due.length > 1 ? 's' : ''}: ${p.due.map((o) => `${o.customer?.name || 'no name'} ${B.rupees(o.balance!)}`).join(', ')}.`, `Kul ${B.rupees(p.total_due)} baaki hai, ${p.due.length} orders par: ${p.due.map((o) => `${o.customer?.name || 'bina naam'} ${B.rupees(o.balance!)}`).join(', ')}.`)
        : say('No payments are pending on orders with a recorded amount.', 'Jin orders ka amount record hai, unka koi payment baaki nahi hai.');
      if (p.unknown_total.length) text += say(` ${p.unknown_total.length} open order${p.unknown_total.length > 1 ? 's have' : ' has'} no amount recorded yet.`, ` ${p.unknown_total.length} open order ka amount abhi record nahi hai.`);
      return answer(text, { orders: p.due });
    }

    case 'week_summary': {
      const end = addDays(today, 6);
      const week = B.listOrders('active').filter((o) => o.due_date && o.due_date <= end);
      const p = B.pendingPayments();
      const f = B.listFollowups('upcoming').filter((x) => x.days_away <= 7);
      const text = say(
        `This week: ${week.length} order${week.length === 1 ? '' : 's'} to complete, ${B.rupees(p.total_due)} to collect${f.length ? `, and ${f.length} customer occasion${f.length > 1 ? 's' : ''} coming up` : ''}.`,
        `Is hafte: ${week.length} order poore karne hain, ${B.rupees(p.total_due)} lena baaki hai${f.length ? `, aur ${f.length} customer occasion aa rahe hain` : ''}.`,
      ) + (p.unknown_total.length ? say(` (${p.unknown_total.length} order without an amount is not counted.)`, ` (${p.unknown_total.length} order ka amount record nahi hai, wo gina nahi.)`) : '');
      return answer(text, { orders: week });
    }

    case 'save_occasion': {
      if (!intent.occasionDay || !intent.occasionMonth || !isValidDayMonth(intent.occasionDay, intent.occasionMonth)) {
        return ask(say('On which date is it?', 'Kis date ko hai?'), 'date', intent, source, by, extra, undefined, { placeholder: 'e.g. 15 December' });
      }
      const cr = resolveCustomer(intent, source, by, extra, { allowNew: true, allowNoName: false, question: say('Whose occasion is it?', 'Ye kiska occasion hai?') });
      if (cr.kind === 'reply') return cr.reply;
      if (cr.kind === 'none') return answer(say('Tell me whose occasion it is.', 'Kiska occasion hai, ye boliye.'));
      return proposalReply({
        action: 'save_occasion', source,
        customer: cr.kind === 'found' ? { id: cr.customer.id, newName: null } : { id: null, newName: cr.name },
        type: intent.occasionType || 'birthday',
        label: intent.occasionLabel ?? null,
        day: intent.occasionDay, month: intent.occasionMonth,
        pastOrder: intent.pastOrder ? { item: intent.pastOrder.item.toLowerCase(), quantity: intent.pastOrder.quantity ?? null, unit: intent.pastOrder.unit ?? null, requirements: intent.pastOrder.requirements ?? [] } : null,
        preference: intent.preference ?? null,
      }, by, say('Check this before I save it.', 'Save karne se pehle check kar lijiye.'));
    }

    case 'create_task': {
      let customerId: number | null = null;
      if (intent.customerName) {
        const m = B.findCustomersByName(intent.customerName);
        if (m.length === 1) customerId = m[0].id;
      }
      return proposalReply({ action: 'create_task', source, title: intent.taskTitle || source.slice(0, 120), dueDate: intent.dueDate ?? null, dueTime: intent.dueTime ?? null, customerId, orderId: null }, by, say('Add this to your things to do?', 'Isse things to do mein add karein?'));
    }

    case 'add_preference': {
      const cr = resolveCustomer(intent, source, by, extra, { allowNew: false, allowNoName: false, question: say('Which customer?', 'Kaunse customer ki baat hai?') });
      if (cr.kind !== 'found') return cr.kind === 'reply' ? cr.reply : answer(say('Tell me the customer name.', 'Customer ka naam boliye.'));
      return proposalReply({ action: 'add_preference', source, customerId: cr.customer.id, text: intent.preference || source.slice(0, 120) }, by, say('Save this to the customer?', 'Customer ke saath save karein?'));
    }

    default:
      return answer(
        say("I didn't understand that yet. Try one of these, or say it in your own words:", 'Ye samajh nahi aaya. Inme se kuch try kijiye, ya apne shabdon mein boliye:'),
        { options: EXAMPLES.slice(0, 4).map((e) => ({ label: e, value: e })) },
      );
  }
}

// ---------- confirmation slip ----------
const daysText = (iso: string) => {
  const n = daysBetween(todayISO(), iso);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n > 0 ? `in ${n} days` : `${-n} days ago`;
};
const dateWithRelative = (iso: string | null | undefined) => (iso ? `${formatDate(iso)} (${daysText(iso)})` : null);
const customerLabel = (ref: { id: number | null; newName: string | null }) =>
  ref.id ? get(`SELECT name FROM customers WHERE id=?`, ref.id)?.name ?? null : ref.newName ? `${ref.newName} (new customer)` : null;

export function buildSlip(p: Proposal): Slip {
  switch (p.action) {
    case 'create_order': {
      const rows: SlipRow[] = [
        { label: 'Customer', value: customerLabel(p.customer), note: p.customer.id || p.customer.newName ? undefined : 'Saved without a name' },
        { label: 'Item', value: p.item },
        { label: 'Quantity', value: B.formatQty(p.quantity, p.unit) || null },
        { label: 'Requirements', value: p.requirements.length ? p.requirements.join(', ') : 'None mentioned' },
        { label: p.kind === 'enquiry' ? 'Needed by' : 'Delivery', value: dateWithRelative(p.dueDate) },
        { label: 'Order amount', value: p.totalAmount ? B.rupees(p.totalAmount) : null },
      ];
      for (const [k, v] of Object.entries(p.details)) if (k !== 'flavour') rows.push({ label: titleCase(k), value: v });
      if (p.advance) rows.push({ label: 'Advance received', value: B.rupees(p.advance) });
      if (p.advance && p.totalAmount) rows.push({ label: 'Balance', value: B.rupees(Math.max(p.totalAmount - p.advance, 0)) });
      const dupe = p.customer.id ? B.activeOrdersFor(p.customer.id).find((o) => o.item.toLowerCase() === p.item.toLowerCase()) : null;
      return {
        title: p.kind === 'enquiry' ? 'New enquiry' : 'New order', rows,
        warning: dupe ? `${dupe.customer?.name} already has an open ${dupe.title}${dupe.due_text ? ` due ${dupe.due_text}` : ''}. Saving will add a second order.` : p.dueDate && p.dueDate < todayISO() ? 'The delivery date is in the past.' : null,
        confirmLabel: p.kind === 'enquiry' ? 'Save enquiry' : 'Save order',
      };
    }
    case 'update_order': {
      const o = B.orderSummary(get(`SELECT * FROM orders WHERE id=?`, p.orderId) ?? (() => { throw new B.NotFound('Order not found'); })());
      const rows: SlipRow[] = [{ label: 'Customer', value: o.customer?.name ?? null, note: o.customer ? undefined : 'No customer linked' }, { label: 'Order', value: o.title }];
      if (p.set.due_date !== undefined) rows.push({ label: 'Delivery', value: dateWithRelative(p.set.due_date), from: o.due_date ? formatDate(o.due_date) : 'Not set' });
      if (p.set.quantity !== undefined) rows.push({ label: 'Quantity', value: B.formatQty(p.set.quantity ?? null, p.set.unit ?? o.unit), from: B.formatQty(o.quantity, o.unit) || 'Not set' });
      if (p.set.item !== undefined) rows.push({ label: 'Item', value: p.set.item, from: o.item });
      if (p.set.total_amount !== undefined) rows.push({ label: 'Order amount', value: p.set.total_amount ? B.rupees(p.set.total_amount) : null, from: o.total_amount != null ? B.rupees(o.total_amount) : 'Not recorded' });
      if (p.set.status !== undefined) rows.push({ label: 'Status', value: p.set.status, from: o.status });
      for (const r of p.addRequirements) rows.push({ label: 'Add requirement', value: r });
      return { title: 'Change order', rows, warning: p.set.due_date && p.set.due_date < todayISO() ? 'The new date is in the past.' : null, confirmLabel: 'Save change' };
    }
    case 'record_payment': {
      const o = p.orderId ? B.orderSummary(get(`SELECT * FROM orders WHERE id=?`, p.orderId)) : null;
      const c = p.customerId ? get(`SELECT name FROM customers WHERE id=?`, p.customerId) : null;
      const rows: SlipRow[] = [
        { label: 'From', value: c?.name ?? null },
        { label: 'For order', value: o ? o.title : null, note: o ? undefined : 'Not linked to an order' },
        { label: 'Amount', value: B.rupees(p.amount) },
        { label: 'Type', value: p.kind === 'advance' ? 'Advance' : 'Payment' },
        { label: 'Received', value: formatDate(p.receivedOn) },
      ];
      let warning: string | null = null;
      if (o) {
        rows.push({ label: 'Order amount', value: o.total_amount != null ? B.rupees(o.total_amount) : null });
        rows.push({ label: 'Paid before', value: B.rupees(o.paid) });
        rows.push({ label: 'Balance after', value: o.total_amount != null ? B.rupees(Math.max(o.total_amount - o.paid - p.amount, 0)) : 'Unknown until the order amount is recorded' });
        if (o.balance != null && p.amount > o.balance) warning = `This is more than the ${B.rupees(o.balance)} balance.`;
      }
      if (B.recentDuplicatePayment(p.orderId, p.customerId, p.amount)) warning = `${B.rupees(p.amount)} from ${c?.name} was already recorded a few minutes ago. Save again only if this is a second payment.`;
      return { title: 'Record payment', rows, warning, confirmLabel: 'Save payment' };
    }
    case 'save_occasion': {
      const next = nextOccurrence(p.month, p.day);
      const rows: SlipRow[] = [
        { label: 'Customer', value: customerLabel(p.customer) },
        { label: 'Occasion', value: p.label || B.occasionLabel(p.type) },
        { label: 'Date', value: `${formatDate(next)} (${daysText(next)})`, note: 'Repeats every year' },
        { label: 'Reminder', value: daysBetween(todayISO(), next) <= B.FOLLOWUP_WINDOW_DAYS ? 'Shows in Follow-ups now' : `Shows in Follow-ups from ${formatDate(addDays(next, -B.FOLLOWUP_WINDOW_DAYS))}` },
      ];
      if (p.pastOrder) rows.push({ label: 'Earlier order', value: `${B.orderTitle(p.pastOrder)}${p.pastOrder.requirements.length ? ` (${reqText(p.pastOrder.requirements)})` : ''}`, note: 'Date and amount not recorded' });
      if (p.preference) rows.push({ label: 'Preference', value: p.preference });
      const existing = p.customer.id ? get(`SELECT id FROM occasions WHERE customer_id=? AND type=? AND month=? AND day=?`, p.customer.id, p.type, p.month, p.day) : null;
      return { title: 'Save occasion', rows, warning: existing ? 'This occasion is already saved. Saving again will not create a duplicate.' : null, confirmLabel: 'Save occasion' };
    }
    case 'create_task': {
      const c = p.customerId ? get(`SELECT name FROM customers WHERE id=?`, p.customerId) : null;
      return {
        title: 'Things to do',
        rows: [{ label: 'Task', value: p.title }, { label: 'When', value: p.dueDate ? `${dateWithRelative(p.dueDate)}${p.dueTime ? `, ${p.dueTime}` : ''}` : null }, { label: 'Customer', value: c?.name ?? 'Not linked' }],
        confirmLabel: 'Add to do',
      };
    }
    case 'add_preference': {
      const c = get(`SELECT name FROM customers WHERE id=?`, p.customerId);
      return { title: 'Customer preference', rows: [{ label: 'Customer', value: c?.name ?? null }, { label: 'Preference', value: p.text }], confirmLabel: 'Save preference' };
    }
  }
}

export function previewProposal(raw: unknown) {
  const proposal = ProposalSchema.parse(raw);
  return { proposal, slip: buildSlip(proposal) };
}

// ---------- execution ----------
function resolveCustomerRef(ref: { id: number | null; newName: string | null }) {
  if (ref.id) {
    if (!get(`SELECT id FROM customers WHERE id=?`, ref.id)) throw new B.NotFound('That customer no longer exists');
    return ref.id;
  }
  if (ref.newName) {
    const existing = B.findCustomersByName(ref.newName).filter((c) => B.normalizeName(c.name) === B.normalizeName(ref.newName!));
    return existing.length === 1 ? existing[0].id : B.createCustomer({ name: ref.newName });
  }
  return null;
}

export function confirmProposal(raw: unknown): Reply {
  const p = ProposalSchema.parse(raw);
  let reply: Reply;
  switch (p.action) {
    case 'create_order': {
      const customerId = resolveCustomerRef(p.customer);
      const id = B.createOrder({ customer_id: customerId, kind: p.kind, item: p.item, quantity: p.quantity, unit: p.unit, due_date: p.dueDate, total_amount: p.totalAmount, requirements: p.requirements, details: p.details, source_text: p.source });
      if (p.advance) B.recordPayment({ order_id: id, customer_id: customerId, amount: p.advance, kind: 'advance' });
      const o = B.orderSummary(get(`SELECT * FROM orders WHERE id=?`, id));
      const who = o.customer?.name;
      reply = {
        type: 'done', ref: { type: 'order', id }, orders: [o],
        text: say(`Saved ${p.kind === 'enquiry' ? 'the enquiry' : 'the order'}: ${o.title}${who ? ` for ${who}` : ''}${o.due_text ? `, due ${o.due_text}` : ''}.`, `${p.kind === 'enquiry' ? 'Enquiry' : 'Order'} save ho gaya: ${who ? `${who} ka ` : ''}${o.title}${o.due_text ? `, ${o.due_text} tak` : ''}.`),
      };
      break;
    }
    case 'update_order': {
      const changes = B.updateOrder(p.orderId, { ...p.set, add_requirements: p.addRequirements }, p.source);
      const o = B.orderSummary(get(`SELECT * FROM orders WHERE id=?`, p.orderId));
      reply = { type: 'done', ref: { type: 'order', id: o.id }, orders: [o], text: changes.length ? say(`Updated ${o.customer?.name ? `${o.customer.name}'s ` : ''}${o.title}.${o.due_text ? ` Delivery: ${o.due_text}.` : ''}`, `${o.customer?.name ? `${o.customer.name} ka ` : ''}order update ho gaya.${o.due_text ? ` Delivery: ${o.due_text}.` : ''}`) : say('Nothing needed changing.', 'Kuch badalne ki zaroorat nahi thi.') };
      break;
    }
    case 'record_payment': {
      B.recordPayment({ order_id: p.orderId, customer_id: p.customerId, amount: p.amount, kind: p.kind, received_on: p.receivedOn });
      const o = p.orderId ? B.orderSummary(get(`SELECT * FROM orders WHERE id=?`, p.orderId)) : null;
      const bal = o ? (o.balance != null ? say(` Balance now ${B.rupees(o.balance)}.`, ` Ab balance ${B.rupees(o.balance)} hai.`) : say(' The balance is unknown because the order amount is not recorded.', ' Order ka amount record nahi hai, isliye balance pata nahi.')) : '';
      reply = { type: 'done', ref: o ? { type: 'order', id: o.id } : p.customerId ? { type: 'customer', id: p.customerId } : null, orders: o ? [o] : [], text: say(`Saved ${B.rupees(p.amount)} ${p.kind === 'advance' ? 'advance' : 'payment'}.`, `${B.rupees(p.amount)} ${p.kind === 'advance' ? 'advance' : 'payment'} save ho gaya.`) + bal };
      break;
    }
    case 'save_occasion': {
      const customerId = resolveCustomerRef(p.customer)!;
      const res = B.addOccasion(customerId, { type: p.type, label: p.label, day: p.day, month: p.month });
      if (p.pastOrder) {
        const already = all(`SELECT item FROM orders WHERE customer_id=? AND status='Delivered'`, customerId).some((o) => o.item.toLowerCase() === p.pastOrder!.item.toLowerCase());
        if (!already) B.createOrder({ customer_id: customerId, kind: 'order', item: p.pastOrder.item, quantity: p.pastOrder.quantity, unit: p.pastOrder.unit, due_date: null, status: 'Delivered', total_amount: null, requirements: p.pastOrder.requirements, notes: 'Earlier order mentioned by the owner. Date and amount not recorded.', source_text: p.source });
      }
      if (p.preference) B.addPreference(customerId, p.preference);
      B.syncFollowups();
      const name = get(`SELECT name FROM customers WHERE id=?`, customerId)!.name;
      const label = (p.label || B.occasionLabel(p.type)).toLowerCase();
      const ctx = p.pastOrder ? say(`, with last time's order (${B.orderTitle(p.pastOrder)}) for context`, `, pichhle order (${B.orderTitle(p.pastOrder)}) ke saath`) : '';
      reply = {
        type: 'done', ref: { type: 'customer', id: customerId },
        customer: { id: customerId, name, phone: null },
        text: res.created || (res as any).corrected
          ? say(`Saved ${name}'s ${label} on ${formatDayMonth(p.day, p.month)}. It will show in Follow-ups before the day${ctx}.`, `${name} ka ${label} (${formatDayMonth(p.day, p.month)}) save ho gaya. Us din se pehle Follow-ups mein dikhega${ctx}.`)
          : say(`${name}'s ${label} was already saved. Nothing duplicated.`, `${name} ka ${label} pehle se save tha. Duplicate nahi banaya.`),
      };
      break;
    }
    case 'create_task': {
      const id = B.createTask({ title: p.title, due_date: p.dueDate, due_time: p.dueTime, customer_id: p.customerId, order_id: p.orderId });
      reply = { type: 'done', ref: { type: 'task', id }, text: say(`Added to things to do${p.dueDate ? ` for ${formatDate(p.dueDate)}` : ''}.`, `Things to do mein add ho gaya${p.dueDate ? `, ${formatDate(p.dueDate)} ke liye` : ''}.`) };
      break;
    }
    case 'add_preference': {
      B.addPreference(p.customerId, p.text);
      reply = { type: 'done', ref: { type: 'customer', id: p.customerId }, text: say('Saved the preference.', 'Preference save ho gayi.') };
      break;
    }
  }
  saveMessage('assistant', reply.text);
  return reply;
}

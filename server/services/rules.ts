// Demo-mode understanding: a deterministic reader for common Hinglish and English business sentences.
// It runs when no language-model key is configured (or the model fails), and is labelled as such in the UI.
import { findDayMonth, resolveDate, resolveTime } from '../dates.js';
import type { Intent } from './intents.js';

const NOUNS: Array<[RegExp, string]> = [
  [/\bcup ?cakes?\b/, 'cupcakes'], [/\bcheese ?cakes?\b/, 'cheesecake'], [/\bcakes?\b/, 'cake'], [/\b(cookies?|biscuits?)\b/, 'cookies'],
  [/\bbrownies?\b/, 'brownies'], [/\bmuffins?\b/, 'muffins'], [/\bpastr(y|ies)\b/, 'pastries'], [/\b(doughnuts?|donuts?)\b/, 'donuts'],
  [/\bblouses?\b/, 'blouse'], [/\bkurtis?\b/, 'kurti'], [/\bkurtas?\b/, 'kurta'], [/\blehengas?\b/, 'lehenga'], [/\b(sarees?|saris?)\b/, 'saree'],
  [/\bsalwar( suit)?\b/, 'salwar suit'], [/\bdress(es)?\b/, 'dress'], [/\bshirts?\b/, 'shirt'], [/\b(trousers?|pants?)\b/, 'trousers'],
  [/\bhampers?\b/, 'hamper'], [/\bgift box(es)?\b/, 'gift box'], [/\b(photo )?frames?\b/, 'photo frame'], [/\bmugs?\b/, 'mug'],
  [/\bcandles?\b/, 'candles'], [/\bkey ?chains?\b/, 'keychain'], [/\bbouquets?\b/, 'bouquet'],
  [/\b(tiffins?|dabbas?)\b/, 'tiffin'], [/\bthalis?\b/, 'thali'], [/\bmeals?\b/, 'meal'],
];
const FLAVOURS = ['dark chocolate', 'chocolate truffle', 'red velvet', 'black forest', 'white forest', 'butterscotch', 'chocolate', 'vanilla', 'pineapple', 'truffle', 'strawberry', 'mango', 'rasmalai', 'coffee', 'blueberry', 'lemon', 'oreo', 'kitkat', 'fruit'];

const STOP = new Set(`ek kisi customer client mujhe mere meri mera maine humne hum aap aapne aaj kal parso usne usko unhone unka uska iska inka sab sabhi
 order orders cake cakes delivery birthday bday anniversary payment payments din week hafte kis kaun kya ghar office party beti beta bete bachche ye yeh woh wo
 last year saal time baar rupaye rupees advance theme design naam monday tuesday wednesday thursday friday saturday sunday shanivar ravivar somvar
 january february march april may june july august september october november december jan feb mar apr jun jul aug sep oct nov dec
 today tomorrow kilo kg dozen sugar less flavour chocolate vanilla tak liye ke ki ka ko ne se`.split(/\s+/).filter(Boolean));

const title = (s: string) => s.replace(/(^|\s)(\p{Ll})/gu, (_m, sp, c) => sp + c.toUpperCase());

export function findName(raw: string, knownNames: string[]): string | null {
  const words = raw.match(/[\p{L}]+/gu) || [];
  const known = new Map<string, string>();
  for (const n of knownNames) {
    const first = n.toLowerCase().split(/\s+/)[0];
    if (first && !STOP.has(first)) known.set(first, n);
  }
  for (const w of words) if (known.has(w.toLowerCase())) return title(w.toLowerCase());
  const lower = raw.toLowerCase();
  const patterns = [
    /\b([\p{L}]+)(?:\s+(?:ji|didi|di|aunty|bhabhi|madam))?\s+(?:ka|ke|ki|ne|ko|se|wala|wali)\b/gu,
    /\b([\p{L}]+)'s\b/gu,
    /\bfor\s+([\p{L}]+)/gu,
    /\b(?:customer|naam|name)\s+(?:hai\s+|is\s+)?([\p{L}]+)/gu,
  ];
  for (const re of patterns) {
    for (const m of lower.matchAll(re)) {
      const w = m[1];
      if (w && w.length > 1 && !STOP.has(w) && !NOUNS.some(([r]) => r.test(w))) return title(w);
    }
  }
  return null;
}

const UNIT_MAP: Record<string, string> = { kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', g: 'g', gm: 'g', gram: 'g', grams: 'g', dozen: 'dozen', darjan: 'dozen', pcs: 'pcs', piece: 'pcs', pieces: 'pcs', nos: 'pcs', box: 'box', boxes: 'box', meter: 'm', meters: 'm', metre: 'm', metres: 'm' };

function extractAmounts(t: string) {
  const nums = (s: string) => Number(s.replace(/,/g, ''));
  let amount: number | null = null;
  let total: number | null = null;
  const tm = t.match(/\b(?:total|price|kul|bill|rate|amount)\s*(?:hai|is|of|=)?\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*)/) || t.match(/(\d[\d,]*)\s*(?:rupaye|rupay|rupees?|rs\.?|₹)?\s*(?:ka|ki)\s+(?:order|total|bill)\b/);
  if (tm) total = nums(tm[1]);
  const am = t.match(/(?:₹|\brs\.?|\binr)\s*(\d[\d,]*)/) || t.match(/(\d[\d,]*)\s*(?:rupaye|rupay|rupees?|rupiya|rs\b|₹|\/-)/) || t.match(/(\d[\d,]*)\s*(?:ka|ki)?\s*advance/);
  if (am && (!tm || am[1] !== tm[1])) amount = nums(am[1]);
  return { amount, total };
}

function extractQuantity(t: string): { quantity: number | null; unit: string | null } {
  if (/\b(half|aadha|adha)\s*(kg|kilo)\b/.test(t)) return { quantity: 0.5, unit: 'kg' };
  const m = t.match(/(\d+(?:\.\d+)?)\s*(kgs?|kilos?|grams?|gm|g|dozen|darjan|pcs|pieces?|nos|boxes|box|meters?|metres?)\b/);
  if (m) return { quantity: Number(m[1]), unit: UNIT_MAP[m[2]] || m[2] };
  const bare = t.match(/\b(\d{1,4})\s+(?:[a-z]+\s+)?(cupcakes?|brownies?|cookies?|muffins?|pastr(?:y|ies)|donuts?|blouses?|kurtis?|kurtas?|shirts?|hampers?|mugs?|candles?|tiffins?|thalis?|frames?|cakes?)\b/);
  if (bare) return { quantity: Number(bare[1]), unit: 'pcs' };
  return { quantity: null, unit: null };
}

function extractItem(t: string): { item: string | null; noun: string | null; flavour: string | null } {
  const flavour = FLAVOURS.find((f) => new RegExp(`\\b${f}\\b`).test(t)) || null;
  const noun = NOUNS.find(([re]) => re.test(t))?.[1] || null;
  if (!noun) return { item: null, noun: null, flavour };
  return { item: flavour ? `${flavour} ${noun}` : noun, noun, flavour };
}

function extractRequirements(t: string): string[] {
  const out: string[] = [];
  if (/\b(less sugar|low sugar|kam (?:meetha|mitha|cheeni|chini|shakkar))\b/.test(t)) out.push('Less sugar');
  if (/\b(sugar ?free|bina (?:cheeni|chini|shakkar))\b/.test(t)) out.push('Sugar free');
  if (/\b(eggless|egg less|bina ande|without egg)\b/.test(t)) out.push('Eggless');
  if (/\b(no nuts|bina nuts|nut free)\b/.test(t)) out.push('No nuts');
  if (/\bphoto cake\b/.test(t)) out.push('Photo cake');
  if (/\bheart shape/.test(t)) out.push('Heart shape');
  const theme = t.match(/\b([a-z]+(?: [a-z]+)?)\s+theme\b/);
  if (theme) {
    const words = theme[1].split(' ').filter((w) => !['ka', 'ki', 'ke', 'koi', 'with', 'aur', 'and', 'cake', 'cupcakes'].includes(w));
    if (words.length) out.push(`${title(words.join(' '))} theme`);
  }
  return out;
}

const has = (t: string, re: RegExp) => re.test(t);

export function parseRules(raw: string, knownNames: string[]): Intent {
  const original = raw.trim();
  const t = ' ' + original.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”"]/g, ' ').replace(/(\w)-(\w)/g, '$1 $2').replace(/\s+/g, ' ') + ' ';
  const isQuestion = /\?/.test(original) || has(t, /\b(kya|kitna|kitne|kitni|kaun|kaunse|kaunsa|konse|kab|which|what|how much|how many|show|batao|bataiye|bataye|dikhao|list)\b/);
  const pastTense = has(t, /\b(diye|diya|di thi|kiya tha|kiya|tha|thi|the|liya|liye|gave|paid|received|last year|pichhle|pichle)\b/);
  const customerName = findName(original, knownNames);
  const { amount, total } = extractAmounts(t);
  const dm = findDayMonth(t);
  const stripped = t.replace(/(?:₹|rs\.?)\s*\d[\d,]*|\d[\d,]*\s*(?:rupaye|rupay|rupees?|rs\b|₹)/g, ' ').replace(/\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/g, ' ');
  const { quantity, unit } = extractQuantity(stripped);
  const { item, noun, flavour } = extractItem(t);
  const requirements = extractRequirements(t);
  const base: Intent = { intent: 'unknown', customerName };

  // 1. Customer occasions ("Rahul ka birthday 15 December ko hai")
  const occ = t.match(/\b(birthday|bday|b'day|janamdin|janmdin|janm din|anniversary|saalgirah|salgirah|marriage day)\b/);
  const orderVerb = has(t, /\b(chahiye|order add|order karo|order le|banana hai|bana do|book karo)\b/);
  if (occ && dm && !isQuestion && !orderVerb) {
    const type = /anniversary|saalgirah|salgirah|marriage/.test(occ[1]) ? 'anniversary' : 'birthday';
    const pastCtx = has(t, /\b(last year|pichhle saal|pichle saal|pichhli baar|pichli baar|last time|pehle|previous)\b/);
    return {
      ...base,
      intent: 'save_occasion',
      occasionType: type,
      occasionDay: dm.day,
      occasionMonth: dm.month,
      pastOrder: pastCtx && item ? { item, quantity, unit, requirements } : null,
      preference: pastCtx && requirements.length ? `Prefers ${requirements.map((r) => r.toLowerCase()).join(', ')}` : null,
    };
  }

  // 2. Payments ("Meera ne 500 rupaye advance diye")
  if (amount && !isQuestion && has(t, /\b(advance|diye|diya|de diye|de diya|paid|pay kiye|payment|jama|mil gaye|mila|mile|received|bheje|bheja|transfer|gpay|upi|cash)\b/)) {
    return {
      ...base,
      intent: 'record_payment',
      amount,
      paymentKind: has(t, /\badvance\b/) ? 'advance' : 'payment',
      receivedOn: resolveDate(t, { pastTense: true }),
      orderHint: noun,
    };
  }

  // 3. Questions
  if (isQuestion) {
    if (has(t, /\b(payments?|paise|paisa|baaki|baki|balance|udhaar|udhar|bakaya|dena hai|lene hain|collect)\b/)) return { ...base, intent: 'pending_payments' };
    if (has(t, /\b(week|hafte|hafta|summary)\b/)) return { ...base, intent: 'week_summary' };
    if (customerName && has(t, /\b(previous|pichhla|pichla|pichhli|pichli|last|pehle|history|mangaya|pasand|preference|order)\b/)) return { ...base, intent: 'customer_history' };
    if (has(t, /\b(aaj|today|pending|due|kaam|karna|orders?)\b/)) return { ...base, intent: 'pending_today' };
    if (customerName) return { ...base, intent: 'customer_history' };
    return base;
  }

  // 4. Changes to an existing order ("Meera ke cake ki delivery Saturday kar do")
  const statusWord: Intent['newStatus'] = has(t, /\b(cancel)/) ? 'Cancelled'
    : has(t, /\b(deliver ho gaya|delivered|deliver kar diya|pahuncha diya|pickup ho gaya|le gaye|le gayi)\b/) ? 'Delivered'
    : has(t, /\b(ready ho gaya|ready hai|ban gaya|ban gayi|taiyaar|tayyar)\b/) ? 'Ready'
    : has(t, /\b(shuru|start kar|bana rahi|bana raha|in progress)\b/) ? 'In Progress'
    : null;
  const changeVerb = has(t, /\b(kar do|kardo|karo|kar dijiye|kar dena|change|badal|badlo|update|shift|instead|ab)\b/);
  const isNew = has(t, /\b(naya|new order|order add|add karo|chahiye|enquiry|inquiry)\b/);
  if (customerName && !isNew && (statusWord || (changeVerb && (resolveDate(t) || quantity || flavour || total)))) {
    return {
      ...base,
      intent: 'update_order',
      newStatus: statusWord,
      dueDate: resolveDate(t),
      quantity, unit,
      item: noun && flavour ? item : null,
      details: flavour && !noun ? { flavour } : null,
      totalAmount: total,
      requirements,
      orderHint: noun,
    };
  }

  // 5. Reminders and things to do ("Kal subah Sunita ko delivery ke liye call karna hai")
  if (has(t, /\b(call|phone|yaad dila|remind|reminder|karna hai|lana hai|lena hai|kharidna|buy|bhejna hai|message karna)\b/) && !(item && orderVerb)) {
    let taskTitle = original.replace(/^\s*(kal|aaj|parso)?\s*(subah|shaam|dopahar)?\s*(mujhe|humein)?\s*/i, '');
    if (customerName && has(t, /\b(call|phone)\b/)) {
      taskTitle = `Call ${customerName}` + (has(t, /\bdelivery\b/) ? ' about delivery' : has(t, /\b(payment|paise)\b/) ? ' about payment' : has(t, /\border\b/) ? ' about the order' : '');
    }
    taskTitle = taskTitle.charAt(0).toUpperCase() + taskTitle.slice(1);
    return { ...base, intent: 'create_task', taskTitle: taskTitle.slice(0, 120), dueDate: resolveDate(t), dueTime: resolveTime(t) };
  }

  // 6. New orders and enquiries ("Ek customer ko Saturday tak 2 kg chocolate cake chahiye")
  const enquiry = has(t, /\b(enquiry|inquiry|poocha|puchha|pucha|puchh rahi|puchh raha|price pooch)\b/);
  if (enquiry || (item && has(t, /\b(order|chahiye|banana|bana do|book|mangwana|lena hai|lene hain)\b/))) {
    return {
      ...base,
      intent: 'create_order',
      kind: enquiry ? 'enquiry' : 'order',
      item, quantity, unit, requirements,
      details: flavour ? { flavour: title(flavour) } : null,
      dueDate: resolveDate(t),
      totalAmount: total,
      amount: has(t, /\badvance\b/) ? amount : null,
      paymentKind: has(t, /\badvance\b/) && amount ? 'advance' : null,
    };
  }

  // 7. Preferences ("Riya ko less sugar pasand hai")
  if (customerName && has(t, /\b(pasand|prefer|prefers|likes|allergic|allergy)\b/)) {
    const pref = requirements.length ? `Prefers ${requirements.map((r) => r.toLowerCase()).join(', ')}` : original;
    return { ...base, intent: 'add_preference', preference: pref.slice(0, 120) };
  }
  return base;
}

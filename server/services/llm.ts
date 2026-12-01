// llmService: turns what the owner said into a structured Intent using Google Gemini.
// The model only extracts information. It never writes to the database or calculates money;
// its output is validated with zod and then handled by deterministic code.
import { formatDate, todayISO, weekdayOf } from '../dates.js';
import { IntentSchema, type Intent } from './intents.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_BACKUPS = 'gemini-3.7-flash,gemini-3.8-flash';

// The main model plus backups, tried in order if Google says a model is busy or unavailable.
const modelChain = (): string[] => {
  const main = (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim();
  const backups = (process.env.GEMINI_FALLBACK_MODELS ?? DEFAULT_BACKUPS).split(',').map((m) => m.trim()).filter(Boolean);
  return [main, ...backups.filter((m) => m !== main)];
};

export const llmConfig = () => ({
  provider: process.env.GEMINI_API_KEY ? 'gemini' : null,
  model: modelChain()[0],
});

export interface LlmContext {
  businessCategory: string;
  customers: string[];
  activeOrders: string[];
}

function systemPrompt(ctx: LlmContext) {
  const today = todayISO();
  return `You read short spoken updates from the owner of a small home business in India (category: ${ctx.businessCategory}).
Speech may be Hindi, Marathi, English or a mix (Hinglish), in Roman or Devanagari script, and may contain recognition errors.
Today is ${WEEKDAYS[weekdayOf(today)]}, ${today}.

Return ONLY a JSON object with these keys (omit keys you have no information for; never guess):
- intent: one of create_order | update_order | record_payment | customer_history | pending_today | pending_payments | week_summary | save_occasion | create_task | add_preference | unknown
- customerName: the customer's name in Roman script exactly as said (no honorifics like ji/didi). Omit if no name was said. "Ek customer" means no name.
- kind: "enquiry" if the customer only asked/enquired, otherwise "order"
- item: short lowercase description of the product, e.g. "chocolate cake", "blouse", "gift hamper"
- quantity (number) and unit (kg | g | dozen | pcs | box | m)
- requirements: array of short custom requirements, e.g. ["Less sugar", "Eggless", "Unicorn theme"]
- details: object of category-specific details such as flavour, theme, message, garment, fabric, measurements, recipient, packaging, meal plan
- dueDate: delivery/due date as YYYY-MM-DD, resolved from today's date ("Saturday" = the next Saturday after today; "kal" = tomorrow unless the sentence is about the past)
- dueTime: HH:MM if a time was said
- amount: rupees received in a payment (integer). totalAmount: the full order price if said (integer)
- paymentKind: "advance" or "payment"; receivedOn: YYYY-MM-DD if a payment date was said
- newStatus: one of New | Confirmed | In Progress | Ready | Delivered | Cancelled, if the owner reports a status change
- occasionType: birthday | anniversary | other; occasionDay and occasionMonth as numbers
- pastOrder: {item, quantity, unit, requirements} when the owner describes what the customer ordered in the past
- preference: a lasting customer preference, e.g. "Prefers less sugar"
- taskTitle: a short imperative to-do, e.g. "Call Sunita about delivery"
- orderHint: product word that identifies which existing order is meant, e.g. "cake"

Use update_order when the owner changes an existing order (date, quantity, flavour, price, status).
Use customer_history for questions about a customer's previous orders or preferences.
Use pending_today for questions about today's or pending work, week_summary for this week.

Known customers: ${ctx.customers.slice(0, 80).join(', ') || 'none yet'}.
Open orders: ${ctx.activeOrders.slice(0, 40).join('; ') || 'none'}.`;
}

class ModelUnavailable extends Error {}

// One request to one model. Throws ModelUnavailable when trying another model could help.
async function askModel(model: string, key: string, system: string, text: string): Promise<string> {
  const base = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com';
  let res: Response;
  try {
    res = await fetch(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });
  } catch (e) {
    throw new ModelUnavailable(`${model}: ${(e as Error).message}`);
  }
  if (res.ok) {
    const data: any = await res.json();
    return data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || '';
  }
  const detail = (await res.text()).slice(0, 200);
  // Busy, rate-limited or no longer offered: another model may still work.
  if ([404, 429, 500, 502, 503, 504].includes(res.status)) throw new ModelUnavailable(`${model} returned ${res.status}: ${detail}`);
  // Bad key, bad request: another model will not help.
  throw new Error(`Gemini returned ${res.status}: ${detail}`);
}

export async function understandWithLlm(text: string, ctx: LlmContext): Promise<Intent> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('Gemini is not configured');
  const system = systemPrompt(ctx);
  const problems: string[] = [];
  for (const model of modelChain()) {
    try {
      const out = await askModel(model, key, system, text);
      const json = JSON.parse(out.replace(/^```(?:json)?|```$/g, '').trim());
      const parsed = IntentSchema.safeParse(json);
      if (!parsed.success) throw new ModelUnavailable(`${model} output did not match the expected shape: ` + parsed.error.issues.map((i) => i.path.join('.')).join(', '));
      return parsed.data;
    } catch (e) {
      if (!(e instanceof ModelUnavailable) && !(e instanceof SyntaxError)) throw e;
      problems.push((e as Error).message);
    }
  }
  throw new Error('No Gemini model answered: ' + problems.join(' | '));
}

export const describeOrderForLlm = (o: { customer: { name: string } | null; title: string; due_date: string | null; status: string }) =>
  `${o.customer?.name || 'no customer'}: ${o.title}${o.due_date ? ` due ${formatDate(o.due_date)}` : ''} (${o.status})`;

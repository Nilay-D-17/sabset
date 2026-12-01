import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { z, ZodError } from 'zod';
import { get } from './db.js';
import { isValidDayMonth } from './dates.js';
import * as B from './services/business.js';
import { aiBudget, confirmProposal, EXAMPLES, handleMessage, previewProposal, recentMessages } from './services/assistant.js';
import { isoDate } from './services/intents.js';
import { llmConfig } from './services/llm.js';
import { LIMIT_MESSAGE, overLimit } from './limits.js';
import { ProviderError, speechConfig, synthesize, transcribe } from './services/speech.js';
import { seedDemo, startFresh } from './seed.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

// First run: fill the database with the demo bakery so the app is alive immediately.
if (!get(`SELECT id FROM business WHERE id=1`)) seedDemo();

const app = express();
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1); // behind a host such as Render, so visitors are told apart by IP
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));

const id = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n <= 0) throw new B.Invalid('Invalid id');
  return n;
};
const phone = z.string().trim().regex(/^[+\d][\d\s-]{6,15}$/, 'Enter a valid phone number').nullish().or(z.literal(''));

// ---------- config & business ----------
app.get('/api/config', (_req, res) => {
  const s = speechConfig();
  const l = llmConfig();
  res.json({
    business: B.getBusiness(),
    providers: {
      llm: l.provider ? { name: 'Google Gemini', model: l.model } : null,
      stt: s.stt ? { name: 'Sarvam AI', model: s.sttModel } : null,
      tts: s.tts ? { name: 'Sarvam AI', model: s.ttsModel } : null,
    },
    examples: EXAMPLES,
    statuses: B.STATUSES,
  });
});

const BusinessInput = z.object({
  owner_name: z.string().trim().min(1, 'Enter your name').max(60),
  business_name: z.string().trim().min(1, 'Enter your business name').max(80),
  category: z.enum(B.CATEGORIES),
  language: z.enum(B.LANGUAGES),
});
app.put('/api/business', (req, res) => {
  const input = BusinessInput.parse(req.body);
  B.upsertBusiness(input);
  B.logActivity('business', 'Updated business profile');
  res.json(B.getBusiness());
});
app.patch('/api/business/settings', (req, res) => {
  const input = z.object({ language: z.enum(B.LANGUAGES).optional(), speak_replies: z.boolean().optional(), onboarded: z.boolean().optional() }).parse(req.body);
  res.json(B.updateBusinessSettings(input));
});
app.post('/api/business/reset', (req, res) => {
  const { mode } = z.object({ mode: z.enum(['demo', 'fresh']) }).parse(req.body);
  if (mode === 'demo') {
    seedDemo();
    B.updateBusinessSettings({ onboarded: true });
  } else startFresh(BusinessInput.parse(req.body.business));
  res.json(B.getBusiness());
});

app.get('/api/home', (_req, res) => res.json(B.homeSummary()));
app.get('/api/activity', (_req, res) => res.json(B.recentActivity(30)));

// ---------- customers ----------
app.get('/api/customers', (req, res) => res.json(B.listCustomers(typeof req.query.q === 'string' ? req.query.q : undefined)));
app.get('/api/customers/:id', (req, res) => res.json(B.getCustomerDetail(id(req))));
const CustomerInput = z.object({ name: z.string().trim().min(1, 'Enter a name').max(60), phone, notes: z.string().max(500).nullish() });
app.post('/api/customers', (req, res) => {
  const input = CustomerInput.parse(req.body);
  const dupes = B.findCustomersByName(input.name).filter((c) => B.normalizeName(c.name) === B.normalizeName(input.name));
  if (dupes.length && !req.query.force) return res.status(409).json({ error: `${dupes[0].name} is already in your customers.`, existing_id: dupes[0].id });
  res.status(201).json({ id: B.createCustomer({ name: input.name, phone: input.phone || null, notes: input.notes }) });
});
app.patch('/api/customers/:id', (req, res) => {
  B.updateCustomer(id(req), CustomerInput.partial().parse(req.body));
  res.json(B.getCustomerDetail(id(req)));
});
app.post('/api/customers/:id/preferences', (req, res) => {
  B.addPreference(id(req), z.object({ text: z.string().trim().min(1, 'Write the preference').max(120) }).parse(req.body).text);
  res.status(201).json(B.getCustomerDetail(id(req)));
});
app.delete('/api/preferences/:id', (req, res) => { B.deletePreference(id(req)); res.json({ ok: true }); });
app.post('/api/customers/:id/occasions', (req, res) => {
  const input = z.object({ type: z.enum(['birthday', 'anniversary', 'other']), label: z.string().trim().max(40).nullish(), day: z.number().int(), month: z.number().int() }).parse(req.body);
  if (!isValidDayMonth(input.day, input.month)) throw new B.Invalid('That date does not exist');
  const r = B.addOccasion(id(req), input);
  res.status(r.created ? 201 : 200).json(B.getCustomerDetail(id(req)));
});
app.delete('/api/occasions/:id', (req, res) => { B.deleteOccasion(id(req)); res.json({ ok: true }); });

// ---------- orders ----------
app.get('/api/orders', (req, res) => res.json(B.listOrders(String(req.query.filter || 'all'))));
app.get('/api/orders/:id', (req, res) => res.json(B.getOrderDetail(id(req))));
const OrderPatch = z.object({
  item: z.string().trim().min(1).max(80).optional(),
  quantity: z.number().positive().max(100000).nullable().optional(),
  unit: z.string().trim().max(20).nullable().optional(),
  due_date: isoDate().nullable().optional(),
  status: z.enum(B.STATUSES).optional(),
  total_amount: z.number().int().positive().nullable().optional(),
  kind: z.enum(['order', 'enquiry']).optional(),
  notes: z.string().max(500).nullable().optional(),
  details: z.record(z.string().max(120)).optional(),
  add_requirements: z.array(z.string().trim().min(1).max(120)).optional(),
  remove_requirement_ids: z.array(z.number().int()).optional(),
});
app.patch('/api/orders/:id', (req, res) => {
  B.updateOrder(id(req), OrderPatch.parse(req.body), 'Edited in the app');
  res.json(B.getOrderDetail(id(req)));
});
app.delete('/api/orders/:id', (req, res) => { B.deleteOrder(id(req)); res.json({ ok: true }); });
app.post('/api/orders/:id/payments', (req, res) => {
  const input = z.object({ amount: z.number().int('Use whole rupees').positive('Amount must be above zero').max(10_000_000), kind: z.enum(['advance', 'payment']), received_on: isoDate().optional() }).parse(req.body);
  B.recordPayment({ order_id: id(req), customer_id: null, ...input });
  res.status(201).json(B.getOrderDetail(id(req)));
});
app.delete('/api/payments/:id', (req, res) => { B.deletePayment(id(req)); res.json({ ok: true }); });
app.get('/api/payments/pending', (_req, res) => res.json(B.pendingPayments()));

// ---------- tasks & follow-ups ----------
app.get('/api/tasks', (_req, res) => res.json(B.listTasks()));
app.post('/api/tasks', (req, res) => {
  const input = z.object({ title: z.string().trim().min(1, 'Describe the task').max(120), due_date: isoDate().nullish(), due_time: z.string().regex(/^\d{2}:\d{2}$/).nullish(), customer_id: z.number().int().nullish() }).parse(req.body);
  res.status(201).json({ id: B.createTask(input) });
});
app.patch('/api/tasks/:id', (req, res) => {
  B.setTaskDone(id(req), z.object({ done: z.boolean() }).parse(req.body).done);
  res.json({ ok: true });
});
app.delete('/api/tasks/:id', (req, res) => { B.deleteTask(id(req)); res.json({ ok: true }); });
app.get('/api/followups', (req, res) => res.json(B.listFollowups(req.query.scope === 'all' ? 'all' : 'upcoming')));
app.patch('/api/followups/:id', (req, res) => {
  B.setFollowupStatus(id(req), z.object({ status: z.enum(['done', 'dismissed', 'upcoming']) }).parse(req.body).status);
  res.json({ ok: true });
});

// ---------- assistant ----------
app.get('/api/assistant/messages', (_req, res) => res.json(recentMessages()));
app.post('/api/assistant/message', async (req, res) => {
  const input = z.object({ text: z.string().max(1000), context: z.unknown().optional() }).parse(req.body);
  const aiAllowed = !llmConfig().provider || !overLimit('llm', req.ip || 'unknown');
  res.json(await aiBudget.run({ aiAllowed }, () => handleMessage(input.text, input.context ?? undefined)));
});
app.post('/api/assistant/preview', (req, res) => res.json(previewProposal(req.body.proposal)));
app.post('/api/assistant/confirm', (req, res) => res.json(confirmProposal(req.body.proposal)));

app.post('/api/stt', express.raw({ type: () => true, limit: '15mb' }), async (req, res) => {
  if (overLimit('stt', req.ip || 'unknown')) return res.status(429).json({ error: LIMIT_MESSAGE });
  const audio = req.body as Buffer;
  if (!Buffer.isBuffer(audio) || audio.length < 1000) return res.status(400).json({ error: 'The recording was empty. Hold the mic a little longer and try again.' });
  const lang = B.getBusiness()?.language || 'hinglish';
  res.json(await transcribe(audio, String(req.headers['content-type'] || 'audio/webm'), lang));
});
app.post('/api/tts', async (req, res) => {
  if (overLimit('tts', req.ip || 'unknown')) return res.status(429).json({ error: LIMIT_MESSAGE });
  const { text } = z.object({ text: z.string().min(1).max(2500) }).parse(req.body);
  const audio = await synthesize(text, B.getBusiness()?.language || 'hinglish');
  res.set('content-type', 'audio/wav').send(audio);
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// ---------- web app ----------
const webDir = path.resolve('dist/web');
if (fs.existsSync(webDir)) {
  app.use(express.static(webDir, { index: false, maxAge: '1h' }));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(webDir, 'index.html')));
}

// ---------- errors ----------
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) return res.status(400).json({ error: err.issues[0]?.message || 'Invalid input', issues: err.issues });
  if (err instanceof B.NotFound) return res.status(404).json({ error: err.message });
  if (err instanceof B.Invalid) return res.status(400).json({ error: err.message });
  if (err instanceof ProviderError) {
    console.warn('[provider]', err.message);
    return res.status(err.status).json({ error: err.status === 503 ? err.message : 'The speech service did not respond. Try again, or type instead.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server. Your data has not been changed.' });
});

app.listen(PORT, HOST, () => {
  const l = llmConfig();
  const s = speechConfig();
  console.log(`SabSet is running on http://${HOST}:${PORT}`);
  console.log(`  Understanding: ${l.provider ? `Gemini (${l.model})` : 'demo mode (no GEMINI_API_KEY)'}`);
  console.log(`  Voice: ${s.stt ? `Sarvam (${s.sttModel}, ${s.ttsModel})` : 'browser speech (no SARVAM_API_KEY)'}`);
});

import { z } from 'zod';
import { isValidISODate } from '../dates.js';
import { STATUSES } from './business.js';

export const INTENTS = [
  'create_order', 'update_order', 'record_payment', 'customer_history', 'pending_today',
  'pending_payments', 'week_summary', 'save_occasion', 'create_task', 'add_preference', 'unknown',
] as const;

// Language models sometimes return numbers as strings; accept "500" but nothing else.
const num = () => z.preprocess((v) => (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v.replace(/,/g, ''))) ? Number(v.replace(/,/g, '')) : v), z.number());
const rupee = () => num().pipe(z.number().int().positive().max(10_000_000));
export const isoDate = () => z.string().refine(isValidISODate, 'Expected a date as YYYY-MM-DD');
const str = (max: number) => z.string().trim().min(1).max(max);

export const IntentSchema = z.object({
  intent: z.enum(INTENTS),
  customerName: str(60).nullish(),
  kind: z.enum(['order', 'enquiry']).nullish(),
  item: str(80).nullish(),
  quantity: num().pipe(z.number().positive().max(100000)).nullish(),
  unit: str(20).nullish(),
  requirements: z.array(str(120)).max(10).nullish(),
  details: z.record(z.string().max(120)).nullish(),
  dueDate: isoDate().nullish(),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/).nullish(),
  amount: rupee().nullish(),
  totalAmount: rupee().nullish(),
  paymentKind: z.enum(['advance', 'payment']).nullish(),
  receivedOn: isoDate().nullish(),
  newStatus: z.enum(STATUSES).nullish(),
  occasionType: z.enum(['birthday', 'anniversary', 'other']).nullish(),
  occasionLabel: str(40).nullish(),
  occasionDay: num().pipe(z.number().int().min(1).max(31)).nullish(),
  occasionMonth: num().pipe(z.number().int().min(1).max(12)).nullish(),
  pastOrder: z
    .object({ item: str(80), quantity: num().pipe(z.number().positive()).nullish(), unit: str(20).nullish(), requirements: z.array(str(120)).nullish() })
    .nullish(),
  preference: str(120).nullish(),
  taskTitle: str(120).nullish(),
  orderHint: str(40).nullish(),
});
export type Intent = z.infer<typeof IntentSchema>;

const customerRef = z.object({ id: z.number().int().positive().nullable(), newName: str(60).nullable() });

export const ProposalSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_order'),
    source: z.string().max(1000),
    customer: customerRef,
    kind: z.enum(['order', 'enquiry']),
    item: str(80),
    quantity: z.number().positive().max(100000).nullable(),
    unit: str(20).nullable(),
    dueDate: isoDate().nullable(),
    totalAmount: z.number().int().positive().nullable(),
    advance: z.number().int().positive().nullable(),
    requirements: z.array(str(120)).max(10),
    details: z.record(z.string().max(120)),
  }),
  z.object({
    action: z.literal('update_order'),
    source: z.string().max(1000),
    orderId: z.number().int().positive(),
    set: z
      .object({
        due_date: isoDate().nullable().optional(),
        quantity: z.number().positive().nullable().optional(),
        unit: str(20).nullable().optional(),
        item: str(80).optional(),
        total_amount: z.number().int().positive().nullable().optional(),
        status: z.enum(STATUSES).optional(),
      })
      .strict(),
    addRequirements: z.array(str(120)).max(10),
  }),
  z.object({
    action: z.literal('record_payment'),
    source: z.string().max(1000),
    orderId: z.number().int().positive().nullable(),
    customerId: z.number().int().positive().nullable(),
    amount: z.number().int().positive().max(10_000_000),
    kind: z.enum(['advance', 'payment']),
    receivedOn: isoDate(),
  }),
  z.object({
    action: z.literal('save_occasion'),
    source: z.string().max(1000),
    customer: customerRef,
    type: z.enum(['birthday', 'anniversary', 'other']),
    label: str(40).nullable(),
    day: z.number().int().min(1).max(31),
    month: z.number().int().min(1).max(12),
    pastOrder: z.object({ item: str(80), quantity: z.number().positive().nullable(), unit: str(20).nullable(), requirements: z.array(str(120)) }).nullable(),
    preference: str(120).nullable(),
  }),
  z.object({
    action: z.literal('create_task'),
    source: z.string().max(1000),
    title: str(120),
    dueDate: isoDate().nullable(),
    dueTime: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
    customerId: z.number().int().positive().nullable(),
    orderId: z.number().int().positive().nullable(),
  }),
  z.object({
    action: z.literal('add_preference'),
    source: z.string().max(1000),
    customerId: z.number().int().positive(),
    text: str(120),
  }),
]);
export type Proposal = z.infer<typeof ProposalSchema>;

export const ContextSchema = z.object({
  intent: IntentSchema,
  awaiting: z.enum(['customer', 'customer_choice', 'order_choice', 'item', 'amount', 'date']),
  source: z.string().max(1000),
  customerId: z.number().int().positive().nullish(),
  orderId: z.number().int().positive().nullish(),
  allowNoCustomer: z.boolean().optional(),
  understoodBy: z.enum(['ai', 'rules']).optional(),
});
export type Context = z.infer<typeof ContextSchema>;

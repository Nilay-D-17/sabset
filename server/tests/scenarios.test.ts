// End-to-end tests of the assistant in demo mode (no API keys), using a throwaway database and a fixed date.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabset-test-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.SABSET_TODAY = '2026-11-30'; // a Monday
delete process.env.GEMINI_API_KEY;
delete process.env.SARVAM_API_KEY;

let A: typeof import('../services/assistant.js');
let B: typeof import('../services/business.js');
let db: typeof import('../db.js');

before(async () => {
  db = await import('../db.js');
  B = await import('../services/business.js');
  const seed = await import('../seed.js');
  A = await import('../services/assistant.js');
  seed.seedDemo();
});

const count = (sql: string, ...p: any[]) => Number(db.get(sql, ...p).n);

test('Scenario 1: new order without a name asks for the customer, then saves', async () => {
  const before = count(`SELECT COUNT(*) n FROM orders`);
  const r1 = await A.handleMessage('Ek customer ko Saturday tak 2 kg chocolate cake chahiye, less sugar. Order add karo.');
  assert.equal(r1.type, 'clarify');
  assert.equal(r1.context?.awaiting, 'customer');
  const r2 = await A.handleMessage('Neha', r1.context);
  assert.equal(r2.type, 'proposal');
  const p = r2.proposal as any;
  assert.equal(p.action, 'create_order');
  assert.equal(p.item, 'chocolate cake');
  assert.equal(p.quantity, 2);
  assert.equal(p.unit, 'kg');
  assert.equal(p.dueDate, '2026-12-05');
  assert.deepEqual(p.requirements, ['Less sugar']);
  assert.equal(p.totalAmount, null, 'amount was not said, so it must stay unknown');
  assert.equal(p.customer.newName, 'Neha');
  const done = A.confirmProposal(p);
  assert.equal(done.type, 'done');
  assert.equal(count(`SELECT COUNT(*) n FROM orders`), before + 1);
  const o = B.listOrders('active').find((x) => x.customer?.name === 'Neha')!;
  assert.equal(o.title, '2 kg chocolate cake');
  assert.equal(o.balance, null);
});

test('Scenario 2: customer history is grounded in saved records', async () => {
  const r = await A.handleMessage('Riya ka previous order kya tha?');
  assert.equal(r.type, 'answer');
  assert.match(r.text, /Riya Sharma/);
  assert.match(r.text, /1 kg chocolate cake/);
  assert.match(r.text, /less sugar/);
});

test('Scenario 3: updating Meera’s cake changes the existing order, no duplicate', async () => {
  const before = count(`SELECT COUNT(*) n FROM orders WHERE customer_id=(SELECT id FROM customers WHERE name='Meera Joshi')`);
  const r = await A.handleMessage('Meera ke cake ki delivery Saturday kar do.');
  assert.equal(r.type, 'proposal');
  const p = r.proposal as any;
  assert.equal(p.action, 'update_order');
  assert.equal(p.set.due_date, '2026-12-05');
  A.confirmProposal(p);
  assert.equal(count(`SELECT COUNT(*) n FROM orders WHERE customer_id=(SELECT id FROM customers WHERE name='Meera Joshi')`), before);
  const o = B.getOrderDetail(p.orderId);
  assert.equal(o.due_date, '2026-12-05');
  assert.equal(o.changes[0].field, 'due_date');
  assert.equal(o.changes[0].old_value, 'Thu, 3 Dec');
});

test('Scenario 4: today’s pending work', async () => {
  const r = await A.handleMessage('Aaj kaunse orders pending hain?');
  assert.equal(r.type, 'answer');
  assert.match(r.text, /Anjali Mehta/);
  assert.match(r.text, /2 dozen cupcakes/);
});

test('Scenario 5: payment updates the balance with exact arithmetic', async () => {
  const r = await A.handleMessage('Meera ne 500 rupaye advance diye.');
  assert.equal(r.type, 'proposal');
  const p = r.proposal as any;
  assert.equal(p.amount, 500);
  assert.equal(p.kind, 'advance');
  assert.ok(r.slip!.rows.some((row) => row.label === 'Balance after' && row.value === '₹900'));
  A.confirmProposal(p);
  const o = B.getOrderDetail(p.orderId);
  assert.equal(o.paid, 500);
  assert.equal(o.balance, 900);
  // Saying it again is flagged as a possible duplicate.
  const again = await A.handleMessage('Meera ne 500 rupaye advance diye.');
  assert.match(again.slip!.warning || '', /already recorded/);
});

test('Scenario 6: occasion creates Rahul, keeps last order context, and surfaces a follow-up', async () => {
  const r = await A.handleMessage('Rahul ka birthday 15 December ko hai. Last year usne 1 kg less-sugar chocolate cake order kiya tha.');
  assert.equal(r.type, 'proposal');
  const p = r.proposal as any;
  assert.equal(p.action, 'save_occasion');
  assert.equal(p.customer.newName, 'Rahul');
  assert.equal(p.day, 15);
  assert.equal(p.month, 12);
  assert.equal(p.pastOrder.item, 'chocolate cake');
  assert.deepEqual(p.pastOrder.requirements, ['Less sugar']);
  A.confirmProposal(p);
  const f = B.listFollowups('upcoming').find((x) => x.customer_name === 'Rahul')!;
  assert.ok(f, 'follow-up should appear');
  assert.equal(f.occasion_date, '2026-12-15');
  assert.equal(f.last_order?.title, '1 kg chocolate cake');
  assert.equal(f.last_order?.total_amount, null, 'no invented amount');
  B.setFollowupStatus(f.id, 'done');
  assert.ok(!B.listFollowups('upcoming').some((x) => x.id === f.id));
  // Repeating the sentence must not create a second Rahul or occasion.
  const again = await A.handleMessage('Rahul ka birthday 15 December ko hai.');
  A.confirmProposal(again.proposal);
  assert.equal(count(`SELECT COUNT(*) n FROM customers WHERE name='Rahul'`), 1);
  assert.equal(count(`SELECT COUNT(*) n FROM occasions WHERE customer_id=(SELECT id FROM customers WHERE name='Rahul')`), 1);
});

test('Tasks: "kal subah Sunita ko call" becomes a dated to-do linked to Sunita', async () => {
  const r = await A.handleMessage('Kal subah mujhe Sunita ko delivery ke liye call karna hai.');
  assert.equal(r.type, 'proposal');
  const p = r.proposal as any;
  assert.equal(p.title, 'Call Sunita about delivery');
  assert.equal(p.dueDate, '2026-12-01');
  assert.equal(p.dueTime, '10:00');
  assert.ok(p.customerId);
});

test('Ambiguity: two customers with the same first name triggers a question', async () => {
  B.createCustomer({ name: 'Meera Patel' });
  const r = await A.handleMessage('Meera ne 200 rupaye diye.');
  assert.equal(r.type, 'clarify');
  assert.equal(r.options?.length, 2);
  const pick = r.options!.find((o) => o.label === 'Meera Joshi')!;
  const r2 = await A.handleMessage(pick.value, r.context);
  assert.equal(r2.type, 'proposal');
});

test('Unknown customer is never invented for retrieval', async () => {
  const r = await A.handleMessage('Zoya ka previous order kya tha?');
  assert.match(r.text, /Zoya/);
  assert.equal(r.type, 'answer');
  assert.equal(count(`SELECT COUNT(*) n FROM customers WHERE name='Zoya'`), 0);
});

test('Payments pending distinguishes unknown amounts from zero', async () => {
  const r = await A.handleMessage('Kaunse payments pending hain?');
  assert.match(r.text, /no amount recorded|record nahi/);
});

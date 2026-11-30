// Demo data for "Priya's Bake House". All dates are relative to today so the demo always looks current.
import { clearAll, run } from './db.js';
import { addDays, todayISO } from './dates.js';
import { addOccasion, addPreference, createCustomer, createOrder, createTask, logActivity, recordPayment, upsertBusiness } from './services/business.js';

export function seedDemo() {
  clearAll();
  const T = todayISO();
  const d = (n: number) => addDays(T, n);

  upsertBusiness({ owner_name: 'Priya', business_name: "Priya's Bake House", category: 'baker', language: 'hinglish', is_demo: true, onboarded: false });

  const riya = createCustomer({ name: 'Riya Sharma', phone: '9820145678' });
  const meera = createCustomer({ name: 'Meera Joshi', phone: '9819022334' });
  const pooja = createCustomer({ name: 'Pooja Kulkarni', phone: '9930011223' });
  const anjali = createCustomer({ name: 'Anjali Mehta', phone: '9769088776' });
  const sunita = createCustomer({ name: 'Sunita Rao', phone: '9833055667' });
  const kavya = createCustomer({ name: 'Kavya Iyer', phone: '9987033445' });
  const farhan = createCustomer({ name: 'Farhan Shaikh', phone: '9867012345' });

  // Riya: one delivered order, with a saved preference.
  const r1 = createOrder({ customer_id: riya, kind: 'order', item: 'chocolate cake', quantity: 1, unit: 'kg', due_date: d(-16), status: 'Delivered', total_amount: 1100, requirements: ['Less sugar'], details: { flavour: 'Chocolate', theme: 'Simple white cream' } });
  recordPayment({ order_id: r1, customer_id: riya, amount: 1100, kind: 'payment', received_on: d(-16) });
  addPreference(riya, 'Prefers less sugar');

  // Meera: an active birthday cake (amount known, nothing paid yet) and an older delivered order.
  const m0 = createOrder({ customer_id: meera, kind: 'order', item: 'vanilla cupcakes', quantity: 12, unit: 'pcs', due_date: d(-58), status: 'Delivered', total_amount: 600, requirements: [] });
  recordPayment({ order_id: m0, customer_id: meera, amount: 600, kind: 'payment', received_on: d(-58) });
  createOrder({ customer_id: meera, kind: 'order', item: 'chocolate truffle cake', quantity: 1, unit: 'kg', due_date: d(3), status: 'Confirmed', total_amount: 1400, requirements: ['Name on cake: Anaya', 'Pink and white theme'], details: { flavour: 'Chocolate truffle', theme: 'Pink and white', message: 'Happy Birthday Anaya' } });

  // Pooja: in progress, part paid.
  const p1 = createOrder({ customer_id: pooja, kind: 'order', item: 'black forest cake', quantity: 2, unit: 'kg', due_date: d(1), status: 'In Progress', total_amount: 1800, requirements: ['Eggless'], details: { flavour: 'Black forest' } });
  recordPayment({ order_id: p1, customer_id: pooja, amount: 500, kind: 'advance', received_on: d(-3) });

  // Anjali: due today, ready, half paid.
  const a1 = createOrder({ customer_id: anjali, kind: 'order', item: 'cupcakes', quantity: 2, unit: 'dozen', due_date: T, status: 'Ready', total_amount: 960, requirements: ['Unicorn theme toppers'], details: { theme: 'Unicorn' } });
  recordPayment({ order_id: a1, customer_id: anjali, amount: 480, kind: 'advance', received_on: d(-2) });

  // Sunita: new order with no price agreed yet (shows "amount not recorded", never zero).
  createOrder({ customer_id: sunita, kind: 'order', item: 'pineapple cake', quantity: 1, unit: 'kg', due_date: d(2), status: 'New', total_amount: null, requirements: ['Eggless'] });

  // Kavya: last year's anniversary cake and an anniversary coming up.
  const k1 = createOrder({ customer_id: kavya, kind: 'order', item: 'red velvet heart cake', quantity: 1, unit: 'kg', due_date: d(-359), status: 'Delivered', total_amount: 1500, requirements: ['Heart shape'], details: { flavour: 'Red velvet' } });
  recordPayment({ order_id: k1, customer_id: kavya, amount: 1500, kind: 'payment', received_on: d(-359) });
  addPreference(kavya, 'Loves red velvet');
  const kOcc = new Date(d(6) + 'T00:00:00Z');
  addOccasion(kavya, { type: 'anniversary', month: kOcc.getUTCMonth() + 1, day: kOcc.getUTCDate() });

  // Farhan: an enquiry, not yet an order.
  createOrder({ customer_id: farhan, kind: 'enquiry', item: 'brownies', quantity: 30, unit: 'pcs', due_date: d(10), status: 'New', total_amount: null, requirements: ['Office party', 'Individually packed'] });

  createTask({ title: 'Buy whipping cream for Pooja’s cake', due_date: T, due_time: '11:00', customer_id: pooja });
  createTask({ title: 'Confirm cake design with Meera', due_date: d(1), customer_id: meera });

  run(`DELETE FROM activity`);
  logActivity('payment', 'Advance of ₹500 from Pooja Kulkarni', 'customer', pooja);
  logActivity('order', 'New order: 1 kg pineapple cake for Sunita Rao', 'customer', sunita);
  logActivity('order', 'New enquiry: 30 brownies for Farhan Shaikh', 'customer', farhan);
}

export function startFresh(input: { owner_name: string; business_name: string; category: string; language: string }) {
  clearAll();
  upsertBusiness({ ...input, is_demo: false, onboarded: true });
  logActivity('business', `Set up ${input.business_name}`);
}

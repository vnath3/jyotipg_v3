// Rent: monthly status, reminders, arrears, payments and move-out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { buildRent, dueDate, monthStatus, reminderFor, addMonths, RENT_COLUMNS } from '../lib/leads/rent.mjs';
import { validateRentPayment, validateMoveOut } from '../lib/leads/validate.mjs';
import { createFileStore } from '../lib/leads/store.mjs';
import { createFileDocStore } from '../lib/leads/docs.mjs';
import { handleAdmin, limiters } from '../lib/leads/handlers.mjs';
import { createLimiter } from '../lib/leads/auth.mjs';
import { ENROLL_COLUMNS } from '../lib/leads/config.mjs';

const at = day => new Date(day + 'T06:30:00Z'); // 12:00 IST
const res = (over = {}) => ({ id: 'r1', status: 'approved', name: 'Asha', phone: '9800000001', parent_phone: '9800000002', bed_id: 'R1-A',
  rent: '5000', deposit: '5000', rent_due_day: '5', move_in_date: '2026-10-05', reviewed_at: '2026-10-01T05:00:00Z', ...over });
const pay = (month, amount = '5000', id = month) => ({ id, enrollment_id: 'r1', month, amount, paid_on: month + '-05', method: 'upi' });

test('due dates clamp to the month end; months roll over the year', () => {
  assert.equal(dueDate('2027-02', 31), '2027-02-28');
  assert.equal(dueDate('2028-02', 30), '2028-02-29');
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
});

test('month status and the matching reminder', () => {
  const s = (today, paid = 0) => monthStatus('2026-12-05', paid, 5000, today);
  assert.equal(s('2026-12-01').status, 'upcoming');
  assert.equal(s('2026-12-02').status, 'due_soon');
  assert.equal(s('2026-12-05').status, 'due_today');
  assert.deepEqual(s('2026-12-07'), { status: 'late', days: 2 });
  assert.deepEqual(s('2026-12-12'), { status: 'very_late', days: 7 });
  assert.equal(s('2026-12-20', 5000).status, 'paid');
  assert.equal(reminderFor('due_soon', 3), 'before');
  assert.equal(reminderFor('due_today', 0), 'due');
  assert.equal(reminderFor('late', 2), 'due');
  assert.equal(reminderFor('late', 4), 'late3');
  assert.equal(reminderFor('very_late', 9), 'late7');
  assert.equal(reminderFor('paid', 0), null);
});

test('paid up resident shows the next due date', () => {
  const r = buildRent([res()], [pay('2026-10'), pay('2026-11')], at('2026-11-20'));
  const a = r.residents[0];
  assert.equal(a.status, 'paid');
  assert.equal(a.owed, 0);
  assert.deepEqual(a.next_due, { month: '2026-12', due: '2026-12-05', owed: 5000 });
  assert.equal(r.summary.paid, 1);
});

test('unpaid months add up as arrears; the worst one sets the status', () => {
  const r = buildRent([res()], [pay('2026-10'), pay('2026-11', '2000')], at('2026-12-13'));
  const a = r.residents[0];
  assert.equal(a.status, 'very_late');
  assert.equal(a.reminder, 'late7');
  assert.equal(a.owed, 3000 + 5000);
  assert.deepEqual(a.unpaid_months.map(m => [m.month, m.owed]), [['2026-11', 3000], ['2026-12', 5000]]);
  assert.equal(r.summary.late, 1);
  assert.equal(r.summary.owed, 8000);
});

test('residents already living here start being tracked from approval, not years back', () => {
  const r = buildRent([res({ move_in_date: '2025-06-10', reviewed_at: '2026-12-01T05:00:00Z', rent_due_day: '10' })], [], at('2026-12-08'));
  const a = r.residents[0];
  assert.deepEqual(a.unpaid_months.map(m => m.month), ['2026-12']);
  assert.equal(a.status, 'due_soon');
  assert.equal(a.reminder, 'before');
});

test('after move-out no new months are owed; pending and rejected forms are ignored', () => {
  const r = buildRent([res({ moved_out_at: '2026-11-20', deposit_outcome: 'adjusted' }), res({ id: 'p1', status: 'pending' })], [pay('2026-10'), pay('2026-11')], at('2027-01-10'));
  assert.equal(r.residents.length, 1);
  assert.equal(r.residents[0].status, 'moved_out');
  assert.equal(r.residents[0].owed, 0);
  assert.equal(r.summary.residents, 0);
});

test('payment and move-out validation', () => {
  assert.equal(validateRentPayment({ enrollment_id: 'r1', month: '2026-13', amount: 5000, paid_on: '2026-12-05', method: 'upi' }).ok, false);
  assert.equal(validateRentPayment({ enrollment_id: 'r1', month: '2026-12', amount: 0, paid_on: '2026-12-05', method: 'upi' }).ok, false);
  assert.equal(validateRentPayment({ enrollment_id: 'r1', month: '2026-12', amount: '₹5,000', paid_on: '2026-12-05', method: 'gpay' }).ok, false);
  const ok = validateRentPayment({ enrollment_id: 'r1', month: '2026-12', amount: '₹5,000', paid_on: '2026-12-05', method: 'cash' });
  assert.deepEqual([ok.ok, ok.value.amount], [true, '5000']);
  assert.equal(validateMoveOut({ id: 'r1', date: '2026-12-31', deposit_outcome: 'returned' }).value.delete_docs, true);
  assert.equal(validateMoveOut({ id: 'r1', date: '2026-12-31', deposit_outcome: 'lost' }).ok, false);
});

const sha256 = t => createHash('sha256').update(t).digest('hex');
const env = { ADMIN_PASSWORD_SHA256: sha256('pw-123456'), SESSION_SECRET: 'q'.repeat(40) };
const SITE = 'https://jyotipg.netlify.app';
const post = (route, body, cookie) => new Request(SITE + '/api/admin/' + route, { method: 'POST', headers: { 'content-type': 'application/json', origin: SITE, 'x-requested-with': 'fetch', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });

test('admin: record a payment, undo it, move out frees the bed and deletes photos', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'jp-rent-'));
  const store = createFileStore(dir), docs = createFileDocStore(path.join(dir, 'docs'));
  limiters.login = createLimiter(5, 900000);
  const cookie = (await handleAdmin(post('login', { password: 'pw-123456' }), { store, env })).headers.get('set-cookie').split(';')[0];
  await store.addEnrollment({ ...res({ lead_id: 'L1', docs: 'aadhaar' }), created_at: '2026-10-01' });
  await docs.put('r1/aadhaar', new Uint8Array([0xff, 0xd8, 0xff, 1]), 'image/jpeg');
  await store.putBed({ bed_id: 'R1-A', room: 'R1', status: 'occupied', lead_id: 'L1', resident: 'Asha' });
  const ctx = { store, docs, env };

  assert.equal((await handleAdmin(post('rent-pay', { enrollment_id: 'zz', month: '2026-12', amount: 5000, paid_on: '2026-12-05', method: 'upi' }, cookie), ctx)).status, 404);
  const r = await handleAdmin(post('rent-pay', { enrollment_id: 'r1', month: '2026-12', amount: 5000, paid_on: '2026-12-05', method: 'upi', note: 'GPay' }, cookie), ctx);
  assert.equal(r.status, 200);
  const { payment } = await r.json();
  const [saved] = await store.listPayments();
  assert.equal(Object.keys(saved).join(), RENT_COLUMNS.join());
  assert.deepEqual([saved.amount, saved.month, saved.method], ['5000', '2026-12', 'upi']);

  const data = await (await handleAdmin(new Request(SITE + '/api/admin/data', { headers: { cookie } }), ctx)).json();
  assert.equal(data.rentReady, true);
  assert.equal(data.rent.residents[0].name, 'Asha');

  assert.equal((await handleAdmin(post('rent-undo', { id: payment.id }, cookie), ctx)).status, 200);
  assert.equal((await store.listPayments()).length, 0);

  const mo = await handleAdmin(post('move-out', { id: 'r1', date: '2027-01-31', deposit_outcome: 'returned', note: 'Course over' }, cookie), ctx);
  assert.equal(mo.status, 200);
  const [en] = await store.listEnrollments();
  assert.deepEqual([en.moved_out_at, en.deposit_outcome, en.docs], ['2027-01-31', 'returned', '']);
  assert.match(en.notes, /Moved out 2027-01-31: Course over/);
  assert.equal(await docs.get('r1/aadhaar'), null);
  const bed = (await store.listBeds())[0];
  assert.deepEqual([bed.status, bed.resident, bed.lead_id], ['free', '', '']);
  assert.equal((await handleAdmin(post('move-out', { id: 'r1', date: '2027-01-31', deposit_outcome: 'returned' }, cookie), ctx)).status, 409);
});

test('dashboard still loads if the sheet has no Rent tab yet', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'jp-rent2-'));
  const store = createFileStore(dir);
  limiters.login = createLimiter(5, 900000);
  const cookie = (await handleAdmin(post('login', { password: 'pw-123456' }), { store, env })).headers.get('set-cookie').split(';')[0];
  const old = { ...store, listPayments: async () => { throw new Error('unknown_tab'); } };
  const d = await (await handleAdmin(new Request(SITE + '/api/admin/data', { headers: { cookie } }), { store: old, env })).json();
  assert.deepEqual([d.rentReady, d.rent.residents.length], [false, 0]);
});

test('Code.gs knows the Rent tab and the new enrollment columns', async () => {
  const src = await readFile(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
  const ctx = vm.createContext({});
  vm.runInContext(src.match(/const PORTAL_TABS = \{[\s\S]*?\n\};/)[0].replace('const PORTAL_TABS', 'globalThis.PORTAL_TABS'), ctx);
  assert.equal(ctx.PORTAL_TABS.rent.sheet, 'Rent');
  assert.equal(ctx.PORTAL_TABS.rent.columns.join(), RENT_COLUMNS.join());
  assert.equal(ctx.PORTAL_TABS.enrollments.columns.join(), ENROLL_COLUMNS.join());
});

test('collected never exceeds expected when someone moves out after paying', () => {
  const r = buildRent([res(), res({ id: 'r2', moved_out_at: '2026-11-25' })], [pay('2026-11'), { ...pay('2026-11'), id: 'x', enrollment_id: 'r2' }], at('2026-11-30'));
  assert.deepEqual([r.summary.expected, r.summary.collected], [10000, 10000]);
});

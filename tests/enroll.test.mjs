// Enrollment form: validation, private documents, owner review and the bed board.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { createFileStore, newLead } from '../lib/leads/store.mjs';
import { createFileDocStore, decodeDataUrl } from '../lib/leads/docs.mjs';
import { handleEnroll, handleAdmin, limiters } from '../lib/leads/handlers.mjs';
import { validateEnrollment, validateEnrollReview, ageOn } from '../lib/leads/validate.mjs';
import { createLimiter } from '../lib/leads/auth.mjs';
import { ENROLL_COLUMNS } from '../lib/leads/config.mjs';

const sha256 = t => createHash('sha256').update(t).digest('hex');
const env = { ADMIN_PASSWORD_SHA256: sha256('pw-123456'), SESSION_SECRET: 'y'.repeat(40) };
const SITE = 'https://jyotipg.netlify.app';
const NOW = new Date('2026-11-29T08:00:00Z'); // 13:30 IST
const JPEG = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]).toString('base64');
const PNG = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]).toString('base64');
const fresh = async () => { const dir = await mkdtemp(path.join(tmpdir(), 'jp-enroll-')); return { store: createFileStore(dir), docs: createFileDocStore(path.join(dir, 'docs')) }; };
const form = (over = {}) => ({
  name: 'Sneha Kulkarni', phone: '98765 43210', dob: '2006-05-10', email: '', address: 'Plot 4, Latur Road, Latur',
  college: 'deogiri', course: 'B.Sc first year', parent_name: 'Anil Kulkarni', parent_relation: 'father', parent_phone: '9822012345',
  move_in_date: '2026-12-01', aadhaar_last4: '4821', docs: { aadhaar: JPEG, college_id: PNG }, rules_accepted: true, data_consent: true, ...over
});
const post = (p, body, headers = {}) => new Request(SITE + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: SITE, ...headers }, body: JSON.stringify(body) });
const adminPost = (p, body, cookie) => post('/api/admin/' + p, body, { 'x-requested-with': 'fetch', cookie });
const adminGet = (p, cookie) => new Request(SITE + '/api/admin/' + p, { headers: cookie ? { cookie } : {} });
async function login(store) {
  limiters.login = createLimiter(5, 900000);
  const res = await handleAdmin(adminPost('login', { password: 'pw-123456' }), { store, env });
  return res.headers.get('set-cookie').split(';')[0];
}
const submit = async (ctx, body) => { limiters.enroll = createLimiter(10, 3600000); return handleEnroll(post('/api/enroll', body), { ...ctx, now: NOW }); };

test('age is worked out on the Indian calendar day', () => {
  assert.equal(ageOn('2008-11-29', '2026-11-29'), 18);
  assert.equal(ageOn('2008-11-30', '2026-11-29'), 17);
});

test('enrollment validation: required fields, last 4 digits only, real images only', () => {
  const ok = validateEnrollment(form(), NOW);
  assert.equal(ok.ok, true);
  assert.equal(ok.value.phone, '9876543210');
  assert.equal(ok.value.minor, 'no');
  assert.deepEqual(Object.keys(ok.docs).sort(), ['aadhaar', 'college_id']);
  const bad = validateEnrollment(form({ aadhaar_last4: '1234 5678 9012', docs: { aadhaar: 'data:image/jpeg;base64,' + Buffer.from('<svg>').toString('base64') }, rules_accepted: false }), NOW);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.aadhaar_last4 && bad.errors.aadhaar && bad.errors.college_id && bad.errors.rules_accepted);
  assert.equal(decodeDataUrl('data:image/svg+xml;base64,PHN2Zz4='), null);
  const minor = validateEnrollment(form({ dob: '2009-06-01' }), NOW);
  assert.equal(minor.ok, false);
  assert.ok(minor.errors.parent_consent);
  const minorOk = validateEnrollment(form({ dob: '2009-06-01', parent_consent: true }), NOW);
  assert.deepEqual([minorOk.value.minor, minorOk.value.parent_consent], ['yes', 'declared']);
});

test('review validation: bed required, rent defaults, due day range', () => {
  assert.equal(validateEnrollReview({ id: 'a', action: 'approve', rent_due_day: 5 }).ok, false);
  const r = validateEnrollReview({ id: 'a', action: 'approve', bed_id: 'R1-A', rent_due_day: 1 });
  assert.deepEqual([r.rent, r.deposit], ['5000', '5000']);
  assert.equal(validateEnrollReview({ id: 'a', action: 'approve', bed_id: 'R1-A', rent_due_day: 32 }).ok, false);
  assert.equal(validateEnrollReview({ id: 'a', action: 'reject' }).ok, true);
});

test('submit stores the row and the photos privately, linked to the lead by phone', async () => {
  const ctx = await fresh();
  const lead = newLead({ name: 'Sneha', phone: '9876543210', channel: 'whatsapp' }, NOW);
  await ctx.store.addLead(lead);
  const res = await submit(ctx, form());
  assert.equal(res.status, 200);
  const { id } = await res.json();
  const [en] = await ctx.store.listEnrollments();
  assert.deepEqual([en.id, en.status, en.lead_id, en.docs, en.aadhaar_last4, en.minor], [id, 'pending', lead.id, 'aadhaar,college_id', '4821', 'no']);
  assert.equal(Object.keys(en).join(), ENROLL_COLUMNS.join());
  assert.equal((await ctx.docs.get(`${id}/aadhaar`)).type, 'image/jpeg');
  assert.equal((await ctx.docs.get(`${id}/college_id`)).type, 'image/png');
});

test('submit: cross-site refused, honeypot silently dropped, errors listed, not configured', async () => {
  const ctx = await fresh();
  limiters.enroll = createLimiter(10, 3600000);
  assert.equal((await handleEnroll(post('/api/enroll', form(), { origin: 'https://evil.example' }), ctx)).status, 403);
  assert.equal((await submit(ctx, form({ website: 'spam' }))).status, 200);
  assert.equal((await ctx.store.listEnrollments()).length, 0);
  const bad = await submit(ctx, form({ phone: '123' }));
  assert.equal(bad.status, 422);
  assert.ok((await bad.json()).fields.phone);
  assert.equal((await submit({ store: ctx.store, docs: null }, form())).status, 503);
});

test('if the sheet row fails, the photos are deleted again', async () => {
  const ctx = await fresh();
  const put = [], del = [];
  const spy = { put: (k, b, t) => { put.push(k); return ctx.docs.put(k, b, t); }, get: k => ctx.docs.get(k), del: k => { del.push(k); return ctx.docs.del(k); } };
  const broken = { ...ctx.store, listLeads: async () => [], addEnrollment: async () => { throw new Error('unknown_tab'); } };
  const res = await submit({ store: broken, docs: spy }, form());
  assert.equal(res.status, 502);
  assert.equal(put.length, 2);
  assert.deepEqual(del.sort(), put.sort());
  for (const k of put) assert.equal(await ctx.docs.get(k), null);
});

test('admin: documents need a login; approve fills the bed and moves the lead in', async () => {
  const ctx = await fresh();
  const cookie = await login(ctx.store);
  const lead = newLead({ name: 'Sneha', phone: '9876543210', channel: 'whatsapp' }, NOW);
  await ctx.store.addLead(lead);
  await ctx.store.putBed({ bed_id: 'R1-A', room: 'R1', status: 'free' });
  await ctx.store.putBed({ bed_id: 'R1-B', room: 'R1', status: 'occupied', lead_id: 'other1', resident: 'Asha' });
  const { id } = await (await submit(ctx, form())).json();
  assert.equal((await handleAdmin(adminGet(`enroll-doc?id=${id}&kind=aadhaar`), { ...ctx, env })).status, 401);
  const doc = await handleAdmin(adminGet(`enroll-doc?id=${id}&kind=aadhaar`, cookie), { ...ctx, env });
  assert.equal(doc.status, 200);
  assert.equal(doc.headers.get('content-type'), 'image/jpeg');
  assert.equal(doc.headers.get('cache-control'), 'private, no-store');
  assert.equal((await handleAdmin(adminGet(`enroll-doc?id=${id}&kind=../../etc`, cookie), { ...ctx, env })).status, 404);

  const data = await (await handleAdmin(adminGet('data', cookie), { ...ctx, env })).json();
  assert.deepEqual([data.enrollmentsReady, data.docsReady, data.enrollments.length], [true, true, 1]);

  const taken = await handleAdmin(adminPost('enroll-review', { id, action: 'approve', bed_id: 'R1-B', rent_due_day: 1 }, cookie), { ...ctx, env });
  assert.equal(taken.status, 409);
  const ok = await handleAdmin(adminPost('enroll-review', { id, action: 'approve', bed_id: 'R1-A', rent: '5000', deposit: '5000', rent_due_day: 1 }, cookie), { ...ctx, env });
  assert.equal(ok.status, 200);
  const [en] = await ctx.store.listEnrollments();
  assert.deepEqual([en.status, en.bed_id, en.rent, en.deposit, en.rent_due_day, en.lead_id], ['approved', 'R1-A', '5000', '5000', '1', lead.id]);
  const bed = (await ctx.store.listBeds()).find(b => b.bed_id === 'R1-A');
  assert.deepEqual([bed.status, bed.lead_id, bed.resident], ['occupied', lead.id, 'Sneha']);
  assert.equal((await ctx.store.listLeads())[0].status, 'moved_in');
  assert.equal((await handleAdmin(adminPost('enroll-review', { id, action: 'reject' }, cookie), { ...ctx, env })).status, 409);
  assert.equal((await handleAdmin(adminPost('enroll-purge', { id }, cookie), { ...ctx, env })).status, 200);
  const [gone] = await ctx.store.listEnrollments();
  assert.equal(gone.docs, '');
  assert.match(gone.notes, /Documents deleted/);
  assert.equal(await ctx.docs.get(`${id}/college_id`), null);
});

test('admin: under-18 needs the owner to confirm parent consent; no lead creates one', async () => {
  const ctx = await fresh();
  const cookie = await login(ctx.store);
  await ctx.store.putBed({ bed_id: 'R2-A', room: 'R2', status: 'free' });
  const { id } = await (await submit(ctx, form({ dob: '2009-06-01', parent_consent: true, phone: '9811111111' }))).json();
  const review = body => handleAdmin(adminPost('enroll-review', { id, action: 'approve', bed_id: 'R2-A', rent_due_day: 1, ...body }, cookie), { ...ctx, env });
  assert.equal((await review({})).status, 422);
  assert.equal((await review({ parent_consent_confirmed: true })).status, 200);
  const [en] = await ctx.store.listEnrollments();
  assert.equal(en.parent_consent, 'confirmed_by_owner');
  const [lead] = await ctx.store.listLeads();
  assert.deepEqual([lead.status, lead.bed_id, lead.channel, lead.phone], ['moved_in', 'R2-A', 'other', '9811111111']);
});

test('admin: reject keeps the record but deletes the photos', async () => {
  const ctx = await fresh();
  const cookie = await login(ctx.store);
  const { id } = await (await submit(ctx, form())).json();
  const res = await handleAdmin(adminPost('enroll-review', { id, action: 'reject', notes: 'Did not join' }, cookie), { ...ctx, env });
  assert.equal(res.status, 200);
  const [en] = await ctx.store.listEnrollments();
  assert.deepEqual([en.status, en.docs, en.notes], ['rejected', '', 'Did not join']);
  assert.equal(await ctx.docs.get(`${id}/aadhaar`), null);
});

test('dashboard still loads when the sheet has no Enrollments tab yet', async () => {
  const ctx = await fresh();
  const cookie = await login(ctx.store);
  const old = { ...ctx.store, listEnrollments: async () => { throw new Error('Apps Script error: unknown_tab'); } };
  const res = await handleAdmin(adminGet('data', cookie), { store: old, docs: ctx.docs, env });
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.deepEqual([d.enrollmentsReady, d.enrollments.length], [false, 0]);
});

test('Code.gs Enrollments columns match the app', async () => {
  const src = await readFile(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
  const ctx = vm.createContext({});
  vm.runInContext(src.match(/const PORTAL_TABS = \{[\s\S]*?\n\};/)[0].replace('const PORTAL_TABS', 'globalThis.PORTAL_TABS'), ctx);
  assert.equal(ctx.PORTAL_TABS.enrollments.sheet, 'Enrollments');
  assert.equal(ctx.PORTAL_TABS.enrollments.columns.join(), ENROLL_COLUMNS.join());
});

test('the Jyoti chat books visits as form_type "chat"', async () => {
  const { validateLead } = await import('../lib/leads/validate.mjs');
  const r = validateLead({ name: 'Riya', phone: '+919876543210', college: 'diems', move_in: 'next_month', form_type: 'chat' });
  assert.equal(r.ok, true);
  assert.deepEqual([r.value.form_type, r.value.channel, r.value.college], ['chat', 'website', 'diems']);
});

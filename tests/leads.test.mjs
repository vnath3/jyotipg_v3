import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateLead, validateEvent, validateLeadUpdate, validateBed, normalizePhone } from '../lib/leads/validate.mjs';
import { sha256, createLimiter } from '../lib/leads/auth.mjs';
import { createFileStore, newLead, createStore } from '../lib/leads/store.mjs';
import { handleAdmin, handleEvent, handleAvailability, handleVisitRequest, saveWebsiteLead, limiters } from '../lib/leads/handlers.mjs';
import { summarize } from '../lib/leads/stats.mjs';
import { OFFER, AGENT_LIMITS } from '../lib/leads/config.mjs';

const env = { ADMIN_PASSWORD_SHA256: sha256('correct horse battery'), SESSION_SECRET: 'x'.repeat(40) };
const SITE = 'https://jyotipg.netlify.app';
const freshStore = async () => createFileStore(await mkdtemp(path.join(tmpdir(), 'jp-leads-')));
const req = (p, { method = 'GET', body, headers = {} } = {}) => new Request(SITE + p, {
  method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body)
});
const adminPost = (p, body, cookie) => req('/api/admin/' + p, { method: 'POST', body, headers: { 'x-requested-with': 'fetch', origin: SITE, ...(cookie ? { cookie } : {}) } });
const resetLimits = () => { limiters.event = createLimiter(200, 3600000); limiters.login = createLimiter(5, 900000); };
async function login(store) {
  resetLimits();
  const res = await handleAdmin(adminPost('login', { password: 'correct horse battery' }), { store, env });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}
const getData = async (store, cookie) => (await handleAdmin(req('/api/admin/data', { headers: { cookie } }), { store, env })).json();

test('phone numbers normalise to 10 Indian mobile digits', () => {
  assert.equal(normalizePhone('+91 98765-43210'), '9876543210');
  assert.equal(normalizePhone('098765 43210'), '9876543210');
  assert.equal(normalizePhone('+919876543210'), '9876543210');
  assert.equal(normalizePhone('1234567890'), null);
  assert.equal(normalizePhone('98765'), null);
});

test('website leads: optional qualifiers, honeypot, channel fixed to website', () => {
  const ok = validateLead({ name: 'Sneha Patil', phone: '+919876543210', college: 'diems', move_in: 'next_month', form_type: 'visit', channel: 'walk_in' });
  assert.equal(ok.ok, true);
  assert.deepEqual([ok.value.channel, ok.value.college, ok.value.move_in, ok.value.form_type], ['website', 'diems', 'next_month', 'visit']);
  assert.equal(validateLead({ name: 'Sneha', phone: '9876543210', college: 'harvard' }).value.college, '');
  assert.equal(validateLead({ name: 'Bot', phone: '9876543210', website_url: 'x' }).bot, true);
  assert.equal(validateLead({ name: 'S', phone: '12' }).ok, false);
});

test('manual leads need a channel and keep notes', () => {
  assert.equal(validateLead({ name: 'Asha', phone: '9876543210' }, { manual: true }).ok, false);
  const ok = validateLead({ name: 'Asha', phone: '9876543210', channel: 'whatsapp', notes: 'Parent called' }, { manual: true });
  assert.equal(ok.value.channel, 'whatsapp'); assert.equal(ok.value.notes, 'Parent called');
});

test('updates, beds and events use allowlists', () => {
  assert.equal(validateLeadUpdate({ id: 'a', status: 'visit_booked', visit_at: '2026-12-01T17:30' }).ok, true);
  assert.equal(validateLeadUpdate({ id: 'a', status: 'hot' }).ok, false);
  assert.equal(validateLeadUpdate({ id: 'a', visit_at: 'tomorrow' }).ok, false);
  assert.equal(validateLeadUpdate({ id: 'a', lost_reason: 'no_food' }).ok, true);
  assert.equal(validateLeadUpdate({ status: 'new' }).ok, false);
  assert.equal(validateBed({ bed_id: 'R1-A', status: 'reserved' }).ok, true);
  assert.equal(validateBed({ bed_id: 'R1-A', status: 'broken' }).ok, false);
  assert.equal(validateBed({ bed_id: 'R1-A', free_from: '31-12-2026' }).ok, false);
  assert.equal(validateEvent({ type: 'cta', action: 'map' }).ok, true);
  assert.equal(validateEvent({ type: 'cta', action: 'drop table' }).ok, false);
  assert.equal(validateEvent({ type: 'form_view', action: 'visit' }).value.action, 'visit');
});

test('store: duplicates inside the window, contacted_at stamped once', async () => {
  const store = await freshStore();
  const a = newLead({ name: 'Riya', phone: '9876543210', channel: 'website' });
  assert.equal((await store.addLeadUnique(a, 86400000)).duplicate, false);
  assert.equal((await store.addLeadUnique(newLead({ name: 'Riya', phone: '9876543210' }), 86400000)).duplicate, true);
  const contacted = await store.updateLead(a.id, { status: 'contacted' });
  assert.ok(contacted.contacted_at);
  const later = await store.updateLead(a.id, { status: 'visit_booked' });
  assert.equal(later.contacted_at, contacted.contacted_at);
  assert.equal(await store.updateLead('nope', { status: 'contacted' }), null);
});

test('website lead saves, and a repeat enquiry is noted on the first card', async () => {
  const store = await freshStore();
  assert.equal((await saveWebsiteLead({ name: 'Meera', phone: '+919811111111', form_type: 'availability' }, { store, geo: { city: 'Aurangabad' } })).saved, true);
  const r = await saveWebsiteLead({ name: 'Meera', phone: '98111 11111', college: 'deogiri' }, { store });
  assert.deepEqual([r.saved, r.duplicate], [true, true]);
  const leads = await store.listLeads();
  assert.equal(leads.length, 1);
  assert.equal(leads[0].repeats, '1'); assert.equal(leads[0].college, 'deogiri'); assert.match(leads[0].notes, /Enquired again/);
  assert.equal(leads[0].city, 'Aurangabad');
  assert.equal((await saveWebsiteLead({ name: 'Bot', phone: '9822222222', website_url: 'spam' }, { store })).saved, false);
});

test('admin: not configured, wrong password, CSRF, session required', async () => {
  const store = await freshStore();
  assert.equal((await handleAdmin(adminPost('login', { password: 'x' }), { store, env: {} })).status, 503);
  resetLimits();
  assert.equal((await handleAdmin(adminPost('login', { password: 'wrong' }), { store, env })).status, 401);
  assert.equal((await handleAdmin(req('/api/admin/data'), { store, env })).status, 401);
  const noHeader = req('/api/admin/login', { method: 'POST', body: { password: 'correct horse battery' } });
  assert.equal((await handleAdmin(noHeader, { store, env })).status, 403);
  const cookie = await login(store);
  const forged = req('/api/admin/lead', { method: 'POST', body: { name: 'X', phone: '9876543210', channel: 'call' }, headers: { 'x-requested-with': 'fetch', origin: 'https://evil.example', cookie } });
  assert.equal((await handleAdmin(forged, { store, env })).status, 403);
  assert.equal((await handleAdmin(req('/api/admin/data', { headers: { cookie } }), { store, env: {} })).status, 503);
  assert.equal((await handleAdmin(req('/api/admin/data', { headers: { cookie } }), { store: null, env })).status, 503);
});

test('admin: full pipeline keeps the bed board in step', async () => {
  const store = await freshStore();
  const cookie = await login(store);
  for (const bed of ['R1-A', 'R1-B']) assert.equal((await handleAdmin(adminPost('bed', { bed_id: bed, room: 'R1' }, cookie), { store, env })).status, 200);
  const add = await handleAdmin(adminPost('lead', { name: 'Kavya Joshi', phone: '9876500001', channel: 'whatsapp', college: 'diems' }, cookie), { store, env });
  assert.equal(add.status, 200);
  let data = await getData(store, cookie);
  const id = data.leads[0].id;
  assert.equal(data.leads[0].channel, 'whatsapp');
  const up = p => handleAdmin(adminPost('update', { id, ...p }, cookie), { store, env });
  assert.equal((await up({ status: 'visit_booked', visit_at: '2026-12-01T17:30' })).status, 200);
  assert.equal((await up({ status: 'token_paid', bed_id: 'R1-A' })).status, 200);
  data = await getData(store, cookie);
  let bed = data.beds.find(b => b.bed_id === 'R1-A');
  assert.deepEqual([bed.status, bed.lead_id, bed.resident], ['reserved', id, 'Kavya Joshi']);
  // switching beds releases the one only held
  await up({ bed_id: 'R1-B' });
  data = await getData(store, cookie);
  assert.equal(data.beds.find(b => b.bed_id === 'R1-A').status, 'free');
  assert.equal(data.beds.find(b => b.bed_id === 'R1-B').status, 'reserved');
  await up({ status: 'moved_in' });
  data = await getData(store, cookie);
  bed = data.beds.find(b => b.bed_id === 'R1-B');
  assert.equal(bed.status, 'occupied');
  assert.equal(data.summary.totals.movedIn, 1);
  assert.equal(data.summary.byChannel.find(c => c.channel === 'whatsapp').moved_in, 1);
  assert.equal(data.summary.beds.free, 1);
  // a second lead loses a reserved bed: it goes back to free
  await handleAdmin(adminPost('lead', { name: 'Tanvi', phone: '9876500002', channel: 'call' }, cookie), { store, env });
  data = await getData(store, cookie);
  const t = data.leads.find(l => l.name === 'Tanvi').id;
  await handleAdmin(adminPost('update', { id: t, status: 'token_paid', bed_id: 'R1-A' }, cookie), { store, env });
  await handleAdmin(adminPost('update', { id: t, status: 'lost', lost_reason: 'parents' }, cookie), { store, env });
  data = await getData(store, cookie);
  assert.equal(data.beds.find(b => b.bed_id === 'R1-A').status, 'free');
  assert.equal(data.summary.lostReasons.counts.parents, 1);
  assert.equal((await handleAdmin(adminPost('bed-remove', { bed_id: 'R1-A' }, cookie), { store, env })).status, 200);
  assert.equal((await handleAdmin(adminPost('bed-remove', { bed_id: 'R1-A' }, cookie), { store, env })).status, 404);
});

test('public availability shows counts only, never names', async () => {
  const store = await freshStore();
  assert.deepEqual(await (await handleAvailability(req('/api/availability'), { store })).json(), { configured: false, offer: OFFER });
  assert.deepEqual(await (await handleAvailability(req('/api/availability'), { store: null })).json(), { configured: false, offer: OFFER });
  await store.putBed({ bed_id: 'R1-A', status: 'occupied', resident: 'Secret Name', free_from: '2027-01-01' });
  await store.putBed({ bed_id: 'R1-B', status: 'free' });
  const res = await handleAvailability(req('/api/availability'), { store });
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { configured: true, total: 2, free: 1, available_now: true, next_free_from: null, offer: OFFER });
  assert.doesNotMatch(text, /Secret/);
  assert.match(res.headers.get('cache-control'), /max-age=300/);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});

test('public availability gives the next free date when full', async () => {
  const store = await freshStore();
  await store.putBed({ bed_id: 'R1-A', status: 'occupied', resident: 'A', free_from: '2027-02-01' });
  await store.putBed({ bed_id: 'R1-B', status: 'reserved', resident: 'B', free_from: '2027-01-15' });
  await store.putBed({ bed_id: 'R2-A', status: 'occupied', resident: 'C' });
  const body = await (await handleAvailability(req('/api/availability'), { store })).json();
  assert.equal(body.free, 0);
  assert.equal(body.available_now, false);
  assert.equal(body.next_free_from, '2027-01-15');
  assert.equal(body.offer.rent_inr_per_month, 5000);
});

test('events: same-origin only, allowlisted, stored', async () => {
  const store = await freshStore(); resetLimits();
  const ev = (body, origin = SITE) => handleEvent(req('/api/event', { method: 'POST', body, headers: { origin } }), { store });
  assert.equal((await ev({ type: 'cta', action: 'whatsapp', page: '/' })).status, 204);
  assert.equal((await ev({ type: 'cta', action: 'hack' })).status, 422);
  assert.equal((await ev({ type: 'cta', action: 'call' }, 'https://evil.example')).status, 403);
  assert.equal((await store.listEvents()).length, 1);
});

test('stats: stage reach, response time, upcoming visits in India time', () => {
  const now = new Date('2026-11-29T06:00:00Z'); // 11:30 IST
  const at = (minAgo) => new Date(now.getTime() - minAgo * 60000).toISOString();
  const leads = [
    { id: '1', created_at: at(30), status: 'new', channel: 'website', college: 'diems' },
    { id: '2', created_at: at(300), status: 'new', channel: 'website' },
    { id: '3', created_at: at(600), contacted_at: at(580), status: 'visit_booked', visit_at: '2026-11-29T17:00', channel: 'whatsapp' },
    { id: '4', created_at: at(2000), contacted_at: at(1990), status: 'moved_in', channel: 'referral' },
    { id: '5', created_at: at(3000), contacted_at: at(2900), status: 'lost', lost_reason: 'no_food', channel: 'call' }
  ];
  const s = summarize(leads, [{ ts: at(10), type: 'form_view', action: 'availability' }, { ts: at(5), type: 'cta', action: 'map' }], [], now);
  assert.deepEqual(s.reached.map(r => r.count), [3, 2, 1, 1, 1]);
  assert.equal(s.response.waiting, 2); assert.equal(s.response.overdue, 1);
  assert.equal(s.response.medianMin, 20);
  assert.equal(s.totals.visitsUpcoming, 1);
  assert.equal(s.byCollege.counts.diems, 1);
  assert.equal(s.lostReasons.counts.no_food, 1);
  assert.equal(s.cta.map, 1); assert.equal(s.funnel.formViews7, 1);
  assert.equal(s.totals.conversion, 20);
});

test('createStore picks Apps Script, local file, or nothing', () => {
  assert.equal(createStore({}), null);
  assert.equal(createStore({ LOCAL_STORE: '1', LOCAL_STORE_DIR: tmpdir() }).kind, 'file');
  assert.equal(createStore({ LEADS_APPS_SCRIPT_URL: 'https://script.google.com/x', LEADS_APPS_SCRIPT_TOKEN: 't' }).kind, 'apps-script');
});

const visitReq = (body, ip = '1.2.3.4', method = 'POST') => req('/api/visit-request', { method, body, headers: { origin: 'https://agent.example', 'x-nf-client-connection-ip': ip } });
const resetAgent = () => { limiters.agent = createLimiter(AGENT_LIMITS.per_ip_per_hour, 3600000); };
const goodVisit = { name: 'Riya Deshmukh', phone: '+91 98765 43210', college: 'deogiri', move_in: 'next_month', parent_phone: '9822012345', preferred_visit: 'Saturday morning', agent: 'Gemini', consent: true };

test('visit-request: saves an agent lead, never books, allows any origin', async () => {
  const store = await freshStore(); resetAgent();
  const res = await handleVisitRequest(visitReq(goodVisit), { store });
  assert.equal(res.status, 202);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const body = await res.json();
  assert.equal(body.status, 'received');
  assert.match(body.next_step, /not a booking/);
  const [lead] = await store.listLeads();
  assert.deepEqual([lead.channel, lead.status, lead.form_type, lead.phone, lead.bed_id], ['agent', 'new', 'visit', '9876543210', '']);
  assert.match(lead.notes, /AI assistant \(Gemini\).*parent 9822012345.*Saturday morning/);
  assert.equal((await handleVisitRequest(visitReq(undefined, '1.2.3.4', 'OPTIONS'), { store })).status, 204);
  assert.equal((await handleVisitRequest(visitReq(undefined, '1.2.3.4', 'GET'), { store })).status, 405);
});

test('visit-request: consent and valid phones required', async () => {
  const store = await freshStore(); resetAgent();
  const noConsent = await handleVisitRequest(visitReq({ ...goodVisit, consent: undefined }), { store });
  assert.equal(noConsent.status, 422);
  assert.ok((await noConsent.json()).fields.consent);
  const bad = await (await handleVisitRequest(visitReq({ ...goodVisit, phone: '12345', parent_phone: '999' }), { store })).json();
  assert.ok(bad.fields.phone && bad.fields.parent_phone);
  assert.equal((await store.listLeads()).length, 0);
});

test('visit-request: repeat number merges into the earlier lead', async () => {
  const store = await freshStore(); resetAgent();
  await handleVisitRequest(visitReq(goodVisit), { store });
  const again = await (await handleVisitRequest(visitReq({ ...goodVisit, preferred_visit: 'Sunday' }), { store })).json();
  assert.equal(again.status, 'already_received');
  const leads = await store.listLeads();
  assert.equal(leads.length, 1);
  assert.equal(leads[0].repeats, '1');
});

test('visit-request: per-IP limit and daily cap', async () => {
  const store = await freshStore(); resetAgent();
  for (let i = 0; i < AGENT_LIMITS.per_ip_per_hour; i++) await handleVisitRequest(visitReq({ ...goodVisit, phone: `98765000${String(i).padStart(2, '0')}` }), { store });
  assert.equal((await handleVisitRequest(visitReq(goodVisit), { store })).status, 429);
  const capped = await freshStore();
  for (let i = 0; i < AGENT_LIMITS.total_per_day; i++) await capped.addLeadUnique(newLead({ name: 'X', phone: `98760${String(i).padStart(5, '0')}`, channel: 'agent' }), 0);
  resetAgent();
  const res = await handleVisitRequest(visitReq(goodVisit, '9.9.9.9'), { store: capped });
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error, 'daily_limit');
});

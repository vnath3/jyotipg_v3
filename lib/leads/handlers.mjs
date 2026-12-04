import { validateVisitRequest, validateLead, validateEvent, validateLeadUpdate, validateBed, validateEnrollment, validateEnrollReview, validateRentPayment, validateMoveOut, clean } from './validate.mjs';
import { buildRent } from './rent.mjs';
import { newLead } from './store.mjs';
import { CONSENT_VERSION, ENROLL_CONSENT_VERSION, DOC_KINDS, OFFER, AGENT_LIMITS } from './config.mjs';
import { randomUUID } from 'node:crypto';
import { REMEMBER_SECONDS, SESSION_SECONDS, createLimiter, verifyPassword, createSession, verifySession, readCookie, sessionCookie, clearCookie, SESSION_COOKIE } from './auth.mjs';
import { summarize, istTime, istDay } from './stats.mjs';

const MAX_BODY = 4096;
const REPEAT_WINDOW_MS = 7 * 86400000; // the same number within a week is a repeat enquiry, not a new lead
export const limiters = {
  event: createLimiter(200, 60 * 60 * 1000),
  login: createLimiter(5, 15 * 60 * 1000),
  enroll: createLimiter(10, 60 * 60 * 1000),
  agent: createLimiter(AGENT_LIMITS.per_ip_per_hour, 60 * 60 * 1000),
  form: createLimiter(10, 60 * 60 * 1000) // website lead form: a real visitor sends 1-2
};
const MAX_ENROLL_BODY = 5.5 * 1024 * 1024; // three phone photos, already shrunk in the browser

const clientIp = request => (request.headers.get('x-nf-client-connection-ip') || request.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
async function readJson(request, max = MAX_BODY) {
  const text = await request.text();
  if (text.length > max) return null;
  try { return JSON.parse(text); } catch { return null; }
}
// Public endpoints are same-origin only (the PG site calls them from its own pages, including previews).
const sameOrigin = request => { const o = request.headers.get('origin'); return !o || o === new URL(request.url).origin; };

// Called by the website form function. Returns { saved, duplicate }. A repeat enquiry is noted
// on the earlier lead (a warm signal) instead of creating a second card.
export async function saveWebsiteLead(body, { store, geo = null, now = new Date() }) {
  const result = validateLead(body);
  if (!result.ok || result.bot) return { saved: false, invalid: !result.ok, bot: result.bot };
  const where = { city: clean(geo?.city, 60), region: clean(geo?.subdivision?.name || geo?.subdivision?.code, 60) };
  const { duplicate, existing } = await store.addLeadUnique(newLead({ ...result.value, ...where }, now, CONSENT_VERSION), REPEAT_WINDOW_MS);
  if (duplicate && existing?.id) {
    const extra = [result.value.college && `college ${result.value.college}`, result.value.move_in && `moving ${result.value.move_in.replace('_', ' ')}`].filter(Boolean).join(', ');
    const line = `Enquired again ${istTime(now)}${extra ? ` (${extra})` : ''}`;
    const patch = { repeats: String((Number(existing.repeats) || 0) + 1), notes: [existing.notes, line].filter(Boolean).join(' | ').slice(-500) };
    if (!existing.college && result.value.college) patch.college = result.value.college;
    if (!existing.move_in && result.value.move_in) patch.move_in = result.value.move_in;
    await store.updateLead(existing.id, patch);
  }
  return { saved: true, duplicate };
}

// AI assistants ask for a visit on a student's or parent's behalf. This never books or holds a bed:
// it lands in the pipeline as a "new" lead (channel "agent") and the PG confirms by WhatsApp or call.
// Guardrails: open CORS (agents are not on our origin), per-IP rate limit, a durable daily cap counted
// from the sheet, Indian mobile check, consent required, and repeat numbers merged into the earlier lead.
const AGENT_CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
const AGENT_NEXT_STEP = 'Request received. This is not a booking. The PG will contact the student or parent on WhatsApp or by phone, usually within a few hours, to confirm availability and fix a visit. A bed is held only after the visit and a token payment.';
export async function handleVisitRequest(request, { store, now = new Date() }) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: AGENT_CORS });
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, AGENT_CORS);
  if (!limiters.agent.take(clientIp(request))) return json(429, { error: 'too_many_requests', message: 'Too many requests. Please ask the user to WhatsApp +919922333305 instead.' }, { ...AGENT_CORS, 'retry-after': '3600' });
  const body = await readJson(request);
  if (!body) return json(400, { error: 'invalid_json' }, AGENT_CORS);
  const result = validateVisitRequest(body);
  if (result.bot) return json(202, { ok: true, status: 'received', next_step: AGENT_NEXT_STEP }, AGENT_CORS);
  if (!result.ok) return json(422, { error: 'invalid', fields: result.errors }, AGENT_CORS);
  if (!store) return json(503, { error: 'not_configured', message: 'Please WhatsApp +919922333305.' }, AGENT_CORS);
  try {
    const today = istDay(now);
    const leads = await store.listLeads();
    const agentToday = leads.filter(l => l.channel === 'agent' && istDay(l.created_at) === today).length;
    if (agentToday >= AGENT_LIMITS.total_per_day) return json(429, { error: 'daily_limit', message: 'Please ask the user to WhatsApp +919922333305 instead.' }, { ...AGENT_CORS, 'retry-after': '86400' });
    const { duplicate, existing } = await store.addLeadUnique(newLead(result.value, now, CONSENT_VERSION), REPEAT_WINDOW_MS);
    if (duplicate && existing?.id) {
      const line = `Asked again via AI assistant ${istTime(now)}`;
      await store.updateLead(existing.id, { repeats: String((Number(existing.repeats) || 0) + 1), notes: [existing.notes, line, result.value.notes].filter(Boolean).join(' | ').slice(-500) });
    }
    return json(202, { ok: true, status: duplicate ? 'already_received' : 'received', next_step: AGENT_NEXT_STEP, offer: OFFER }, AGENT_CORS);
  } catch (error) {
    console.error('visit-request failed:', error.message);
    return json(500, { error: 'save_failed', message: 'Please WhatsApp +919922333305.' }, AGENT_CORS);
  }
}

export async function handleEvent(request, { store }) {
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (!sameOrigin(request)) return json(403, { error: 'forbidden' });
  if (!limiters.event.take(clientIp(request))) return json(429, { error: 'too_many_requests' });
  const result = validateEvent(await readJson(request)); // sendBeacon posts JSON as text/plain; readJson handles both
  if (!result.ok) return json(422, { error: 'invalid' });
  if (!store) return new Response(null, { status: 204 });
  try { await store.addEvent({ ts: new Date().toISOString(), ...result.value }); } catch (error) { console.error('event save failed:', error.message); }
  return new Response(null, { status: 204 });
}

// The resident joining form (/enroll). Saves the photos privately first, then the sheet row;
// if the row cannot be written the photos are removed again, so nothing is left half-saved.
export async function handleEnroll(request, { store, docs, now = new Date() }) {
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (!sameOrigin(request)) return json(403, { error: 'forbidden' });
  if (!limiters.enroll.take(clientIp(request))) return json(429, { error: 'too_many_requests' });
  const body = await readJson(request, MAX_ENROLL_BODY);
  if (!body) return json(413, { error: 'too_large', message: 'The photos are too large. Please try again.' });
  const result = validateEnrollment(body, now);
  if (!result.ok) return result.bot ? json(200, { ok: true }) : json(422, { error: 'invalid', fields: result.errors });
  if (result.bot) return json(200, { ok: true });
  if (!store || !docs) return json(503, { error: 'not_configured' });
  const id = randomUUID().replace(/-/g, '').slice(0, 8);
  const saved = [];
  try {
    for (const [kind, doc] of Object.entries(result.docs)) { await docs.put(`${id}/${kind}`, doc.bytes, doc.type); saved.push(kind); }
    let leadId = result.value.lead_id;
    try {
      const leads = await store.listLeads();
      if (!leads.some(l => l.id === leadId)) leadId = leads.filter(l => l.phone === result.value.phone).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]?.id || '';
    } catch { leadId = ''; }
    const stamp = now.toISOString();
    await store.addEnrollment({
      id, created_at: stamp, status: 'pending', ...result.value, lead_id: leadId, docs: saved.join(','),
      consent_version: ENROLL_CONSENT_VERSION, bed_id: '', rent: '', deposit: '', rent_due_day: '', notes: '', reviewed_at: '', updated_at: stamp
    });
    return json(200, { ok: true, id });
  } catch (error) {
    console.error('enrollment save failed:', error.message);
    for (const kind of saved) await docs.del(`${id}/${kind}`).catch(() => {});
    return json(502, { error: 'storage_error' });
  }
}

// Approve: the resident gets a bed (occupied), the matching lead moves to "moved in" (or one is
// created), and rent terms are recorded. Reject: the record stays, the document photos are deleted.
async function reviewEnrollment(store, docs, review, now = new Date()) {
  const en = (await store.listEnrollments()).find(e => e.id === review.id);
  if (!en) return json(404, { error: 'not_found' });
  if (en.status !== 'pending') return json(409, { error: 'already_reviewed', message: 'This enrollment was already ' + en.status + '.' });
  const stamp = now.toISOString();
  if (review.action === 'reject') {
    for (const kind of String(en.docs || '').split(',').filter(Boolean)) await docs?.del(`${en.id}/${kind}`).catch(() => {});
    return json(200, { ok: true, enrollment: await store.putEnrollment({ ...en, status: 'rejected', docs: '', notes: review.notes || en.notes, reviewed_at: stamp }) });
  }
  if (en.minor === 'yes' && !review.parent_consent_confirmed) return json(422, { error: 'invalid', message: 'Under 18: speak to the parent, then tick the consent box.' });
  const [beds, leads] = await Promise.all([store.listBeds(), store.listLeads()]);
  const bed = beds.find(b => b.bed_id === review.bed_id);
  if (!bed) return json(422, { error: 'invalid', message: 'That bed does not exist. Add it on the Beds tab first.' });
  let lead = leads.find(l => l.id === en.lead_id) || leads.filter(l => l.phone === en.phone).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  if (bed.status !== 'free' && bed.lead_id && bed.lead_id !== lead?.id) return json(409, { error: 'bed_taken', message: `Bed ${bed.bed_id} is ${bed.status} for someone else.` });
  if (lead) {
    const after = await store.updateLead(lead.id, { status: 'moved_in', bed_id: bed.bed_id });
    await syncBed(store, lead, after);
    lead = after;
  } else {
    lead = { ...newLead({ name: en.name, phone: en.phone, channel: 'other', college: en.college, notes: 'Added from the enrollment form' }, now, ''), status: 'moved_in', bed_id: bed.bed_id, contacted_at: stamp };
    await store.addLead(lead);
    await syncBed(store, null, lead);
  }
  const enrollment = await store.putEnrollment({
    ...en, status: 'approved', lead_id: lead.id, bed_id: bed.bed_id, rent: review.rent, deposit: review.deposit,
    rent_due_day: review.rent_due_day, parent_consent: en.minor === 'yes' ? 'confirmed_by_owner' : en.parent_consent,
    notes: review.notes || en.notes, reviewed_at: stamp
  });
  return json(200, { ok: true, enrollment, lead_id: lead.id });
}

// Public bed count for the website banner. Only numbers, never names.
export async function handleAvailability(request, { store }) {
  if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' });
  // Read-only and counts-only, so any origin (including AI agents) may read it.
  const cache = { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' };
  if (!store) return json(200, { configured: false, offer: OFFER }, cache);
  try {
    const beds = await store.listBeds();
    if (!beds.length) return json(200, { configured: false, offer: OFFER }, cache);
    const free = beds.filter(b => b.status === 'free').length;
    // When full, the earliest date a taken bed is expected to free up (YYYY-MM-DD), if the owner set one.
    const dates = beds.filter(b => b.status !== 'free' && /^\d{4}-\d{2}-\d{2}$/.test(b.free_from || '')).map(b => b.free_from).sort();
    const next_free_from = free > 0 ? null : (dates[0] || null);
    return json(200, { configured: true, total: beds.length, free, available_now: free > 0, next_free_from, offer: OFFER }, cache);
  } catch (error) {
    console.error('availability failed:', error.message);
    return json(200, { configured: false }, cache);
  }
}

// Keeps the bed board in step with the pipeline: a token holds the bed, moving in occupies it,
// losing the lead (or moving them to another bed) releases a bed that was only held.
export async function syncBed(store, before, after) {
  const beds = await store.listBeds();
  const changes = [];
  const prev = before?.bed_id && beds.find(b => b.bed_id === before.bed_id);
  const releasing = prev && prev.lead_id === after.id && (after.bed_id !== prev.bed_id || after.status === 'lost');
  if (releasing && prev.status !== 'occupied') changes.push({ ...prev, status: 'free', lead_id: '', resident: '' });
  const bed = after.bed_id && after.status !== 'lost' && beds.find(b => b.bed_id === after.bed_id);
  if (bed) {
    const status = after.status === 'moved_in' ? 'occupied' : after.status === 'token_paid' ? 'reserved' : null;
    if (status && (bed.status !== status || bed.lead_id !== after.id)) changes.push({ ...bed, status, lead_id: after.id, resident: after.name, free_from: status === 'occupied' ? '' : bed.free_from });
  }
  for (const c of changes) await store.putBed(c);
  return changes;
}

export async function handleAdmin(request, { store, docs = null, env = process.env }) {
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/admin\/?/, '').replace(/\/$/, '');
  const secure = url.protocol === 'https:';
  if (!env.ADMIN_PASSWORD_SHA256 || !env.SESSION_SECRET) return json(503, { error: 'not_configured' });

  if (request.method === 'POST') { // CSRF guard on top of SameSite=Strict
    const origin = request.headers.get('origin');
    if (request.headers.get('x-requested-with') !== 'fetch' || (origin && new URL(origin).host !== url.host)) return json(403, { error: 'forbidden' });
  }

  if (route === 'login' && request.method === 'POST') {
    const ip = clientIp(request);
    if (!limiters.login.take(ip)) return json(429, { error: 'too_many_attempts' });
    const body = await readJson(request);
    if (!body || !verifyPassword(body.password, env.ADMIN_PASSWORD_SHA256)) {
      await new Promise(resolve => setTimeout(resolve, 400));
      return json(401, { error: 'wrong_password' });
    }
    limiters.login.reset(ip);
    const seconds = body.remember === true ? REMEMBER_SECONDS : SESSION_SECONDS;
    return json(200, { ok: true }, { 'set-cookie': sessionCookie(createSession(env.SESSION_SECRET, Date.now(), seconds), secure, seconds) });
  }
  if (route === 'logout' && request.method === 'POST') return json(200, { ok: true }, { 'set-cookie': clearCookie(secure) });

  if (!verifySession(readCookie(request.headers.get('cookie'), SESSION_COOKIE), env.SESSION_SECRET)) return json(401, { error: 'unauthorized' });
  if (!store) return json(503, { error: 'storage_not_configured' });

  try {
    if (route === 'data' && request.method === 'GET') {
      const days = Math.min(180, Math.max(7, Number(url.searchParams.get('days')) || 30));
      // Enrollments load separately: if the sheet script is older and has no Enrollments tab, the rest still works.
      const optional = (p, what) => p.catch(error => { console.error(what + ' unavailable:', error.message); return null; });
      const [leads, events, beds, enrollments, payments] = await Promise.all([store.listLeads(), store.listEvents(), store.listBeds(),
        optional(store.listEnrollments(), 'enrollments'), optional(store.listPayments ? store.listPayments() : Promise.reject(new Error('no rent table')), 'rent')]);
      leads.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      beds.sort((a, b) => String(a.bed_id).localeCompare(String(b.bed_id), 'en', { numeric: true }));
      enrollments?.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return json(200, { leads, beds, enrollments: enrollments || [], enrollmentsReady: Boolean(enrollments), rentReady: Boolean(payments),
        rent: buildRent(enrollments || [], payments || []), payments: (payments || []).slice(-200), docsReady: Boolean(docs), summary: summarize(leads, events, beds, new Date(), days), storage: store.kind, now: new Date().toISOString() });
    }
    if (route === 'enroll-doc' && request.method === 'GET') {
      const id = clean(url.searchParams.get('id'), 12).replace(/[^a-z0-9]/gi, ''), kind = url.searchParams.get('kind');
      if (!id || !Object.prototype.hasOwnProperty.call(DOC_KINDS, kind) || !docs) return json(404, { error: 'not_found' });
      const doc = await docs.get(`${id}/${kind}`);
      if (!doc) return json(404, { error: 'not_found' });
      return new Response(doc.bytes, { status: 200, headers: { 'content-type': doc.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline' } });
    }
    if (route === 'enroll-review' && request.method === 'POST') {
      const review = validateEnrollReview(await readJson(request));
      if (!review.ok) return json(422, { error: 'invalid', message: review.error });
      return await reviewEnrollment(store, docs, review);
    }
    if (route === 'rent-pay' && request.method === 'POST') {
      const pay = validateRentPayment(await readJson(request));
      if (!pay.ok) return json(422, { error: 'invalid', message: pay.error });
      const en = (await store.listEnrollments()).find(e => e.id === pay.value.enrollment_id);
      if (!en || en.status !== 'approved') return json(404, { error: 'not_found', message: 'Resident not found.' });
      const record = { id: randomUUID().replace(/-/g, '').slice(0, 10), ...pay.value, created_at: new Date().toISOString() };
      await store.addPayment(record);
      return json(200, { ok: true, payment: record });
    }
    if (route === 'rent-undo' && request.method === 'POST') { // fix a payment entered by mistake
      const body = await readJson(request);
      const id = clean(body?.id, 12);
      if (!id) return json(422, { error: 'invalid' });
      await store.removePayment(id);
      return json(200, { ok: true });
    }
    if (route === 'move-out' && request.method === 'POST') {
      const mo = validateMoveOut(await readJson(request));
      if (!mo.ok) return json(422, { error: 'invalid', message: mo.error });
      const en = (await store.listEnrollments()).find(e => e.id === mo.value.id);
      if (!en || en.status !== 'approved') return json(404, { error: 'not_found', message: 'Resident not found.' });
      if (en.moved_out_at) return json(409, { error: 'already', message: 'Already marked as moved out.' });
      if (mo.value.delete_docs) for (const kind of String(en.docs || '').split(',').filter(Boolean)) await docs?.del(`${en.id}/${kind}`).catch(() => {});
      const bed = (await store.listBeds()).find(b => b.bed_id === en.bed_id);
      if (bed && bed.status !== 'free' && (!bed.lead_id || bed.lead_id === en.lead_id)) await store.putBed({ ...bed, status: 'free', lead_id: '', resident: '', free_from: '' });
      const line = `Moved out ${mo.value.date}${mo.value.note ? ': ' + mo.value.note : ''}`;
      const enrollment = await store.putEnrollment({ ...en, moved_out_at: mo.value.date, deposit_outcome: mo.value.deposit_outcome,
        docs: mo.value.delete_docs ? '' : en.docs, notes: [en.notes, line].filter(Boolean).join(' | ').slice(-300) });
      return json(200, { ok: true, enrollment });
    }
    if (route === 'enroll-purge' && request.method === 'POST') { // resident has left: delete the photos, keep the record
      const body = await readJson(request);
      const en = (await store.listEnrollments()).find(e => e.id === clean(body?.id, 12));
      if (!en) return json(404, { error: 'not_found' });
      for (const kind of String(en.docs || '').split(',').filter(Boolean)) await docs?.del(`${en.id}/${kind}`).catch(() => {});
      const line = `Documents deleted ${istTime(new Date())}`;
      return json(200, { ok: true, enrollment: await store.putEnrollment({ ...en, docs: '', notes: [en.notes, line].filter(Boolean).join(' | ').slice(-300) }) });
    }
    if (route === 'lead' && request.method === 'POST') { // typed in by the owner: WhatsApp, call, walk-in, referral
      const result = validateLead(await readJson(request), { manual: true });
      if (!result.ok) return json(422, { error: 'invalid', fields: result.errors });
      const { duplicate, existing } = await store.addLeadUnique(newLead(result.value, new Date(), ''), REPEAT_WINDOW_MS);
      return json(200, duplicate ? { ok: true, duplicate: true, id: existing?.id } : { ok: true });
    }
    if (route === 'update' && request.method === 'POST') {
      const result = validateLeadUpdate(await readJson(request));
      if (!result.ok) return json(422, { error: 'invalid' });
      const before = (await store.listLeads()).find(l => l.id === result.id);
      if (!before) return json(404, { error: 'not_found' });
      const after = await store.updateLead(result.id, result.patch);
      const bedChanges = await syncBed(store, before, after);
      return json(200, { ok: true, lead: after, bedChanges: bedChanges.length });
    }
    if (route === 'bed' && request.method === 'POST') {
      const result = validateBed(await readJson(request));
      if (!result.ok) return json(422, { error: 'invalid', message: result.error });
      return json(200, { ok: true, bed: await store.putBed(result.value) });
    }
    if (route === 'bed-remove' && request.method === 'POST') {
      const body = await readJson(request);
      const id = clean(body?.bed_id, 20);
      if (!id) return json(422, { error: 'invalid' });
      return (await store.removeBed(id)) ? json(200, { ok: true }) : json(404, { error: 'not_found' });
    }
  } catch (error) {
    console.error('admin request failed:', error.message);
    return json(502, { error: 'storage_error' });
  }
  return json(404, { error: 'not_found' });
}

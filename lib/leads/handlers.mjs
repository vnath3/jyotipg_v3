import { validateLead, validateEvent, validateLeadUpdate, validateBed, clean } from './validate.mjs';
import { newLead } from './store.mjs';
import { CONSENT_VERSION } from './config.mjs';
import { REMEMBER_SECONDS, SESSION_SECONDS, createLimiter, verifyPassword, createSession, verifySession, readCookie, sessionCookie, clearCookie, SESSION_COOKIE } from './auth.mjs';
import { summarize, istTime } from './stats.mjs';

const MAX_BODY = 4096;
const REPEAT_WINDOW_MS = 7 * 86400000; // the same number within a week is a repeat enquiry, not a new lead
export const limiters = {
  event: createLimiter(200, 60 * 60 * 1000),
  login: createLimiter(5, 15 * 60 * 1000)
};

const clientIp = request => (request.headers.get('x-nf-client-connection-ip') || request.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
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

// Public bed count for the website banner. Only numbers, never names.
export async function handleAvailability(request, { store }) {
  if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' });
  const cache = { 'cache-control': 'public, max-age=300' };
  if (!store) return json(200, { configured: false }, cache);
  try {
    const beds = await store.listBeds();
    if (!beds.length) return json(200, { configured: false }, cache);
    return json(200, { configured: true, total: beds.length, free: beds.filter(b => b.status === 'free').length }, cache);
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

export async function handleAdmin(request, { store, env = process.env }) {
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
      const [leads, events, beds] = await Promise.all([store.listLeads(), store.listEvents(), store.listBeds()]);
      leads.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      beds.sort((a, b) => String(a.bed_id).localeCompare(String(b.bed_id), 'en', { numeric: true }));
      return json(200, { leads, beds, summary: summarize(leads, events, beds, new Date(), days), storage: store.kind, now: new Date().toISOString() });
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

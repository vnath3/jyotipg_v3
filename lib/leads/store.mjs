// Storage adapter. Production: a Google Sheet through a small Apps Script web app
// (apps-script/Code.gs) that only reads and writes rows; every rule lives here in Node.
// Local development and tests use a JSON file store with the same methods.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LEAD_COLUMNS, EVENT_COLUMNS, BED_COLUMNS, ENROLL_COLUMNS } from './config.mjs';
import { RENT_COLUMNS } from './rent.mjs';

export const TABLES = { leads: LEAD_COLUMNS, events: EVENT_COLUMNS, beds: BED_COLUMNS, enrollments: ENROLL_COLUMNS, rent: RENT_COLUMNS };
const KEYS = { leads: 'id', beds: 'bed_id', enrollments: 'id', rent: 'id' };
const MAX_EVENTS = 20000;

export function newLead(value, now = new Date(), consentVersion = '') {
  const stamp = now.toISOString();
  return {
    id: randomUUID().slice(0, 8), created_at: stamp, ...value, consent_version: consentVersion,
    status: 'new', notes: value.notes || '', updated_at: stamp, city: value.city || '', region: value.region || '',
    visit_at: '', bed_id: '', lost_reason: '', contacted_at: '', repeats: '0'
  };
}

// Applies a dashboard change. contacted_at is stamped the first time a lead leaves "new".
export function mergePatch(lead, patch, nowIso = new Date().toISOString()) {
  const next = { ...lead, ...patch, updated_at: nowIso };
  if (patch.status !== undefined && patch.status !== 'lost' && patch.lost_reason === undefined) next.lost_reason = '';
  if (patch.status !== undefined && patch.status !== 'new' && !lead.contacted_at) next.contacted_at = nowIso;
  return next;
}

const toRecord = (tab, row) => Object.fromEntries(TABLES[tab].map((k, i) => [k, row[i] == null ? '' : String(row[i])]));
const toRow = (tab, rec) => TABLES[tab].map(k => (rec[k] == null ? '' : String(rec[k])));

// Shared behaviour on top of four primitives: list, append, put (replace by key), remove.
function withLogic(io, kind) {
  const store = {
    kind,
    listLeads: () => io.list('leads'),
    listEvents: async () => (await io.list('events')).slice(-MAX_EVENTS),
    listBeds: () => io.list('beds'),
    addLead: lead => io.append('leads', lead),
    addEvent: event => io.append('events', event),
    // Same phone inside the window counts as a repeat: return the earlier lead instead of storing twice.
    async addLeadUnique(lead, windowMs) {
      const since = Date.now() - windowMs;
      const existing = (await io.list('leads')).find(l => l.phone === lead.phone && new Date(l.created_at).getTime() > since);
      if (existing) return { duplicate: true, existing };
      await io.append('leads', lead);
      return { duplicate: false };
    },
    async updateLead(id, patch) {
      const lead = (await io.list('leads')).find(l => l.id === id);
      if (!lead) return null;
      const next = mergePatch(lead, patch);
      await io.put('leads', next);
      return next;
    },
    async putBed(bed) {
      const record = { ...bed, updated_at: new Date().toISOString() };
      await io.put('beds', record);
      return record;
    },
    removeBed: bedId => io.remove('beds', bedId),
    listEnrollments: () => io.list('enrollments'),
    listPayments: () => io.list('rent'),
    addPayment: p => io.append('rent', p),
    removePayment: id => io.remove('rent', id),
    addEnrollment: rec => io.append('enrollments', rec),
    async putEnrollment(rec) {
      const record = { ...rec, updated_at: new Date().toISOString() };
      await io.put('enrollments', record);
      return record;
    }
  };
  return store;
}

export function createFileStore(dir) {
  const file = tab => path.join(dir, tab + '.json');
  const read = async tab => { try { return JSON.parse(await readFile(file(tab), 'utf8')); } catch { return []; } };
  const write = async (tab, rows) => { await mkdir(dir, { recursive: true }); await writeFile(file(tab), JSON.stringify(rows, null, 1)); };
  return withLogic({
    list: read,
    async append(tab, rec) { const rows = await read(tab); rows.push(toRecord(tab, toRow(tab, rec))); await write(tab, tab === 'events' ? rows.slice(-MAX_EVENTS) : rows); },
    async put(tab, rec) {
      const key = KEYS[tab], rows = await read(tab), clean = toRecord(tab, toRow(tab, rec));
      const i = rows.findIndex(r => r[key] === rec[key]);
      if (i >= 0) rows[i] = clean; else rows.push(clean);
      await write(tab, rows);
    },
    async remove(tab, keyValue) {
      const key = KEYS[tab], rows = await read(tab), kept = rows.filter(r => r[key] !== keyValue);
      await write(tab, kept); return kept.length !== rows.length;
    }
  }, 'file');
}

// Google Apps Script web app bound to the Sheet (see apps-script/Code.gs). One POST per operation.
export function createAppsScriptStore({ url, token, fetchImpl = fetch, timeoutMs = 9000 }) {
  async function call(action, payload = {}) {
    const res = await fetchImpl(url, {
      method: 'POST', redirect: 'follow', headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ token, action, ...payload }), signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) throw new Error(`Apps Script request failed (${res.status})`);
    const data = await res.json();
    if (!data.ok) throw new Error(`Apps Script error: ${data.error || 'unknown'}`);
    return data;
  }
  return withLogic({
    list: async tab => (await call('list', { tab })).rows.map(r => toRecord(tab, r)),
    append: (tab, rec) => call('append', { tab, row: toRow(tab, rec) }),
    put: (tab, rec) => call('put', { tab, row: toRow(tab, rec) }),
    remove: async (tab, key) => Boolean((await call('remove', { tab, key })).found)
  }, 'apps-script');
}

export function createStore(env = process.env) {
  if (env.LEADS_APPS_SCRIPT_URL && env.LEADS_APPS_SCRIPT_TOKEN) return createAppsScriptStore({ url: env.LEADS_APPS_SCRIPT_URL, token: env.LEADS_APPS_SCRIPT_TOKEN });
  if (env.LOCAL_STORE === '1') return createFileStore(env.LOCAL_STORE_DIR || '.data');
  return null; // not configured: the admin answers 503; the website form still reaches the old Sheet
}

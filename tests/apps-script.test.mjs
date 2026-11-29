// Runs apps-script/Code.gs in a VM against an in-memory fake of the Jyoti_PG_Leads Google Sheet
// (Leads, Tenants, Payments, Properties tabs) and checks all three jobs: the original website
// webhook, the original reporting API, and the admin portal storage via the real adapter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createAppsScriptStore, newLead } from '../lib/leads/store.mjs';
import { syncBed } from '../lib/leads/handlers.mjs';

function fakeSpreadsheet(initial) {
  const sheets = [];
  const make = (name, rows = []) => {
    const sh = {
      name, rows,
      getName: () => name,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      setFrozenRows() {},
      appendRow: row => rows.push(Array.from(row)),
      deleteRow: n => rows.splice(n - 1, 1),
      getDataRange() { return this.getRange(1, 1, Math.max(rows.length, 1), Math.max(this.getLastColumn(), 1)); },
      getRange(row, col, numRows = 1, numCols = 1) {
        return {
          setValues(values) { values.forEach((v, i) => { rows[row - 1 + i] = rows[row - 1 + i] || []; v.forEach((cell, j) => { rows[row - 1 + i][col - 1 + j] = cell; }); }); return this; },
          getValues() { return Array.from({ length: numRows }, (_, i) => Array.from({ length: numCols }, (_, j) => (rows[row - 1 + i] || [])[col - 1 + j] ?? '')); },
          setFontWeight() { return this; }, setNumberFormat() { return this; }
        };
      }
    };
    sheets.push(sh);
    return sh;
  };
  for (const [name, rows] of Object.entries(initial)) make(name, rows);
  // Google Sheets matches tab names case-insensitively and refuses duplicates that differ only in case.
  const find = n => sheets.find(s => s.name.toLowerCase() === String(n).toLowerCase()) || null;
  const ss = {
    getName: () => 'Jyoti_PG_Leads',
    getSheetByName: find,
    getActiveSheet: () => sheets[0],
    insertSheet(n) { if (find(n)) throw new Error(`A sheet with the name "${n}" already exists.`); return make(n); },
    getDataRange: () => ({})
  };
  return { ss, sheets, find };
}

const LEGACY_LEADS = [['Timestamp', 'Name', 'Phone', 'Form', 'Source', 'Campaign', 'Tenant', 'ISO'], ['1/11/2026', 'Old Lead', '9876500000', 'visit', 'site', 'organic', 'jyoti-pg', '2026-11-01T10:00:00.000Z']];
const TENANTS = [['Phone', 'Name', 'Room', 'x', 'y', 'Status', 'z', 'Property'], ['9800000001', 'Asha', 'R1', '', '', 'Active', '', 'jyoti-pg'], ['9800000002', 'Bina', 'R2', '', '', 'left', '', 'jyoti-pg']];
const PAYMENTS = [['Phone', 'Month', 'Due', 'a', 'b', 'Status', 'Property', 'Name'], ['9800000001', 'Nov', 5000, '', '', 'pending', 'jyoti-pg', 'Asha'], ['9800000002', 'Nov', 5000, '', '', 'done', 'jyoti-pg', 'Bina']];
const PROPERTIES = [['Slug', 'Beds'], ['jyoti-pg', 10]];

async function loadScript(token) {
  const code = (await readFile(new URL('../apps-script/Code.gs', import.meta.url), 'utf8')).replace("const PORTAL_TOKEN = 'PASTE_YOUR_TOKEN_HERE';", `const PORTAL_TOKEN = '${token}';`);
  const fake = fakeSpreadsheet({ Leads: structuredClone(LEGACY_LEADS), Tenants: structuredClone(TENANTS), Payments: structuredClone(PAYMENTS), Properties: structuredClone(PROPERTIES), Sheet4: [] });
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => fake.ss },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k === 'API_TOKEN' ? 'report-token' : null) }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ text, setMimeType() { return this; } }) },
    JSON, String, Math, Date, Number, Object, Error
  });
  vm.runInContext(code, ctx);
  const post = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  const get = params => JSON.parse(ctx.doGet({ parameter: params }).text);
  const fetchImpl = async (_url, init) => new Response(ctx.doPost({ postData: { contents: init.body } }).text, { status: 200 });
  return { fake, post, get, fetchImpl };
}

test('original website webhook still appends to the Leads tab, unchanged', async () => {
  const { fake, post } = await loadScript('secret-token');
  const res = post({ name: 'Web Lead', phone: '+919876543210', form_type: 'availability', source: 'jyotipg_marketing', campaign: 'organic', tenant_slug: 'jyoti-pg', college: 'diems' });
  assert.equal(res.status, 'ok');
  const leads = fake.find('Leads').rows;
  assert.equal(leads.length, 3);
  assert.deepEqual(leads[2].slice(1, 7), ['Web Lead', '+919876543210', 'availability', 'jyotipg_marketing', 'organic', 'jyoti-pg']);
  assert.equal(leads[2].length, 8);
  assert.equal(fake.find('Pipeline'), null, 'a website post must not create portal tabs');
});

test('original reporting API (doGet) still works and still checks its token', async () => {
  const { get } = await loadScript('secret-token');
  assert.equal(get({ token: 'wrong', action: 'occupancy' }).message, 'unauthorized');
  const occ = get({ token: 'report-token', action: 'occupancy', property: 'jyoti-pg' });
  assert.equal(occ.status, 'ok');
  assert.deepEqual([occ.data.total_beds, occ.data.occupied], [10, 1]);
  const pay = get({ token: 'report-token', action: 'pending_payments' });
  assert.deepEqual(pay.data.pending.map(p => p.name), ['Asha']);
  assert.equal(get({ token: 'report-token', action: 'recent_leads', days: '400' }).status, 'ok');
});

test('portal: token required, unknown tabs refused', async () => {
  const { post, fake } = await loadScript('secret-token');
  assert.equal(post({ token: 'wrong', action: 'list', tab: 'leads' }).error, 'unauthorized');
  assert.equal(post({ token: 'secret-token', action: 'list', tab: 'Tenants' }).error, 'unknown_tab');
  const unset = await loadScript('PASTE_YOUR_TOKEN_HERE');
  assert.equal(unset.post({ token: 'PASTE_YOUR_TOKEN_HERE', action: 'list', tab: 'leads' }).error, 'unauthorized');
  assert.equal(fake.find('Leads').rows.length, 2, 'Leads untouched');
});

test('portal: leads, beds and events round-trip in their own tabs; original tabs untouched', async () => {
  const { fake, fetchImpl } = await loadScript('secret-token');
  const before = JSON.stringify(['Leads', 'Tenants', 'Payments', 'Properties'].map(n => fake.find(n).rows));
  const store = createAppsScriptStore({ url: 'https://script.google.com/fake', token: 'secret-token', fetchImpl });
  const lead = newLead({ name: 'Ira Kale', phone: '9876544444', channel: 'website', college: 'diems', notes: '=HYPERLINK("x")' });
  assert.equal((await store.addLeadUnique(lead, 86400000)).duplicate, false);
  assert.equal((await store.addLeadUnique(newLead({ name: 'Ira', phone: '9876544444' }), 86400000)).duplicate, true);
  assert.equal(fake.find('Pipeline').rows.length, 2, 'header + one lead');
  assert.equal(fake.find('Pipeline').rows[0][0], 'id');
  const updated = await store.updateLead(lead.id, { status: 'token_paid', bed_id: 'R2-A' });
  await store.putBed({ bed_id: 'R2-A', room: 'R2', status: 'free' });
  await store.putBed({ bed_id: 'R2-B', room: 'R2', status: 'free' });
  await syncBed(store, { ...lead }, updated);
  const beds = await store.listBeds();
  assert.deepEqual([beds[0].status, beds[0].lead_id, beds[0].resident], ['reserved', lead.id, 'Ira Kale']);
  const [again] = await store.listLeads();
  assert.deepEqual([again.status, again.college, again.notes], ['token_paid', 'diems', '=HYPERLINK("x")']);
  assert.equal(await store.removeBed('R2-B'), true);
  assert.equal(await store.removeBed('R2-B'), false);
  await store.addEvent({ ts: new Date().toISOString(), type: 'cta', action: 'call', page: '/' });
  assert.equal((await store.listEvents())[0].action, 'call');
  assert.deepEqual(fake.sheets.map(s => s.name), ['Leads', 'Tenants', 'Payments', 'Properties', 'Sheet4', 'Pipeline', 'Beds', 'Pipeline events']);
  assert.equal(JSON.stringify(['Leads', 'Tenants', 'Payments', 'Properties'].map(n => fake.find(n).rows)), before, 'original tabs unchanged');
});

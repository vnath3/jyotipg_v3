// Runs apps-script/Code.gs in a VM against an in-memory fake of Google Sheets, and drives it through
// the real Apps Script storage adapter. This checks the Node <-> Code.gs contract end to end
// before the script is pasted into Google.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createAppsScriptStore, newLead } from '../lib/leads/store.mjs';
import { syncBed } from '../lib/leads/handlers.mjs';

function fakeSheets() {
  const sheets = {};
  const make = name => {
    const rows = []; // rows[r][c], 0-based
    const sh = {
      name, rows,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      setFrozenRows() {},
      deleteRow: n => rows.splice(n - 1, 1),
      getRange(row, col, numRows = 1, numCols = 1) {
        return {
          setValues(values) { values.forEach((v, i) => { rows[row - 1 + i] = rows[row - 1 + i] || []; v.forEach((cell, j) => { rows[row - 1 + i][col - 1 + j] = cell; }); }); return this; },
          getValues() { return Array.from({ length: numRows }, (_, i) => Array.from({ length: numCols }, (_, j) => (rows[row - 1 + i] || [])[col - 1 + j] ?? '')); },
          setFontWeight() { return this; }, setNumberFormat() { return this; }
        };
      }
    };
    return sh;
  };
  return {
    sheets,
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = make(n)) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ text, setMimeType() { return this; } }) }
  };
}

async function loadScript(token) {
  const code = (await readFile(new URL('../apps-script/Code.gs', import.meta.url), 'utf8')).replace("'PASTE_YOUR_TOKEN_HERE';", `'${token}';`);
  const g = fakeSheets();
  const ctx = vm.createContext({ ...g, JSON, String, Math, Date, Number });
  vm.runInContext(code, ctx);
  const fetchImpl = async (_url, init) => new Response(ctx.doPost({ postData: { contents: init.body } }).text, { status: 200 });
  return { g, ctx, fetchImpl };
}

test('Code.gs: rejects a wrong token and unknown tabs', async () => {
  const { ctx } = await loadScript('secret-token');
  const call = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  assert.equal(call({ token: 'wrong', action: 'list', tab: 'leads' }).error, 'unauthorized');
  assert.equal(call({ token: 'secret-token', action: 'list', tab: 'passwords' }).error, 'unknown_tab');
  const { ctx: unset } = await loadScript('PASTE_YOUR_TOKEN_HERE');
  assert.equal(JSON.parse(unset.doPost({ postData: { contents: JSON.stringify({ token: 'PASTE_YOUR_TOKEN_HERE', action: 'list', tab: 'leads' }) } }).text).error, 'unauthorized');
});

test('Code.gs + adapter: leads, updates, beds and events round-trip through the sheet', async () => {
  const { g, fetchImpl } = await loadScript('secret-token');
  const store = createAppsScriptStore({ url: 'https://script.google.com/fake', token: 'secret-token', fetchImpl });
  const lead = newLead({ name: 'Ira Kale', phone: '9876544444', channel: 'website', college: 'diems', notes: '=HYPERLINK("x")' });
  assert.equal((await store.addLeadUnique(lead, 86400000)).duplicate, false);
  assert.equal((await store.addLeadUnique(newLead({ name: 'Ira', phone: '9876544444' }), 86400000)).duplicate, true);
  assert.equal(g.sheets.leads.rows.length, 2, 'header + one lead');
  assert.equal(g.sheets.leads.rows[0][0], 'id');
  const updated = await store.updateLead(lead.id, { status: 'token_paid', bed_id: 'R2-A' });
  assert.equal(updated.status, 'token_paid');
  await store.putBed({ bed_id: 'R2-A', room: 'R2', status: 'free' });
  await store.putBed({ bed_id: 'R2-B', room: 'R2', status: 'free' });
  await syncBed(store, { ...lead }, updated);
  const beds = await store.listBeds();
  assert.equal(beds.length, 2);
  assert.deepEqual([beds[0].status, beds[0].lead_id, beds[0].resident], ['reserved', lead.id, 'Ira Kale']);
  const [again] = await store.listLeads();
  assert.deepEqual([again.status, again.college, again.notes], ['token_paid', 'diems', '=HYPERLINK("x")']);
  assert.ok(again.contacted_at);
  assert.equal(await store.removeBed('R2-B'), true);
  assert.equal(await store.removeBed('R2-B'), false);
  assert.equal((await store.listBeds()).length, 1);
  await store.addEvent({ ts: new Date().toISOString(), type: 'cta', action: 'call', page: '/' });
  assert.equal((await store.listEvents())[0].action, 'call');
});

/**
 * Jyoti Girls PG leads: Google Apps Script storage backend.
 *
 * It only reads and writes rows; all rules live in the website's functions.
 * Bind it to the Google Sheet that should hold the data (the existing
 * Jyoti_PG_Leads sheet is fine: it adds its own "leads", "events" and "beds"
 * tabs and leaves your existing tabs alone).
 *
 * Deploy: Deploy > New deployment > Web app > Execute as: Me > Who has access: Anyone.
 * Every request must carry TOKEN, so the address alone is useless to anyone else.
 */
const TOKEN = 'PASTE_YOUR_TOKEN_HERE';

// Keep in sync with lib/leads/config.mjs. New columns are only ever appended at the end.
const TABLES = {
  leads: ['id', 'created_at', 'name', 'phone', 'college', 'move_in', 'channel', 'form_type',
    'source', 'utm_source', 'utm_medium', 'utm_campaign', 'consent_version', 'status', 'notes', 'updated_at',
    'city', 'region', 'device', 'visit_at', 'bed_id', 'lost_reason', 'contacted_at', 'repeats'],
  events: ['ts', 'type', 'action', 'page'],
  beds: ['bed_id', 'room', 'status', 'lead_id', 'resident', 'free_from', 'notes', 'updated_at']
};
const MAX_ROWS = 20000;

function doGet() { return out({ ok: true, service: 'jyotipg-leads' }); }

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (!TOKEN || TOKEN === 'PASTE_YOUR_TOKEN_HERE' || body.token !== TOKEN) return out({ ok: false, error: 'unauthorized' });
    if (!TABLES[body.tab]) return out({ ok: false, error: 'unknown_tab' });
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try { return out(handle(body)); } finally { lock.releaseLock(); }
  } catch (err) {
    return out({ ok: false, error: String((err && err.message) || err) });
  }
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sheet(name) {
  const columns = TABLES[name];
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0 || sh.getLastColumn() < columns.length) {
    sh.getRange(1, 1, 1, columns.length).setValues([columns]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// Text format on every written row, so Sheets never turns a value into a formula, number or date.
function writeRow(sh, at, row) {
  sh.getRange(at, 1, 1, row.length).setNumberFormat('@').setValues([row.map(function (v) { return v == null ? '' : String(v); })]);
}

function readAll(sh, width) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  const first = Math.max(2, last - MAX_ROWS + 1);
  return sh.getRange(first, 1, last - first + 1, width).getValues().map(function (r) {
    return r.map(function (v) { return v === null || v === undefined ? '' : String(v); });
  });
}

function findRow(sh, key) {
  const last = sh.getLastRow();
  if (last < 2) return -1;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(key)) return i + 2;
  return -1;
}

function handle(body) {
  const columns = TABLES[body.tab];
  const sh = sheet(body.tab);
  if (body.action === 'list') return { ok: true, rows: readAll(sh, columns.length) };
  if (body.action === 'append') {
    writeRow(sh, sh.getLastRow() + 1, (body.row || []).slice(0, columns.length));
    return { ok: true };
  }
  if (body.action === 'put') { // replace the row whose first cell matches, or add it
    const row = (body.row || []).slice(0, columns.length);
    const at = findRow(sh, row[0]);
    writeRow(sh, at > 0 ? at : sh.getLastRow() + 1, row);
    return { ok: true, found: at > 0 };
  }
  if (body.action === 'remove') {
    const at = findRow(sh, body.key);
    if (at > 0) sh.deleteRow(at);
    return { ok: true, found: at > 0 };
  }
  return { ok: false, error: 'unknown_action' };
}

/**
 * Jyoti_PG_Leads: Apps Script for the Jyoti_PG_Leads Google Sheet.
 *
 * One script, three jobs:
 *   1. Website lead webhook (original): POST without "action" -> appends a row to the "Leads" tab.
 *   2. Reporting API (original): GET ?token=...&action=occupancy|pending_payments|recent_leads,
 *      reading the Tenants, Payments, Properties and Leads tabs (token in Script Properties: API_TOKEN).
 *   3. Admin portal storage (new): POST with "token", "action" and "tab" -> reads/writes the
 *      "Pipeline", "Pipeline events", "Beds", "Enrollments" and "Rent" tabs. It never touches the tabs above.
 *
 * Deploy with Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 * Existing deployments keep running their own version untouched, so the website webhook and the
 * reporting API addresses already in use keep working; the new address is for the admin portal.
 */
const PORTAL_TOKEN = 'PASTE_YOUR_TOKEN_HERE';

// ─── 1 + 3: POST ───────────────────────────────────────────────────────────────
function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonOut({ status: 'error', message: 'invalid json' });
  }
  if (data && data.action && data.tab) return portalPost(data); // admin portal
  return legacyLeadPost(data);                                // website lead webhook (unchanged)
}

// ─── 1: Website lead webhook (original behaviour, unchanged) ───────────────────
const SHEET_NAME = 'Leads';

function legacyLeadPost(data) {
  try {
    const sheet = SpreadsheetApp
      .getActiveSpreadsheet()
      .getSheetByName(SHEET_NAME)
      || SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();

    sheet.appendRow([
      new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      data.name        || data['contact.name'] || '',
      data.phone       || data['contact.phone'] || '',
      data.form_type   || '',
      data.source      || '',
      data.campaign    || '',
      data.tenant_slug || data.tenant || '',
      new Date().toISOString()
    ]);

    return jsonOut({ status: 'ok' });
  } catch (err) {
    return jsonOut({ status: 'error', message: err.message });
  }
}

// ─── 2: Reporting API (original behaviour, unchanged) ──────────────────────────
function doGet(e) {
  const token = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (e.parameter.token !== token) return jsonOut({ status: 'error', message: 'unauthorized' });

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const action = e.parameter.action;
  const propertyFilter = e.parameter.property; // optional, e.g. ?property=jyoti-pg
  let payload;

  if (action === 'occupancy') {
    const sheet = ss.getSheetByName('Tenants');
    if (!sheet) return jsonOut({ status: 'error', message: 'sheet not found: Tenants' });
    const rows = ss.getDataRange ? sheet.getDataRange().getValues().slice(1).filter(r => r[1]) : [];
    const scoped = propertyFilter ? rows.filter(r => r[7] === propertyFilter) : rows;
    const active = scoped.filter(r => String(r[5]).toLowerCase() === 'active');

    const bedMap = getBedCapacity(ss); // { slug: totalBeds }
    const totalBeds = propertyFilter
      ? (bedMap[propertyFilter] ?? null)
      : Object.values(bedMap).reduce((sum, n) => sum + n, 0);

    payload = {
      total_beds: totalBeds,
      occupied: active.length,
      by_property_room: active.reduce((acc, r) => {
        const key = `${r[7]}::${r[2]}`;
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {})
    };

  } else if (action === 'pending_payments') {
    const paySheet = ss.getSheetByName('Payments');
    if (!paySheet) return jsonOut({ status: 'error', message: 'sheet not found: Payments' });

    const rows = paySheet.getDataRange().getValues().slice(1).filter(r => r[0]);
    const scoped = propertyFilter ? rows.filter(r => r[6] === propertyFilter) : rows;

    payload = {
      // Allow-list on 'pending', not a deny-list on 'paid': any settled status
      // other than the exact string 'pending' (done, paid, completed, a typo,
      // ...) must fall out of this report. A deny-list only catching 'paid'
      // let a row marked 'done' show up as still pending — see incident where
      // a tenant's payment was marked done but kept appearing here.
      pending: scoped
        .filter(r => String(r[5]).toLowerCase() === 'pending')
        .map(r => ({
          phone: String(r[0]),
          property: r[6],
          name: r[7] || null,
          month: r[1],
          due: r[2]
        }))
    };

  } else if (action === 'recent_leads') {
    const sheet = ss.getSheetByName('Leads');
    if (!sheet) return jsonOut({ status: 'error', message: 'sheet not found: Leads' });
    const days = Number(e.parameter.days) || 7;
    const cutoff = Date.now() - days * 86400000;
    const rows = sheet.getDataRange().getValues().slice(1).filter(r => r[1]);
    const scoped = propertyFilter ? rows.filter(r => r[6] === propertyFilter) : rows;

    payload = {
      leads: scoped
        .filter(r => r[7] && new Date(r[7]).getTime() > cutoff)
        .map(r => ({ ts: r[7], name: r[1], phone: String(r[2]), source: r[4], property: r[6] }))
    };

  } else {
    return jsonOut({ status: 'error', message: 'unknown action' });
  }

  payload.generated_at = new Date().toISOString();
  payload.source_sheet = ss.getName() + '/' + action;
  return jsonOut({ status: 'ok', data: payload });
}

function getBedCapacity(ss) {
  const sheet = ss.getSheetByName('Properties');
  if (!sheet) return {}; // gracefully degrade to null totals if sheet not yet created
  const rows = sheet.getDataRange().getValues().slice(1).filter(r => r[0]);
  return rows.reduce((acc, r) => { acc[r[0]] = Number(r[1]) || 0; return acc; }, {});
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ─── 3: Admin portal storage (new) ─────────────────────────────────────────────
// Only reads and writes rows; every rule lives in the website's functions (lib/leads).
// Tab names are deliberately different from "Leads": Google treats tab names case-insensitively.
const PORTAL_TABS = {
  leads: { sheet: 'Pipeline', columns: ['id', 'created_at', 'name', 'phone', 'college', 'move_in', 'channel', 'form_type',
    'source', 'utm_source', 'utm_medium', 'utm_campaign', 'consent_version', 'status', 'notes', 'updated_at',
    'city', 'region', 'device', 'visit_at', 'bed_id', 'lost_reason', 'contacted_at', 'repeats'] },
  events: { sheet: 'Pipeline events', columns: ['ts', 'type', 'action', 'page'] },
  beds: { sheet: 'Beds', columns: ['bed_id', 'room', 'status', 'lead_id', 'resident', 'free_from', 'notes', 'updated_at'] },
  enrollments: { sheet: 'Enrollments', columns: ['id', 'created_at', 'status', 'name', 'phone', 'dob', 'email', 'address', 'college', 'course',
    'parent_name', 'parent_relation', 'parent_phone', 'move_in_date', 'aadhaar_last4', 'docs', 'minor', 'parent_consent',
    'consent_version', 'lead_id', 'bed_id', 'rent', 'deposit', 'rent_due_day', 'notes', 'reviewed_at', 'updated_at',
    'moved_out_at', 'deposit_outcome'] },
  rent: { sheet: 'Rent', columns: ['id', 'enrollment_id', 'month', 'amount', 'paid_on', 'method', 'note', 'created_at'] }
};
const PORTAL_MAX_ROWS = 20000;

function portalPost(body) {
  try {
    if (!PORTAL_TOKEN || PORTAL_TOKEN === 'PASTE_YOUR_TOKEN_HERE' || body.token !== PORTAL_TOKEN) return jsonOut({ ok: false, error: 'unauthorized' });
    const tab = PORTAL_TABS[body.tab];
    if (!tab) return jsonOut({ ok: false, error: 'unknown_tab' });
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try { return jsonOut(portalHandle(body, tab)); } finally { lock.releaseLock(); }
  } catch (err) {
    return jsonOut({ ok: false, error: String((err && err.message) || err) });
  }
}

function portalSheet(tab) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(tab.sheet);
  if (!sh) sh = ss.insertSheet(tab.sheet);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, tab.columns.length).setValues([tab.columns]).setFontWeight('bold');
    sh.setFrozenRows(1);
  } else if (sh.getLastColumn() < tab.columns.length) { // a newer version added columns at the end
    sh.getRange(1, 1, 1, tab.columns.length).setValues([tab.columns]).setFontWeight('bold');
  }
  return sh;
}

// Text format on every written row, so Sheets never turns a value into a formula, number or date.
function portalWriteRow(sh, at, row) {
  sh.getRange(at, 1, 1, row.length).setNumberFormat('@').setValues([row.map(function (v) { return v == null ? '' : String(v); })]);
}

function portalReadAll(sh, width) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  const first = Math.max(2, last - PORTAL_MAX_ROWS + 1);
  return sh.getRange(first, 1, last - first + 1, width).getValues().map(function (r) {
    return r.map(function (v) { return v === null || v === undefined ? '' : String(v); });
  });
}

function portalFindRow(sh, key) {
  const last = sh.getLastRow();
  if (last < 2) return -1;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(key)) return i + 2;
  return -1;
}

function portalHandle(body, tab) {
  const width = tab.columns.length;
  const sh = portalSheet(tab);
  if (body.action === 'list') return { ok: true, rows: portalReadAll(sh, width) };
  if (body.action === 'append') {
    portalWriteRow(sh, sh.getLastRow() + 1, (body.row || []).slice(0, width));
    return { ok: true };
  }
  if (body.action === 'put') { // replace the row whose first cell matches, or add it
    const row = (body.row || []).slice(0, width);
    const at = portalFindRow(sh, row[0]);
    portalWriteRow(sh, at > 0 ? at : sh.getLastRow() + 1, row);
    return { ok: true, found: at > 0 };
  }
  if (body.action === 'remove') {
    const at = portalFindRow(sh, body.key);
    if (at > 0) sh.deleteRow(at);
    return { ok: true, found: at > 0 };
  }
  return { ok: false, error: 'unknown_action' };
}

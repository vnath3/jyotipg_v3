// Website lead form endpoint (/.netlify/functions/submit-lead).
// Must stay .mjs: as .js, Netlify converts it to CommonJS and require()s the .mjs files in
// lib/leads, which crashes on Netlify's Node with ERR_REQUIRE_ESM before any code runs.
//
// Writes each lead to two places:
//   1. the admin portal's pipeline Sheet (lib/leads), when LEADS_APPS_SCRIPT_URL/TOKEN are set;
//   2. the original Jyoti_PG_Leads Apps Script webhook (GSHEET_WEBHOOK_URL), unchanged.
// The visitor sees success if either save worked, so switching storage can never lose a lead.
//
// ESM export: package.json declares "type": "module", so a CommonJS
// `exports.handler` fails Netlify's function bundling step.
import { saveWebsiteLead, limiters } from '../../lib/leads/handlers.mjs';
import { getStore } from '../../lib/leads/runtime.mjs';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (statusCode, body) => ({ statusCode, headers: corsHeaders, body: JSON.stringify(body) });

// Netlify passes the visitor's approximate location as base64 JSON in x-nf-geo.
function readGeo(headers) {
  try {
    const raw = headers && (headers['x-nf-geo'] || headers['X-Nf-Geo']);
    return raw ? JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) : null;
  } catch { return null; }
}

async function sendToLegacySheet(url, payload) {
  const tenantSlug = 'jyoti-pg';
  const outbound = Object.assign({}, payload, {
    identity_type: 'slug', identity_value: tenantSlug, tenant_slug: tenantSlug,
    source: payload.source || 'jyotipg_marketing',
    campaign: payload.campaign || 'organic',
    form_payload: Object.assign({ tenant_slug: tenantSlug }, payload.form_payload || {})
  });
  // Send the fully-enriched payload (UTM fields included). Apps Script answers 2xx/3xx on success.
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(outbound) });
  if (response.status >= 400) throw new Error(`legacy webhook ${response.status}: ${(await response.text()).slice(0, 200)}`);
}

export const handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders };
  if (event.httpMethod !== 'POST') return reply(405, { error: 'method_not_allowed' });
  const h = event.headers || {};
  const ip = String(h['x-nf-client-connection-ip'] || h['x-forwarded-for'] || 'unknown').split(',')[0].trim();
  if (!limiters.form.take(ip)) return reply(429, { error: 'too_many_requests' });

  let payload = {};
  try {
    const rawBody = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body;
    payload = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return reply(400, { error: 'invalid_json' });
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return reply(400, { error: 'invalid_json' });

  // Server-side checks: the endpoint is public and can be POSTed to directly.
  const name = typeof payload.name === 'string' ? payload.name.trim() : '';
  const phone = typeof payload.phone === 'string' ? payload.phone.trim() : '';
  if (!name) return reply(400, { error: 'invalid_name' });
  if (!/^\+?\d{10,15}$/.test(phone.replace(/[\s-]/g, ''))) return reply(400, { error: 'invalid_phone' });
  // Honeypot: a hidden field people never fill but bots do. Pretend success, store nothing.
  if (payload.website_url) return reply(200, { status: 'ok', message: 'Lead captured' });
  payload.name = name;
  payload.phone = phone;

  const legacyUrl = process.env.GSHEET_WEBHOOK_URL;
  const store = getStore();
  if (!legacyUrl && !store) {
    console.error('submit-lead misconfigured: neither GSHEET_WEBHOOK_URL nor the leads store is set');
    return reply(500, { error: 'server_misconfigured' });
  }

  const jobs = [];
  if (store) jobs.push(saveWebsiteLead({ ...payload, page: payload.page || payload.source }, { store, geo: readGeo(event.headers) }).then(r => {
    if (!r.saved) throw new Error(r.invalid ? 'pipeline rejected lead as invalid' : 'pipeline did not save');
    return 'pipeline';
  }));
  if (legacyUrl) jobs.push(sendToLegacySheet(legacyUrl, payload).then(() => 'legacy'));

  const results = await Promise.allSettled(jobs);
  results.filter(r => r.status === 'rejected').forEach(r => console.error('submit-lead save failed:', r.reason && r.reason.message));
  const saved = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  if (!saved.length) return reply(502, { error: 'upstream_error' });
  return reply(200, { status: 'ok', message: 'Lead captured', saved });
};

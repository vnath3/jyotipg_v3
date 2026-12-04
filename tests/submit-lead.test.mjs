// The website form function writes to the new pipeline and the old Sheet webhook.
// A lead must never be lost when either side is missing or failing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'jp-submit-'));
process.env.LOCAL_STORE = '1';
process.env.LOCAL_STORE_DIR = dir;
const { handler } = await import('../netlify/functions/submit-lead.mjs');

const realFetch = globalThis.fetch;
let legacyCalls = [];
function legacy(status) {
  globalThis.fetch = async (url, init) => { legacyCalls.push({ url, body: JSON.parse(init.body) }); return new Response('ok', { status }); };
}
const submit = body => handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify(body) });
const stored = async () => { try { return JSON.parse(await readFile(path.join(dir, 'leads.json'), 'utf8')); } catch { return []; } };

test.afterEach(() => { globalThis.fetch = realFetch; legacyCalls = []; delete process.env.GSHEET_WEBHOOK_URL; });

test('saves to both the pipeline and the old Sheet', async () => {
  process.env.GSHEET_WEBHOOK_URL = 'https://legacy.example/exec'; legacy(200);
  const res = await submit({ name: 'Pooja', phone: '+919876511111', college: 'deogiri', move_in: 'this_month', form_type: 'visit', utm_source: 'google', page: '/' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body).saved.sort(), ['legacy', 'pipeline']);
  assert.equal(legacyCalls.length, 1);
  assert.equal(legacyCalls[0].body.utm_source, 'google');
  assert.equal(legacyCalls[0].body.tenant_slug, 'jyoti-pg');
  const lead = (await stored()).find(l => l.phone === '9876511111');
  assert.deepEqual([lead.college, lead.move_in, lead.form_type, lead.channel, lead.source], ['deogiri', 'this_month', 'visit', 'website', '/']);
});

test('old Sheet down: the pipeline still saves and the visitor sees success', async () => {
  process.env.GSHEET_WEBHOOK_URL = 'https://legacy.example/exec'; legacy(500);
  const res = await submit({ name: 'Nisha', phone: '9876522222' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body).saved, ['pipeline']);
});

test('validation and honeypot', async () => {
  assert.equal((await submit({ name: '', phone: '9876543210' })).statusCode, 400);
  assert.equal((await submit({ name: 'A', phone: '12' })).statusCode, 400);
  const before = (await stored()).length;
  const bot = await submit({ name: 'Bot', phone: '9876533333', website_url: 'http://spam' });
  assert.equal(bot.statusCode, 200);
  assert.equal((await stored()).length, before);
  assert.equal((await handler({ httpMethod: 'POST', headers: {}, body: '{nope' })).statusCode, 400);
  assert.equal((await handler({ httpMethod: 'GET', headers: {} })).statusCode, 405);
});

test('one visitor cannot flood the form (per-IP limit)', async () => {
  const hit = () => handler({ httpMethod: 'POST', headers: { 'x-nf-client-connection-ip': '5.6.7.8' }, body: '{nope' });
  for (let i = 0; i < 10; i++) assert.equal((await hit()).statusCode, 400);
  assert.equal((await hit()).statusCode, 429);
});

// Browser check of the admin (Rent tab + assistant) against sample data.
// Needs Playwright and Chrome:  npm i -D playwright && npm run build && npm run e2e:admin
// (Set CHROME=/path/to/chrome if Playwright's own browser is not installed.)
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

let chromium;
try { ({ chromium } = await import(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright is not installed: npm i -D playwright'); process.exit(2); }

const PORT = 8898, PW = 'e2e-pass-1234', BASE = `http://localhost:${PORT}`;
const dir = await mkdtemp(path.join(tmpdir(), 'jp-e2e-'));
// Dates relative to today (IST) so the check behaves the same on any day of the month:
// rent fell due 8 days ago; Asha paid it, Kavya did not (exactly one month owed).
const shift = (ym, n) => { const [y, m] = ym.split('-').map(Number), i = y * 12 + m - 1 + n; return `${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`; };
const dueDay = new Date(Date.now() + 330 * 60000 - 8 * 86400000);
const cur = dueDay.toISOString().slice(0, 7), day = String(Math.min(dueDay.getUTCDate(), 28)), m1 = shift(cur, -1), m2 = shift(cur, -2);
const E = (id, name, phone, extra) => ({ id, status: 'approved', name, phone, parent_name: 'Parent ' + name, parent_phone: '98000000' + id.slice(-2).padStart(2, '0'), rent: '5000', deposit: '5000', rent_due_day: day, move_in_date: m2 + '-01', reviewed_at: m2 + '-01T05:00:00Z', created_at: m2 + '-01', ...extra });
const P = (id, who, month) => ({ id, enrollment_id: who, month, amount: '5000', paid_on: month + '-01', method: 'upi', note: '', created_at: '' });
await writeFile(path.join(dir, 'enrollments.json'), JSON.stringify([
  E('r01', 'Kavya Shinde', '9800000007', { bed_id: 'R1-A' }),
  E('r02', 'Asha Patil', '9800000001', { bed_id: 'R1-B' })
]));
await writeFile(path.join(dir, 'rent.json'), JSON.stringify([P('p1', 'r01', m2), P('p2', 'r01', m1), P('p3', 'r02', m2), P('p4', 'r02', m1), P('p5', 'r02', cur)]));
await writeFile(path.join(dir, 'beds.json'), JSON.stringify([{ bed_id: 'R1-A', room: 'R1', status: 'occupied', lead_id: '', resident: 'Kavya', free_from: '', notes: '', updated_at: '' }, { bed_id: 'R2-A', room: 'R2', status: 'free', lead_id: '', resident: '', free_from: '', notes: '', updated_at: '' }]));
await writeFile(path.join(dir, 'leads.json'), JSON.stringify([{ id: 'n1', name: 'Anjali More', phone: '9811111111', status: 'new', college: 'deogiri', channel: 'website', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }]));

const server = spawn(process.execPath, ['scripts/dev-server.mjs'], { env: { ...process.env, PORT: String(PORT), LOCAL_STORE: '1', LOCAL_STORE_DIR: dir, ADMIN_PASSWORD_SHA256: createHash('sha256').update(PW).digest('hex'), SESSION_SECRET: 'e'.repeat(40) }, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 1200));
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  await p.goto(BASE + '/ops-b634b8c0fc1e');
  await p.fill('#pw', PW); await p.click('#loginForm button'); await p.waitForSelector('#app:not([hidden])');
  await p.click('.aj-btn', { force: true }); await p.waitForTimeout(900);
  const ask = async q => { await p.fill('.aj-in input', q); await p.click('.aj-in button'); await p.waitForTimeout(700); return p.locator('.aj-m.bot').last().innerText(); };
  assert.match(await p.locator('.aj-m.bot').first().innerText(), /🔴 1 late on rent/, 'summary mentions exactly one late resident');
  const lateAns = await ask('who is late?');
  assert.match(lateAns, /Kavya Shinde/);
  assert.doesNotMatch(lateAns, /Asha/);
  assert.match(await ask('khali beds?'), /R2-A/);
  assert.match(await ask('9811111'), /Anjali More/);
  await ask('who is late');
  await p.locator('.aj-m.bot').last().locator('button:has-text("Mark paid")').first().click();
  await p.click('#payForm button[value=save]'); await p.waitForTimeout(1000);
  assert.match(await ask('who is late'), /Nobody is late/);
  await p.click('.aj-x'); await p.click('[data-tab=insights]');
  assert.equal(await p.locator('#tab-insights .bar').count() > 0, true, 'insights bars render');
  assert.deepEqual(errors, []);
  console.log('admin e2e: all checks passed');
} finally { await browser.close(); server.kill(); }

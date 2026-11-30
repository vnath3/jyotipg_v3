// Admin assistant: what it understands, what it counts, and who it finds.
// Loads the browser file assistant-core.js in a sandbox, exactly as the admin page does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { buildRent } from '../lib/leads/rent.mjs';

const src = await readFile(new URL('../public/ops-b634b8c0fc1e/assistant-core.js', import.meta.url), 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(src, sandbox);
// Results come from the sandbox, so they are copied into normal arrays before comparing.
const J = x => JSON.parse(JSON.stringify(x));
const RAW = sandbox.window.JPCore;
const CORE = { intent: RAW.intent, attention: RAW.attention, facts: (d, n) => J(RAW.facts(d, n)), findMatches: (d, q) => J(RAW.findMatches(d, q)) };
const NOW = new Date('2026-11-30T12:30:00Z'); // 18:00 IST

test('understands the usual questions, in English and Hinglish', () => {
  const cases = {
    brief: ['hi', 'Hello', 'namaste', "what's up", 'summary', 'today', 'aaj ka status'],
    late: ['who is late?', 'Who has not paid', 'rent overdue', 'baaki kisne?', 'unpaid rent', 'defaulters'],
    due: ['due soon', 'rent due this week', 'upcoming rent', 'send reminder'],
    collection: ['how much collected this month', 'kitna aaya', 'total rent this month', 'income', 'rent received'],
    beds: ['free beds', 'khali beds?', 'any vacancy', 'rooms', 'are we full'],
    calls: ['who to call', 'new enquiries', 'leads'],
    visits: ['visits', 'who is coming for a tour', 'kal kaun aane wala'],
    forms: ['forms', 'enrollment to approve', 'aadhaar documents'],
    add: ['add lead', 'create a new enquiry', 'naya lead'],
    refresh: ['refresh', 'reload data'],
    find: ['kavya', 'Sneha Kulkarni', '98222', 'find riya'],
    menu: ['', '   ']
  };
  for (const [want, phrases] of Object.entries(cases)) for (const p of phrases) assert.equal(CORE.intent(p), want, `"${p}" should be ${want}`);
});

const lead = (id, status, extra = {}) => ({ id, name: 'Lead ' + id, phone: '98' + id.padStart(8, '0'), status, college: 'deogiri', created_at: '2026-11-30T04:00:00Z', updated_at: '2026-11-30T04:00:00Z', visit_at: '', ...extra });
const enrollment = (id, over = {}) => ({ id, status: 'approved', name: 'Asha Patil', phone: '9800000001', parent_name: 'Sunil', parent_phone: '9800000002', bed_id: 'R1-A',
  rent: '5000', deposit: '5000', rent_due_day: '15', move_in_date: '2026-10-15', reviewed_at: '2026-10-10T05:00:00Z', ...over });

function sample() {
  const enrollments = [
    enrollment('a1'),
    enrollment('b2', { name: 'Sneha Kulkarni', phone: '9800000003', rent_due_day: '2', move_in_date: '2026-10-02', bed_id: 'R1-B' }),
    enrollment('c3', { name: 'Old Resident', phone: '9800000009', moved_out_at: '2026-11-01' }),
    { id: 'f1', status: 'pending', name: 'Riya Deshmukh', phone: '9876511111' }
  ];
  const payments = [
    { id: 'p1', enrollment_id: 'a1', month: '2026-10', amount: '5000' },
    { id: 'p2', enrollment_id: 'b2', month: '2026-10', amount: '5000' },
    { id: 'p3', enrollment_id: 'b2', month: '2026-11', amount: '5000' }
  ];
  return {
    leads: [
      lead('1', 'new', { created_at: '2026-11-30T06:00:00Z' }), lead('2', 'new', { created_at: '2026-11-29T06:00:00Z' }),
      lead('3', 'visit_booked', { visit_at: '2026-12-01T11:00' }), lead('4', 'visit_booked', { name: 'Neha Joshi', visit_at: '2026-12-09T11:00' }),
      lead('5', 'visited', { updated_at: '2026-11-28T04:00:00Z' }), lead('6', 'visited', { updated_at: '2026-11-30T10:00:00Z' }),
      lead('7', 'new', { name: 'Asha Patil', phone: '9800000001' })
    ],
    beds: [{ bed_id: 'R1-A', status: 'occupied' }, { bed_id: 'R1-B', status: 'occupied' }, { bed_id: 'R2-A', status: 'free' }, { bed_id: 'R2-B', status: 'reserved' }],
    enrollments, rentReady: true, rent: buildRent(enrollments, payments, NOW)
  };
}

test('counts what needs the owner from live data', () => {
  const f = CORE.facts(sample(), NOW);
  assert.deepEqual(f.calls.map(l => l.id), ['2', '7', '1']); // oldest first (29th, then 30th 04:00, then 30th 06:00)
  assert.deepEqual(f.visits.map(l => l.id), ['3']); // only today/tomorrow
  assert.deepEqual(f.follow.map(l => l.id), ['5']); // visited more than a day ago
  assert.deepEqual(f.late.map(r => r.name), ['Asha Patil']); // Nov due 15th, unpaid
  assert.deepEqual(f.due.map(r => r.name), ['Sneha Kulkarni']); // Dec due 2nd
  assert.deepEqual(f.forms.map(e => e.name), ['Riya Deshmukh']);
  assert.deepEqual(f.freeBeds.map(b => b.bed_id), ['R2-A']);
  assert.equal(f.rentReady, true);
  assert.equal(RAW.attention(RAW.facts(sample(), NOW)), 3 + 1 + 1 + 1);
});

test('empty or still-loading data never breaks it', () => {
  const f = CORE.facts(null, NOW);
  assert.equal(RAW.attention(RAW.facts(null, NOW)), 0);
  assert.deepEqual([f.beds.length, f.rentReady, f.month], [0, false, '']);
  assert.equal(CORE.findMatches(null, 'asha'), null);
});

test('finds people by name or part of a phone number', () => {
  const d = sample();
  const byName = CORE.findMatches(d, 'find asha');
  assert.deepEqual(byName.residents.map(r => r.name), ['Asha Patil']);
  assert.equal(byName.leads.length, 0, 'the same person as a lead is not shown twice');
  assert.deepEqual(CORE.findMatches(d, 'sneha kul').residents.map(r => r.id), ['b2']);
  assert.deepEqual(CORE.findMatches(d, '76511').forms.map(e => e.name), ['Riya Deshmukh']);
  assert.deepEqual(CORE.findMatches(d, 'neha').leads.map(l => l.id), ['4']);
  assert.equal(CORE.findMatches(d, 'old resident').residents[0].status, 'moved_out');
  assert.equal(CORE.findMatches(d, 'who is'), null, 'only filler words');
  assert.equal(CORE.findMatches(d, '98'), null, 'too few digits');
  assert.equal(CORE.findMatches(d, 'zzz'), null);
});

import { STATUSES, COLLEGES, MOVE_IN, CHANNELS, LOST_REASONS, FORM_TYPES, BED_STATUSES, DEVICES, EVENT_TYPES, CTA_ACTIONS, RELATIONS, DOC_KINDS, REQUIRED_DOCS, DEFAULT_RENT } from './config.mjs';
import { decodeDataUrl } from './docs.mjs';
import { PAY_METHODS, DEPOSIT_OUTCOMES } from './rent.mjs';

export const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const pick = (value, allowed) => (Object.prototype.hasOwnProperty.call(allowed, value) ? value : '');
const pickList = (value, list) => (list.includes(value) ? value : '');

export function normalizePhone(raw) {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

// Local date-time from <input type="datetime-local"> ("2026-12-01T17:30") or an ISO string; '' clears it.
export function cleanDateTime(value) {
  const v = clean(value, 30);
  if (!v) return '';
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && !Number.isNaN(new Date(v).getTime()) ? v.slice(0, 16) : null;
}
export function cleanDate(value) {
  const v = clean(value, 10);
  if (!v) return '';
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(v).getTime()) ? v : null;
}

// Website form submissions (channel is always "website") and leads typed in by the owner (manual: true).
export function validateLead(input, { manual = false } = {}) {
  const errors = {};
  const body = input && typeof input === 'object' ? input : {};
  const name = clean(body.name, 60);
  if (name.length < 2) errors.name = 'Please enter a name.';
  const phone = normalizePhone(body.phone);
  if (!phone) errors.phone = 'Please enter a valid 10-digit mobile number.';
  const channel = manual ? pick(body.channel, CHANNELS) : 'website';
  if (manual && !channel) errors.channel = 'Choose how they reached you.';
  const bot = clean(body.website_url ?? body.website, 100).length > 0; // honeypot: humans never fill this
  if (Object.keys(errors).length) return { ok: false, errors, bot };
  return {
    ok: true, bot,
    value: {
      name, phone, channel,
      college: pick(body.college, COLLEGES),
      move_in: pick(body.move_in, MOVE_IN),
      form_type: manual ? '' : pickList(body.form_type, FORM_TYPES),
      source: clean(body.source ?? body.page, 200),
      utm_source: clean(body.utm_source, 80),
      utm_medium: clean(body.utm_medium, 80),
      utm_campaign: clean(body.utm_campaign, 80),
      device: pickList(body.device, DEVICES),
      notes: manual ? clean(body.notes, 500) : ''
    }
  };
}

export function validateEvent(input) {
  const body = input && typeof input === 'object' ? input : {};
  const type = String(body.type ?? '');
  if (!EVENT_TYPES.includes(type)) return { ok: false };
  let action = String(body.action ?? '');
  if (type === 'cta' && !CTA_ACTIONS.includes(action)) return { ok: false };
  if (type === 'form_view') action = pickList(action, FORM_TYPES);
  return { ok: true, value: { type, action, page: clean(body.page, 200) } };
}

export function validateLeadUpdate(input) {
  const body = input && typeof input === 'object' ? input : {};
  const id = clean(body.id, 40);
  if (!id) return { ok: false };
  const patch = {};
  if (body.status !== undefined) { if (!STATUSES.includes(body.status)) return { ok: false }; patch.status = body.status; }
  if (body.notes !== undefined) patch.notes = clean(body.notes, 500);
  if (body.lost_reason !== undefined) {
    if (body.lost_reason !== '' && !pick(body.lost_reason, LOST_REASONS)) return { ok: false };
    patch.lost_reason = body.lost_reason;
  }
  if (body.college !== undefined) { if (body.college !== '' && !pick(body.college, COLLEGES)) return { ok: false }; patch.college = body.college; }
  if (body.move_in !== undefined) { if (body.move_in !== '' && !pick(body.move_in, MOVE_IN)) return { ok: false }; patch.move_in = body.move_in; }
  if (body.visit_at !== undefined) { const v = cleanDateTime(body.visit_at); if (v === null) return { ok: false }; patch.visit_at = v; }
  if (body.bed_id !== undefined) patch.bed_id = clean(body.bed_id, 20);
  return Object.keys(patch).length ? { ok: true, id, patch } : { ok: false };
}

export function validateBed(input) {
  const body = input && typeof input === 'object' ? input : {};
  const bed_id = clean(body.bed_id, 20);
  if (!bed_id) return { ok: false, error: 'Bed needs a name, e.g. R1-A.' };
  const status = body.status === undefined ? 'free' : String(body.status);
  if (!pick(status, BED_STATUSES)) return { ok: false, error: 'Unknown bed status.' };
  const free_from = cleanDate(body.free_from);
  if (free_from === null) return { ok: false, error: 'Date must be YYYY-MM-DD.' };
  return {
    ok: true,
    value: {
      bed_id, status, free_from,
      room: clean(body.room, 30),
      lead_id: clean(body.lead_id, 40),
      resident: clean(body.resident, 60),
      notes: clean(body.notes, 200)
    }
  };
}

// Age in whole years on a given day (IST date strings, so no time-zone drift).
export function ageOn(dob, today) {
  const [y, m, d] = dob.split('-').map(Number), [ty, tm, td] = today.split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}
const istToday = now => new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
const dayDiff = (a, b) => Math.round((new Date(a) - new Date(b)) / 86400000);

// The resident joining form. Never accepts a full Aadhaar number: only the last 4 digits,
// plus a photo of the masked card. Returns decoded document images separately from the row.
export function validateEnrollment(input, now = new Date()) {
  const errors = {};
  const body = input && typeof input === 'object' ? input : {};
  const today = istToday(now);
  const name = clean(body.name, 80);
  if (name.length < 2) errors.name = 'Please enter the resident\'s full name.';
  const phone = normalizePhone(body.phone);
  if (!phone) errors.phone = 'Please enter a valid 10-digit mobile number.';
  const dob = cleanDate(body.dob);
  let age = null;
  if (!dob) errors.dob = 'Please enter the date of birth.';
  else { age = ageOn(dob, today); if (age < 14 || age > 45) errors.dob = 'Please check the date of birth.'; }
  const email = clean(body.email, 100);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = 'Please check the email address.';
  const address = clean(body.address, 250);
  if (address.length < 5) errors.address = 'Please enter the home address.';
  const college = pick(body.college, COLLEGES);
  if (!college) errors.college = 'Please choose the college.';
  const course = clean(body.course, 80);
  if (course.length < 2) errors.course = 'Please enter the course and year.';
  const parent_name = clean(body.parent_name, 60);
  if (parent_name.length < 2) errors.parent_name = 'Please enter the parent or guardian name.';
  const parent_relation = pick(body.parent_relation, RELATIONS);
  if (!parent_relation) errors.parent_relation = 'Please choose the relation.';
  const parent_phone = normalizePhone(body.parent_phone);
  if (!parent_phone) errors.parent_phone = 'Please enter the parent\'s 10-digit mobile number.';
  const move_in_date = cleanDate(body.move_in_date);
  if (!move_in_date || dayDiff(move_in_date, today) < -1500 || dayDiff(move_in_date, today) > 180) errors.move_in_date = 'Please choose the move-in date.';
  const aadhaar_last4 = String(body.aadhaar_last4 ?? '').replace(/\D/g, '');
  if (!/^\d{4}$/.test(aadhaar_last4)) errors.aadhaar_last4 = 'Enter only the last 4 digits of the Aadhaar number.';
  const docs = {};
  const sent = body.docs && typeof body.docs === 'object' ? body.docs : {};
  for (const kind of Object.keys(DOC_KINDS)) {
    if (!sent[kind]) { if (REQUIRED_DOCS.includes(kind)) errors[kind] = `Please add a photo of the ${DOC_KINDS[kind].toLowerCase()}.`; continue; }
    const doc = decodeDataUrl(sent[kind]);
    if (!doc) errors[kind] = `The ${DOC_KINDS[kind].toLowerCase()} photo could not be read. Please try another photo.`;
    else docs[kind] = doc;
  }
  if (body.rules_accepted !== true) errors.rules_accepted = 'Please accept the house rules.';
  if (body.data_consent !== true) errors.data_consent = 'Please agree to how the details are used.';
  const minor = age !== null && age < 18;
  if (minor && body.parent_consent !== true) errors.parent_consent = 'Under 18: a parent must give consent.';
  const bot = clean(body.website_url ?? body.website, 100).length > 0;
  if (Object.keys(errors).length) return { ok: false, errors, bot };
  return {
    ok: true, bot, docs,
    value: {
      name, phone, dob, email, address, college, course, parent_name, parent_relation, parent_phone,
      move_in_date, aadhaar_last4, minor: minor ? 'yes' : 'no', parent_consent: minor ? 'declared' : '',
      lead_id: clean(body.ref, 12).replace(/[^a-z0-9]/gi, '')
    }
  };
}

// Owner's decision on an enrollment, from the dashboard.
export function validateEnrollReview(input) {
  const body = input && typeof input === 'object' ? input : {};
  const id = clean(body.id, 12);
  if (!id) return { ok: false, error: 'Missing enrollment.' };
  if (body.action === 'reject') return { ok: true, id, action: 'reject', notes: clean(body.notes, 300) };
  if (body.action !== 'approve') return { ok: false, error: 'Unknown action.' };
  const bed_id = clean(body.bed_id, 20);
  if (!bed_id) return { ok: false, error: 'Choose a bed.' };
  const money = v => { const n = Math.round(Number(String(v ?? '').replace(/[^\d.]/g, ''))); return Number.isFinite(n) && n >= 0 && n <= 100000 ? n : null; };
  const rent = body.rent === undefined || body.rent === '' ? DEFAULT_RENT : money(body.rent);
  const deposit = body.deposit === undefined || body.deposit === '' ? rent : money(body.deposit);
  if (!rent || deposit === null) return { ok: false, error: 'Check the rent and deposit amounts.' };
  const due = Number(body.rent_due_day);
  if (!Number.isInteger(due) || due < 1 || due > 31) return { ok: false, error: 'Rent due day must be 1 to 31.' };
  return { ok: true, id, action: 'approve', bed_id, rent: String(rent), deposit: String(deposit), rent_due_day: String(due), parent_consent_confirmed: body.parent_consent_confirmed === true, notes: clean(body.notes, 300) };
}

// Owner records a rent payment from the dashboard.
export function validateRentPayment(input) {
  const body = input && typeof input === 'object' ? input : {};
  const enrollment_id = clean(body.enrollment_id, 12).replace(/[^a-z0-9]/gi, '');
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(body.month || '')) ? body.month : '';
  const amount = Math.round(Number(String(body.amount ?? '').replace(/[^\d.]/g, '')));
  const paid_on = cleanDate(body.paid_on);
  const method = pick(body.method, PAY_METHODS);
  if (!enrollment_id) return { ok: false, error: 'Missing resident.' };
  if (!month) return { ok: false, error: 'Choose the rent month.' };
  if (!Number.isFinite(amount) || amount < 1 || amount > 100000) return { ok: false, error: 'Enter the amount received.' };
  if (!paid_on) return { ok: false, error: 'Enter the date it was paid.' };
  if (!method) return { ok: false, error: 'Choose how it was paid.' };
  return { ok: true, value: { enrollment_id, month, amount: String(amount), paid_on, method, note: clean(body.note, 200) } };
}

export function validateMoveOut(input) {
  const body = input && typeof input === 'object' ? input : {};
  const id = clean(body.id, 12).replace(/[^a-z0-9]/gi, '');
  const date = cleanDate(body.date);
  const deposit_outcome = pick(body.deposit_outcome, DEPOSIT_OUTCOMES);
  if (!id) return { ok: false, error: 'Missing resident.' };
  if (!date) return { ok: false, error: 'Enter the move-out date.' };
  if (!deposit_outcome) return { ok: false, error: 'Choose what happened to the deposit.' };
  return { ok: true, value: { id, date, deposit_outcome, note: clean(body.note, 200), delete_docs: body.delete_docs !== false } };
}

// A visit request sent by an AI assistant on a student's or parent's behalf (/api/visit-request).
// Same lead shape as the website form, channel "agent", with the extra details kept in notes.
export function validateVisitRequest(input) {
  const body = input && typeof input === 'object' ? input : {};
  const base = validateLead({ ...body, form_type: 'visit' });
  const errors = { ...(base.errors || {}) };
  if (body.consent !== true) errors.consent = 'The student or parent must agree to be contacted on WhatsApp or by phone (consent: true).';
  const parentRaw = clean(body.parent_phone, 20);
  const parent_phone = parentRaw ? normalizePhone(parentRaw) : '';
  if (parentRaw && !parent_phone) errors.parent_phone = 'Parent phone must be a valid 10-digit mobile number.';
  if (Object.keys(errors).length) return { ok: false, errors, bot: base.bot };
  const agent = clean(body.agent, 60);
  const preferred = clean(body.preferred_visit, 80);
  const message = clean(body.message, 300);
  const notes = [
    `Via AI assistant${agent ? ` (${agent})` : ''}`,
    parent_phone && `parent ${parent_phone}`,
    preferred && `wants to visit: ${preferred}`,
    message && `message: ${message}`
  ].filter(Boolean).join(' | ');
  return { ok: true, bot: base.bot, value: { ...base.value, channel: 'agent', source: 'agent', notes } };
}

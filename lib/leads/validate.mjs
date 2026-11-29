import { STATUSES, COLLEGES, MOVE_IN, CHANNELS, LOST_REASONS, FORM_TYPES, BED_STATUSES, DEVICES, EVENT_TYPES, CTA_ACTIONS } from './config.mjs';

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

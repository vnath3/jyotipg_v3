import { STATUSES, STAGES, COLLEGES, MOVE_IN, CHANNELS, LOST_REASONS, CTA_ACTIONS, FORM_TYPES, IST_OFFSET_MIN, STALE_HOURS, CALL_TARGET_MIN } from './config.mjs';

// Day buckets use India time so "today" matches what the owner sees on her phone.
export const istDay = d => new Date(new Date(d).getTime() + IST_OFFSET_MIN * 60000).toISOString().slice(0, 10);
// Visit times are saved as Indian local time ("2026-12-01T17:30"), from the dashboard's date picker.
export const visitTime = v => new Date(v && v.length === 16 ? `${v}:00+05:30` : v);
export const istTime = d => new Date(new Date(d).getTime() + IST_OFFSET_MIN * 60000).toISOString().slice(5, 16).replace('T', ' ');

// Index of how far a lead got. "lost" leads count as far as their last real step is unknown,
// so they only count as contacted (if they ever were).
const stageIndex = lead => (lead.status === 'lost' ? (lead.contacted_at ? 0 : -1) : STAGES.indexOf(lead.status));
const count = (rows, key, labels) => {
  const out = Object.fromEntries(Object.keys(labels).map(k => [k, 0]));
  let none = 0;
  for (const r of rows) { if (out[r[key]] !== undefined) out[r[key]]++; else none++; }
  return { counts: out, none };
};
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

export function summarize(leads, events, beds, now = new Date(), days = 30) {
  const today = istDay(now), nowMs = now.getTime();
  const dayKeys = Array.from({ length: days }, (_, i) => istDay(new Date(nowMs - (days - 1 - i) * 86400000)));
  const inRange = new Set(dayKeys), weekKeys = new Set(dayKeys.slice(-7));
  const recent = leads.filter(l => inRange.has(istDay(l.created_at)));

  const perDay = Object.fromEntries(dayKeys.map(k => [k, 0]));
  for (const l of recent) perDay[istDay(l.created_at)]++;

  const byStatus = Object.fromEntries(STATUSES.map(s => [s, 0]));
  for (const l of leads) if (byStatus[l.status] !== undefined) byStatus[l.status]++;

  // Stage reach over the window: of the leads that came in, how many got at least this far.
  const reached = STAGES.map((stage, i) => ({ stage, count: recent.filter(l => stageIndex(l) >= i).length }));

  // Source to outcome: the question Google Analytics cannot answer.
  const byChannel = Object.keys(CHANNELS).map(ch => {
    const rows = recent.filter(l => (l.channel || 'website') === ch);
    const visited = rows.filter(l => stageIndex(l) >= STAGES.indexOf('visited')).length;
    const moved = rows.filter(l => l.status === 'moved_in').length;
    return { channel: ch, leads: rows.length, visited, moved_in: moved, rate: pct(moved, rows.length) };
  }).filter(r => r.leads > 0);

  const bySource = {};
  for (const l of recent.filter(l => (l.channel || 'website') === 'website')) {
    const s = l.utm_source || (l.source ? l.source.split('?')[0] : '') || 'direct';
    bySource[s] = (bySource[s] || 0) + 1;
  }

  // Speed to first contact.
  const minutes = recent.filter(l => l.contacted_at).map(l => Math.max(0, (new Date(l.contacted_at) - new Date(l.created_at)) / 60000)).sort((a, b) => a - b);
  const eligible = recent.filter(l => l.contacted_at || nowMs - new Date(l.created_at) > CALL_TARGET_MIN * 60000);
  const fast = eligible.filter(l => l.contacted_at && (new Date(l.contacted_at) - new Date(l.created_at)) <= CALL_TARGET_MIN * 60000).length;
  const waiting = leads.filter(l => l.status === 'new');
  const response = {
    medianMin: minutes.length ? Math.round(minutes[Math.floor((minutes.length - 1) / 2)]) : null,
    withinTargetPct: pct(fast, eligible.length),
    waiting: waiting.length,
    overdue: waiting.filter(l => nowMs - new Date(l.created_at) > CALL_TARGET_MIN * 60000).length,
    stale: waiting.filter(l => nowMs - new Date(l.created_at) > STALE_HOURS * 3600000).length
  };

  const lost = count(leads.filter(l => l.status === 'lost'), 'lost_reason', LOST_REASONS);

  const formViews = Object.fromEntries(FORM_TYPES.map(t => [t, 0])), cta = Object.fromEntries(CTA_ACTIONS.map(a => [a, 0]));
  let views = 0, views7 = 0;
  for (const e of events) {
    const day = istDay(e.ts);
    if (!inRange.has(day)) continue;
    if (e.type === 'form_view') { views++; if (weekKeys.has(day)) views7++; if (formViews[e.action] !== undefined) formViews[e.action]++; }
    if (e.type === 'cta' && cta[e.action] !== undefined) cta[e.action]++;
  }
  const websiteLeads7 = leads.filter(l => (l.channel || 'website') === 'website' && weekKeys.has(istDay(l.created_at))).length;

  const bedCounts = { total: beds.length, free: 0, reserved: 0, occupied: 0, freeSoon: 0 };
  const soon = istDay(new Date(nowMs + 30 * 86400000));
  for (const b of beds) {
    if (bedCounts[b.status] !== undefined) bedCounts[b.status]++;
    if (b.status === 'occupied' && b.free_from && b.free_from <= soon) bedCounts.freeSoon++;
  }

  return {
    totals: {
      today: leads.filter(l => istDay(l.created_at) === today).length,
      week: leads.filter(l => weekKeys.has(istDay(l.created_at))).length,
      window: recent.length,
      visitsUpcoming: leads.filter(l => l.status === 'visit_booked' && l.visit_at && visitTime(l.visit_at).getTime() >= nowMs - 3 * 3600000).length,
      movedIn: recent.filter(l => l.status === 'moved_in').length,
      conversion: pct(recent.filter(l => l.status === 'moved_in').length, recent.length)
    },
    perDay: dayKeys.map(day => ({ day, leads: perDay[day] })),
    byStatus, reached, byChannel,
    bySource: Object.entries(bySource).sort((a, b) => b[1] - a[1]).slice(0, 10),
    byCollege: count(recent, 'college', COLLEGES),
    byMoveIn: count(recent, 'move_in', MOVE_IN),
    lostReasons: lost,
    response,
    funnel: { formViews: views, formViews7: views7, leads7: websiteLeads7, rate7: pct(websiteLeads7, views7), byForm: formViews },
    cta,
    beds: bedCounts
  };
}

// Rent: who owes what, from approved enrollments (rent, due day, move-in) and the Rent ledger.
// Kept pure so it can be tested; the admin API computes it and the dashboard only renders it.
// All dates are Indian calendar days (IST), as plain YYYY-MM-DD strings.

export const PAY_METHODS = { upi: 'UPI', cash: 'Cash', bank: 'Bank transfer' };
export const DEPOSIT_OUTCOMES = { returned: 'Returned', adjusted: 'Adjusted against last month', kept: 'Kept for dues or damage', pending: 'Not settled yet' };
export const RENT_COLUMNS = ['id', 'enrollment_id', 'month', 'amount', 'paid_on', 'method', 'note', 'created_at'];

const pad = n => String(n).padStart(2, '0');
export const istDay = now => new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
export const addMonths = (ym, n) => {
  let [y, m] = ym.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
};
const daysIn = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
export const dueDate = (ym, day) => `${ym}-${pad(Math.min(day, daysIn(ym)))}`;
export const daysBetween = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);

const RANK = { paid: 0, due_soon: 1, due_today: 2, late: 3, very_late: 4 };

// Status of one rent month on a given day. A month only "counts" from 3 days before its due date.
export function monthStatus(due, paid, rent, today) {
  if (paid >= rent) return { status: 'paid', days: 0 };
  const d = daysBetween(today, due);
  if (d < -3) return { status: 'upcoming', days: -d };
  if (d < 0) return { status: 'due_soon', days: -d };
  if (d === 0) return { status: 'due_today', days: 0 };
  return { status: d >= 7 ? 'very_late' : 'late', days: d };
}

// Which ready-made WhatsApp reminder fits the situation (the owner taps to send).
export function reminderFor(status, days) {
  if (status === 'due_soon') return 'before';
  if (status === 'due_today' || (status === 'late' && days < 3)) return 'due';
  if (status === 'late') return 'late3';
  if (status === 'very_late') return 'late7';
  return null;
}

export function buildRent(enrollments, payments, now = new Date()) {
  const today = istDay(now);
  const thisMonth = today.slice(0, 7);
  const paidBy = {};
  for (const p of payments) {
    const k = `${p.enrollment_id}|${p.month}`;
    paidBy[k] = (paidBy[k] || 0) + (Number(p.amount) || 0);
  }
  const residents = [];
  for (const e of enrollments) {
    if (e.status !== 'approved') continue;
    const rent = Number(e.rent) || 0, dueDay = Number(e.rent_due_day) || 1;
    const moveIn = /^\d{4}-\d{2}-\d{2}$/.test(e.move_in_date) ? e.move_in_date : today;
    const approved = e.reviewed_at ? istDay(new Date(e.reviewed_at)) : today;
    // Tracking starts at move-in, or at approval for residents who were already living here.
    const start = (moveIn > approved ? moveIn : approved).slice(0, 7);
    const movedOut = /^\d{4}-\d{2}-\d{2}$/.test(e.moved_out_at) ? e.moved_out_at : '';
    const months = [];
    for (let ym = start, guard = 0; guard < 60; ym = addMonths(ym, 1), guard++) {
      const due = dueDate(ym, dueDay);
      if (movedOut && due > movedOut) break;
      const paid = paidBy[`${e.id}|${ym}`] || 0;
      const st = monthStatus(due, paid, rent, today);
      if (st.status === 'upcoming') { months.push({ month: ym, due, paid, owed: rent - paid, ...st }); break; }
      months.push({ month: ym, due, paid, owed: Math.max(0, rent - paid), ...st });
    }
    const counted = months.filter(m => m.status !== 'upcoming');
    const unpaid = counted.filter(m => m.status !== 'paid');
    const worst = unpaid.reduce((w, m) => (RANK[m.status] > RANK[w.status] ? m : w), { status: 'paid', days: 0 });
    const next = months.find(m => m.status !== 'paid') || null;
    const current = counted[counted.length - 1] || null;
    residents.push({
      id: e.id, name: e.name, phone: e.phone, parent_name: e.parent_name, parent_phone: e.parent_phone,
      bed_id: e.bed_id, rent, deposit: Number(e.deposit) || 0, due_day: dueDay, move_in_date: moveIn,
      moved_out_at: movedOut, deposit_outcome: e.deposit_outcome || '', docs: e.docs || '',
      status: movedOut ? 'moved_out' : worst.status, days: worst.days,
      reminder: movedOut ? null : reminderFor(worst.status, worst.days),
      owed: unpaid.reduce((s, m) => s + m.owed, 0),
      unpaid_months: unpaid.map(m => ({ month: m.month, due: m.due, owed: m.owed, status: m.status, days: m.days })),
      next_due: next ? { month: next.month, due: next.due, owed: next.owed } : null,
      current_month: current ? current.month : null,
      history: counted.slice(-6).reverse().map(m => ({ month: m.month, due: m.due, paid: m.paid, status: m.status }))
    });
  }
  residents.sort((a, b) => (a.status === 'moved_out') - (b.status === 'moved_out') || RANK[b.status] - RANK[a.status] || b.days - a.days || a.name.localeCompare(b.name));
  const active = residents.filter(r => r.status !== 'moved_out');
  // Expected this month counts everyone whose rent month falls in it, including anyone who moved out after paying.
  const expected = residents.reduce((s, r) => s + (r.history.some(h => h.month === thisMonth) ? r.rent : 0), 0);
  const collected = payments.filter(p => p.month === thisMonth).reduce((s, p) => s + (Number(p.amount) || 0), 0);
  return {
    today, month: thisMonth, residents,
    summary: {
      residents: active.length, expected, collected,
      paid: active.filter(r => r.status === 'paid').length,
      late: active.filter(r => r.status === 'late' || r.status === 'very_late').length,
      due: active.filter(r => r.status === 'due_soon' || r.status === 'due_today').length,
      owed: active.reduce((s, r) => s + r.owed, 0)
    }
  };
}

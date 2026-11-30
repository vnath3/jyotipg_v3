// The admin assistant's thinking, kept free of the page so it can be unit tested
// (tests/assistant.test.mjs). assistant.js does the chat display; this file decides
// what was asked, which records answer it, and who matches a name or phone number.
(function (root) {
  var FOLLOW_H = 24;
  function istDay(d) { return new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 10); }
  function visitDate(v) { return v ? new Date(String(v).length === 16 ? v + ':00+05:30' : v) : null; }

  // What the owner asked, from English and common Hinglish wording. Order matters:
  // more specific topics are checked before general ones.
  function intent(text) {
    var t = String(text || '').toLowerCase().trim();
    if (!t) return 'menu';
    if (/^(hi|hello|hey|namaste|summary|brief|today|aaj|status|update)\b|what.?s up|what.*(need|pending today)/.test(t)) return 'brief';
    if (/refresh|reload/.test(t)) return 'refresh';
    if (/\b(add|create|naya)\b/.test(t) && /lead|enquir|inquir|naya/.test(t)) return 'add';
    if (/late|overdue|not paid|unpaid|baaki|baki|defaulter|kisne.*nahi/.test(t)) return 'late';
    if (/collect|income|received|how much|kitna|kamai|rent.*(month|total)|(month|total).*rent/.test(t)) return 'collection';
    if (/\bdue\b|upcoming|this week|reminder/.test(t)) return 'due';
    if (/bed|room|vacan|khali|occupan|\bfull\b|\bfree\b/.test(t)) return 'beds';
    if (/form|enrol|approve|document|aadhaar/.test(t)) return 'forms';
    if (/visit|tour|aane/.test(t)) return 'visits';
    if (/call|enquir|inquir|lead/.test(t)) return 'calls';
    return 'find';
  }

  function facts(data, now) {
    var d = data || {}, L = d.leads || [], t = now ? now.getTime() : Date.now(), tomorrow = istDay(new Date(t + 86400000));
    var R = ((d.rent || {}).residents || []).filter(function (r) { return r.status !== 'moved_out'; });
    return {
      calls: L.filter(function (l) { return l.status === 'new'; }).sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); }),
      visits: L.filter(function (l) { return l.status === 'visit_booked' && (!l.visit_at || istDay(visitDate(l.visit_at)) <= tomorrow); }),
      follow: L.filter(function (l) { return l.status === 'visited' && t - new Date(l.updated_at) > FOLLOW_H * 3600000; }),
      late: R.filter(function (r) { return r.status === 'late' || r.status === 'very_late'; }),
      due: R.filter(function (r) { return r.status === 'due_soon' || r.status === 'due_today'; }),
      forms: (d.enrollments || []).filter(function (e) { return e.status === 'pending'; }),
      beds: d.beds || [],
      freeBeds: (d.beds || []).filter(function (b) { return b.status === 'free'; }),
      sum: (d.rent || {}).summary || {}, month: (d.rent || {}).month || '',
      rentReady: Boolean(d.rentReady)
    };
  }

  // How many things need the owner: shown as the number on the assistant button.
  function attention(f) { return f.calls.length + f.late.length + f.forms.length + f.visits.length; }

  var STOP = ['find', 'search', 'who', 'is', 'show', 'number', 'of', 'details', 'about', 'phone', 'the', 'kaun', 'hai', 'kon', 'me', 'for'];
  // Residents, leads and waiting forms matching a name (all words) or 4+ digits of a phone number.
  function findMatches(data, query) {
    var d = data || {}, q = String(query || ''), t = q.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim(), digits = q.replace(/\D/g, '');
    var words = t.split(/\s+/).filter(function (w) { return w.length > 1 && !/^\d+$/.test(w) && STOP.indexOf(w) < 0; });
    if (!words.length && digits.length < 4) return null;
    function hit(name, phone) {
      var n = String(name || '').toLowerCase();
      return (digits.length >= 4 && String(phone || '').indexOf(digits) > -1) || (words.length > 0 && words.every(function (w) { return n.indexOf(w) > -1; }));
    }
    var residents = ((d.rent || {}).residents || []).filter(function (r) { return hit(r.name, r.phone); });
    var leads = (d.leads || []).filter(function (l) { return hit(l.name, l.phone) && !residents.some(function (r) { return r.phone === l.phone; }); }).slice(0, 5);
    var forms = (d.enrollments || []).filter(function (e) { return e.status === 'pending' && hit(e.name, e.phone); });
    if (!residents.length && !leads.length && !forms.length) return null;
    return { residents: residents, leads: leads, forms: forms };
  }

  root.JPCore = { intent: intent, facts: facts, attention: attention, findMatches: findMatches, istDay: istDay, visitDate: visitDate };
})(typeof window !== 'undefined' ? window : globalThis);

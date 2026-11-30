// Jyoti for the owner: a chat helper inside the admin. It only reads the data the admin has
// already loaded (window.JP) and answers with plain words plus the right buttons. Nothing is
// sent anywhere and no AI service is called: questions are matched by keywords (English,
// Hinglish), so answers are always exactly what the admin data says.
(function () {
  var JP = window.JP;
  if (!JP) return;
  var esc = JP.esc, rs = JP.rs, first = JP.first;
  var FACE = '<svg viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="ajfl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF1C2"/><stop offset=".5" stop-color="#FFC75F"/><stop offset="1" stop-color="#FF9447"/></linearGradient></defs><path d="M24 3c5 8 14 14 14 25a14 14 0 0 1-28 0c0-7 5-12 8-17 1 3 2 5 4 6 1-5 1-9 2-14z" fill="url(#ajfl)"/><ellipse cx="19.2" cy="28.5" rx="2.1" ry="2.7" fill="#2A1550"/><ellipse cx="28.8" cy="28.5" rx="2.1" ry="2.7" fill="#2A1550"/><path d="M20.5 33.5q3.5 3.2 7 0" stroke="#2A1550" stroke-width="1.9" fill="none" stroke-linecap="round"/><circle cx="15.6" cy="32.4" r="2" fill="#FF7A8A" opacity=".55"/><circle cx="32.4" cy="32.4" r="2" fill="#FF7A8A" opacity=".55"/></svg>';

  var css = document.createElement('style');
  css.textContent = [
    '.aj-btn{position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:40;width:60px;height:60px;border:0;border-radius:50%;cursor:pointer;display:grid;place-items:center;background:radial-gradient(circle at 35% 30%,#8F66E8,#5B2EA6);box-shadow:0 10px 24px rgba(59,31,115,.35);animation:ajBob 3.2s ease-in-out infinite}',
    '.aj-btn svg{width:40px;height:40px}.aj-btn:active{transform:scale(.92)}',
    '.aj-dot{position:absolute;top:0;right:0;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#B3261E;color:#fff;font:700 12px/20px system-ui;border:2px solid #fff}',
    '@keyframes ajBob{50%{transform:translateY(-5px)}}',
    '.aj{position:fixed;inset:auto 0 0 0;z-index:60;height:min(640px,88vh);display:flex;flex-direction:column;background:#FBF8FF;border-radius:22px 22px 0 0;box-shadow:0 -18px 50px rgba(30,21,48,.3);transform:translateY(105%);transition:transform .4s cubic-bezier(.2,.8,.2,1);padding-bottom:env(safe-area-inset-bottom)}',
    '.aj.open{transform:none}@media(min-width:720px){.aj{inset:auto 20px 20px auto;width:400px;border-radius:20px}}',
    '.aj-scrim{position:fixed;inset:0;z-index:55;background:rgba(30,21,48,.3);display:none}.aj-scrim.open{display:block}@media(min-width:720px){.aj-scrim.open{display:none}}',
    '.aj-head{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid #E7DFF5}.aj-av{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 35% 30%,#8F66E8,#5B2EA6)}.aj-av svg{width:28px;height:28px}',
    '.aj-head b{display:block}.aj-head small{color:#6E6485;font-size:12px}.aj-x{margin-left:auto;width:38px;height:38px;border-radius:50%;border:0;background:#F3EDFC;font-size:20px;cursor:pointer}',
    '.aj-body{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:9px;overscroll-behavior:contain}',
    '.aj-m{max-width:90%;padding:9px 13px;border-radius:16px;font-size:14.5px;line-height:1.45;animation:ajIn .3s ease both}.aj-m.bot{align-self:flex-start;background:#fff;border:1px solid #E7DFF5;border-bottom-left-radius:5px}.aj-m.me{align-self:flex-end;background:#5B2EA6;color:#fff;border-bottom-right-radius:5px}',
    '@keyframes ajIn{from{opacity:0;transform:translateY(8px)}}',
    '.aj-m ul{margin:6px 0 0;padding-left:18px}.aj-m li{margin:3px 0}.aj-row{border-top:1px dashed #E7DFF5;padding:8px 0 2px;margin-top:6px}.aj-row:first-of-type{border-top:0;margin-top:2px}',
    '.aj-row b{display:block}.aj-row small{color:#6E6485}.aj-act{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}',
    '.aj-act a,.aj-act button{border:1.5px solid #5B2EA6;background:#fff;color:#5B2EA6;border-radius:999px;padding:5px 11px;font:600 13px system-ui;text-decoration:none;cursor:pointer}.aj-act .fill{background:#5B2EA6;color:#fff}.aj-act .wa{border-color:#1F9E52;color:#1F7A43}',
    '.aj-q{display:flex;flex-wrap:wrap;gap:7px;animation:ajIn .3s ease both}.aj-q button{border:1.5px solid #CDBFE6;background:#fff;color:#1E1530;border-radius:999px;padding:7px 12px;font:600 13px system-ui;cursor:pointer}',
    '.aj-in{display:flex;gap:8px;padding:10px 12px;border-top:1px solid #E7DFF5;background:#fff}.aj-in input{flex:1;min-width:0;border:1.5px solid #CDBFE6;border-radius:999px;padding:10px 14px;font:16px system-ui}.aj-in button{width:44px;height:44px;border:0;border-radius:50%;background:#5B2EA6;color:#fff;font-size:17px;cursor:pointer}',
    '.aj-typing{align-self:flex-start;display:flex;gap:4px;padding:12px;background:#fff;border:1px solid #E7DFF5;border-radius:16px}.aj-typing i{width:6px;height:6px;border-radius:50%;background:#8B67D9;animation:ajDot 1s infinite}.aj-typing i:nth-child(2){animation-delay:.15s}.aj-typing i:nth-child(3){animation-delay:.3s}',
    '@keyframes ajDot{30%{transform:translateY(-4px)}}',
    '@media(prefers-reduced-motion:reduce){.aj-btn,.aj-m,.aj-q{animation:none}.aj{transition:none}}'
  ].join('');
  document.head.appendChild(css);

  var btn = document.createElement('button');
  btn.className = 'aj-btn'; btn.setAttribute('aria-label', 'Ask Jyoti about your PG'); btn.innerHTML = FACE + '<span class="aj-dot" hidden></span>';
  var scrim = document.createElement('div'); scrim.className = 'aj-scrim';
  var box = document.createElement('section');
  box.className = 'aj'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Jyoti, your PG assistant');
  box.innerHTML = '<div class="aj-head"><span class="aj-av">' + FACE + '</span><div><b>Jyoti</b><small>Your PG assistant · uses live admin data</small></div><button class="aj-x" aria-label="Close">×</button></div>' +
    '<div class="aj-body" aria-live="polite"></div><form class="aj-in"><input placeholder="Ask: who is late? free beds? find Asha" maxlength="80" aria-label="Ask Jyoti"><button aria-label="Send">➤</button></form>';
  var app = document.getElementById('app');
  (app || document.body).appendChild(btn); document.body.appendChild(scrim); document.body.appendChild(box);
  var body = box.querySelector('.aj-body'), input = box.querySelector('input');
  var open = false, greeted = false, actions = {}, actionSeq = 0;

  // ── Facts from the admin data ──
  function D() { return JP.data || { leads: [], beds: [], enrollments: [], rent: { residents: [], summary: {} } }; }
  function residents() { return ((D().rent || {}).residents || []).filter(function (r) { return r.status !== 'moved_out'; }); }
  function facts() {
    var d = D(), L = d.leads || [], now = Date.now(), tomorrow = JP.istDay(new Date(now + 86400000));
    var R = residents();
    return {
      calls: L.filter(function (l) { return l.status === 'new'; }).sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); }),
      visits: L.filter(function (l) { return l.status === 'visit_booked' && (!l.visit_at || JP.istDay(JP.visitDate(l.visit_at)) <= tomorrow); }),
      follow: L.filter(function (l) { return l.status === 'visited' && now - new Date(l.updated_at) > JP.FOLLOW_H * 3600000; }),
      late: R.filter(function (r) { return r.status === 'late' || r.status === 'very_late'; }),
      due: R.filter(function (r) { return r.status === 'due_soon' || r.status === 'due_today'; }),
      forms: (d.enrollments || []).filter(function (e) { return e.status === 'pending'; }),
      beds: d.beds || [],
      sum: (d.rent || {}).summary || {}, month: (d.rent || {}).month || ''
    };
  }
  function badge() {
    if (!JP.data) return;
    var f = facts(), n = f.calls.length + f.late.length + f.forms.length + f.visits.length, dot = btn.querySelector('.aj-dot');
    dot.textContent = n > 9 ? '9+' : n; dot.hidden = !n;
  }
  setInterval(badge, 3000); badge();

  // ── Chat plumbing ──
  function scroll() { body.scrollTop = body.scrollHeight; }
  function act(fn) { var id = 'a' + (++actionSeq); actions[id] = fn; return id; }
  function abtn(label, fn, cls) { return '<button type="button" class="' + (cls || '') + '" data-aj="' + act(fn) + '">' + label + '</button>'; }
  function alink(label, href, cls) { return '<a class="' + (cls || '') + '" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'; }
  function wa(phone, text) { return 'https://wa.me/91' + phone + '?text=' + encodeURIComponent(text); }
  function say(html) {
    return new Promise(function (res) {
      var t = document.createElement('div'); t.className = 'aj-typing'; t.innerHTML = '<i></i><i></i><i></i>'; body.appendChild(t); scroll();
      setTimeout(function () { t.remove(); var m = document.createElement('div'); m.className = 'aj-m bot'; m.innerHTML = html; body.appendChild(m); scroll(); res(); }, 380);
    });
  }
  function me(t) { var m = document.createElement('div'); m.className = 'aj-m me'; m.textContent = t; body.appendChild(m); scroll(); }
  function chips(list) {
    body.querySelectorAll('.aj-q').forEach(function (q) { q.remove(); });
    var q = document.createElement('div'); q.className = 'aj-q';
    list.forEach(function (c) { var b = document.createElement('button'); b.type = 'button'; b.textContent = c[0]; b.onclick = function () { q.remove(); me(c[0]); c[1](); }; q.appendChild(b); });
    body.appendChild(q); scroll();
  }
  function menu() {
    var f = facts(), list = [['☀️ Today\'s summary', brief]];
    list.push(['📞 Who to call' + (f.calls.length ? ' (' + f.calls.length + ')' : ''), calls]);
    list.push(['💰 Who is late' + (f.late.length ? ' (' + f.late.length + ')' : ''), late]);
    list.push(['⏰ Rent due soon', due], ['📊 This month\'s rent', collection], ['🛏️ Free beds', beds], ['🗓️ Visits', visits], ['📋 Forms to approve', forms], ['➕ Add a lead', function () { JP.addLead(); say('Opened the add-lead form for you.').then(menu); }]);
    chips(list);
  }

  // ── Answers ──
  function hello() { var h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }
  function brief() {
    if (!JP.data) return say('Still loading your data, one moment. Tap ↻ at the top if it takes long.');
    var f = facts(), free = f.beds.filter(function (b) { return b.status === 'free'; }).length, items = [];
    if (f.calls.length) items.push('📞 <b>' + f.calls.length + '</b> new enquir' + (f.calls.length === 1 ? 'y' : 'ies') + ' to call');
    if (f.visits.length) items.push('🗓️ <b>' + f.visits.length + '</b> visit' + (f.visits.length === 1 ? '' : 's') + ' today or tomorrow');
    if (f.follow.length) items.push('🔁 <b>' + f.follow.length + '</b> to follow up after a visit');
    if (f.late.length) items.push('🔴 <b>' + f.late.length + '</b> late on rent (' + rs(f.late.reduce(function (s, r) { return s + r.owed; }, 0)) + ')');
    if (f.due.length) items.push('⏰ <b>' + f.due.length + '</b> rent due in the next 3 days');
    if (f.forms.length) items.push('📋 <b>' + f.forms.length + '</b> enrollment form' + (f.forms.length === 1 ? '' : 's') + ' to approve');
    items.push('🛏️ <b>' + free + '</b> of ' + f.beds.length + ' beds free');
    var lead = items.length > 1 ? 'Here\'s what needs you:' : 'All calm! Nothing urgent right now. 🙌';
    return say(hello() + '! ' + lead + '<ul><li>' + items.join('</li><li>') + '</li></ul>').then(function () {
      var next = [];
      if (f.calls.length) next.push(['📞 Show calls', calls]);
      if (f.late.length) next.push(['🔴 Show late rent', late]);
      if (f.visits.length) next.push(['🗓️ Show visits', visits]);
      if (f.forms.length) next.push(['📋 Show forms', forms]);
      if (f.due.length) next.push(['⏰ Due soon', due]);
      next.push(['More…', menu]);
      chips(next);
    });
  }
  function leadRow(l, extra) {
    return '<div class="aj-row"><b>' + esc(l.name) + '</b><small>' + esc(JP.STATUS[l.status] || l.status) + ' · ' + (JP.COLLEGE[l.college] || 'college not known') + ' · ' + JP.ago(l.created_at) + (extra || '') + '</small>' +
      '<div class="aj-act">' + alink('Call', 'tel:+91' + l.phone, 'fill') + alink('WhatsApp', wa(l.phone, JP.waText(l)), 'wa') + '</div></div>';
  }
  function calls() {
    var f = facts();
    if (!f.calls.length) return say('Nobody waiting. Every new enquiry has been called. ✅').then(menu);
    return say('<b>' + f.calls.length + '</b> to call, oldest first. Each WhatsApp button has the right message ready:' + f.calls.slice(0, 8).map(function (l) { return leadRow(l); }).join('') +
      (f.calls.length > 8 ? '<div class="aj-act">' + abtn('See all in Today', function () { JP.goTab('today'); close(); }) + '</div>' : '')).then(menu);
  }
  function visits() {
    var f = facts();
    if (!f.visits.length) return say('No visits booked for today or tomorrow.').then(menu);
    return say('Visits coming up:' + f.visits.map(function (l) { return leadRow(l, l.visit_at ? ' · <b>' + esc(JP.visitLabel(l.visit_at)) + '</b>' : ' · no time set'); }).join('')).then(menu);
  }
  function resRow(r) {
    var m = r.unpaid_months[0] || r.next_due, line = rs(r.owed || (m && m.owed)) + (r.days && (r.status === 'late' || r.status === 'very_late') ? ' · ' + r.days + ' days late' : m ? ' · due ' + JP.dmy(m.due) : '');
    var a = abtn('Mark paid', function () { JP.openPay(r.id); }, 'fill');
    if (r.reminder) a += alink('Remind', wa(r.phone, JP.rentMsg(r)), 'wa');
    if (r.reminder === 'late7' && r.parent_phone) a += alink('Message parent', wa(r.parent_phone, JP.rentMsg(r, true)), 'wa');
    a += alink('Call', 'tel:+91' + r.phone);
    return '<div class="aj-row"><b>' + esc(r.name) + (r.bed_id ? ' · Bed ' + esc(r.bed_id) : '') + '</b><small>' + line + '</small><div class="aj-act">' + a + '</div></div>';
  }
  function late() {
    var f = facts();
    if (!D().rentReady) return say('Rent tracking isn\'t connected to the sheet yet.').then(menu);
    if (!f.late.length) return say('Nobody is late on rent. 🎉' + (f.due.length ? ' ' + f.due.length + ' due in the next few days.' : '')).then(function () { chips(f.due.length ? [['⏰ Show due soon', due], ['More…', menu]] : [['More…', menu]]); });
    var total = f.late.reduce(function (s, r) { return s + r.owed; }, 0);
    return say('<b>' + f.late.length + '</b> late, ' + rs(total) + ' in total. Reminders open WhatsApp with the message written; you press send:' + f.late.map(resRow).join('')).then(menu);
  }
  function due() {
    var f = facts();
    if (!f.due.length) return say('No rent due in the next 3 days.').then(menu);
    return say('Rent due in the next few days:' + f.due.map(resRow).join('')).then(menu);
  }
  function collection() {
    var f = facts(), s = f.sum;
    if (!D().rentReady) return say('Rent tracking isn\'t connected to the sheet yet.').then(menu);
    if (!s.residents) return say('No residents in rent tracking yet. Approve enrollment forms and they appear here.').then(menu);
    var pct = s.expected ? Math.round(s.collected / s.expected * 100) : 0;
    return say('<b>' + JP.monthName(f.month, true) + '</b>: collected <b>' + rs(s.collected) + '</b>' + (s.expected ? ' of ' + rs(s.expected) + ' (' + pct + '%)' : '') + '.<ul><li>' + s.paid + ' of ' + s.residents + ' residents fully paid</li><li>' + (s.late || 0) + ' late, ' + (s.due || 0) + ' due soon</li><li>Total still pending: <b>' + rs(s.owed) + '</b></li></ul>')
      .then(function () { chips([['🔴 Who is late', late], ['⏰ Due soon', due], ['More…', menu]]); });
  }
  function beds() {
    var b = facts().beds;
    if (!b.length) return say('No beds set up yet. Add rooms on the Beds tab and the website will show the live count.').then(function () { chips([['Open Beds tab', function () { JP.goTab('beds'); close(); }], ['More…', menu]]); });
    var free = b.filter(function (x) { return x.status === 'free'; }), res = b.filter(function (x) { return x.status === 'reserved'; }), occ = b.filter(function (x) { return x.status === 'occupied'; });
    var soon = occ.filter(function (x) { return x.free_from; });
    return say('<b>' + free.length + '</b> free of ' + b.length + ' beds.' + (free.length ? '<br>Free: ' + free.map(function (x) { return esc(x.bed_id); }).join(', ') : '') +
      (res.length ? '<br>Reserved: ' + res.map(function (x) { return esc(x.bed_id) + (x.resident ? ' (' + esc(first(x.resident)) + ')' : ''); }).join(', ') : '') +
      '<br>Occupied: ' + occ.length + (soon.length ? '<br>Freeing up: ' + soon.map(function (x) { return esc(x.bed_id) + ' from ' + esc(x.free_from); }).join(', ') : '')).then(menu);
  }
  function forms() {
    var f = facts();
    if (!f.forms.length) return say('No enrollment forms waiting.').then(menu);
    return say('<b>' + f.forms.length + '</b> form' + (f.forms.length === 1 ? '' : 's') + ' to check:' + f.forms.map(function (e) {
      return '<div class="aj-row"><b>' + esc(e.name) + (e.minor === 'yes' ? ' · under 18' : '') + '</b><small>Moving in ' + esc(e.move_in_date) + ' · sent ' + JP.ago(e.created_at) + '</small></div>';
    }).join('') + '<div class="aj-act">' + abtn('Open Enrollments', function () { JP.goTab('enroll'); close(); }, 'fill') + '</div>').then(menu);
  }
  function find(q) {
    var d = D(), t = q.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim(), digits = q.replace(/\D/g, '');
    var words = t.split(/\s+/).filter(function (w) { return w.length > 1 && ['find', 'search', 'who', 'is', 'show', 'number', 'of', 'details', 'about', 'phone', 'the', 'kaun', 'hai'].indexOf(w) < 0; });
    if (!words.length && digits.length < 4) return null;
    function hit(name, phone) { var n = String(name || '').toLowerCase(); return (digits.length >= 4 && String(phone || '').indexOf(digits) > -1) || (words.length && words.every(function (w) { return n.indexOf(w) > -1; })); }
    var R = ((d.rent || {}).residents || []).filter(function (r) { return hit(r.name, r.phone); });
    var L = (d.leads || []).filter(function (l) { return hit(l.name, l.phone); }).slice(0, 5);
    var E = (d.enrollments || []).filter(function (e) { return e.status === 'pending' && hit(e.name, e.phone); });
    if (!R.length && !L.length && !E.length) return null;
    var html = 'Here\'s what I found:';
    R.forEach(function (r) { html += resRow(r).replace('</small>', ' · ' + esc((JP.RST[r.status] || [r.status])[0]) + '</small>'); });
    L.forEach(function (l) { if (!R.some(function (r) { return r.phone === l.phone; })) html += leadRow(l); });
    E.forEach(function (e) { html += '<div class="aj-row"><b>' + esc(e.name) + '</b><small>Enrollment form waiting for approval</small><div class="aj-act">' + abtn('Open Enrollments', function () { JP.goTab('enroll'); close(); }) + '</div></div>'; });
    return say(html).then(menu);
  }
  function unknown() { return say('I can help with these. Pick one, or type a name or phone number to find someone:').then(menu); }

  function answer(text) {
    var t = text.toLowerCase();
    if (/^(hi|hello|hey|namaste|summary|brief|today|aaj|status|update|what.?s up)\b|what.*(need|pending today)/.test(t)) return brief();
    if (/late|overdue|not paid|unpaid|baaki|baki|defaulter|kisne.*nahi/.test(t)) return late();
    if (/due|upcoming|this week|reminder/.test(t)) return due();
    if (/collect|income|received|how much|kitna|kamai|month.*rent|rent.*month|total/.test(t)) return collection();
    if (/bed|room|vacan|free|khali|occupan|full/.test(t)) return beds();
    if (/call|enquir|inquir|new lead|lead/.test(t) && !/add|new lead form/.test(t)) return calls();
    if (/visit|tour|aane/.test(t)) return visits();
    if (/form|enrol|approve|document|aadhaar/.test(t)) return forms();
    if (/add|create|naya/.test(t)) { JP.addLead(); return say('Opened the add-lead form for you.').then(menu); }
    if (/refresh|reload/.test(t)) { return JP.load().then(function () { return say('Refreshed. Here\'s the latest:'); }).then(brief); }
    return find(text) || unknown();
  }

  box.querySelector('form').addEventListener('submit', function (e) { e.preventDefault(); var v = input.value.trim(); if (!v) return; input.value = ''; me(v); answer(v); });
  body.addEventListener('click', function (e) { var b = e.target.closest('[data-aj]'); if (b && actions[b.dataset.aj]) actions[b.dataset.aj](); });
  function show() { open = true; box.classList.add('open'); scrim.classList.add('open'); if (!greeted) { greeted = true; brief(); } }
  function close() { open = false; box.classList.remove('open'); scrim.classList.remove('open'); }
  btn.addEventListener('click', function () { open ? close() : show(); });
  box.querySelector('.aj-x').addEventListener('click', close);
  scrim.addEventListener('click', close);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) close(); });
})();

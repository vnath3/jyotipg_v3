// Jyoti, the diya mascot: replaces the old sticky WhatsApp bar.
// A friendly button that, after a few seconds, offers help; tapping opens a small chat
// that answers common questions with the PG's real facts and books a visit. Visit
// requests go to the same /submit-lead function as the website forms (form_type "chat"),
// so they appear in the admin pipeline. WhatsApp is always one tap away.
(function () {
  if (document.body.dataset.noMascot === '1') return;
  var WA = '919922333305', PHONE = '+91 99223 33305';
  var MAPS = 'https://www.google.com/maps/search/?api=1&query=Jyoti%20Girls%20PG&query_place_id=ChIJUQ9Ye3mZ2zsRKnsmexZN6bc';
  var FACE = '<svg viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="jfl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF1C2"/><stop offset=".5" stop-color="#FFC75F"/><stop offset="1" stop-color="#FF9447"/></linearGradient></defs>' +
    '<g class="flame"><path d="M24 3c5 8 14 14 14 25a14 14 0 0 1-28 0c0-7 5-12 8-17 1 3 2 5 4 6 1-5 1-9 2-14z" fill="url(#jfl)"/>' +
    '<g class="eyes"><ellipse cx="19.2" cy="28.5" rx="2.1" ry="2.7" fill="#2A1550"/><ellipse cx="28.8" cy="28.5" rx="2.1" ry="2.7" fill="#2A1550"/><circle cx="19.9" cy="27.6" r=".7" fill="#fff"/><circle cx="29.5" cy="27.6" r=".7" fill="#fff"/></g>' +
    '<path d="M20.5 33.5q3.5 3.2 7 0" stroke="#2A1550" stroke-width="1.9" fill="none" stroke-linecap="round"/>' +
    '<circle cx="15.6" cy="32.4" r="2" fill="#FF7A8A" opacity=".55"/><circle cx="32.4" cy="32.4" r="2" fill="#FF7A8A" opacity=".55"/></g></svg>';

  var beds = null; // { configured, free } from the live bed board
  function track(type, action) { try { window.jpFirstParty && window.jpFirstParty(type, action); } catch (e) {} }
  function ga(name, p) { try { window.gtag && gtag('event', name, p || {}); } catch (e) {} }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ── Floating button + tip ──
  var wrap = document.createElement('div');
  wrap.className = 'mascot';
  wrap.innerHTML = '<button class="mascot-btn" aria-label="Chat with Jyoti, our PG helper" aria-haspopup="dialog">' + FACE + '<span class="mascot-dot" aria-hidden="true"></span></button>';
  document.body.appendChild(wrap);
  var btn = wrap.querySelector('.mascot-btn');

  function tipText() {
    if (beds && beds.configured) {
      if (beds.free === 0) return 'Hi! 👋 We\'re full right now. Want me to note you for the <b>next vacancy</b>?';
      if (beds.free <= 3) return 'Hi! 👋 Only <b>' + beds.free + ' bed' + (beds.free === 1 ? '' : 's') + ' left</b>. Want me to book you a visit?';
      return 'Hi! 👋 <b>' + beds.free + ' beds free</b> right now. Shall I book you a visit?';
    }
    return 'Hi! 👋 I\'m <b>Jyoti</b>. Questions about the PG? Ask me!';
  }
  var tipShown = false;
  function showTip() {
    if (tipShown || chatOpen) return;
    try { if (sessionStorage.getItem('jpTip')) return; sessionStorage.setItem('jpTip', '1'); } catch (e) {}
    tipShown = true;
    var t = document.createElement('div');
    t.className = 'mascot-tip';
    t.setAttribute('role', 'status');
    t.innerHTML = tipText() + '<button class="mascot-tip-x" aria-label="Close">×</button>';
    wrap.insertBefore(t, btn);
    t.addEventListener('click', function (e) { t.remove(); if (!e.target.closest('.mascot-tip-x')) openChat(); });
    setTimeout(function () { if (t.isConnected) t.remove(); }, 14000);
  }
  setTimeout(showTip, 6000);
  window.addEventListener('scroll', function onS() {
    if (window.scrollY > innerHeight * 0.9) { showTip(); window.removeEventListener('scroll', onS); }
  }, { passive: true });
  if (window.fetch) fetch('/api/availability').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { if (d) beds = d; }).catch(function () {});

  // ── Chat sheet ──
  var scrim = document.createElement('div'); scrim.className = 'chat-scrim';
  var chat = document.createElement('section');
  chat.className = 'chat'; chat.setAttribute('role', 'dialog'); chat.setAttribute('aria-modal', 'true'); chat.setAttribute('aria-label', 'Chat with Jyoti');
  chat.innerHTML = '<div class="chat-head"><span class="av">' + FACE + '</span><div><b>Jyoti</b><small>Jyoti Girls PG helper</small></div><button class="chat-close" aria-label="Close chat">×</button></div>' +
    '<div class="chat-body" aria-live="polite"></div><p class="chat-err"></p>' +
    '<form class="chat-input" autocomplete="on"><input aria-label="Type a message" placeholder="Type a question…" maxlength="80" /><button aria-label="Send">➤</button></form>';
  document.body.appendChild(scrim); document.body.appendChild(chat);
  var body = chat.querySelector('.chat-body'), form = chat.querySelector('.chat-input'), input = form.querySelector('input'), errEl = chat.querySelector('.chat-err');
  var chatOpen = false, started = false, step = null, lead = {};

  function scrollDown() { body.scrollTop = body.scrollHeight; }
  function say(html, delay) {
    return new Promise(function (res) {
      var typing = document.createElement('div'); typing.className = 'typing'; typing.innerHTML = '<i></i><i></i><i></i>';
      body.appendChild(typing); scrollDown();
      setTimeout(function () { typing.remove(); var m = document.createElement('div'); m.className = 'msg bot'; m.innerHTML = html; body.appendChild(m); scrollDown(); res(); }, delay == null ? 650 : delay);
    });
  }
  function me(text) { var m = document.createElement('div'); m.className = 'msg me'; m.textContent = text; body.appendChild(m); scrollDown(); }
  function chips(list) {
    body.querySelectorAll('.quick').forEach(function (q) { q.remove(); });
    var q = document.createElement('div'); q.className = 'quick';
    list.forEach(function (c) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = c[0]; if (c[2]) b.className = c[2];
      b.addEventListener('click', function () { q.remove(); me(c[0]); c[1](); });
      q.appendChild(b);
    });
    body.appendChild(q); scrollDown();
  }
  function menu() {
    chips([['🛏️ Beds free?', beds_], ['💰 Rent & deposit', price], ['📍 Where is it?', where], ['🛡️ Is it safe?', safe], ['📅 Book a visit', book], ['💬 WhatsApp us', whatsapp, 'wa']]);
  }
  function after() { chips([['📅 Book a visit', book], ['Ask something else', function () { say('Sure, what else would you like to know?', 400).then(menu); }], ['💬 WhatsApp', whatsapp, 'wa']]); }

  function price() { say('It\'s <b>₹5,000 per bed per month</b>, twin sharing, so just one roommate. The deposit is one month\'s rent, so <b>₹10,000 when you move in</b>. Meals aren\'t included, but cafés and tiffins are a 4–6 min walk.').then(after); }
  function where() { say('We\'re in <b>Jyoti Nagar, Osmanpura</b>: <b>0.8 km</b> from Deogiri College and about 0.9 km from DIEMS, so you can walk. <a href="' + MAPS + '" target="_blank" rel="noopener">Open in Google Maps →</a>').then(after); }
  function safe() { say('It\'s a <b>family home</b>, not a hostel. Mrs. Nath, the owner\'s mother, lives here and looks after the girls, and the family stays in the same house. There\'s CCTV, power backup and RO water, and parents can visit anytime. 💜').then(after); }
  function beds_() {
    var t = beds && beds.configured ? (beds.free === 0 ? 'We\'re <b>full right now</b>. Leave your number and we\'ll call you when a bed frees up.' : '<b>' + beds.free + ' bed' + (beds.free === 1 ? ' is' : 's are') + ' free</b> right now.') : 'Beds are limited. Book a visit and we\'ll confirm what\'s free for your dates.';
    say(t).then(after);
  }
  function food() { say('Meals aren\'t included. There are good cafés and tiffin services 4–6 minutes away. <a href="/meals-and-facilities">See the list →</a>').then(after); }
  function wifi() { say('There\'s <b>no Wi-Fi</b> at the moment. We\'d rather tell you upfront!').then(after); }
  function whatsapp() {
    track('cta', 'whatsapp'); ga('mascot_whatsapp');
    window.open('https://wa.me/' + WA + '?text=' + encodeURIComponent('Hello Jyoti Girls PG, I have a question about a bed.'), '_blank', 'noopener');
    say('Opening WhatsApp… If it doesn\'t open, call us on <a href="tel:' + PHONE.replace(/\s/g, '') + '">' + PHONE + '</a>.', 300).then(after);
  }

  // Visit booking: name → mobile → college → move-in → saved to the pipeline
  function book() {
    track('form_view', 'chat'); ga('mascot_book_start');
    lead = {};
    say('Lovely! 🎉 Let\'s book your visit. What\'s your <b>name</b>?').then(function () { step = 'name'; input.placeholder = 'Your name'; input.type = 'text'; input.inputMode = 'text'; input.autocomplete = 'name'; input.focus(); });
  }
  function askPhone() { say('Nice to meet you, ' + esc(lead.name.split(' ')[0]) + '! Your <b>mobile number</b>? We\'ll only use it to call you about the visit.').then(function () { step = 'phone'; input.placeholder = '98765 43210'; input.type = 'tel'; input.inputMode = 'tel'; input.autocomplete = 'tel-national'; input.value = ''; input.focus(); }); }
  function askCollege() {
    step = null; input.placeholder = 'Type a question…';
    say('Which <b>college</b>?').then(function () {
      chips([['Deogiri College', function () { lead.college = 'deogiri'; askMove(); }], ['DIEMS', function () { lead.college = 'diems'; askMove(); }], ['Other', function () { lead.college = 'other'; askMove(); }]]);
    });
  }
  function askMove() {
    say('And when do you plan to <b>move in</b>?').then(function () {
      chips([['This month', function () { lead.move_in = 'this_month'; send(); }], ['Next month', function () { lead.move_in = 'next_month'; send(); }], ['Later', function () { lead.move_in = 'later'; send(); }]]);
    });
  }
  function send() {
    var q = new URLSearchParams(location.search);
    var payload = { name: lead.name, phone: '+91' + lead.phone, college: lead.college, move_in: lead.move_in, form_type: 'chat', tenant: 'jyoti-pg', page: location.pathname,
      device: innerWidth < 768 ? 'mobile' : innerWidth < 1024 ? 'tablet' : 'desktop',
      utm_source: q.get('utm_source') || '', utm_medium: q.get('utm_medium') || '', utm_campaign: q.get('utm_campaign') || '' };
    var typing = document.createElement('div'); typing.className = 'typing'; typing.innerHTML = '<i></i><i></i><i></i>'; body.appendChild(typing); scrollDown();
    fetch('/.netlify/functions/submit-lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { typing.remove(); if (!r.ok) throw new Error('status ' + r.status); return r; })
      .then(function () {
        ga('form_submit', { form_type: 'chat', college: lead.college, move_in: lead.move_in });
        confetti();
        return say('Done, ' + esc(lead.name.split(' ')[0]) + '! 🎉 We\'ll call you on <b>' + esc(lead.phone.replace(/(\d{5})(\d{5})/, '$1 $2')) + '</b> soon to fix a time. Want to chat on WhatsApp meanwhile?', 500);
      })
      .then(function () { chips([['💬 WhatsApp', whatsapp, 'wa'], ['Ask something else', function () { say('Sure, what else?', 400).then(menu); }]]); })
      .catch(function () {
        typing.remove();
        say('Oops, I couldn\'t save that. 😕 Please WhatsApp us so we don\'t miss you.').then(function () { chips([['💬 WhatsApp', whatsapp, 'wa'], ['Try again', send]]); });
      });
  }
  function confetti() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var colors = ['#6D3BD1', '#FFB547', '#FF7A8A', '#22B35E', '#8B67D9'], r = chat.getBoundingClientRect();
    for (var i = 0; i < 26; i++) {
      var c = document.createElement('i'); c.className = 'confetti';
      c.style.cssText = 'left:' + (r.left + r.width / 2) + 'px;top:' + (r.top + 90) + 'px;background:' + colors[i % 5] + ';--x:' + Math.round(Math.random() * 300 - 150) + 'px;--y:' + Math.round(Math.random() * 260 + 60) + 'px;--r:' + Math.round(Math.random() * 720) + 'deg';
      document.body.appendChild(c); setTimeout(function (el) { el.remove(); }.bind(null, c), 1400);
    }
  }

  // Typed input: answers to the booking questions, or a free question matched by keywords
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = input.value.trim(); errEl.textContent = '';
    if (!v) return;
    if (step === 'name') {
      if (v.length < 2) { errEl.textContent = 'Please type your name.'; return; }
      me(v); lead.name = v.slice(0, 60); input.value = ''; step = null; askPhone(); return;
    }
    if (step === 'phone') {
      var d = v.replace(/\D/g, ''); if (d.length === 12 && d.indexOf('91') === 0) d = d.slice(2); if (d.length === 11 && d[0] === '0') d = d.slice(1);
      me(v); input.value = '';
      if (!/^[6-9]\d{9}$/.test(d)) { say('Hmm, that doesn\'t look like a 10-digit mobile number. Try again?', 400); return; }
      lead.phone = d; step = null; input.type = 'text'; input.inputMode = 'text'; askCollege(); return;
    }
    me(v); input.value = '';
    var t = v.toLowerCase();
    if (/rent|price|fee|cost|charge|deposit|₹|rs|kitna|paisa/.test(t)) return price();
    if (/food|meal|mess|tiffin|khana|breakfast|lunch|dinner/.test(t)) return food();
    if (/wi-?fi|internet/.test(t)) return wifi();
    if (/safe|cctv|security|guard|warden|parent|mother/.test(t)) return safe();
    if (/where|location|address|map|distance|far|deogiri|diems|college/.test(t)) return where();
    if (/bed|vacan|availab|free|room|seat|khali/.test(t)) return beds_();
    if (/visit|book|see|tour|come|join|admission/.test(t)) return book();
    say('I\'m still learning that one. 🙈 The owner can answer on WhatsApp, or I can book you a visit.').then(function () { chips([['💬 WhatsApp', whatsapp, 'wa'], ['📅 Book a visit', book], ['Show topics', menu]]); });
  });

  function openChat() {
    chatOpen = true; wrap.classList.add('opened');
    var t = wrap.querySelector('.mascot-tip'); if (t) t.remove();
    chat.classList.add('open'); scrim.classList.add('open');
    if (innerWidth < 768) document.body.classList.add('chat-lock');
    ga('mascot_open');
    if (!started) {
      started = true;
      say('Hi! I\'m <b>Jyoti</b> ✨, the little light of Jyoti Girls PG.', 500)
        .then(function () { return say('Ask me anything, or pick a topic:', 600); })
        .then(menu);
    }
    setTimeout(function () { chat.querySelector('.chat-close').focus({ preventScroll: true }); }, 350);
  }
  function closeChat() { chatOpen = false; chat.classList.remove('open'); scrim.classList.remove('open'); document.body.classList.remove('chat-lock'); btn.focus({ preventScroll: true }); }
  btn.addEventListener('click', function () { chatOpen ? closeChat() : openChat(); });
  chat.querySelector('.chat-close').addEventListener('click', closeChat);
  scrim.addEventListener('click', closeChat);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && chatOpen) closeChat(); });
  window.jpOpenChat = openChat;
})();

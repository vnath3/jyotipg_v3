// v4 motion: scroll progress, header behaviour, scroll reveals, count-ups, tap ripples.
// Pure decoration: if this file fails, every element is still visible (reveals
// only hide things while <html class="js"> is set and this script runs).
(function () {
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var root = document.documentElement;

  // Thin progress bar along the top of the page
  var bar = document.createElement('div');
  bar.className = 'scroll-progress';
  document.body.appendChild(bar);

  // Header: shadow once scrolled; on phones it slides away while reading down and returns on scroll up
  var nav = document.querySelector('.navbar'), lastY = window.scrollY, ticking = false;
  function onScroll() {
    var y = window.scrollY, max = root.scrollHeight - innerHeight;
    bar.style.setProperty('--p', max > 0 ? Math.min(1, y / max) : 0);
    if (nav) {
      nav.classList.toggle('scrolled', y > 8);
      var drawerOpen = document.body.classList.contains('nav-open') || (nav.querySelector('.navbar-drawer.open'));
      if (!drawerOpen) nav.classList.toggle('hide', y > lastY && y > 240);
    }
    lastY = y; ticking = false;
  }
  window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  // Scroll reveals: tag common blocks, stagger siblings, reveal once when they enter the screen
  var groups = [
    ['.section-eyebrow, .section-heading, .section-lead, .pricing-note', 'reveal'],
    ['.highlights-grid > *, .stats-grid > *, .testimonials-grid > *, .faq-item, .footer-grid > *, .map-section .container > *', 'reveal'],
    ['.gallery-grid img', 'reveal-img'],
    ['main section .card:not(.hero *)', 'reveal']
  ];
  groups.forEach(function (g) {
    document.querySelectorAll(g[0]).forEach(function (el) {
      if (el.closest('.hero') || el.classList.contains('reveal') || el.classList.contains('reveal-img')) return;
      el.classList.add(g[1]);
      if (!el.style.getPropertyValue('--d')) {
        var i = Array.prototype.indexOf.call(el.parentNode.children, el);
        el.style.setProperty('--d', Math.min(i, 5));
      }
    });
  });
  var targets = document.querySelectorAll('.reveal, .reveal-img');
  if (reduce || !('IntersectionObserver' in window)) {
    targets.forEach(function (el) { el.classList.add('in'); });
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.add('in');
        io.unobserve(e.target);
        var n = e.target.querySelector && e.target.querySelector('[data-count]');
        if (n) countUp(n);
        if (e.target.matches && e.target.matches('[data-count]')) countUp(e.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    // Items in sideways-swipe rows (gallery, reviews on phones) are off-screen horizontally,
    // so the row itself is watched and all its items animate in together, staggered.
    var rows = document.querySelectorAll('.gallery-grid, .testimonials-grid');
    var ioRow = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        Array.prototype.forEach.call(e.target.children, function (c) { c.classList.add('in'); });
        ioRow.unobserve(e.target);
      });
    }, { threshold: 0.15 });
    rows.forEach(function (r) { ioRow.observe(r); });
    targets.forEach(function (el) { if (!el.parentNode.matches('.gallery-grid, .testimonials-grid')) io.observe(el); });
    // Anything already on screen at load: reveal right away (no blank first screen)
    requestAnimationFrame(function () {
      targets.forEach(function (el) { var r = el.getBoundingClientRect(); if (r.top < innerHeight && r.bottom > 0) el.classList.add('in'); });
    });
  }

  // Numbers count up when they appear (stats, price)
  document.querySelectorAll('.stat-number').forEach(function (el) {
    var m = /^([\d.]+)(.*)$/.exec(el.textContent.trim());
    if (m && !el.dataset.count) { el.dataset.count = m[1]; el.dataset.suffix = m[2]; }
  });
  function countUp(el) {
    if (reduce || el.dataset.done) return;
    el.dataset.done = '1';
    var end = parseFloat(el.dataset.count), dec = (el.dataset.count.split('.')[1] || '').length;
    var pre = el.dataset.prefix || '', suf = el.dataset.suffix || '', t0 = performance.now(), dur = 1100;
    function fmt(v) { return pre + (dec ? v.toFixed(dec) : Math.round(v).toLocaleString('en-IN')) + suf; }
    (function step(t) {
      var p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(end * e);
      if (p < 1) requestAnimationFrame(step);
    })(t0);
  }
  if (!reduce && 'IntersectionObserver' in window) {
    var io2 = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { countUp(e.target); io2.unobserve(e.target); } });
    }, { threshold: 0.6 });
    document.querySelectorAll('[data-count]').forEach(function (el) { io2.observe(el); });
  }

  // Tap ripple on buttons
  document.addEventListener('pointerdown', function (e) {
    var b = e.target.closest && e.target.closest('.btn-primary, .btn-outline');
    if (!b || reduce) return;
    var r = b.getBoundingClientRect(), s = Math.max(r.width, r.height), dot = document.createElement('span');
    dot.className = 'ripple';
    dot.style.cssText = 'width:' + s + 'px;height:' + s + 'px;left:' + (e.clientX - r.left - s / 2) + 'px;top:' + (e.clientY - r.top - s / 2) + 'px';
    b.appendChild(dot);
    setTimeout(function () { dot.remove(); }, 650);
  }, { passive: true });

  // "Swipe" hint under the swipeable rows on phones
  ['.gallery-grid', '.testimonials-grid'].forEach(function (sel) {
    var g = document.querySelector(sel);
    if (!g || g.nextElementSibling && g.nextElementSibling.classList.contains('swipe-hint')) return;
    var h = document.createElement('div');
    h.className = 'swipe-hint';
    h.textContent = 'Swipe to see more';
    g.parentNode.insertBefore(h, g.nextSibling);
  });
})();

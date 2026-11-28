document.querySelectorAll('.btn-primary, .btn-outline, .btn-whatsapp').forEach(btn => {
  btn.addEventListener('click', () => {
    if (typeof gtag === 'undefined') return;
    gtag('event', 'cta_click', {
      button_text: btn.textContent.trim(),
      button_location: btn.closest('section')?.className || 'unknown'
    });
  });
});

let scrollMarks = { 25: false, 50: false, 75: false, 100: false };
window.addEventListener('scroll', () => {
  const scrollableHeight = document.body.scrollHeight - window.innerHeight;
  // Page is shorter than (or equal to) the viewport — there's nothing to
  // scroll, so treat it as fully "viewed" instead of dividing by zero.
  if (scrollableHeight <= 0) {
    [25, 50, 75, 100].forEach(mark => {
      if (!scrollMarks[mark]) {
        scrollMarks[mark] = true;
        if (typeof gtag !== 'undefined') gtag('event', 'scroll_depth', { depth: mark });
      }
    });
    return;
  }
  const pct = Math.round((window.scrollY / scrollableHeight) * 100);
  [25, 50, 75, 100].forEach(mark => {
    if (pct >= mark && !scrollMarks[mark]) {
      scrollMarks[mark] = true;
      if (typeof gtag !== 'undefined') gtag('event', 'scroll_depth', { depth: mark });
    }
  });
});

const dismissWa = document.getElementById('dismissWa');
if (dismissWa) {
  dismissWa.addEventListener('click', () => {
    document.getElementById('stickyWa').style.display = 'none';
    document.body.classList.add('wa-dismissed');
    if (typeof gtag !== 'undefined') gtag('event', 'sticky_wa_dismissed');
  });
}

// Every contact tap, including plain text links (the button-only listener
// above missed inline WhatsApp/call links). One event name, so GA4 can
// report contact intent by method and page.
document.addEventListener('click', function (e) {
  const link = e.target.closest && e.target.closest('a[href]');
  if (!link || typeof gtag === 'undefined') return;
  const href = link.getAttribute('href') || '';
  let method = null;
  if (href.indexOf('wa.me') !== -1 || href.indexOf('whatsapp') !== -1) method = 'whatsapp';
  else if (href.indexOf('tel:') === 0) method = 'call';
  else if (href.indexOf('maps.google') !== -1 || href.indexOf('google.com/maps') !== -1 || href.indexOf('goo.gl/maps') !== -1) method = 'map';
  if (!method) return;
  gtag('event', 'contact_tap', {
    method: method,
    page: location.pathname,
    placement: link.closest('.sticky-wa') ? 'sticky_bar' : link.closest('.navbar') ? 'menu' : link.closest('footer') ? 'footer' : 'page'
  });
});

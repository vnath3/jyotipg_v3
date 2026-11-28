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

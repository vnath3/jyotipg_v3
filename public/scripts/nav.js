const hamburger = document.getElementById('hamburger');
const navOverlay = document.getElementById('navOverlay');

function setNav(open) {
  document.body.classList.toggle('nav-open', open);
  if (hamburger) {
    hamburger.setAttribute('aria-expanded', open ? 'true' : 'false');
    hamburger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }
}
function openNav() { setNav(true); }
function closeNav() { setNav(false); }

if (hamburger) {
  hamburger.addEventListener('click', function () {
    setNav(!document.body.classList.contains('nav-open'));
  });
}
if (navOverlay) navOverlay.addEventListener('click', closeNav);

document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape' && document.body.classList.contains('nav-open')) {
    closeNav();
    if (hamburger) hamburger.focus();
  }
});

document.querySelectorAll('.navbar-drawer a, .navbar-drawer button').forEach(function (el) {
  el.addEventListener('click', closeNav);
});
document.querySelectorAll('[data-open-chat]').forEach(function (el) {
  el.addEventListener('click', function () { if (window.jpOpenChat) window.jpOpenChat(); else location.href = 'https://wa.me/919922333305'; });
});

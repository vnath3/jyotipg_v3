const modal = document.getElementById('leadModal');
const modalClose = document.getElementById('modalClose');
const tabs = document.querySelectorAll('.modal-tab');
const panels = document.querySelectorAll('.modal-panel');

function openModal(tabId) {
  if (!modal) return;
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';
  if (tabId) switchTab(tabId);
  // Funnel: opens vs submits shows how many people abandon the form.
  if (window.jpFirstParty) window.jpFirstParty('form_view', tabId || 'availability');
  if (typeof gtag !== 'undefined') gtag('event', 'form_open', { form_type: tabId || 'availability', page: location.pathname });
}
function closeModal() {
  if (!modal) return;
  modal.classList.remove('open');
  document.body.style.overflow = '';
}
function switchTab(tabId) {
  tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === tabId));
  panels.forEach(p => p.classList.toggle('active', p.id === 'panel-' + tabId));
}

if (modalClose) modalClose.addEventListener('click', closeModal);
if (modal) modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });

tabs.forEach(tab => tab.addEventListener('click', () => switchTab(tab.dataset.tab)));

document.querySelectorAll('[data-modal]').forEach(btn => {
  btn.addEventListener('click', () => openModal(btn.dataset.modal || 'availability'));
});

function getUTMParams() {
  const params = new URLSearchParams(window.location.search);
  const keys = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
  const utms = {};
  keys.forEach(k => { if (params.get(k)) utms[k] = params.get(k); });
  if (Object.keys(utms).length) sessionStorage.setItem('utms', JSON.stringify(utms));
  return JSON.parse(sessionStorage.getItem('utms') || '{}');
}

async function submitForm(formId, successId, formType) {
  const form = document.getElementById(formId);
  if (!form) return;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const utms = getUTMParams();

    const nameField = form.querySelector('input[name="name"]');
    const phoneField = form.querySelector('input[name="phone"]');

    // Clear any previous errors
    form.querySelectorAll('.field-error').forEach(el => el.remove());
    form.querySelectorAll('.input-error').forEach(el => el.classList.remove('input-error'));

    // Validate name
    if (!nameField.value.trim()) {
      nameField.classList.add('input-error');
      const err = document.createElement('p');
      err.className = 'field-error';
      err.textContent = 'Please enter your full name';
      nameField.parentNode.appendChild(err);
      return;
    }

    // Validate phone — accept "98765 43210", "98765-43210", "+91 98765 43210"
    // or "098765 43210": keep digits, drop a leading 91 / 0, need 10 digits.
    let phoneRaw = phoneField.value.replace(/\D/g, '');
    if (phoneRaw.length === 12 && phoneRaw.startsWith('91')) phoneRaw = phoneRaw.slice(2);
    if (phoneRaw.length === 11 && phoneRaw.startsWith('0')) phoneRaw = phoneRaw.slice(1);
    if (!/^\d{10}$/.test(phoneRaw)) {
      phoneField.classList.add('input-error');
      const err = document.createElement('p');
      err.className = 'field-error';
      err.textContent = 'Enter a valid 10-digit mobile number';
      phoneField.parentNode.appendChild(err);
      return;
    }

    // Clean phone before sending — always prefix +91
    const cleanPhone = '+91' + phoneRaw;

    const submitBtn = form.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending...';
    try {
      const response = await fetch('/.netlify/functions/submit-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, ...utms, phone: cleanPhone, form_type: formType, tenant: 'jyoti-pg', page: location.pathname, device: window.innerWidth < 768 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop' })
      });

      submitBtn.disabled = false;
      submitBtn.textContent = originalText;

      if (!response.ok) {
        let serverMessage = '';
        try {
          const errBody = await response.json();
          serverMessage = errBody && errBody.message ? errBody.message : '';
        } catch (parseErr) {
          // response wasn't JSON — ignore, we'll show the generic message
        }
        console.error('Lead submission failed:', response.status, serverMessage);

        form.querySelectorAll('.field-error').forEach(el => el.remove());
        const err = document.createElement('p');
        err.className = 'field-error';
        err.textContent = "Something went wrong submitting your request. Please WhatsApp us directly at +91 99223 33305 so we don't miss you.";
        submitBtn.parentNode.insertBefore(err, submitBtn.nextSibling);

        if (typeof gtag !== 'undefined') gtag('event', 'form_submit_failed', { form_type: formType, status: response.status });
        return;
      }

      form.style.display = 'none';
      document.getElementById(successId).style.display = 'block';
      if (typeof gtag !== 'undefined') gtag('event', 'form_submit', { form_type: formType, college: data.college || 'not_given', move_in: data.move_in || 'not_given' });
    } catch(err) {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
      console.error('Form error:', err);

      form.querySelectorAll('.field-error').forEach(el => el.remove());
      const errEl = document.createElement('p');
      errEl.className = 'field-error';
      errEl.textContent = "Couldn't reach our server. Please WhatsApp us directly at +91 99223 33305 so we don't miss you.";
      submitBtn.parentNode.insertBefore(errEl, submitBtn.nextSibling);

      if (typeof gtag !== 'undefined') gtag('event', 'form_submit_failed', { form_type: formType, status: 'network_error' });
    }
  });
}

submitForm('availabilityForm', 'av-success', 'availability');
submitForm('visitForm', 'vs-success', 'visit');

# Jyoti PG admin portal: setup

The leads dashboard lives at an unlisted address: `/ops-b634b8c0fc1e/` (not linked anywhere, `noindex`).
Keep the address private; the password protects it either way.

Until these steps are done, the website form keeps writing to the original Jyoti_PG_Leads webhook exactly as before,
and the dashboard shows "not set up yet". After setup, every enquiry is written to **both** places.

## 1. Connect the Google Sheet (about 5 minutes)
1. Open the **Jyoti_PG_Leads** Google Sheet (or any new Sheet).
2. Extensions → Apps Script. Create a new file, paste all of `apps-script/Code.gs`.
3. Replace `PASTE_YOUR_TOKEN_HERE` with the long random token you were given.
4. Deploy → New deployment → type **Web app** → Execute as **Me** → Who has access **Anyone** → Deploy → allow access.
5. Copy the Web app URL (ends in `/exec`).

The script adds three tabs, `leads`, `events` and `beds`, and leaves your existing tabs untouched.

## 2. Netlify environment variables (site: jyotipg)
| Key | Value |
|---|---|
| `LEADS_APPS_SCRIPT_URL` | the `/exec` URL from step 1 |
| `LEADS_APPS_SCRIPT_TOKEN` | the same token as in Code.gs |
| `ADMIN_PASSWORD_SHA256` | `npm run -s hash -- "your password"` (10+ characters) |
| `SESSION_SECRET` | any long random string (40+ characters) |

Redeploy after setting them.

## 3. First use
Open the dashboard, sign in, go to **Beds** and add each room (e.g. `R1`, 2 beds). The website banner then shows the real
free-bed count. Use **+ Lead** for WhatsApp, call, walk-in and referral enquiries so every enquiry is in one list.

## Pipeline
New → Contacted → Visit booked → Visited → Token paid → Moved in, or Lost (with a reason).
Choosing a bed on a "Token paid" lead reserves it; "Moved in" marks it occupied; losing the lead frees a reserved bed.

## Development
`npm test` runs the unit, Apps Script contract and form tests.
Local end to end: `npm run build`, then
`LOCAL_STORE=1 ADMIN_PASSWORD_SHA256=$(npm run -s hash -- "test-password") SESSION_SECRET=$(openssl rand -hex 24) npm run serve:local`.

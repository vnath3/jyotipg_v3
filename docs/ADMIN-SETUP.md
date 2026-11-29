# Jyoti PG admin portal: setup

The leads dashboard lives at an unlisted address: `/ops-b634b8c0fc1e/` (not linked anywhere, `noindex`).
Keep the address private; the password protects it either way.

Until these steps are done, the website form keeps writing to the original Jyoti_PG_Leads webhook exactly as before,
and the dashboard shows "not set up yet". After setup, every enquiry is written to **both** places.

## 1. Connect the Google Sheet (about 5 minutes)
`apps-script/Code.gs` is the full script for the **Jyoti_PG_Leads** Sheet. It keeps the original website
webhook (`doPost` to the Leads tab) and reporting API (`doGet`: occupancy, pending_payments, recent_leads)
exactly as they were, and adds the portal's storage in its own tabs: **Pipeline**, **Pipeline events**, **Beds**.

1. Open the Sheet → Extensions → Apps Script.
2. Replace the whole script with `apps-script/Code.gs`, and set `PORTAL_TOKEN` to the token you were given. Save.
3. Deploy → **New deployment** → Web app → Execute as **Me** → Who has access **Anyone** → Deploy.
   Do not edit the existing deployment: it keeps serving the website and the reporting API on its current address.
4. Copy the new Web app URL (ends in `/exec`).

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

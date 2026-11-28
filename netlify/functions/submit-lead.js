const buildCorsHeaders = function () {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };
};

// ESM export: package.json declares "type": "module", so a CommonJS
// `exports.handler` fails Netlify's function bundling step.
export const handler = async function (event) {
  const corsHeaders = buildCorsHeaders();

  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: corsHeaders
    };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: corsHeaders,
      body: JSON.stringify({ error: 'method_not_allowed' })
    };
  }

  const submitUrl = process.env.GSHEET_WEBHOOK_URL;
  const tenantSlug = 'jyoti-pg';

  if (!submitUrl) {
    console.error('submit-lead misconfigured: GSHEET_WEBHOOK_URL env var is not set');
    return {
      statusCode: 500,
      headers: corsHeaders,
      body: JSON.stringify({ error: 'server_misconfigured' })
    };
  }
  const debugLogs = process.env.LEAD_DEBUG_LOGS === '1';

  const maskSensitive = function (value) {
    if (!value || typeof value !== 'string') {
      return value;
    }
    if (value.length <= 4) {
      return '****';
    }
    return value.slice(0, 2) + '****' + value.slice(-2);
  };

  let payload = {};
  try {
    const rawBody = event.isBase64Encoded
      ? Buffer.from(event.body || '', 'base64').toString('utf8')
      : event.body;
    payload = rawBody ? JSON.parse(rawBody) : {};
  } catch (error) {
    return {
      statusCode: 400,
      headers: corsHeaders,
      body: JSON.stringify({ error: 'invalid_json' })
    };
  }

  // Basic server-side validation — the client already checks these, but the
  // endpoint is public and can be POSTed to directly, so don't trust the
  // client alone.
  const nameValue = typeof payload.name === 'string' ? payload.name.trim() : '';
  const phoneValue = typeof payload.phone === 'string' ? payload.phone.trim() : '';
  if (!nameValue) {
    return {
      statusCode: 400,
      headers: corsHeaders,
      body: JSON.stringify({ error: 'invalid_name' })
    };
  }
  if (!/^\+?\d{10,15}$/.test(phoneValue.replace(/[\s-]/g, ''))) {
    return {
      statusCode: 400,
      headers: corsHeaders,
      body: JSON.stringify({ error: 'invalid_phone' })
    };
  }
  // Simple honeypot: a hidden field the client never sets but a bot filling
  // every field blindly might.
  if (payload.website_url) {
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ status: 'ok', message: 'Lead captured' })
    };
  }

  const outboundPayload = Object.assign({}, payload, {
    name: nameValue,
    phone: phoneValue,
    identity_type: 'slug',
    identity_value: tenantSlug,
    tenant_slug: tenantSlug
  });

  if (!outboundPayload.source) {
    outboundPayload.source = 'jyotipg_marketing';
  }

  if (!outboundPayload.campaign) {
    outboundPayload.campaign = 'organic';
  }

  if (!outboundPayload.form_payload) {
    outboundPayload.form_payload = {};
  }

  if (!outboundPayload.form_payload.tenant_slug) {
    outboundPayload.form_payload.tenant_slug = tenantSlug;
  }

  if (debugLogs) {
    const safePayload = JSON.parse(JSON.stringify(outboundPayload));
    if (safePayload.contact && safePayload.contact.phone) {
      safePayload.contact.phone = maskSensitive(String(safePayload.contact.phone));
    }
    console.log('lead-submit debug payload', safePayload);
    console.log('lead-submit debug config', {
      submitUrl: submitUrl,
      tenantSlug: tenantSlug
    });
  }

  try {
    // Send the fully-enriched payload (includes utm_source/utm_medium/
    // utm_campaign/utm_content/utm_term from the client, plus the
    // identity/tenant fields added above) — previously this rebuilt a
    // narrow object from scratch and silently dropped every UTM field,
    // so every lead in the Sheet looked like untracked organic traffic.
    const response = await fetch(submitUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(outboundPayload)
    });

    const responseText = await response.text();

    if (debugLogs) {
      console.log('gsheet-webhook response', {
        status: response.status,
        body: responseText
      });
    }

    // Apps Script always returns 200 even on redirect — treat any
    // 2xx or 3xx as success
    const succeeded = response.status < 400;

    return {
      statusCode: succeeded ? 200 : response.status,
      headers: corsHeaders,
      body: JSON.stringify({
        status: succeeded ? 'ok' : 'error',
        message: succeeded ? 'Lead captured' : responseText
      })
    };

  } catch (error) {
    if (debugLogs) {
      console.log('gsheet-webhook error', error.message);
    }
    return {
      statusCode: 502,
      headers: corsHeaders,
      body: JSON.stringify({ error: 'upstream_error', message: error.message })
    };
  }
};

// Local test server: serves the built site (./dist) and routes the API to the same code Netlify runs.
//   npm run build && LOCAL_STORE=1 ADMIN_PASSWORD_SHA256=$(npm run -s hash -- test) SESSION_SECRET=... node scripts/dev-server.mjs
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleEvent, handleAdmin, handleAvailability, handleEnroll, handleVisitRequest } from '../lib/leads/handlers.mjs';
import { getDocStore } from '../lib/leads/docs.mjs';
import { getStore } from '../lib/leads/runtime.mjs';
import { handler as submitLead } from '../netlify/functions/submit-lead.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const port = Number(process.env.PORT || 8888);
const store = getStore();
const docs = await getDocStore();
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain' };

async function send(res, response) {
  const headers = {}; response.headers.forEach((v, k) => { headers[k] = v; });
  const cookies = response.headers.getSetCookie?.() || []; if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(response.status, headers); res.end(Buffer.from(await response.arrayBuffer()));
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    if (url.pathname === '/.netlify/functions/submit-lead') {
      const out = await submitLead({ httpMethod: req.method, headers: req.headers, body: raw.toString('utf8'), isBase64Encoded: false });
      res.writeHead(out.statusCode, out.headers); res.end(out.body || ''); return;
    }
    if (url.pathname.startsWith('/api/')) {
      const request = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : raw });
      const h = url.pathname.startsWith('/api/admin') ? handleAdmin : url.pathname === '/api/event' ? handleEvent : url.pathname === '/api/availability' ? handleAvailability : url.pathname === '/api/enroll' ? handleEnroll : url.pathname === '/api/visit-request' ? handleVisitRequest : null;
      return send(res, h ? await h(request, { store, docs }) : new Response('Not found', { status: 404 }));
    }
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    if ((await stat(file).catch(() => null))?.isDirectory()) file = path.join(file, 'index.html');
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); res.end(data);
  } catch { res.writeHead(404, { 'content-type': 'text/html' }); res.end(await readFile(path.join(root, '404.html')).catch(() => 'Not found')); }
}).listen(port, () => console.log(`http://localhost:${port}  (store: ${store?.kind || 'NOT CONFIGURED'})`));

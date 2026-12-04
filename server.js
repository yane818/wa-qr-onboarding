// WhatsApp QR onboarding for the n8n + WAHA AI agent.
// Zero dependencies (Node 18+). Serves ./public and a small /api that talks to WAHA.
// The WAHA API key stays on the server: the browser never sees it.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CFG = {
  port: Number(process.env.PORT || 3000),
  wahaUrl: (process.env.WAHA_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  wahaKey: process.env.WAHA_API_KEY || '',
  session: process.env.WAHA_SESSION || 'default',
  // WAHA Core = one session only ("default"). WAHA Plus = one session per account.
  multi: /^(1|true|yes)$/i.test(process.env.WAHA_MULTI || 'false'),
  n8nWebhook: process.env.N8N_WEBHOOK_URL || '', // the URL of the "WAHA Trigger" node in n8n
  dataDir: process.env.DATA_DIR || path.join(__dirname, 'data'),
  claimMinutes: Number(process.env.CLAIM_MINUTES || 3),
};

// ---------- tiny JSON store ----------
fs.mkdirSync(CFG.dataDir, { recursive: true });
const DB_FILE = path.join(CFG.dataDir, 'accounts.json');
let db = { accounts: {}, owners: {}, claims: {} };
try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; } catch (_) {}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  }, 100);
}

// ---------- WAHA client ----------
async function waha(method, url, body, extraHeaders = {}) {
  const res = await fetch(CFG.wahaUrl + url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(CFG.wahaKey ? { 'X-Api-Key': CFG.wahaKey } : {}),
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) { json = { raw: text }; }
  return { ok: res.ok, status: res.status, json };
}

function sessionConfig() {
  if (!CFG.n8nWebhook) return undefined;
  return { webhooks: [{ url: CFG.n8nWebhook, events: ['message', 'session.status'] }] };
}

async function getSession(name) {
  const r = await waha('GET', `/api/sessions/${encodeURIComponent(name)}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`WAHA ${r.status}: ${JSON.stringify(r.json)}`);
  return r.json;
}

async function ensureStarted(name) {
  const s = await getSession(name);
  const config = sessionConfig();
  if (!s) {
    const r = await waha('POST', '/api/sessions', { name, start: true, ...(config ? { config } : {}) });
    if (!r.ok) throw new Error(`WAHA create ${r.status}: ${JSON.stringify(r.json)}`);
    return;
  }
  if (s.status === 'STOPPED' || s.status === 'FAILED') {
    if (config) await waha('PUT', `/api/sessions/${encodeURIComponent(name)}`, { config });
    const action = s.status === 'FAILED' ? 'restart' : 'start';
    const r = await waha('POST', `/api/sessions/${encodeURIComponent(name)}/${action}`);
    if (!r.ok) throw new Error(`WAHA ${action} ${r.status}: ${JSON.stringify(r.json)}`);
  }
}

async function getQr(name) {
  const r = await waha('GET', `/api/${encodeURIComponent(name)}/auth/qr?format=image`);
  if (r.ok && r.json && r.json.data) return `data:${r.json.mimetype || 'image/png'};base64,${r.json.data}`;
  return null;
}

// ---------- helpers ----------
const now = () => Date.now();
const newToken = () => crypto.randomBytes(24).toString('hex');
const phoneFromMe = (me) => (me && me.id ? '+' + String(me.id).split('@')[0] : null);

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e4) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (_) { resolve({}); } });
  });
}
function auth(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  return token && db.accounts[token] ? { token, acc: db.accounts[token] } : null;
}
function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
}
const hits = new Map();
function rateLimited(req, limit = 10) {
  const ip = clientIp(req), t = now();
  const arr = (hits.get(ip) || []).filter((x) => t - x < 60000);
  arr.push(t); hits.set(ip, arr);
  return arr.length > limit;
}
// In single-session mode (WAHA Core) the session is either owned by an active account,
// or temporarily "claimed" by whoever is scanning right now.
function sessionHolder(session) {
  const owner = db.owners[session];
  if (owner && db.accounts[owner] && db.accounts[owner].status === 'active') return owner;
  const c = db.claims[session];
  if (c && db.accounts[c.token] && now() - c.at < CFG.claimMinutes * 60000) return c.token;
  return null;
}

// ---------- API ----------
async function api(req, res, url) {
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /api/config') {
    return send(res, 200, { multi: CFG.multi });
  }

  if (route === 'POST /api/connect') {
    if (rateLimited(req)) return send(res, 429, { error: 'rate_limited' });
    const body = await readBody(req);
    const name = String(body.name || '').trim().slice(0, 60);
    let a = auth(req);

    // WAHA Core: refuse early (without creating an account) if someone else holds the number
    if (!CFG.multi) {
      const holder = sessionHolder(CFG.session);
      if (holder && (!a || holder !== a.token)) return send(res, 409, { error: 'busy' });
    }

    if (!a) {
      const token = newToken();
      db.accounts[token] = {
        id: crypto.randomUUID(), name, session: null, phone: null,
        status: 'pending', createdAt: new Date().toISOString(),
      };
      a = { token, acc: db.accounts[token] };
    } else if (name) {
      a.acc.name = name;
    }

    let session;
    if (CFG.multi) {
      session = a.acc.session || ('u' + crypto.randomBytes(5).toString('hex'));
    } else {
      session = CFG.session;
      if (!sessionHolder(session)) {
        // the session may already be linked to a number this app doesn't know about
        const s = await getSession(session);
        if (s && s.status === 'WORKING') { save(); return send(res, 409, { error: 'busy', token: a.token }); }
      }
      db.claims[session] = { token: a.token, at: now() };
    }

    a.acc.session = session;
    save();
    await ensureStarted(session);
    return send(res, 200, { token: a.token, account: publicAcc(a.acc) });
  }

  if (route === 'GET /api/status') {
    const a = auth(req);
    if (!a) return send(res, 401, { error: 'unauthorized' });
    const session = a.acc.session;
    if (!session) return send(res, 200, { status: 'NEW', account: publicAcc(a.acc) });

    if (!CFG.multi) {
      const holder = sessionHolder(session);
      if (holder && holder !== a.token) return send(res, 409, { error: 'busy' });
    }

    const s = await getSession(session);
    const status = s ? s.status : 'STOPPED';
    let qr = null;

    if (status === 'SCAN_QR_CODE') {
      qr = await getQr(session);
      if (!CFG.multi) db.claims[session] = { token: a.token, at: now() };
    }
    if (status === 'WORKING' && a.acc.status !== 'active') {
      a.acc.status = 'active';
      a.acc.phone = phoneFromMe(s.me);
      a.acc.pushName = (s.me && s.me.pushName) || null;
      a.acc.activatedAt = new Date().toISOString();
      db.owners[session] = a.token;
      delete db.claims[session];
      save();
    }
    return send(res, 200, { status, qr, account: publicAcc(a.acc) });
  }

  if (route === 'POST /api/pair') {
    if (rateLimited(req, 5)) return send(res, 429, { error: 'rate_limited' });
    const a = auth(req);
    if (!a || !a.acc.session) return send(res, 401, { error: 'unauthorized' });
    const body = await readBody(req);
    const phone = String(body.phone || '').replace(/\D/g, '');
    if (phone.length < 8 || phone.length > 15) return send(res, 400, { error: 'bad_phone' });
    const r = await waha('POST', `/api/${encodeURIComponent(a.acc.session)}/auth/request-code`, { phoneNumber: phone });
    if (!r.ok || !r.json || !r.json.code) return send(res, 502, { error: 'pair_failed', detail: r.json });
    return send(res, 200, { code: r.json.code });
  }

  if (route === 'POST /api/logout') {
    const a = auth(req);
    if (!a) return send(res, 401, { error: 'unauthorized' });
    const session = a.acc.session;
    if (session && (CFG.multi || db.owners[session] === a.token || (db.claims[session] || {}).token === a.token)) {
      await waha('POST', `/api/sessions/${encodeURIComponent(session)}/logout`);
      if (db.owners[session] === a.token) delete db.owners[session];
      if ((db.claims[session] || {}).token === a.token) delete db.claims[session];
    }
    a.acc.status = 'disconnected';
    save();
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { error: 'not_found' });
}

function publicAcc(acc) {
  return { id: acc.id, name: acc.name, phone: acc.phone, status: acc.status, createdAt: acc.createdAt };
}

// ---------- static files ----------
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) {
      // single page app: unknown paths fall back to index.html
      return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, html) => {
        res.writeHead(e2 ? 404 : 200, { 'Content-Type': TYPES['.html'] });
        res.end(e2 ? 'Not found' : html);
      });
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
    res.end(buf);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') return send(res, 200, { ok: true });
  if (url.pathname.startsWith('/api/')) {
    try { return await api(req, res, url); }
    catch (e) { console.error(e); return send(res, 502, { error: 'waha_error', message: String(e.message || e) }); }
  }
  return serveStatic(req, res, url);
}).listen(CFG.port, () => {
  console.log(`QR onboarding on :${CFG.port} → WAHA ${CFG.wahaUrl} (${CFG.multi ? 'multi-session' : 'single session: ' + CFG.session})`);
});

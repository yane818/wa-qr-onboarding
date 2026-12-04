// WhatsApp QR onboarding for the n8n + WAHA AI agent — multi-user with a pool of WAHA Core containers.
//
// WAHA Core allows a single session ("default") per container, so every user gets their own
// container ("slot"). Each user also gets a unique *virtual* session name (e.g. "u3f9a1c2e").
//  - /api/*     : used by the web page (connect, status, pairing code, logout)
//  - /hook/:i   : WAHA container i posts its events here; we rename session "default" -> virtual name
//                 and forward to the n8n "WAHA Trigger" webhook
//  - /waha/*    : WAHA-compatible proxy for n8n. Calls for a virtual session are routed to the right
//                 container with session "default". Point the n8n WAHA credential to PUBLIC_URL/waha.
// Zero dependencies (Node 18+).

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---------- config ----------
function poolFromEnv() {
  if (process.env.WAHA_POOL) return process.env.WAHA_POOL.split(',').map((s) => s.trim()).filter(Boolean);
  const n = Number(process.env.WAHA_POOL_SIZE || 0);
  if (n > 0) {
    const tpl = process.env.WAHA_POOL_TEMPLATE || 'http://waha-{i}:3000';
    return Array.from({ length: n }, (_, k) => tpl.replace('{i}', String(k + 1)));
  }
  return [process.env.WAHA_URL || 'http://localhost:3000'];
}
const CFG = {
  port: Number(process.env.PORT || 3000),
  pool: poolFromEnv().map((u) => u.replace(/\/+$/, '')),
  wahaKey: process.env.WAHA_API_KEY || '',
  n8nWebhook: process.env.N8N_WEBHOOK_URL || '',
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/+$/, ''),
  internalUrl: (process.env.APP_INTERNAL_URL || 'http://app:3000').replace(/\/+$/, ''),
  dataDir: process.env.DATA_DIR || path.join(__dirname, 'data'),
  claimMinutes: Number(process.env.CLAIM_MINUTES || 3),
};
CFG.hookSecret = process.env.HOOK_SECRET ||
  crypto.createHash('sha256').update('hook:' + CFG.wahaKey).digest('hex').slice(0, 32);
const REAL_SESSION = 'default';

// ---------- tiny JSON store ----------
fs.mkdirSync(CFG.dataDir, { recursive: true });
const DB_FILE = path.join(CFG.dataDir, 'accounts.json');
let db = { accounts: {}, slots: {} };
try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; } catch (_) {}
db.slots = db.slots || {};
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  }, 100);
}
const now = () => Date.now();
function accountBySession(vs) {
  for (const [token, acc] of Object.entries(db.accounts)) if (acc.session === vs) return { token, acc };
  return null;
}
function slotOfSession(vs) {
  const a = accountBySession(vs);
  if (!a || a.acc.slot == null) return null;
  const s = db.slots[a.acc.slot];
  return s && s.token === a.token ? a.acc.slot : null;
}

// ---------- WAHA client ----------
async function waha(idx, method, url, body) {
  const res = await fetch(CFG.pool[idx] + url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(CFG.wahaKey ? { 'X-Api-Key': CFG.wahaKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) { json = { raw: text }; }
  return { ok: res.ok, status: res.status, json };
}
async function getSession(idx) {
  const r = await waha(idx, 'GET', `/api/sessions/${REAL_SESSION}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`WAHA#${idx + 1} ${r.status}: ${JSON.stringify(r.json)}`);
  return r.json;
}
function sessionConfig(idx) {
  return {
    webhooks: [{
      url: `${CFG.internalUrl}/hook/${idx}?k=${CFG.hookSecret}`,
      events: ['message', 'session.status'],
    }],
  };
}
async function ensureStarted(idx) {
  const s = await getSession(idx);
  const config = sessionConfig(idx);
  if (!s) {
    const r = await waha(idx, 'POST', '/api/sessions', { name: REAL_SESSION, start: true, config });
    if (!r.ok) throw new Error(`WAHA#${idx + 1} create ${r.status}: ${JSON.stringify(r.json)}`);
    return;
  }
  // keep the webhook pointing at us, then make sure it runs
  const hooks = ((s.config || {}).webhooks || []).map((w) => w.url);
  if (!hooks.includes(config.webhooks[0].url)) {
    await waha(idx, 'PUT', `/api/sessions/${REAL_SESSION}`, { config });
  }
  if (s.status === 'STOPPED' || s.status === 'FAILED') {
    const action = s.status === 'FAILED' ? 'restart' : 'start';
    const r = await waha(idx, 'POST', `/api/sessions/${REAL_SESSION}/${action}`);
    if (!r.ok) throw new Error(`WAHA#${idx + 1} ${action} ${r.status}: ${JSON.stringify(r.json)}`);
  }
}
async function getQr(idx) {
  const r = await waha(idx, 'GET', `/api/${REAL_SESSION}/auth/qr?format=image`);
  if (r.ok && r.json && r.json.data) return `data:${r.json.mimetype || 'image/png'};base64,${r.json.data}`;
  return null;
}

// ---------- slot allocation ----------
function slotIsFree(idx) {
  const s = db.slots[idx];
  if (!s) return true;
  const acc = db.accounts[s.token];
  if (!acc || acc.slot !== idx) return true;
  if (acc.status === 'active') return false;
  return now() - s.at > CFG.claimMinutes * 60000; // abandoned QR screen
}
function freeSlot(idx, newStatus) {
  const s = db.slots[idx];
  if (s && db.accounts[s.token]) {
    const acc = db.accounts[s.token];
    if (acc.slot === idx) { acc.slot = null; if (newStatus) acc.status = newStatus; }
  }
  delete db.slots[idx];
}
async function allocateSlot(token) {
  const tryFree = async () => {
    for (let i = 0; i < CFG.pool.length; i++) {
      if (!slotIsFree(i)) continue;
      let s = null;
      try { s = await getSession(i); } catch (e) { console.error(e.message); continue; } // container down
      if (s && s.status === 'WORKING' && !db.slots[i]) continue; // linked outside this app: leave it alone
      if (s && s.status === 'WORKING') { await waha(i, 'POST', `/api/sessions/${REAL_SESSION}/logout`); }
      return i;
    }
    return null;
  };
  let idx = await tryFree();
  if (idx == null) {
    // reclaim slots whose owner unlinked the device from the phone
    for (let i = 0; i < CFG.pool.length; i++) {
      const s = db.slots[i];
      if (!s || !db.accounts[s.token] || db.accounts[s.token].status !== 'active') continue;
      try {
        const st = await getSession(i);
        if (!st || st.status !== 'WORKING') freeSlot(i, 'disconnected');
      } catch (_) {}
    }
    idx = await tryFree();
  }
  if (idx == null) return null;
  freeSlot(idx, 'disconnected');
  db.slots[idx] = { token, at: now() };
  return idx;
}

// ---------- helpers ----------
const newToken = () => crypto.randomBytes(24).toString('hex');
const newSession = () => 'u' + crypto.randomBytes(4).toString('hex');
const phoneFromMe = (me) => (me && me.id ? '+' + String(me.id).split('@')[0] : null);
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readRaw(req, limit = 25e6) {
  return new Promise((resolve) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) req.destroy(); else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(Buffer.alloc(0)));
  });
}
async function readJson(req) {
  const b = await readRaw(req, 1e5);
  try { return b.length ? JSON.parse(b.toString('utf8')) : {}; } catch (_) { return {}; }
}
function auth(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  return token && db.accounts[token] ? { token, acc: db.accounts[token] } : null;
}
const hits = new Map();
function rateLimited(req, limit = 10) {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
  const t = now();
  const arr = (hits.get(ip) || []).filter((x) => t - x < 60000);
  arr.push(t); hits.set(ip, arr);
  return arr.length > limit;
}
function activate(token, me) {
  const acc = db.accounts[token];
  if (!acc) return;
  if (acc.status !== 'active') acc.activatedAt = new Date().toISOString();
  acc.status = 'active';
  if (me) { acc.phone = phoneFromMe(me) || acc.phone; acc.pushName = me.pushName || acc.pushName || null; }
  save();
}
function publicAcc(acc) {
  return { id: acc.id, name: acc.name, phone: acc.phone, status: acc.status, session: acc.session, createdAt: acc.createdAt };
}

// ---------- page API ----------
async function api(req, res, url) {
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /api/config') {
    const used = CFG.pool.filter((_, i) => !slotIsFree(i)).length;
    return send(res, 200, { slots: CFG.pool.length, free: CFG.pool.length - used });
  }

  if (route === 'POST /api/connect') {
    if (rateLimited(req)) return send(res, 429, { error: 'rate_limited' });
    const body = await readJson(req);
    const name = String(body.name || '').trim().slice(0, 60);
    let a = auth(req);
    if (!a) {
      const token = newToken();
      db.accounts[token] = {
        id: crypto.randomUUID(), name, session: newSession(), slot: null, phone: null,
        status: 'pending', createdAt: new Date().toISOString(),
      };
      a = { token, acc: db.accounts[token] };
    } else if (name) {
      a.acc.name = name;
    }
    if (!a.acc.session) a.acc.session = newSession();

    let idx = a.acc.slot;
    if (idx == null || !db.slots[idx] || db.slots[idx].token !== a.token) {
      idx = await allocateSlot(a.token);
      if (idx == null) { save(); return send(res, 409, { error: 'full', token: a.token }); }
      a.acc.slot = idx;
      if (a.acc.status !== 'pending') a.acc.status = 'pending';
    } else {
      db.slots[idx].at = now();
    }
    save();
    await ensureStarted(idx);
    return send(res, 200, { token: a.token, account: publicAcc(a.acc) });
  }

  if (route === 'GET /api/status') {
    const a = auth(req);
    if (!a) return send(res, 401, { error: 'unauthorized' });
    const idx = a.acc.slot;
    if (idx == null || !db.slots[idx] || db.slots[idx].token !== a.token) {
      return send(res, 200, { status: 'NEW', account: publicAcc(a.acc) });
    }
    const s = await getSession(idx);
    const status = s ? s.status : 'STOPPED';
    let qr = null;
    if (status === 'SCAN_QR_CODE') { qr = await getQr(idx); db.slots[idx].at = now(); }
    if (status === 'WORKING') activate(a.token, s.me);
    return send(res, 200, { status, qr, account: publicAcc(a.acc) });
  }

  if (route === 'POST /api/pair') {
    if (rateLimited(req, 5)) return send(res, 429, { error: 'rate_limited' });
    const a = auth(req);
    if (!a || a.acc.slot == null) return send(res, 401, { error: 'unauthorized' });
    const body = await readJson(req);
    const phone = String(body.phone || '').replace(/\D/g, '');
    if (phone.length < 8 || phone.length > 15) return send(res, 400, { error: 'bad_phone' });
    const r = await waha(a.acc.slot, 'POST', `/api/${REAL_SESSION}/auth/request-code`, { phoneNumber: phone });
    if (!r.ok || !r.json || !r.json.code) return send(res, 502, { error: 'pair_failed', detail: r.json });
    return send(res, 200, { code: r.json.code });
  }

  if (route === 'POST /api/logout') {
    const a = auth(req);
    if (!a) return send(res, 401, { error: 'unauthorized' });
    const idx = a.acc.slot;
    if (idx != null && db.slots[idx] && db.slots[idx].token === a.token) {
      await waha(idx, 'POST', `/api/sessions/${REAL_SESSION}/logout`).catch(() => {});
      freeSlot(idx);
    }
    a.acc.status = 'disconnected';
    a.acc.slot = null;
    save();
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { error: 'not_found' });
}

// ---------- events from WAHA containers -> n8n ----------
function rewriteMediaUrls(obj, idx) {
  if (!CFG.publicUrl || !obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'url' && typeof v === 'string' && v.includes('/api/files/')) {
      try {
        const u = new URL(v);
        obj[k] = `${CFG.publicUrl}/waha/files/${idx}${u.pathname}${u.search}`;
      } catch (_) {}
    } else if (v && typeof v === 'object') rewriteMediaUrls(v, idx);
  }
}
async function hook(req, res, url) {
  const idx = Number(url.pathname.split('/')[2]);
  if (url.searchParams.get('k') !== CFG.hookSecret || !CFG.pool[idx]) return send(res, 403, { error: 'forbidden' });
  const evt = await readJson(req);
  send(res, 200, { ok: true });

  const slot = db.slots[idx];
  const acc = slot && db.accounts[slot.token];
  if (!acc || acc.slot !== idx) return; // nobody owns this container: drop

  if (evt.event === 'session.status' && evt.payload && evt.payload.status === 'WORKING') {
    activate(slot.token, evt.me || evt.payload.me);
  }
  evt.session = acc.session;
  evt.metadata = { ...(evt.metadata || {}), accountId: acc.id, accountName: acc.name || '' };
  rewriteMediaUrls(evt.payload, idx);

  if (!CFG.n8nWebhook) return;
  try {
    const r = await fetch(CFG.n8nWebhook, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(evt),
    });
    if (!r.ok) console.error(`n8n webhook ${r.status} for ${acc.session}`);
  } catch (e) {
    console.error('n8n webhook error', e.message);
  }
}

// ---------- WAHA-compatible proxy for n8n ----------
async function proxy(req, res, url) {
  if (CFG.wahaKey && req.headers['x-api-key'] !== CFG.wahaKey) return send(res, 401, { error: 'unauthorized' });
  let p = url.pathname.slice('/waha'.length) || '/';
  let idx = null;

  // media files: /waha/files/<idx>/api/files/...
  const fm = p.match(/^\/files\/(\d+)(\/.*)$/);
  if (fm) { idx = Number(fm[1]); p = fm[2]; }

  const raw = ['GET', 'HEAD'].includes(req.method) ? Buffer.alloc(0) : await readRaw(req);
  let bodyOut = raw;

  if (idx == null) {
    const segs = p.split('/'); // ['', 'api', X, Y...]
    // /api/sessions/<s>/...   or   /api/<s>/...
    let pos = segs[2] === 'sessions' ? 3 : 2;
    if (segs[pos] && slotOfSession(segs[pos]) != null) {
      idx = slotOfSession(segs[pos]);
      segs[pos] = REAL_SESSION;
      p = segs.join('/');
    }
    // session in the query string
    const qs = url.searchParams.get('session');
    if (idx == null && qs && slotOfSession(qs) != null) idx = slotOfSession(qs);
    if (qs && idx != null) url.searchParams.set('session', REAL_SESSION);
    // session in the JSON body
    if (raw.length && /json/.test(req.headers['content-type'] || '')) {
      try {
        const j = JSON.parse(raw.toString('utf8'));
        if (j && typeof j.session === 'string') {
          if (idx == null) idx = slotOfSession(j.session);
          if (idx != null) { j.session = REAL_SESSION; bodyOut = Buffer.from(JSON.stringify(j)); }
        }
      } catch (_) {}
    }
    if (idx == null && CFG.pool.length === 1) idx = 0;
  }
  if (idx == null || !CFG.pool[idx]) return send(res, 404, { error: 'unknown_session' });

  const search = url.searchParams.toString();
  const headers = { 'X-Api-Key': CFG.wahaKey };
  for (const h of ['content-type', 'accept']) if (req.headers[h]) headers[h] = req.headers[h];
  try {
    const r = await fetch(CFG.pool[idx] + p + (search ? '?' + search : ''), {
      method: req.method, headers, body: bodyOut.length ? bodyOut : undefined,
    });
    const buf = Buffer.from(await r.arrayBuffer());
    const out = { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream' };
    const cd = r.headers.get('content-disposition'); if (cd) out['Content-Disposition'] = cd;
    res.writeHead(r.status, out);
    res.end(buf);
  } catch (e) {
    send(res, 502, { error: 'waha_unreachable', message: e.message });
  }
}

// ---------- static files ----------
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) {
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
  try {
    if (url.pathname === '/health') return send(res, 200, { ok: true });
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname.startsWith('/hook/') && req.method === 'POST') return await hook(req, res, url);
    if (url.pathname === '/waha' || url.pathname.startsWith('/waha/')) return await proxy(req, res, url);
    return serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 502, { error: 'waha_error', message: String(e.message || e) });
  }
}).listen(CFG.port, () => {
  console.log(`QR onboarding on :${CFG.port} — ${CFG.pool.length} WAHA slot(s): ${CFG.pool.join(', ')}`);
  if (!CFG.publicUrl) console.warn('PUBLIC_URL is not set: voice-note URLs sent to n8n will not be rewritten');
});

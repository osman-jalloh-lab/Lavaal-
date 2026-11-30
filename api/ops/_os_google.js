// api/ops/_os_google.js — "Connect Google" for /os: one Google account (meant to be support@lavaall.com)
// with Gmail read + drafts and Calendar read/write. Founder-only. Underscore-prefixed: not a Vercel function.
//
//   GET  /ops/os/google/connect    -> redirect to Google consent (PKCE + signed state cookie)
//   GET  /ops/os/gmail/callback    -> exchange the code, store the refresh token ENCRYPTED in KV, back to /os#inbox
//   GET  /ops/os/google/status     -> { connected, email, scopes }
//   POST /ops/os/google/disconnect -> revoke at Google and forget the token
//   GET  /ops/os/calendar          -> upcoming events (next 14 days, primary calendar); ?from=<ms>&days=<1..31> for a range
//   POST /ops/os/calendar/event    -> create one event (only from Osman's click in /os)
//   POST /ops/os/gmail/draft       -> create a Gmail DRAFT. Nothing is ever sent from here: Osman sends it in Gmail.
//
// The refresh token is AES-256-GCM encrypted with a key derived from OPS_AUTH_SECRET before it touches KV.
// Uses the existing OAuth client (OPS_GMAIL_CLIENT_ID / OPS_GMAIL_CLIENT_SECRET). Never logs tokens or mail.

const crypto = require('crypto');
const { buildCookie, getSecret, json, looksLikeAgentRequest, parseCookies, publicOrigin, queryOf, readBody, readSignedToken, signToken } = require('./_lib');
const { readLiveSession } = require('./_signin_hardening');

const KEY = 'lavaall-os-google-v1';
const COOKIE = 'lavaall_os_google';
const CALLBACK_PATH = '/ops/os/gmail/callback';
const SCOPES = Object.freeze([
  'openid', 'email',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/calendar.events',
]);
const STATE_TTL_SEC = 600;

let memoryRecord = null;

const dns = require('dns').promises;
const net = require('net');
const STATUS_KEY = 'lavaall-os-google-status-v1';
const SOURCES_KEY = 'lavaall-os-calendars-v1';
let memoryStatus = { lastError: null, lastOkAt: null };
let tokenCache = null;
const icsCache = new Map();
function extraKey(env, key) { return kvKey(env).replace(KEY, key); }
function stamp(opts) { return opts && opts.now !== undefined ? (typeof opts.now === 'function' ? opts.now() : opts.now) : Date.now(); }
function fault(code, status) { const e = new Error(code); e.code = code; e.status = status; return e; }
function errorInfo(err, route) {
  const status = Number(err && err.status) || null;
  let code = err && err.code;
  if (!code) code = status === 401 ? 'token_rejected' : status === 403 ? (route.startsWith('os/calendar') ? 'calendar_forbidden' : 'gmail_forbidden') : status === 404 ? 'not_found' : status === 429 ? 'rate_limited' : 'unavailable';
  const messages = {
    calendar_forbidden: 'Calendar API off or permission not granted. Your Google connection is kept. Check that the Google Calendar API is enabled for the project and that Calendar permission was granted.',
    gmail_forbidden: 'Gmail API off or permission not granted. Your Google connection is kept. Check that the Gmail API is enabled for the project and that Gmail permission was granted.',
    token_rejected: 'Google sign-in for the OS has expired or was removed. Use Reconnect Google.',
    oauth_client_error: "Google rejected the app's sign-in credentials. Ask the site owner to check the OAuth client.",
    not_found: 'Calendar not found or not shared with this account.',
    rate_limited: 'Google is rate-limiting requests. Wait a minute and try again.',
    unavailable: 'Google did not answer. Try again in a minute.',
    ics_unavailable: 'Calendar feed did not load.',
  };
  return { code, status, message: messages[code] || messages.unavailable };
}
async function readStatus(env, fetchImpl) {
  if (!kvOn(env)) return memoryStatus;
  try { const x = await kv(['GET', extraKey(env, STATUS_KEY)], env, fetchImpl); return x.result ? JSON.parse(x.result) : { lastError: null, lastOkAt: null }; } catch { return { lastError: null, lastOkAt: null }; }
}
async function writeStatus(value, env, fetchImpl) {
  try { if (!kvOn(env)) memoryStatus = value; else await kv(['SET', extraKey(env, STATUS_KEY), JSON.stringify(value)], env, fetchImpl); } catch { /* best effort */ }
}
async function clearStatus(env, fetchImpl) {
  try { if (kvOn(env)) await kv(['DEL', extraKey(env, STATUS_KEY)], env, fetchImpl); else memoryStatus = { lastError: null, lastOkAt: null }; } catch { /* best effort */ }
}
async function recordError(err, route, env, fetchImpl, now) {
  const info = errorInfo(err, route); const old = await readStatus(env, fetchImpl);
  await writeStatus({ lastError: { ...info, at: now }, lastOkAt: old.lastOkAt || null }, env, fetchImpl);
  return info;
}
async function recordOk(env, fetchImpl, now) {
  const old = await readStatus(env, fetchImpl);
  if (old.lastError || !old.lastOkAt) await writeStatus({ lastError: null, lastOkAt: now }, env, fetchImpl);
}
function validUrl(value) {
  try { if (typeof value !== 'string' || value.length > 2000) return null; const u = new URL(value); const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, ''); if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || net.isIP(h) || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return null; return u; } catch { return null; }
}
async function sources(env, fetchImpl) {
  let entries; try { if (kvOn(env)) { const v = await kv(['GET', extraKey(env, SOURCES_KEY)], env, fetchImpl); entries = JSON.parse(v.result || 'null'); } } catch { /* default */ }
  const list = Array.isArray(entries) ? entries.slice(0, 8).map((v) => { if (!v || typeof v !== 'object') return null; const label = clip(v.label, 24); if (!label) return null; if (typeof v.id === 'string' && /^[A-Za-z0-9._%@#+-]{1,200}$/.test(v.id)) return { id: v.id, label }; if (validUrl(v.ics)) return { ics: v.ics, label }; return null; }).filter(Boolean) : [];
  return list.length ? list : [{ id: 'primary', label: 'LAVAALL' }];
}
function publicAddress(address) {
  let ip = String(address).toLowerCase();
  if (net.isIP(ip) === 6) { try { ip = new URL(`http://[${ip}]/`).hostname.slice(1, -1); } catch { return false; } }
  if (ip.startsWith('::ffff:')) { const tail = ip.slice(7); if (net.isIP(tail) === 4) return publicAddress(tail); const parts = tail.split(':'); if (parts.length === 2 && parts.every(x => /^[0-9a-f]{1,4}$/.test(x))) { const n = (parseInt(parts[0], 16) * 65536 + parseInt(parts[1], 16)) >>> 0; return publicAddress([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')); } return false; }
  if (net.isIP(ip) === 4) { const a = ip.split('.').map(Number); return !(a[0] === 0 || a[0] === 10 || a[0] === 127 || a[0] >= 224 || (a[0] === 169 && a[1] === 254) || (a[0] === 172 && a[1] >= 16 && a[1] <= 31) || (a[0] === 192 && (a[1] === 168 || (a[1] === 0 && (a[2] === 0 || a[2] === 2)))) || (a[0] === 198 && (a[1] === 18 || a[1] === 19 || (a[1] === 51 && a[2] === 100))) || (a[0] === 203 && a[1] === 0 && a[2] === 113) || (a[0] === 100 && a[1] >= 64 && a[1] <= 127)); }
  if (net.isIP(ip) !== 6) return false;
  return !(ip === '::' || ip === '::1' || /^(fc|fd)/.test(ip) || /^fe[89ab]/.test(ip) || /^ff/.test(ip) || /^2001:db8(?::|$)/.test(ip) || /^64:ff9b::/.test(ip) || /^2002:/.test(ip));
}
function icsDate(value, zone) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?Z?)?$/.exec(value || ''); if (!m) return null;
  if (!m[4]) return `${m[1]}-${m[2]}-${m[3]}`;
  const target = Date.UTC(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +(m[6] || 0)); let t = target;
  if (zone && !value.endsWith('Z')) try { const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' }); for (let i=0;i<2;i++) { const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map(x => [x.type,x.value])); t += target - Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second); } } catch { t = target; }
  try { return new Date(t).toISOString(); } catch { return null; }
}
function parseIcs(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/); const events = []; let item = null;
  for (const line of lines) { if (line === 'BEGIN:VEVENT') { item = {}; continue; } if (line === 'END:VEVENT') { if (item && item.start) { const id = crypto.createHash('sha256').update(item.uid || JSON.stringify(item)).digest('hex').slice(0, 24); events.push({ id: `ics:${id}`, title: clip(item.title, 200) || '(no title)', where: clip(item.where, 200), start: item.start, end: item.end || item.start, allDay: item.start.length === 10, link: '' }); } item = null; if (events.length >= 400) break; continue; } if (!item) continue; const colon = line.indexOf(':'); if (colon < 0) continue; const head = line.slice(0, colon); const name = head.split(';')[0].toUpperCase(); if (!['SUMMARY','LOCATION','UID','DTSTART','DTEND'].includes(name)) continue; const val = line.slice(colon + 1).replace(/\\([nN,;\\])/g, (_, c) => /[nN]/.test(c) ? '\n' : c); if (name === 'SUMMARY') item.title = val; if (name === 'LOCATION') item.where = val; if (name === 'UID') item.uid = val; if (name === 'DTSTART' || name === 'DTEND') { const zone = /(?:^|;)TZID=([^;:]+)/i.exec(head); item[name === 'DTSTART' ? 'start' : 'end'] = icsDate(val, zone && zone[1]); } }
  return events;
}
async function feed(source, env, fetchImpl, opts, now) {
  const hash = crypto.createHash('sha256').update(source.ics).digest('hex').slice(0,16); const key = extraKey(env, `lavaall-os-ics-${hash}-v1`); let cached;
  try { cached = kvOn(env) ? JSON.parse((await kv(['GET', key], env, fetchImpl)).result || 'null') : icsCache.get(key); } catch { /* fetch */ }
  if (cached && Array.isArray(cached.events) && now - cached.at < 720000) return cached.events;
  try {
    let u = validUrl(source.ics); let res;
    for (let hop = 0; hop <= 3; hop++) { if (!u) throw new Error('feed'); const addresses = await ((opts && opts.lookup) || dns.lookup)(u.hostname, { all: true }); if (!addresses.length || addresses.some(a => !publicAddress(a.address))) throw new Error('feed'); res = await fetchImpl(u.toString(), { redirect: 'manual', signal: AbortSignal.timeout(8000) }); if (res.status >= 300 && res.status < 400) { if (hop === 3) throw new Error('feed'); const location = res.headers.get('location'); u = location ? validUrl(new URL(location, u).toString()) : null; continue; } break; }
    if (!res || !res.ok || Number(res.headers && res.headers.get('content-length')) > 1048576) throw new Error('feed');
    let content; if (res.body && res.body.getReader) { const reader = res.body.getReader(); const chunks = []; let size = 0; while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > 1048576) { await reader.cancel(); throw new Error('feed'); } chunks.push(Buffer.from(part.value)); } content = Buffer.concat(chunks).toString('utf8'); } else { content = await res.text(); if (Buffer.byteLength(content) > 1048576) throw new Error('feed'); }
    const value = { at: now, events: parseIcs(content) }; try { if (kvOn(env)) await kv(['SET', key, JSON.stringify(value), 'EX', 900], env, fetchImpl); else icsCache.set(key, value); } catch { /* best effort */ } return value.events;
  } catch { if (cached && Array.isArray(cached.events)) return cached.events; throw fault('ics_unavailable', null); }
}

function routeOf(req) {
  const q = queryOf(req);
  const area = String((Array.isArray(q.area) ? q.area[0] : q.area) || '').replace(/^\/+|\/+$/g, '');
  const pathOnly = String(req.url || '').split('?')[0].replace(/^\/+|\/+$/g, '').replace(/^api\/ops\/?/, '').replace(/^ops\//, '');
  const r = area || pathOnly;
  return ['os/google/connect', 'os/gmail/callback', 'os/google/status', 'os/google/disconnect', 'os/calendar', 'os/calendar/event', 'os/calendar/sources', 'os/gmail/draft'].includes(r) ? r : '';
}

function client(env) {
  return { id: String(env.OPS_GMAIL_CLIENT_ID || '').trim(), secret: String(env.OPS_GMAIL_CLIENT_SECRET || '').trim() };
}

function kvOn(env) { return Boolean(env.KV_REST_API_URL && env.KV_REST_API_TOKEN); }
function kvKey(env) {
  const e = String(env.VERCEL_ENV || '').trim().toLowerCase();
  const prefix = !e || e === 'production' ? '' : e.replace(/[^a-z0-9_-]/g, '').slice(0, 32);
  return prefix ? `${prefix}:${KEY}` : KEY;
}
async function kv(args, env, fetchImpl) {
  const res = await fetchImpl(String(env.KV_REST_API_URL).replace(/\/$/, ''), {
    method: 'POST', headers: { Authorization: `Bearer ${env.KV_REST_API_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error('kv');
  return res.json();
}

function encKey() {
  const secret = getSecret();
  if (!secret) throw new Error('no_secret');
  return crypto.createHash('sha256').update(`${secret}:os-google-token-v1`).digest();
}
function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const body = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}
function decrypt(blob) {
  const [iv, tag, body] = String(blob || '').split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', encKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString('utf8');
}

async function readRecord(env, fetchImpl) {
  if (!kvOn(env)) return memoryRecord;
  const out = await kv(['GET', kvKey(env)], env, fetchImpl);
  try { return out && out.result ? JSON.parse(out.result) : null; } catch { return null; }
}
async function writeRecord(rec, env, fetchImpl) {
  if (!kvOn(env)) { memoryRecord = rec; return; }
  if (rec) await kv(['SET', kvKey(env), JSON.stringify(rec)], env, fetchImpl);
  else await kv(['DEL', kvKey(env)], env, fetchImpl);
}

async function accessToken(env, fetchImpl, opts) {
  const rec = await readRecord(env, fetchImpl);
  if (!rec || !rec.enc) return null;
  const key = crypto.createHash('sha256').update(String(rec.at) + rec.enc).digest('hex');
  const now = stamp(opts);
  if (tokenCache && tokenCache.key === key && tokenCache.exp > now) return { token: tokenCache.token, record: rec, scope: tokenCache.scope, cached: true };
  tokenCache = null;
  const c = client(env); let res;
  try { res = await fetchImpl('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, refresh_token: decrypt(rec.enc), grant_type: 'refresh_token' }).toString() }); } catch { throw fault('unavailable', 502); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    if ((res.status === 400 || res.status === 401) && data.error === 'invalid_grant') throw fault('token_rejected', 401);
    if (res.status >= 400 && res.status < 500) throw fault('oauth_client_error', 502);
    throw fault('unavailable', 502);
  }
  const scope = typeof data.scope === 'string' ? data.scope : (rec.scopes || []).join(' ');
  const ttl = Math.min(3000000, (Number(data.expires_in === undefined ? 3300 : data.expires_in) * 1000) - 60000);
  if (ttl > 0) tokenCache = { key, token: data.access_token, scope, exp: now + ttl };
  return { token: data.access_token, record: rec, scope, cached: false };
}

async function google(fetchImpl, token, url, init) {
  const res = await fetchImpl(url, Object.assign({}, init || {}, { headers: Object.assign({ Authorization: `Bearer ${token}` }, (init && init.headers) || {}) }));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error('google_api'); e.status = res.status; throw e; }
  return data;
}

// One JSON line per failure: the event, the route and Google's status code. Never a token, body or address.
function logEvent(event, route, status, code) {
  try { console.warn(JSON.stringify({ type: 'OsGoogle', event, route, status, code })); } catch { /* logging never breaks a request */ }
}

function clip(v, n) { return String(v || '').replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, n); }
const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

function redirect(res, location, cookie) {
  if (cookie) res.setHeader('Set-Cookie', cookie);
  res.setHeader('Cache-Control', 'no-store');
  res.status(302).setHeader('Location', location);
  res.send('');
}

async function handleOsGoogle(req, res, opts) {
  const route = routeOf(req);
  if (!route) return false;
  const env = (opts && opts.env) || process.env;
  const fetchImpl = (opts && opts.fetchImpl) || globalThis.fetch;
  if (looksLikeAgentRequest(req)) { json(res, 403, { error: 'agent_denied' }); return true; }
  const session = opts && opts.session !== undefined ? opts.session : await readLiveSession(req);
  if (!session || !session.email) { json(res, 401, { error: 'sign_in_required' }); return true; }
  const method = String(req.method || 'GET').toUpperCase();
  const c = client(env);
  const origin = (opts && opts.origin) || publicOrigin(req);
  const redirectUri = `${origin}${CALLBACK_PATH}`;

  try {
    if (route === 'os/google/connect') {
      if (!c.id || !c.secret || !getSecret()) { json(res, 409, { error: 'not_configured', message: 'OPS_GMAIL_CLIENT_ID, OPS_GMAIL_CLIENT_SECRET and OPS_AUTH_SECRET must be set.' }); return true; }
      const state = crypto.randomBytes(24).toString('base64url');
      const verifier = crypto.randomBytes(32).toString('base64url');
      const cookie = buildCookie(COOKIE, encodeURIComponent(signToken('os-google', { state, cv: verifier, exp: Date.now() + STATE_TTL_SEC * 1000, who: session.email })), req, STATE_TTL_SEC);
      const params = new URLSearchParams({
        client_id: c.id, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES.join(' '),
        access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
        login_hint: 'support@lavaall.com',
      });
      redirect(res, `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, cookie);
      return true;
    }

    if (route === 'os/gmail/callback') {
      const q = queryOf(req);
      const clear = buildCookie(COOKIE, '', req, 0);
      const raw = parseCookies(req)[COOKIE];
      const read = raw ? readSignedToken('os-google', decodeURIComponent(raw)) : { error: 'missing' };
      const p = read.payload;
      if (!p || !p.state || p.state !== q.state || !(p.exp > Date.now()) || p.who !== session.email) { redirect(res, '/os#inbox', clear); return true; }
      if (q.error || !q.code) { redirect(res, '/os#inbox', clear); return true; }
      const tokRes = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, code: String(q.code), code_verifier: p.cv, redirect_uri: redirectUri, grant_type: 'authorization_code' }).toString(),
      });
      const tok = await tokRes.json().catch(() => ({}));
      if (!tokRes.ok || !tok.refresh_token || !tok.access_token) { redirect(res, '/os#inbox', clear); return true; }
      const prof = await google(fetchImpl, tok.access_token, 'https://gmail.googleapis.com/gmail/v1/users/me/profile');
      tokenCache = null;
      await writeRecord({ email: clip(prof.emailAddress, 160).toLowerCase(), scopes: String(tok.scope || '').split(' ').filter(Boolean), enc: encrypt(tok.refresh_token), at: Date.now() }, env, fetchImpl);
      await clearStatus(env, fetchImpl);
      redirect(res, '/os#inbox', clear);
      return true;
    }

    if (route === 'os/google/status') {
      let rec;
      try { rec = await readRecord(env, fetchImpl); } catch {
        // The store did not answer: say so, never "not connected" (that made the OS look disconnected on a refresh).
        logEvent('status_store_unavailable', route, null);
        json(res, 503, { error: 'store_unavailable', message: 'Could not check the Google connection. Retrying.' });
        return true;
      }
      let scopes = rec && Array.isArray(rec.scopes) ? rec.scopes : [];
      let needsReconnect = false;
      let tokenSucceeded = false;
      if (rec && rec.enc) try { const auth = await accessToken(env, fetchImpl, opts); tokenSucceeded = true; scopes = String(auth.scope || '').split(/\s+/).filter(Boolean); } catch (err) { const info = await recordError(err, route, env, fetchImpl, stamp(opts)); needsReconnect = info.code === 'token_rejected'; }
      const state = await readStatus(env, fetchImpl);
      if (tokenSucceeded && state.lastError && state.lastError.code === 'token_rejected') { state.lastError = null; await writeStatus(state, env, fetchImpl); }
      needsReconnect = needsReconnect || Boolean(state.lastError && state.lastError.code === 'token_rejected');
      const calendar = 'https://www.googleapis.com/auth/calendar';
      const list = await sources(env, fetchImpl);
      json(res, 200, { connected: Boolean(rec && rec.enc), email: rec ? rec.email : '', scopes, configured: Boolean(c.id && c.secret), calendar: { granted: [calendar, calendar + '.events', calendar + '.readonly'].some(x => scopes.includes(x)), canAddEvents: [calendar, calendar + '.events'].some(x => scopes.includes(x)) }, needsReconnect, lastError: state.lastError || null, lastOkAt: state.lastOkAt || null, sources: list.map(x => ({ label: x.label, type: x.id ? 'google' : 'ics' })) });
      return true;
    }

    if (route === 'os/google/disconnect') {
      if (method !== 'POST') { json(res, 405, { error: 'method_not_allowed' }); return true; }
      const rec = await readRecord(env, fetchImpl);
      if (rec && rec.enc) {
        try { await fetchImpl(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decrypt(rec.enc))}`, { method: 'POST' }); } catch { /* forget it anyway */ }
      }
      await writeRecord(null, env, fetchImpl);
      tokenCache = null;
      await clearStatus(env, fetchImpl);
      json(res, 200, { ok: true, connected: false });
      return true;
    }

    // Which calendars the OS reads (Osman only). GET lists them; POST { op: 'add', id, label } adds a Google calendar
    // shared with the connected account (its ID is usually the mailbox address); POST { op: 'remove', index } drops one.
    // The connected account's own calendar is always kept. Nothing is read from Google here.
    if (route === 'os/calendar/sources') {
      if (!require('./_approvals').isApprover(session.email)) { json(res, 403, { error: 'approver_not_allowed' }); return true; }
      const current = await sources(env, fetchImpl);
      const view = (list) => list.map((x) => (x.id ? { id: x.id, label: x.label, type: 'google' } : { ics: x.ics, label: x.label, type: 'ics' }));
      if (method === 'GET') { json(res, 200, { sources: view(current) }); return true; }
      if (method !== 'POST') { json(res, 405, { error: 'method_not_allowed' }); return true; }
      if (!kvOn(env)) { json(res, 503, { error: 'store_unavailable', message: 'The store is not set up, so the calendar list cannot be saved.' }); return true; }
      const b = readBody(req) || {};
      let next = current.slice();
      if (b.op === 'add') {
        const id = String(b.id || '').trim().toLowerCase();
        const label = clip(String(b.label || '').trim(), 24);
        if (!/^[a-z0-9._%+-]{1,100}@[a-z0-9.-]{1,100}\.[a-z]{2,24}$|^[a-z0-9._%@#+-]{1,200}$/.test(id) || id === 'primary') { json(res, 400, { error: 'calendar_id_invalid', message: 'Use the calendar\'s ID: for a mailbox, its email address.' }); return true; }
        if (!label) { json(res, 400, { error: 'label_missing', message: 'Give the calendar a short name, like SaloneHire.' }); return true; }
        if (next.some((x) => x.id === id)) { json(res, 409, { error: 'already_added', message: 'That calendar is already in the list.' }); return true; }
        if (next.length >= 8) { json(res, 409, { error: 'too_many', message: 'Up to 8 calendars.' }); return true; }
        next.push({ id, label });
      } else if (b.op === 'remove') {
        const i = Number(b.index);
        if (!Number.isInteger(i) || i < 0 || i >= next.length || next[i].id === 'primary') { json(res, 400, { error: 'cannot_remove', message: 'The connected account\'s own calendar always stays.' }); return true; }
        next.splice(i, 1);
      } else { json(res, 400, { error: 'op_invalid' }); return true; }
      if (!next.some((x) => x.id === 'primary')) next.unshift({ id: 'primary', label: 'LAVAALL' });
      await kv(['SET', extraKey(env, SOURCES_KEY), JSON.stringify(next)], env, fetchImpl);
      json(res, 200, { ok: true, sources: view(await sources(env, fetchImpl)) });
      return true;
    }

    const auth = await accessToken(env, fetchImpl, opts);
    if (!auth) { json(res, 409, { error: 'google_not_connected', message: 'Connect Google first.' }); return true; }

    if (route === 'os/calendar') {
      const now = stamp(opts);
      // ?from=<ms>&days=<1..31> for the Day and Week grids; the default is the next 14 days from now.
      const cq = queryOf(req);
      const one = (v) => (Array.isArray(v) ? v[0] : v);
      const fromMs = Number(one(cq.from));
      const days = Math.round(Number(one(cq.days)));
      const ranged = Number.isFinite(fromMs) && Math.abs(fromMs - now) < 400 * 86400000 && days >= 1 && days <= 31;
      const timeMin = ranged ? fromMs : now;
      const timeMax = ranged ? fromMs + days * 86400000 : now + 14 * 86400000;
      const params = new URLSearchParams({ timeMin: new Date(timeMin).toISOString(), timeMax: new Date(timeMax).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: ranged ? '250' : '25' });
      const list = await sources(env, fetchImpl);
      let retry;
      async function refreshed() { if (!retry) { tokenCache = null; retry = accessToken(env, fetchImpl, opts); } return retry; }
      const results = await Promise.allSettled(list.map(async (source) => {
        if (source.ics) return (await feed(source, env, fetchImpl, opts, now)).filter(e => Date.parse(e.start) < timeMax && Date.parse(e.end || e.start) >= timeMin).map(e => ({ ...e, calendar: source.label }));
        const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(source.id)}/events?${params.toString()}`;
        let data;
        try { data = await google(fetchImpl, auth.token, url); } catch (err) { if (err.status !== 401 || !auth.cached) throw err; const next = await refreshed(); data = await google(fetchImpl, next.token, url); }
        return (Array.isArray(data.items) ? data.items : []).map((e) => ({ id: clip(e.id, 120), title: clip(e.summary, 200) || '(no title)', where: clip(e.location, 200), start: (e.start && (e.start.dateTime || e.start.date)) || '', end: (e.end && (e.end.dateTime || e.end.date)) || '', allDay: Boolean(e.start && e.start.date && !e.start.dateTime), link: /^https:\/\/www\.google\.com\/calendar\//.test(e.htmlLink || '') ? e.htmlLink : '', calendar: source.label }));
      }));
      const failures = results.map((r, i) => r.status === 'rejected' ? { label: list[i].label, err: r.reason, info: errorInfo(r.reason, route) } : null).filter(Boolean);
      if (failures.length === list.length) { const chosen = failures.find(x => x.info.code === 'token_rejected') || failures[0]; throw chosen.err; }
      if (failures.length) { const chosen = failures.find(x => x.info.code === 'token_rejected') || failures[0]; await recordError(chosen.err, route, env, fetchImpl, now); } else await recordOk(env, fetchImpl, now);
      let events = results.flatMap(r => r.status === 'fulfilled' ? r.value : []).sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.calendar.localeCompare(b.calendar));
      if (!ranged) events = events.slice(0, 25);
      json(res, 200, { connected: true, email: auth.record.email, events, errors: failures.map(x => ({ label: x.label, code: x.info.code, message: x.info.message })) });
      return true;
    }

    async function googleWithRetry(url, init) {
      try { return await google(fetchImpl, auth.token, url, init); } catch (err) {
        if (err.status !== 401 || !auth.cached) throw err;
        tokenCache = null;
        const next = await accessToken(env, fetchImpl, opts);
        return google(fetchImpl, next.token, url, init);
      }
    }
    if (method !== 'POST') { json(res, 405, { error: 'method_not_allowed' }); return true; }
    const body = readBody(req) || {};

    if (route === 'os/calendar/event') {
      const title = clip(body.title, 200);
      const start = Date.parse(body.start); const end = Date.parse(body.end);
      if (!title || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 14 * 86400000) { json(res, 400, { error: 'invalid_event' }); return true; }
      const ev = await googleWithRetry('https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary: title, location: clip(body.where, 200) || undefined, start: { dateTime: new Date(start).toISOString() }, end: { dateTime: new Date(end).toISOString() } }),
      });
      json(res, 200, { ok: true, id: clip(ev.id, 120) });
      return true;
    }

    if (route === 'os/gmail/draft') {
      const to = clip(body.to, 200); const subject = clip(body.subject, 200); const text = String(body.text || '').slice(0, 20000);
      if (!EMAIL_RE.test(to) || !subject || !text.trim()) { json(res, 400, { error: 'invalid_draft' }); return true; }
      const mime = [`To: ${to}`, `Subject: ${subject}`, 'Content-Type: text/plain; charset=UTF-8', 'MIME-Version: 1.0', '', text].join('\r\n');
      const d = await googleWithRetry('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { raw: Buffer.from(mime, 'utf8').toString('base64url') } }),
      });
      json(res, 200, { ok: true, draftId: clip(d.id, 120), message: 'Draft saved in Gmail. Review and send it there.' });
      return true;
    }
  } catch (err) {
    const info = await recordError(err, route, env, fetchImpl, stamp(opts));
    logEvent(err && err.message === 'kv' ? 'store_unavailable' : 'google_error', route, info.status, info.code);
    json(res, 502, { error: 'google_unavailable', status: info.status, message: info.message, code: info.code, reconnect: info.code === 'token_rejected' });
    return true;
  }
  json(res, 404, { error: 'not_found' });
  return true;
}

function resetOsGoogle() { memoryRecord = null; memoryStatus = { lastError: null, lastOkAt: null }; tokenCache = null; icsCache.clear(); }

module.exports = { CALLBACK_PATH, SCOPES, accessToken, decrypt, encrypt, handleOsGoogle, readRecord, resetOsGoogle, routeOf };

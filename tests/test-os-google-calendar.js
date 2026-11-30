// Calendar regression tests: all Google, KV, DNS and feed calls are stubbed.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
process.env.OPS_AUTH_SECRET = 'unit-test-auth-secret-0123456789abcdef';
const root = path.join(__dirname, '..');
const g = require(path.join(root, 'api/ops/_os_google.js'));
const results = [];
function check(name, cond) { results.push({ name, pass: !!cond }); }
const ENV = { OPS_GMAIL_CLIENT_ID: 'client-placeholder', OPS_GMAIL_CLIENT_SECRET: 'secret-placeholder', KV_REST_API_URL: 'https://kv.example.invalid', KV_REST_API_TOKEN: 'kv-placeholder' };
const TOKEN = 'access-placeholder';
const REFRESH = 'refresh-placeholder';
const NOW = Date.parse('2026-11-28T00:00:00Z');
const CAL = 'https://www.googleapis.com/auth/calendar.events';
function response(status, data, extra) { return Object.assign({ ok: status >= 200 && status < 300, status, json: async () => data || {}, text: async () => typeof data === 'string' ? data : JSON.stringify(data || {}), headers: { get: () => null } }, extra || {}); }
function mockRes() { const r = { statusCode: 200, headers: {}, raw: '' }; r.status = (n) => { r.statusCode = n; return r; }; r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; return r; }; r.send = (b) => { r.raw = String(b); try { r.body = JSON.parse(b); } catch { r.body = b; } return r; }; return r; }
function world() {
  g.resetOsGoogle();
  const kv = new Map(); const calls = [];
  const record = JSON.stringify({ email: 'founder@example.com', scopes: [CAL], enc: g.encrypt(REFRESH), at: 123 });
  kv.set('lavaall-os-google-v1', record);
  const w = { kv, calls, record, token: response(200, { access_token: TOKEN, scope: CAL, expires_in: 3600 }), google: () => response(200, { items: [] }), feed: () => response(200, ''), failList: false };
  w.fetchImpl = async (url, init = {}) => {
    const u = String(url); calls.push({ url: u, init });
    if (u === ENV.KV_REST_API_URL) { const cmd = JSON.parse(init.body); if (w.failList && cmd[0] === 'GET' && cmd[1].includes('calendars-v1')) throw Error('store'); if (cmd[0] === 'GET') return response(200, { result: kv.get(cmd[1]) || null }); if (cmd[0] === 'SET') { kv.set(cmd[1], cmd[2]); return response(200, { result: 'OK' }); } if (cmd[0] === 'DEL') { kv.delete(cmd[1]); return response(200, { result: 1 }); } }
    if (u === 'https://oauth2.googleapis.com/token') return typeof w.token === 'function' ? w.token() : w.token;
    if (u.startsWith('https://oauth2.googleapis.com/revoke')) return response(200, {});
    if (u.startsWith('https://www.googleapis.com/calendar/')) return w.google(u, init);
    return w.feed(u, init);
  };
  return w;
}
async function call(w, route, now = NOW, req = {}) { const res = mockRes(); await g.handleOsGoogle(Object.assign({ method: 'GET', url: '/ops/' + route, headers: {}, query: { area: route } }, req), res, { env: ENV, fetchImpl: w.fetchImpl, session: { email: 'founder@example.com' }, origin: 'https://app.example.invalid', lookup: w.lookup || (async () => [{ address: '8.8.8.8', family: 4 }]), now }); return res; }
function count(w, part) { return w.calls.filter((c) => c.url.includes(part)).length; }
function event(title, start) { return { id: title, summary: title, start: { dateTime: start }, end: { dateTime: start } }; }
function sources(w, list) { w.kv.set('lavaall-os-calendars-v1', JSON.stringify(list)); }
(async () => {
  let w = world(); w.google = () => response(403, { error: 'private body marker' });
  let r = await call(w, 'os/calendar');
  check('403 keeps the connection and hides Google body', r.statusCode === 502 && r.body.code === 'calendar_forbidden' && r.body.reconnect === false && r.body.message.startsWith('Calendar API off or permission not granted.') && !/Disconnect|private body marker/.test(r.raw) && w.kv.get('lavaall-os-google-v1') === w.record && count(w, '/revoke') === 0);
  let st = await call(w, 'os/google/status');
  check('403 status records a sanitized last error', st.body.lastError && st.body.lastError.code === 'calendar_forbidden' && st.body.lastError.status === 403 && typeof st.body.lastError.at === 'number' && !st.raw.includes(TOKEN) && !st.raw.includes(REFRESH) && !st.raw.includes('secret-placeholder') && !st.raw.includes(JSON.parse(w.record).enc));
  w.google = () => response(200, { items: [] }); r = await call(w, 'os/calendar', NOW + 1000); st = await call(w, 'os/google/status', NOW + 1000);
  check('successful calendar request clears the error without reconnecting', r.statusCode === 200 && st.body.lastError === null && typeof st.body.lastOkAt === 'number' && w.kv.get('lavaall-os-google-v1') === w.record && count(w, '/revoke') === 0);
  w = world(); w.google = () => response(401, {}); r = await call(w, 'os/calendar'); st = await call(w, 'os/google/status');
  check('persistent Google 401 requires reconnect and keeps record', r.body.code === 'token_rejected' && r.body.reconnect === true && /Reconnect/.test(r.body.message) && st.body.lastError === null && st.body.needsReconnect === false && w.kv.get('lavaall-os-google-v1') === w.record);
  w = world(); w.token = response(400, { error: 'invalid_grant' }); r = await call(w, 'os/calendar'); st = await call(w, 'os/google/status');
  check('invalid grant requires reconnect and appears in status', r.body.code === 'token_rejected' && r.body.reconnect === true && st.body.needsReconnect === true && st.body.lastError.code === 'token_rejected' && w.kv.get('lavaall-os-google-v1') === w.record);
  w.token = response(200, { access_token: TOKEN, scope: CAL, expires_in: 3600 }); w.kv.set('lavaall-os-google-status-v1', JSON.stringify({ lastError: { code: 'token_rejected' }, lastOkAt: 42 })); st = await call(w, 'os/google/status');
  check('fresh token clears rejected status and preserves last success', st.body.needsReconnect === false && st.body.lastError === null && st.body.lastOkAt === 42 && JSON.parse(w.kv.get('lavaall-os-google-status-v1')).lastError === null);
  w.kv.set('lavaall-os-google-status-v1', JSON.stringify({ lastError: { code: 'token_rejected' }, lastOkAt: 42 })); st = await call(w, 'os/google/status');
  check('cached token clears rejected status', st.body.needsReconnect === false && st.body.lastError === null && st.body.lastOkAt === 42);
  w.kv.set('lavaall-os-google-status-v1', JSON.stringify({ lastError: { code: 'token_rejected' }, lastOkAt: 42 })); const fetchBeforeFailure = w.fetchImpl; w.fetchImpl = async (url, init) => { if (String(url) === ENV.KV_REST_API_URL && JSON.parse(init.body)[0] === 'SET') throw Error('store'); return fetchBeforeFailure(url, init); }; st = await call(w, 'os/google/status');
  check('status recovery succeeds when the status write fails', st.body.needsReconnect === false && st.body.lastError === null && st.body.lastOkAt === 42);
  w = world(); w.token = response(400, { error: 'invalid_client' }); r = await call(w, 'os/calendar');
  check('invalid client preserves the token and does not suggest reconnect', r.body.code === 'oauth_client_error' && r.body.reconnect === false && !/Reconnect|Disconnect/.test(r.body.message) && w.kv.get('lavaall-os-google-v1') === w.record);
  for (const [scope, granted, canAdd] of [['openid email', false, false], ['https://www.googleapis.com/auth/calendar.readonly', true, false], [CAL, true, true]]) { w = world(); w.token = response(200, { access_token: TOKEN, scope, expires_in: 3600 }); st = await call(w, 'os/google/status'); check('status scope: ' + scope, st.body.calendar && st.body.calendar.granted === granted && st.body.calendar.canAddEvents === canAdd && !st.raw.includes(TOKEN) && !st.raw.includes(REFRESH) && !st.raw.includes('enc')); }
  w = world(); sources(w, [{ id: 'cal-one@example.invalid', label: 'LAVAALL' }, { id: 'cal-two@example.invalid', label: 'SaloneHire' }]);
  w.google = (u) => response(200, { items: [u.includes('cal-one') ? event('later', '2026-11-30T00:00:00Z') : event('earlier', '2026-11-29T00:00:00Z')] });
  r = await call(w, 'os/calendar'); check('two calendars merge and sort with labels', r.statusCode === 200 && count(w, '/calendar/v3/') === 2 && r.body.events.map((e) => e.calendar).join(',') === 'SaloneHire,LAVAALL');
  w.google = (u) => u.includes('cal-two') ? response(403, {}) : response(200, { items: [event('one', '2026-11-29T00:00:00Z')] }); r = await call(w, 'os/calendar');
  check('one failing calendar preserves other events and hides IDs', r.statusCode === 200 && r.body.events.length === 1 && r.body.errors[0].code === 'calendar_forbidden' && !JSON.stringify(r.body.errors).includes('example.invalid'));
  w.google = () => response(403, {}); r = await call(w, 'os/calendar'); check('all failing sources return an error', r.statusCode === 502 && r.body.code === 'calendar_forbidden');
  w = world(); sources(w, [{ id: 'bad/id', label: 'bad' }, { id: 'cal-one@example.invalid', label: 'one' }]); r = await call(w, 'os/calendar'); check('invalid sources are dropped', count(w, '/calendar/v3/') === 1 && w.calls.some((c) => c.url.includes('cal-one')));
  w = world(); w.failList = true; r = await call(w, 'os/calendar'); check('unavailable source list falls back to primary', r.statusCode === 200 && w.calls.some((c) => c.url.includes('/primary/events')));
  w = world(); await call(w, 'os/calendar'); await call(w, 'os/calendar', NOW + 1000); check('access token is cached between requests', count(w, '/token') === 1); await call(w, 'os/calendar', NOW + 51 * 60000); check('access token cache expires after 51 minutes', count(w, '/token') === 2);
  w = world(); w.token = response(200, { access_token: TOKEN, scope: CAL, expires_in: 60 }); await call(w, 'os/calendar'); await call(w, 'os/calendar'); check('short lived access tokens are not cached', count(w, '/token') === 2);
  w = world(); await call(w, 'os/calendar'); let n = 0; w.google = () => ++n === 1 ? response(401, {}) : response(200, { items: [] }); r = await call(w, 'os/calendar'); check('cached token 401 refreshes and retries once', r.statusCode === 200 && n === 2 && count(w, '/token') === 2); await call(w, 'os/google/disconnect', NOW, { method: 'POST' }); w.kv.set('lavaall-os-google-v1', w.record); await call(w, 'os/calendar'); check('disconnect clears access token cache', count(w, '/token') === 3);
  w = world(); sources(w, [{ id: 'primary', label: 'LAVAALL' }, { ics: 'https://calendar.example.invalid/feed.ics', label: 'Feed' }]);
  const feed = ['BEGIN:VCALENDAR','BEGIN:VEVENT','UID:sample','DTSTART:20261129T120000Z','DTEND:20261129T130000Z','SUMMARY:Hello\\, world','LOCATION:Room\\; A','ATTENDEE:secret attendee','ORGANIZER:secret organizer','DESCRIPTION:secret description','END:VEVENT','BEGIN:VEVENT','UID:day','DTSTART;VALUE=DATE:20261130','DTEND;VALUE=DATE:20261201','SUMMARY:All day','END:VEVENT','BEGIN:VEVENT','UID:zone','DTSTART;TZID=America/Chicago:20261130T090000','DTEND;TZID=America/Chicago:20261130T100000','SUMMARY:Folded',' continuation','END:VEVENT','END:VCALENDAR'].join('\r\n');
  w.feed = () => response(200, feed); r = await call(w, 'os/calendar'); check('ICS events parse without attendee details', r.statusCode === 200 && r.body.events.some((e) => e.title === 'Hello, world' && e.where === 'Room; A' && e.calendar === 'Feed') && !/secret attendee|secret organizer|secret description|calendar\.example\.invalid/.test(r.raw));
  check('ICS parses all-day, timezone and folded lines', r.body.events.some((e) => e.title === 'All day' && e.allDay) && r.body.events.some((e) => e.title === 'Foldedcontinuation' && Date.parse(e.start) === Date.parse('2026-11-30T15:00:00Z')));
  await call(w, 'os/calendar', NOW + 60000); check('ICS cache avoids a second fetch', count(w, 'calendar.example.invalid') === 1); await call(w, 'os/calendar', NOW + 13 * 60000); check('ICS cache refreshes after 12 minutes', count(w, 'calendar.example.invalid') === 2); w.feed = () => { throw Error('offline'); }; r = await call(w, 'os/calendar', NOW + 26 * 60000); check('stale ICS copy survives a feed failure', r.statusCode === 200 && r.body.events.some((e) => e.calendar === 'Feed'));
  for (const bad of ['http://calendar.example.invalid/feed.ics', 'https://127.0.0.1/feed.ics', 'https://localhost/feed.ics', 'https://user:pass@calendar.example.invalid/feed.ics', 'https://calendar.example.invalid:444/feed.ics']) {
    w = world(); sources(w, [{ id: 'primary', label: 'LAVAALL' }, { ics: bad, label: 'Feed' }]); r = await call(w, 'os/calendar');
    check('invalid ICS URL is never fetched: ' + bad.replace(/https?:\/\/[^/]+/, '[host]'), r.statusCode === 200 && count(w, '/feed.ics') === 0);
  }
  for (const address of ['10.0.0.1', '169.254.1.2', '::ffff:192.168.1.1', '192.0.0.1', '192.0.2.1', '198.18.0.1', '198.19.255.254', '198.51.100.1', '203.0.113.1', '2001:db8::1', '64:ff9b::1', '2002::1']) {
    w = world(); sources(w, [{ id: 'primary', label: 'LAVAALL' }, { ics: 'https://calendar.example.invalid/feed.ics', label: 'Feed' }]); w.lookup = async () => [{ address, family: address.includes(':') ? 6 : 4 }]; r = await call(w, 'os/calendar');
    check('private DNS result rejected: ' + address, r.statusCode === 200 && count(w, 'calendar.example.invalid') === 0 && r.body.errors.some((e) => e.code === 'ics_unavailable'));
  }
  for (const location of ['http://calendar.example.invalid/feed.ics', 'https://127.0.0.1/feed.ics', '//localhost/x']) {
    w = world(); sources(w, [{ id: 'primary', label: 'LAVAALL' }, { ics: 'https://calendar.example.invalid/feed.ics', label: 'Feed' }]); w.feed = () => response(302, '', { headers: { get: (name) => name.toLowerCase() === 'location' ? location : null } }); r = await call(w, 'os/calendar');
    check('unsafe redirect rejected: ' + location.replace(/https?:\/\/[^/]+/, '[host]'), r.statusCode === 200 && count(w, 'calendar.example.invalid') === 1 && r.body.errors.some((e) => e.code === 'ics_unavailable'));
  }
  w = world(); sources(w, [{ id: 'primary', label: 'LAVAALL' }, { ics: 'https://calendar.example.invalid/feed.ics', label: 'Feed' }]); w.feed = (url) => url.endsWith('/feed.ics') ? response(302, '', { headers: { get: () => '/dir/feed2.ics' } }) : url.endsWith('/dir/feed2.ics') ? response(302, '', { headers: { get: () => 'feed3.ics' } }) : response(200, feed); r = await call(w, 'os/calendar');
  check('relative redirects resolve against the current URL', r.body.events.some((e) => e.calendar === 'Feed') && w.calls.some((c) => c.url === 'https://calendar.example.invalid/dir/feed3.ics'));
  w = world(); sources(w, [{ id: 'primary', label: 'LAVAALL' }, { ics: 'https://calendar.example.invalid/feed.ics', label: 'Feed' }]); w.feed = () => response(302, '', { headers: { get: (name) => name.toLowerCase() === 'location' ? 'https://calendar.example.invalid/feed.ics' : null } }); r = await call(w, 'os/calendar'); check('redirect limit enforced', count(w, 'calendar.example.invalid') <= 4 && r.body.errors.some((e) => e.code === 'ics_unavailable'));
  w = world(); sources(w, [{ id: 'primary', label: 'LAVAALL' }, { ics: 'https://calendar.example.invalid/feed.ics', label: 'Feed' }]); w.feed = () => response(200, '', { headers: { get: (name) => name.toLowerCase() === 'content-length' ? String(1024 * 1024 + 1) : null } }); r = await call(w, 'os/calendar'); check('oversized ICS content length is rejected', r.body.errors.some((e) => e.code === 'ics_unavailable'));
  w = world(); sources(w, [{ id: 'primary', label: 'LAVAALL' }, { ics: 'https://calendar.example.invalid/feed.ics', label: 'Feed' }]); w.feed = () => { let read = false; return response(200, '', { body: { getReader: () => ({ read: async () => read ? { done: true } : (read = true, { done: false, value: new Uint8Array(1024 * 1024 + 1) }), cancel: async () => {} }) } }); }; r = await call(w, 'os/calendar'); check('oversized streamed ICS body is rejected', r.body.errors.some((e) => e.code === 'ics_unavailable'));
  const win = {}; const sandbox = { window: win, document: { querySelector: () => null, querySelectorAll: () => [], documentElement: { setAttribute() {}, getAttribute: () => 'dark' } }, location: { hash: '' }, navigator: {}, setTimeout: () => 0, setInterval: () => 0, Intl }; vm.createContext(sandbox); ['core.js', 'google.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, 'api/os/_client', f), 'utf8'), sandbox)); const OS = win.OS;
  OS.setGoogleStatus({ connected: true, email: 'founder@example.com', calendar: { granted: false } }); let html = OS.googlePanel(); check('missing scope panel offers reconnect', /Connected, Calendar not enabled/.test(html) && /Reconnect Google/.test(html));
  OS.setGoogleStatus({ connected: true, email: 'founder@example.com', calendar: { granted: true }, lastError: { code: 'calendar_forbidden' } }); html = OS.googlePanel(); check('403-only panel does not offer reconnect', /Connected, Calendar not enabled/.test(html) && !/Reconnect Google/.test(html));
  OS.setGoogleStatus({ connected: true, needsReconnect: true, calendar: { granted: true } }); html = OS.googlePanel(); check('expired sign-in panel offers reconnect', /Google sign-in expired/.test(html) && /Reconnect Google/.test(html));
  OS.setCalendarEvents([{ title: 'test', calendar: '<img src=x>', start: new Date(Date.now() + 3600000).toISOString() }]); check('calendar labels are escaped', /&lt;img/.test(OS.calendarBody()) && !/<img src=x>/.test(OS.calendarBody()));
  const source = fs.readFileSync(path.join(root, 'api/ops/_os_google.js'), 'utf8'); check('Google module contains no send endpoint', !/messages\/send|drafts\/send/.test(source)); check('console calls only appear in logEvent', source.split('\n').filter((line) => /console\./.test(line)).every((line) => /console\.warn\(JSON\.stringify/.test(line)));
  const failed = results.filter((x) => !x.pass); results.forEach((x) => console.log(`${x.pass ? 'PASS' : 'FAIL'} ${x.name}`)); console.log(`\n${results.length - failed.length}/${results.length} passed`); process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

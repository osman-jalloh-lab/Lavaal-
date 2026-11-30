// LAVAALL OS (30 Nov 2026): Osman adds a second calendar (the SaloneHire mailbox, shared with support@) from the
// Calendar page. Founder-only list of calendars in KV; the connected account's own calendar always stays. No network.
'use strict';
const fs = require('fs');
const path = require('path');
process.env.OPS_AUTH_SECRET = 'unit-test-auth-secret-0123456789abcdef';
const root = path.join(__dirname, '..');
const g = require(path.join(root, 'api/ops/_os_google.js'));
const results = [];
function check(name, cond) { results.push({ name, pass: !!cond }); }
const ENV = { OPS_GMAIL_CLIENT_ID: 'client-placeholder', OPS_GMAIL_CLIENT_SECRET: 'secret-placeholder', KV_REST_API_URL: 'https://kv.example.invalid', KV_REST_API_TOKEN: 'kv-placeholder' };
const FOUNDER = { email: 'osmanjalloh104@gmail.com' };
function mockRes() { const r = { statusCode: 200, headers: {}, raw: '' }; r.status = (n) => { r.statusCode = n; return r; }; r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; return r; }; r.send = (b) => { r.raw = String(b); try { r.body = JSON.parse(b); } catch { r.body = b; } return r; }; return r; }
function world() {
  g.resetOsGoogle();
  const kv = new Map(); const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(String(url));
    if (String(url) === ENV.KV_REST_API_URL) { const c = JSON.parse(init.body); if (c[0] === 'GET') return { ok: true, status: 200, json: async () => ({ result: kv.get(c[1]) || null }) }; if (c[0] === 'SET') { kv.set(c[1], c[2]); return { ok: true, status: 200, json: async () => ({ result: 'OK' }) }; } return { ok: true, status: 200, json: async () => ({ result: null }) }; }
    throw new Error('no network: ' + url);
  };
  return { kv, calls, fetchImpl };
}
async function hit(w, method, body, session) {
  const res = mockRes();
  await g.handleOsGoogle({ method, url: '/ops/os/calendar/sources', headers: {}, query: { area: 'os/calendar/sources' }, body }, res, { env: ENV, fetchImpl: w.fetchImpl, session: session === undefined ? FOUNDER : session, origin: 'https://app.example.invalid' });
  return res;
}

(async () => {
  const w = world();
  check('only Osman sees or changes the list', (await hit(w, 'GET', null, null)).statusCode === 401 && (await hit(w, 'GET', null, { email: 'drake@example.com' })).statusCode === 403);
  const first = await hit(w, 'GET');
  check('with nothing saved, the list is the connected account\'s own calendar, labelled LAVAALL', first.statusCode === 200 && first.body.sources.length === 1 && first.body.sources[0].id === 'primary' && first.body.sources[0].label === 'LAVAALL');
  const add = await hit(w, 'POST', { op: 'add', id: ' Hello@SaloneHire.com ', label: 'SaloneHire' });
  check('Osman adds the SaloneHire mailbox calendar by its address; it is saved for every device', add.statusCode === 200 && add.body.sources.map((x) => x.label).join() === 'LAVAALL,SaloneHire' && add.body.sources[1].id === 'hello@salonehire.com'
    && JSON.parse(w.kv.get('lavaall-os-calendars-v1')).length === 2);
  check('nothing is sent to Google while changing the list', w.calls.every((u) => u === ENV.KV_REST_API_URL));
  check('the same calendar twice is refused', (await hit(w, 'POST', { op: 'add', id: 'hello@salonehire.com', label: 'Again' })).statusCode === 409);
  check('a bad ID or a missing name is refused with a plain reason', (await hit(w, 'POST', { op: 'add', id: 'not a calendar!', label: 'X' })).body.error === 'calendar_id_invalid' && (await hit(w, 'POST', { op: 'add', id: 'a@b.com', label: '' })).body.error === 'label_missing' && (await hit(w, 'POST', { op: 'add', id: 'primary', label: 'X' })).statusCode === 400);
  check('the connected account\'s own calendar cannot be removed', (await hit(w, 'POST', { op: 'remove', index: 0 })).body.error === 'cannot_remove');
  const rm = await hit(w, 'POST', { op: 'remove', index: 1 });
  check('a shared calendar can be removed again', rm.statusCode === 200 && rm.body.sources.length === 1 && rm.body.sources[0].id === 'primary');
  for (let i = 0; i < 7; i++) await hit(w, 'POST', { op: 'add', id: `c${i}@example.com`, label: 'C' + i });
  check('at most 8 calendars', (await hit(w, 'POST', { op: 'add', id: 'c9@example.com', label: 'C9' })).body.error === 'too_many');
  check('an unknown operation is refused, and DELETE is not allowed', (await hit(w, 'POST', { op: 'wipe' })).statusCode === 400 && (await hit(w, 'DELETE', {})).statusCode === 405);

  const page = fs.readFileSync(path.join(root, 'api/os/_client/google.js'), 'utf8');
  check('the Calendar page has Your calendars: the list, Add calendar, Remove, and how to share first', /Your calendars/.test(page) && /id="cal-src-add"/.test(page) && /data-cal-src-rm=/.test(page) && /Share with specific people/.test(page) && /'\/ops\/os\/calendar\/sources'/.test(page));
  check('a calendar that cannot be read says which one and why, under the grid', /x\.label \+ ': ' \+ x\.message/.test(page));
  check('the page still makes exactly one fetch call', (page.match(/window\.fetch\(/g) || []).length === 1);

  results.forEach((r) => console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}`));
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

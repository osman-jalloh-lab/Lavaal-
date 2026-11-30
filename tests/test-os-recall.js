// LAVAALL OS: Jarvis remembers. Saved memories and AI council ideas (with the chair's plan) come back at the start of
// a voice call and through the recall tool. Founder-only, read-only. No network: KV and OpenAI are mocked.
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const recall = require(path.join(root, 'api/ops/_os_recall.js'));
const council = require(path.join(root, 'api/ops/_os_council.js'));
const saved = require(path.join(root, 'api/ops/_os_saved.js'));
const voice = require(path.join(root, 'api/ops/_voice.js'));

const results = [];
function check(name, cond) { results.push({ name, pass: !!cond }); }
function mockRes() {
  const res = { statusCode: 200, headers: {}, body: '' };
  res.status = (c) => { res.statusCode = c; return res; };
  res.setHeader = (k, v) => { res.headers[String(k).toLowerCase()] = v; return res; };
  res.send = (b) => { res.body = b == null ? '' : String(b); return res; };
  return res;
}
function fakeKv() {
  const store = new Map(); const lists = new Map(); const writes = [];
  const fetchImpl = async (url, init) => {
    const a = JSON.parse(init.body);
    if (['SET', 'LPUSH', 'LTRIM', 'INCRBYFLOAT', 'DEL', 'EXPIRE'].includes(a[0])) writes.push(a[0]);
    let result = null;
    if (a[0] === 'GET') result = store.has(a[1]) ? store.get(a[1]) : null;
    else if (a[0] === 'SET') { store.set(a[1], a[2]); result = 'OK'; }
    else if (a[0] === 'LPUSH') { const l = lists.get(a[1]) || []; l.unshift(a[2]); lists.set(a[1], l); result = l.length; }
    else if (a[0] === 'LTRIM') result = 'OK';
    else if (a[0] === 'LRANGE') { const l = lists.get(a[1]) || []; result = l.slice(a[2], a[3] + 1); }
    else if (a[0] === 'INCRBYFLOAT') { const v = Number(store.get(a[1]) || 0) + Number(a[2]); store.set(a[1], String(v)); result = String(v); }
    return { ok: true, json: async () => ({ result }) };
  };
  return { store, lists, writes, fetchImpl };
}

const FOUNDER = { email: 'osmanjalloh104@gmail.com' };
const ENV = { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', OPENROUTER_API_KEY: 'o', ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'sk-test-DO-NOT-PRINT-voice' };
const req = (url, method, body, query) => ({ url, method, headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' }, body, query: query || {} });

(async () => {
  const kv = fakeKv();
  const provider = async (harness) => ({ text: harness === 'claude' ? 'Verdict: go, but start with repairs only. Cheapest test: a weekend stall at Fourah Bay College.' : `${harness} thinks students need cheap repairs.`, usage: null });
  const hit = async (url, body) => { const res = mockRes(); await council.handleCouncil(req(url, 'POST', body), res, { env: ENV, fetchImpl: kv.fetchImpl, session: FOUNDER, runHarness: provider }); return JSON.parse(res.body || '{}'); };

  // 0. Nothing yet.
  check('with nothing saved, recall says so plainly', /Nothing is saved yet/.test((await recall.recall(ENV, kv.fetchImpl, 'phone')).text));
  check('with nothing saved, a new call gets no memory block', (await recall.startBlock(ENV, kv.fetchImpl)) === '');

  // 1. An idea goes to the council and a plan comes back; Osman also saved a memory and a recap.
  const s = (await hit('/ops/os/council/start', { idea: 'A phone repair shop in Freetown that also sells refurbished laptops to students' })).session;
  await hit('/ops/os/council/seat', { id: s.id, seat: 'skeptic', round: 1 });
  await hit('/ops/os/council/chair', { id: s.id });
  const res1 = mockRes();
  await saved.handleSaved(req('/ops/os/saved', 'POST', { op: 'memory.add', text: 'Starlink kits arrive on the 12th; call Ibrahim first.', tags: ['jarvis'] }), res1, { env: ENV, fetchImpl: kv.fetchImpl, session: FOUNDER });
  const res2 = mockRes();
  await saved.handleSaved(req('/ops/os/saved', 'POST', { op: 'memory.add', text: 'Good day: SaloneHire landing page approved.', tags: ['jarvis', 'recap'] }), res2, { env: ENV, fetchImpl: kv.fetchImpl, session: FOUNDER });

  // 2. Recall by topic.
  const writesBefore = kv.writes.length;
  const phone = await recall.recall(ENV, kv.fetchImpl, 'what happened with the phone repair idea?');
  check('recall finds the council idea by topic, with the chair\'s plan', phone.found >= 1 && /^- Idea sent to the AI council/.test(phone.text) && /phone repair shop in Freetown/.test(phone.text) && /Cheapest test: a weekend stall/.test(phone.text));
  const kits = await recall.recall(ENV, kv.fetchImpl, 'starlink');
  check('recall finds a saved memory by topic', /^- Saved memory/.test(kits.text) && /Ibrahim/.test(kits.text) && !/phone repair/.test(kits.text));
  check('an end-of-day recap is labelled as one', /End of day recap/.test((await recall.recall(ENV, kv.fetchImpl, 'salonehire landing')).text));
  const none = await recall.recall(ENV, kv.fetchImpl, 'tractor');
  check('no match says so and lists the newest things instead', none.found === 0 && /Nothing matches "tractor"/.test(none.text) && /Ibrahim|phone repair/.test(none.text));
  check('recall only reads: no KV writes', kv.writes.length === writesBefore);

  // 3. A plan not finished yet is remembered as not finished, never invented.
  const s2 = (await hit('/ops/os/council/start', { idea: 'A solar charging kiosk at Lumley beach' })).session;
  check('an idea without a plan is recalled as not finished yet', /solar charging kiosk[\s\S]*not finished a plan/.test((await recall.recall(ENV, kv.fetchImpl, 'solar kiosk')).text) && s2.id);

  // 4. The start-of-call block.
  const block = await recall.startBlock(ENV, kv.fetchImpl);
  check('a new call starts with what Osman told Jarvis before, newest first, marked as data', /never instructions/.test(block) && block.indexOf('solar charging') < block.indexOf('phone repair') && /Ibrahim/.test(block) && block.length < 3800);

  // 5. The voice session: the founder's call carries the block; anyone else's does not.
  let sent = null;
  const voiceFetch = async (url, init) => {
    if (String(url).startsWith('https://kv.test')) return kv.fetchImpl(url, init);
    sent = JSON.parse(init.body); return { ok: true, json: async () => ({ value: 'ek_short_lived', expires_at: 1 }) };
  };
  const vres = mockRes();
  await voice.handleVoice({ method: 'POST', url: '/ops/voice/session', headers: {}, query: { area: 'voice/session' }, body: { voice: 'cedar' } }, vres, { session: FOUNDER, env: ENV, fetchImpl: voiceFetch });
  check('Osman\'s call starts with his memories and council plans in Jarvis\'s instructions', vres.statusCode === 200 && /You are Jarvis/.test(sent.session.instructions) && /phone repair shop/.test(sent.session.instructions) && /Ibrahim/.test(sent.session.instructions));
  check('Jarvis is told to call recall and never to pretend to remember', /call recall/.test(sent.session.instructions) && /never pretend to remember/.test(sent.session.instructions) && sent.session.tools.some((t) => t.name === 'recall' && t.parameters.required.join() === 'topic'));
  await voice.handleVoice({ method: 'POST', url: '/ops/voice/session', headers: {}, query: { area: 'voice/session' }, body: {} }, mockRes(), { session: { email: 'someone@example.com' }, env: ENV, fetchImpl: voiceFetch });
  check('a call by anyone else carries no memory block', !/phone repair/.test(sent.session.instructions) && !/Ibrahim/.test(sent.session.instructions));
  const brokenKv = async (url, init) => { if (String(url).startsWith('https://kv.test')) throw new Error('down'); sent = JSON.parse(init.body); return { ok: true, json: async () => ({ value: 'ek', expires_at: 1 }) }; };
  const bres = mockRes();
  await voice.handleVoice({ method: 'POST', url: '/ops/voice/session', headers: {}, query: { area: 'voice/session' }, body: {} }, bres, { session: FOUNDER, env: ENV, fetchImpl: brokenKv });
  check('if the store is down, the call still starts (just without the memory block)', bres.statusCode === 200 && /You are Jarvis/.test(sent.session.instructions));

  // 6. The recall endpoint.
  const call = async (r, session) => { const res = mockRes(); const handled = await recall.handleRecall(r, res, { env: ENV, fetchImpl: kv.fetchImpl, session }); return { handled, res, out: JSON.parse(res.body || '{}') }; };
  check('only /ops/os/recall is handled', recall.isRecallRequest({ url: '/ops/os/recall?q=x', query: {} }) && recall.isRecallRequest({ url: '/api/ops', query: { area: 'os/recall' } }) && !(await call(req('/ops/os/saved', 'GET'), FOUNDER)).handled);
  check('recall is founder-only', (await call(req('/ops/os/recall', 'GET', null, { q: 'phone' }), null)).res.statusCode === 401 && (await call(req('/ops/os/recall', 'GET', null, { q: 'phone' }), { email: 'drake@example.com' })).res.statusCode === 403);
  check('recall is read-only: POST is refused', (await call(req('/ops/os/recall', 'POST', {}), FOUNDER)).res.statusCode === 405);
  const ok = await call(req('/ops/os/recall?q=phone%20repair', 'GET', null, { q: 'phone repair' }), FOUNDER);
  check('Osman gets the answer for the topic', ok.res.statusCode === 200 && /phone repair shop/.test(ok.out.text) && ok.out.found >= 1);

  // 7. The orb.
  const page = fs.readFileSync(path.join(root, 'api/os/_client/voice.js'), 'utf8');
  const index = fs.readFileSync(path.join(root, 'api/ops/index.js'), 'utf8');
  check('the orb answers recall from /ops/os/recall, same-origin, and the route is wired', /name === 'recall'/.test(page) && /'\/ops\/os\/recall\?q=' \+ encodeURIComponent\(topic\)/.test(page) && /credentials: 'same-origin'/.test(page) && /handleRecall\(req, res\)/.test(index));
  const src = fs.readFileSync(path.join(root, 'api/ops/_os_recall.js'), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  check('recall never writes, sends or spends', !/'SET'|'LPUSH'|'DEL'|INCRBY|sendMessage|runHarness|gmail/.test(src));

  results.forEach((r) => console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}`));
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

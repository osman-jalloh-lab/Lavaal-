// tests/test-os-roundtable.js — the AI council round table (Osman, 28 Nov 2026: "I talk to Jarvis about a new business,
// it goes to the AI council, they debate and scheme on what needs to be done").
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const council = require(path.join(root, 'api/ops/_os_council.js'));
const builder = require(path.join(root, 'api/ops/_os_builder.js'));
const costs = require(path.join(root, 'api/ops/_os_costs.js'));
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
  const store = new Map(); const lists = new Map(); const log = [];
  const fetchImpl = async (url, init) => {
    const a = JSON.parse(init.body); log.push(a[0]);
    let result = null;
    if (a[0] === 'GET') result = store.has(a[1]) ? store.get(a[1]) : null;
    else if (a[0] === 'SET') { const nx = a.includes('NX'); if (nx && store.has(a[1])) result = null; else { store.set(a[1], a[2]); result = 'OK'; } }
    else if (a[0] === 'LPUSH') { const l = lists.get(a[1]) || []; l.unshift(a[2]); lists.set(a[1], l); result = l.length; }
    else if (a[0] === 'RPUSH') { const l = lists.get(a[1]) || []; l.push(...a.slice(2)); lists.set(a[1], l); result = l.length; }
    else if (a[0] === 'LTRIM') { const l = lists.get(a[1]) || []; const s = a[2] < 0 ? Math.max(0, l.length + a[2]) : a[2]; const e = a[3] < 0 ? l.length + a[3] : a[3]; lists.set(a[1], l.slice(s, e + 1)); result = 'OK'; }
    else if (a[0] === 'EXPIRE') { store.set('ttl:' + a[1], a[2]); result = 1; }
    else if (a[0] === 'LRANGE') { const l = lists.get(a[1]) || []; result = l.slice(a[2], a[3] < 0 ? l.length + a[3] + 1 : a[3] + 1); }
    else if (a[0] === 'INCRBYFLOAT') { const v = Number(store.get(a[1]) || 0) + Number(a[2]); store.set(a[1], String(v)); result = String(v); }
    else if (a[0] === 'DEL') { store.delete(a[1]); result = 1; }
    return { ok: true, json: async () => ({ result }) };
  };
  return { store, lists, log, fetchImpl };
}
const FOUNDER = { email: 'osmanjalloh104@gmail.com' };
const ENV = { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', XAI_API_KEY: 'x', DEEPSEEK_API_KEY: 'd', OPENROUTER_API_KEY: 'o', ANTHROPIC_API_KEY: 'a' };
const req = (url, method, body) => ({ url, method, headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' }, body });
async function hit(kv, url, method, body, extra) {
  const res = mockRes();
  await council.handleCouncil(req(url, method, body), res, Object.assign({ env: ENV, fetchImpl: kv.fetchImpl, session: FOUNDER }, extra));
  return { res, out: JSON.parse(res.body || '{}') };
}

(async () => {
  const kv = fakeKv();
  const seen = [];
  const provider = async (harness, model, prompt) => { seen.push({ harness, prompt }); return { text: `**${harness}** says:\n- point one`, usage: { inputTokens: 1000, outputTokens: 200, cachedInputTokens: 0, billedUsd: harness === 'hermes' ? 0.0011 : null } }; };

  // 1. Only Osman.
  const stranger = await hit(kv, '/ops/os/council/start', 'POST', { idea: 'x' }, { session: { email: 'drake@example.com' } });
  const anon = await hit(kv, '/ops/os/council', 'GET', null, { session: null });
  check('only Osman can use the council', stranger.res.statusCode === 403 && anon.res.statusCode === 401);
  check('an empty idea is refused', (await hit(kv, '/ops/os/council/start', 'POST', { idea: '  ' })).res.statusCode === 400);

  // 2. Start: three seats and a chair, each on the first model with a key.
  const st = await hit(kv, '/ops/os/council/start', 'POST', { idea: 'A phone repair shop in Freetown that also sells refurbished laptops' });
  const s = st.out.session;
  check('starting saves the idea with three seats (scout, operator, skeptic) and a chair', st.res.statusCode === 201 && /^c-[a-f0-9]{12}$/.test(s.id) && s.seats.map((x) => x.id).join() === 'scout,operator,skeptic' && s.chair.harness === 'claude');
  check('the scout is Grok, the operator DeepSeek, the skeptic Hermes', s.seats.map((x) => x.harness).join() === 'grok,deepseek,hermes');
  const noGrok = council.pickHarness(council.SEATS[0].harnesses, { DEEPSEEK_API_KEY: 'd' });
  check('a seat still sits when its usual model has no key', noGrok === 'deepseek' && council.pickHarness(council.CHAIR_HARNESSES, { OPENROUTER_API_KEY: 'o' }) === 'hermes');
  check('the chair cannot write before anyone spoke', (await hit(kv, '/ops/os/council/chair', 'POST', { id: s.id })).res.statusCode === 409);

  // 3. Round 1, side by side.
  await Promise.all(['scout', 'operator', 'skeptic'].map((seat) => hit(kv, '/ops/os/council/seat', 'POST', { id: s.id, seat, round: 1 }, { runHarness: provider })));
  const after = (await hit(kv, '/ops/os/council', 'GET')).out.sessions[0];
  check('three seats answering at once all keep their answers', after.seats.every((x) => /says/.test(x.r1)));
  const scoutPrompt = seen.find((x) => x.harness === 'grok').prompt;
  check('each seat has its own job, the idea as untrusted data, plain-language rules and the shared memory', /Market scout/.test(scoutPrompt.system) && /Sierra Leone/.test(scoutPrompt.system) && /no asterisks/.test(scoutPrompt.system) && /SHARED MEMORY/.test(scoutPrompt.system) && /<<<UNTRUSTED-CONTENT>>>/.test(scoutPrompt.user));
  check('the skeptic argues against and looks for the cheapest test', /Skeptic/.test(seen.find((x) => x.harness === 'hermes').prompt.system) && /cheapest test/.test(seen.find((x) => x.harness === 'hermes').prompt.system));
  check('round 2 needs a round 1 answer first', (await hit(kv, '/ops/os/council/seat', 'POST', { id: s.id, seat: 'nope', round: 2 })).res.statusCode === 400);

  // 4. Round 2: each seat reads the others.
  seen.length = 0;
  await hit(kv, '/ops/os/council/seat', 'POST', { id: s.id, seat: 'skeptic', round: 2 }, { runHarness: provider });
  const r2 = seen[0].prompt;
  check('in round 2 a seat reads the other seats and pushes back', /round 2/.test(r2.system) && /Market scout/.test(r2.user) && /Operator/.test(r2.user) && !/Skeptic \(/.test(r2.user));

  // 5. The chair writes the plan.
  seen.length = 0;
  const ch = await hit(kv, '/ops/os/council/chair', 'POST', { id: s.id }, { runHarness: provider });
  check('the chair writes the plan: verdict, agreement, five steps, cheapest test, open questions', ch.out.session.state === 'done' && /says/.test(ch.out.session.chair.plan) && /Verdict/.test(seen[0].prompt.system) && /first five steps/.test(seen[0].prompt.system) && /cheapest test/.test(seen[0].prompt.system) && /Open questions/.test(seen[0].prompt.system));

  // 5b. A chair that is refused fast hands over to the next chair with a key, and the reason is kept.
  const st2 = (await hit(kv, '/ops/os/council/start', 'POST', { idea: 'A second idea for the chair test' })).out.session;
  await hit(kv, '/ops/os/council/seat', 'POST', { id: st2.id, seat: 'scout', round: 1 }, { runHarness: provider });
  const refuse = async (harness, model, prompt) => (harness === 'claude' ? { error: 'provider_http_400', detail: 'temperature: not supported for this model' } : provider(harness, model, prompt));
  const ch2 = (await hit(kv, '/ops/os/council/chair', 'POST', { id: st2.id }, { runHarness: refuse })).out.session;
  check('a Claude refusal does not sink the plan: Hermes chairs instead', ch2.state === 'done' && ch2.chair.harness === 'hermes' && /hermes/.test(ch2.chair.plan));
  const allNo = async () => ({ error: 'provider_http_400', detail: 'temperature: not supported for this model' });
  const st3 = (await hit(kv, '/ops/os/council/start', 'POST', { idea: 'A third idea where every chair fails' })).out.session;
  await hit(kv, '/ops/os/council/seat', 'POST', { id: st3.id, seat: 'scout', round: 1 }, { runHarness: provider });
  const ch3 = (await hit(kv, '/ops/os/council/chair', 'POST', { id: st3.id }, { runHarness: allNo })).out.session;
  check('when every chair fails, the error names both and says why', /Claude/.test(ch3.chair.error) && /Hermes/.test(ch3.chair.error) && /temperature: not supported/.test(ch3.chair.error) && ch3.state !== 'done');

  // 6. Real cost, nothing else.
  const spent = Number(kv.store.get(builder.monthKey(ENV, Date.now())) || 0);
  check('every council call is charged at its real cost (Hermes at what OpenRouter billed)', spent > 0 && Number(kv.store.get(costs.detailKey(ENV, 'chat_real', Date.now()))) === spent);
  const list = await hit(kv, '/ops/os/council', 'GET');
  check('past ideas are listed, newest first', list.out.sessions.length === 3 && list.out.sessions[2].id === s.id && list.out.sessions[0].id === st3.id);
  const src = fs.readFileSync(path.join(root, 'api/ops/_os_council.js'), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  check('the council never sends, posts, merges or deploys', !/sendMessage|gmail|\/merge\b|vercel\s+deploy|code_run/i.test(src));

  // 7. Jarvis and the page.
  const cfg = voice.sessionConfig ? voice.sessionConfig('cedar') : null;
  const tool = cfg && cfg.session.tools.find((t) => t.name === 'ask_council');
  check('Jarvis has an ask_council tool and is told to use it for new businesses and big ideas', tool && tool.parameters.required.join() === 'idea' && /ask_council/.test(cfg.session.instructions) && /new business/.test(cfg.session.instructions));
  const page = fs.readFileSync(path.join(root, 'api/os/_client/roundtable.js'), 'utf8');
  const bundle = fs.readFileSync(path.join(root, 'api/os/index.js'), 'utf8');
  const core = fs.readFileSync(path.join(root, 'api/os/_client/core.js'), 'utf8');
  check('the AI council page is in the app, with its own sidebar item right under AI', /_client\/roundtable\.js/.test(bundle) && /views: \['roundtable'\]/.test(core) && /label: 'AI council'/.test(core) && /OS\.startCouncil = function/.test(page) && /registerView\('roundtable'/.test(page));
  check('the page runs the seats side by side, then the chair, and offers another round', /Promise\.all\(seats\.map/.test(page) && /'\/chair'/.test(page) && /Another round/.test(page) && /OS\.plainText/.test(page));
  check('Hermes is in AI models and the AI bar', /id: 'hermes', label: 'Hermes'/.test(fs.readFileSync(path.join(root, 'api/os/_client/harness.js'), 'utf8')) && /id: 'hermes', label: 'Hermes'/.test(fs.readFileSync(path.join(root, 'api/ops/_os_data.js'), 'utf8')));

  results.forEach((r) => console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}`));
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

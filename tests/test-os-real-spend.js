// tests/test-os-real-spend.js — the Build page budget shows real spend, not flat guesses (Osman, 28 Nov 2026).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.join(__dirname, '..');
const costs = require(path.join(root, 'api/ops/_os_costs.js'));
const builder = require(path.join(root, 'api/ops/_os_builder.js'));
const pm = require(path.join(root, 'api/ops/_os_pm.js'));
const runner = require(path.join(root, 'scripts/os-runner/index.js'));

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
const ENV = { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', OS_BUILDER_MONTHLY_CAP_USD: '50', OS_RUNNER_ENABLED: '1', XAI_API_KEY: 'x', DEEPSEEK_API_KEY: 'd' };
const req = (url, method, body) => ({ url, method, headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' }, body });
const near = (a, b) => Math.abs(Number(a) - b) < 1e-9;

(async () => {
  // 1. Prices from the providers' published rates.
  check('Grok 4.7 is priced per token: $2 in, $0.50 cached, $6 out per 1M',
    near(costs.costFromUsage('grok', 'grok-4.7', { inputTokens: 1000, cachedInputTokens: 200, outputTokens: 500 }), (800 * 2 + 200 * 0.5 + 500 * 6) / 1e6));
  check('DeepSeek Flash is priced at its peak rate, so cost is never under-counted',
    near(costs.costFromUsage('deepseek', 'deepseek-flash', { inputTokens: 2000, outputTokens: 1000 }), (2000 * 0.3 + 1000 * 1.2) / 1e6));
  check('a model with no published price, or no token count, has no real cost', costs.costFromUsage('grok', 'grok-9', { inputTokens: 1, outputTokens: 1 }) === null
    && costs.costFromUsage('deepseek', 'deepseek-flash', null) === null && costs.costFromUsage('codex', 'gpt-5', { inputTokens: 1, outputTokens: 1 }) === null);
  check('the price table says where and when it was checked', costs.PRICES_CHECKED === '2026-11-28' && /docs\.x\.ai/.test(fs.readFileSync(path.join(root, 'api/ops/_os_costs.js'), 'utf8')));

  // 2. A PM chat step is charged what it really cost.
  async function runStep(provider) {
    const kv = fakeKv();
    const res = mockRes();
    await pm.handlePm(req('/ops/os/builder/pm/approve', 'POST', { goals: ['research competitors for SaloneHire'] }), res, { env: ENV, fetchImpl: kv.fetchImpl, session: FOUNDER });
    const id = JSON.parse(res.body).plans[0].id;
    const r = await pm.advancePlan(ENV, kv.fetchImpl, id, { runHarness: provider });
    const now = Date.now();
    return { step: r.plan.steps[0], spent: Number(kv.store.get(builder.monthKey(ENV, now)) || 0), detail: await costs.detail((a) => kv.fetchImpl('', { body: JSON.stringify(a) }).then((x) => x.json()).then((x) => x.result), ENV, now) };
  }
  const usage = { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 500 };
  const real = await runStep(async () => ({ text: 'answer', usage }));
  const want = (1000 * 2 + 500 * 6) / 1e6;
  check('a Grok step with token counts is charged its real cost, not the $0.25 guess', near(real.spent, want) && real.step.costSource === 'real' && near(real.step.costUsd, want) && near(real.detail.chat_real, want) && real.detail.chat_est === 0);
  const refused = await runStep(async () => ({ error: 'provider_http_401' }));
  check('a call the provider refused is not billed: the estimate is given back', near(refused.spent, 0) && refused.step.costSource === 'not_billed');
  const noCount = await runStep(async () => ({ text: 'answer' }));
  check('a step with no token count keeps the estimate, labelled as one', near(noCount.spent, 0.25) && noCount.step.costSource === 'estimate' && near(noCount.detail.chat_est, 0.25));

  // 3. Builds on Osman's own Claude and Codex logins cost nothing extra.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'os-billing-'));
  const write = (name, obj) => { const p = path.join(dir, name); fs.writeFileSync(p, JSON.stringify(obj)); return p; };
  const claudePlan = write('claude-plan.json', { claudeAiOauth: { accessToken: 'x', subscriptionType: 'max' } });
  const claudeOther = write('claude-other.json', { something: 1 });
  const codexPlan = write('codex-plan.json', { OPENAI_API_KEY: null, tokens: { id_token: 'x' } });
  const codexKey = write('codex-key.json', { OPENAI_API_KEY: 'sk-test' });
  check('a Claude Code claude.ai login is a plan login', runner.billingFor({ executor: 'claude' }, { OS_RUNNER_CLAUDE_AUTH_FILE: claudePlan }) === 'plan');
  check('anything else for Claude counts as pay per use', runner.billingFor({ executor: 'claude' }, { OS_RUNNER_CLAUDE_AUTH_FILE: claudeOther }) === 'api' && runner.billingFor({ executor: 'claude' }, {}) === 'api');
  check('a Codex ChatGPT login is a plan login; a Codex API key is pay per use', runner.billingFor({ executor: 'codex' }, { OS_RUNNER_CODEX_AUTH_FILE: codexPlan }) === 'plan'
    && runner.billingFor({ executor: 'codex' }, { OS_RUNNER_CODEX_AUTH_FILE: codexKey }) === 'api');
  check('the billing can be set by hand', runner.billingFor({ executor: 'codex' }, { OS_RUNNER_CODEX_BILLING: 'plan' }) === 'plan' && runner.billingFor({ executor: 'claude' }, { OS_RUNNER_CLAUDE_AUTH_FILE: claudePlan, OS_RUNNER_CLAUDE_BILLING: 'api' }) === 'api');
  fs.rmSync(dir, { recursive: true, force: true });

  async function runBuild(extraEnv) {
    const kv = fakeKv();
    const env = Object.assign({ KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', OS_RUNNER_ENABLED: '1', OS_BUILDER_MONTHLY_CAP_USD: '50' }, extraEnv);
    const res = mockRes();
    await builder.handleBuilder(req('/ops/os/builder/approve', 'POST', { repo: 'osman-jalloh-lab/Lavaal-', branch: 'os-build/spend-test', objective: 'Add a line.' }), res, { env, fetchImpl: kv.fetchImpl, session: FOUNDER });
    const sha = 'a'.repeat(40);
    const adapter = {
      async execute(job, timeout, start) { await start(); return { sha, prUrl: 'https://github.com/osman-jalloh-lab/Lavaal-/pull/999', tests: 'passed', apiEquivalentUsd: 0.42 }; },
      async githubGet() { return { draft: true, state: 'open', merged: false, head: { ref: 'os-build/spend-test', sha, repo: { full_name: 'osman-jalloh-lab/Lavaal-' } }, base: { ref: 'main' } }; },
      async recordActivity() { return true; }, cleanup() {},
    };
    const out = await runner.tick({ env, fetchImpl: kv.fetchImpl, adapter });
    const now = Date.now();
    const get = (a) => kv.fetchImpl('', { body: JSON.stringify(a) }).then((x) => x.json()).then((x) => x.result);
    return { out, spent: Number(kv.store.get(builder.monthKey(env, now)) || 0), detail: await costs.detail(get, env, now), kv, env };
  }
  const onPlan = await runBuild({ OS_RUNNER_CODEX_BILLING: 'plan' });
  check('a build on a plan login adds $0 to the budget, counts the run, and keeps its API-price equivalent as information',
    near(onPlan.spent, 0) && onPlan.detail.build_plan_runs === 1 && near(onPlan.detail.build_plan_equiv, 0.42) && onPlan.out.result.billing === 'plan' && onPlan.out.result.chargedUsd === 0);
  const onKey = await runBuild({ OS_RUNNER_CODEX_BILLING: 'api' });
  check('a build on an API key is still charged the run estimate, labelled as an estimate', near(onKey.spent, 2) && near(onKey.detail.build_est, 2) && onKey.out.result.billing === 'api');
  {
    const kv = fakeKv();
    const env = { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', OS_RUNNER_ENABLED: '1', OS_BUILDER_MONTHLY_CAP_USD: '50', OS_RUNNER_CODEX_BILLING: 'plan' };
    kv.store.set(builder.monthKey(env, Date.now()), '60');
    const res = mockRes();
    await builder.handleBuilder(req('/ops/os/builder/approve', 'POST', { repo: 'osman-jalloh-lab/Lavaal-', branch: 'os-build/over-cap', objective: 'Add a line.' }), res, { env, fetchImpl: kv.fetchImpl, session: FOUNDER });
    let ran = false;
    const sha = 'b'.repeat(40);
    const out = await runner.tick({ env, fetchImpl: kv.fetchImpl, adapter: {
      async execute(job, t, start) { ran = true; await start(); return { sha: '', prUrl: '', tests: 'passed; no changes' }; },
      async githubGet() { return {}; }, async recordActivity() { return true; }, cleanup() {} } });
    check('the money budget never pauses a build on a plan login (it costs nothing extra)', ran && out.state !== 'waiting_ok');
  }

  // 4. The budget endpoint shows the breakdown, and Osman can reset the month once to clear the old guesses.
  {
    const kv = fakeKv();
    const env = { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', OS_BUILDER_MONTHLY_CAP_USD: '50' };
    const now = Date.now();
    kv.store.set(builder.monthKey(env, now), '38');
    kv.store.set(costs.detailKey(env, 'chat_real', now), '0.0123');
    kv.store.set(builder.extraKey(env, now), '50');
    const st = await builder.budgetState(env, (a) => kv.fetchImpl('', { body: JSON.stringify(a) }).then((x) => x.json()).then((x) => x.result), now);
    check('the budget carries the breakdown', near(st.detail.chat_real, 0.0123) && st.detail.build_plan_runs === 0);
    const stranger = mockRes();
    await builder.handleBuilder(req('/ops/os/builder/budget', 'POST', { reset: 'month' }), stranger, { env, fetchImpl: kv.fetchImpl, session: { email: 'drake@example.com' }, now });
    check('only Osman can reset the month', stranger.statusCode === 403 && kv.store.get(builder.monthKey(env, now)) === '38');
    const res = mockRes();
    await builder.handleBuilder(req('/ops/os/builder/budget', 'POST', { reset: 'month' }), res, { env, fetchImpl: kv.fetchImpl, session: FOUNDER, now });
    const body = JSON.parse(res.body);
    check('a reset sets the counted spend and its breakdown to 0 and keeps the added allowance', res.statusCode === 200 && body.budget.spent === 0 && body.budget.detail.chat_real === 0 && body.budget.extra === 50);
  }
  const page = fs.readFileSync(path.join(root, 'api/os/_client/build.js'), 'utf8');
  check('the Build page shows real spend, estimates and plan builds apart, with a reset', /from real token counts/.test(page) && /\(estimate\)/.test(page) && /\$0 extra/.test(page) && /data-budget-reset/.test(page));

  results.forEach((r) => console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}`));
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

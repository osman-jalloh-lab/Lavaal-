// api/ops/_os_builder.js — the OS builder harness (Phase 4), founder side. Underscore-prefixed: not a Vercel function.
//
// The founder approves one build: { repo, branch, objective }. This mints a single-use approval bound to exactly that
// request (api/ops/_approvals.js), takes its single-use marker for one job, and queues the job in KV. Nothing runs
// here. The box runner (scripts/os-runner/index.js) is off by default and is the only thing that picks a job up; it
// opens a DRAFT pull request at most. Nothing in this harness merges, deploys, or touches DNS.
//
// POST /ops/os/builder/approve  { repo, branch, objective }  -> { job_id, approval_id, state: 'queued' }
// POST /ops/os/builder/preview  { job_id }  -> a preview-only job for a build made before builds left previews: the box
//      opens that build's branch, the builder draws one standalone preview, and nothing is committed or pushed.
// GET  /ops/os/builder                                         -> { jobs: [...] }   (latest 20; a job that ran has progress: [...])
// POST /ops/os/builder/answer   { job_id, rid, decision, answers? } -> Osman's answer to one card of a running build
'use strict';
const crypto = require('node:crypto');
const { json, readBody, looksLikeAgentRequest, queryOf } = require('./_lib');
const approvals = require('./_approvals');

const REPOS = Object.freeze(['osman-jalloh-lab/Lavaal-', 'osman-jalloh-lab/saloneworks']);
const PROTECTED = Object.freeze(['main', 'master', 'production', 'prod']);
const MAX_OBJECTIVE = 2000;
// Builders: Codex, or Claude Code with Sonnet or Opus (Osman, 27 Nov 2026: Opus is allowed in the builder only, per job,
// when he picks it; chat stays Sonnet/Haiku). Model names are Claude Code aliases, so "opus" is the newest Opus.
const BUILDERS = Object.freeze({ codex: [''], claude: ['sonnet', 'opus'] });
function validBuilder(executor, model) {
  const e = String(executor || ''); const m = String(model || '');
  return Object.prototype.hasOwnProperty.call(BUILDERS, e) && BUILDERS[e].includes(m);
}
const CAP_NAME = 'OS_BUILDER_MONTHLY_CAP_USD';

// Builders work only on feature/ or os-build/ branches; main, master and production are refused anywhere in the name.
function validBranch(branch) {
  return typeof branch === 'string' && /^(?:feature|os-build)\/[a-z0-9][a-z0-9._/-]{0,100}$/.test(branch)
    && !branch.includes('..') && !branch.includes('//') && !branch.endsWith('.') && !branch.endsWith('/')
    && !branch.split('/').some((x) => PROTECTED.includes(x.toLowerCase()) || x.endsWith('.lock'));
}

// Default off: OS_RUNNER_ENABLED must be exactly "1", and a stop file (if configured) wins.
function runnerEnabled(env, exists) {
  const has = typeof exists === 'function' ? exists : () => false;
  return Boolean(env) && env.OS_RUNNER_ENABLED === '1' && !(env.OS_RUNNER_STOP_FILE && has(env.OS_RUNNER_STOP_FILE));
}

const RUN_ESTIMATE_NAME = 'OS_BUILDER_RUN_ESTIMATE_USD';
const DEFAULT_RUN_ESTIMATE_USD = 2;
const MONEY = /^\d+(\.\d{1,2})?$/;

// What one run is charged against the cap. The Codex CLI reports no dollar cost, so every run that reaches Codex is
// charged this flat amount (default $2; a box-only, non-secret setting may change it). Invalid means no run.
const OPUS_ESTIMATE_NAME = 'OS_BUILDER_OPUS_RUN_ESTIMATE_USD';
const DEFAULT_OPUS_ESTIMATE_USD = 6;
function runEstimate(env, job) {
  const opus = job && job.executor === 'claude' && job.model === 'opus';
  const raw = env ? env[opus ? OPUS_ESTIMATE_NAME : RUN_ESTIMATE_NAME] : undefined;
  if (raw === undefined || raw === null || String(raw).trim() === '') return opus ? DEFAULT_OPUS_ESTIMATE_USD : DEFAULT_RUN_ESTIMATE_USD;
  const s = String(raw).trim();
  return MONEY.test(s) && Number(s) > 0 ? Number(s) : NaN;
}

// The cap is a budget, not a wall (Osman, 27 Nov 2026). It must be present and valid (a missing or broken cap still
// fails closed). When the next run would pass this month's allowance (the cap plus whatever Osman has added this month),
// work pauses with 'needs_ok' and the OS asks him; nothing is dropped. At 80% the Build page warns.
function capCheck(env, spentUsd, job, extraUsd) {
  const raw = env ? env[CAP_NAME] : undefined;
  if (raw === undefined || raw === null || String(raw).trim() === '') return { ok: false, error: 'cap_missing' };
  if (!MONEY.test(String(raw).trim())) return { ok: false, error: 'cap_invalid' };
  const cap = Number(raw);
  if (!(cap > 0)) return { ok: false, error: 'cap_invalid' };
  const spent = Number(spentUsd);
  if (!Number.isFinite(spent) || spent < 0) return { ok: false, error: 'spend_unknown' };
  const next = runEstimate(env, job);
  if (!Number.isFinite(next)) return { ok: false, error: 'run_estimate_invalid' };
  const extra = Number.isFinite(Number(extraUsd)) && Number(extraUsd) > 0 ? Number(extraUsd) : 0;
  const allowance = cap + extra;
  if (spent + next > allowance) return { ok: false, error: 'needs_ok', cap, extra, allowance, spent, next };
  return { ok: true, cap, extra, allowance, spent, next, warn: spent + next >= 0.8 * allowance };
}

function extraKey(env, now) { return approvals.rootFor(env) + 'builder-extra:' + new Date(now || Date.now()).toISOString().slice(0, 7); }
function holdKey(env, now) { return approvals.rootFor(env) + 'builder-hold:' + new Date(now || Date.now()).toISOString().slice(0, 7); }

// What the Build page shows: this month's spend, the allowance, an 80% warning, and a pause waiting for Osman.
async function budgetState(env, call, now) {
  const num = async (k) => { const v = Number(await call(['GET', k]) || 0); return Number.isFinite(v) ? v : 0; };
  const spent = await num(monthKey(env, now));
  const extra = await num(extraKey(env, now));
  const capRaw = env ? env[CAP_NAME] : undefined;
  // Same rule as the PM: no setting on Vercel means Osman's $50; a value that is set but invalid shows no budget.
  const unset = capRaw === undefined || capRaw === null || String(capRaw).trim() === '';
  const cap = unset ? 50 : MONEY.test(String(capRaw).trim()) ? Number(capRaw) : null;
  let hold = null;
  try { hold = JSON.parse(await call(['GET', holdKey(env, now)]) || 'null'); } catch { hold = null; }
  const allowance = cap === null ? null : cap + extra;
  // Where the money went (api/ops/_os_costs.js): real token-priced chat, estimates, and builds on Osman's own plans.
  const detail = await require('./_os_costs').detail(call, env, now);
  return { spent: Math.round(spent * 100) / 100, cap, extra, allowance, warn: allowance !== null && spent >= 0.8 * allowance, hold, detail };
}

// Pause and ask: record why work is waiting, for the Build page.
async function holdForOk(env, call, check, what, now) {
  const hold = { spent: check.spent, allowance: check.allowance, next: check.next, what: String(what || '').slice(0, 140), at: new Date(now || Date.now()).toISOString() };
  await call(['SET', holdKey(env, now), JSON.stringify(hold)]);
  return hold;
}

function monthKey(env, now) { return approvals.rootFor(env) + 'builder-spend:' + new Date(now || Date.now()).toISOString().slice(0, 7); }
function lockKey(env, job) {
  const who = job && job.executor === 'claude' ? `claude-${job.model === 'opus' ? 'opus' : 'sonnet'}` : 'codex';
  return approvals.rootFor(env) + 'builder-lock:' + who;
}
function jobKey(env, id) { return approvals.rootFor(env) + 'builder-jobs:' + id; }
// Live progress lines the box runner writes for a job (scripts/os-runner/progress.js): a list, newest last.
function progressKey(env, id) { return jobKey(env, id) + ':progress'; }
// A file a build made, kept for the Build page's "What it made" list (scripts/os-runner/outputs.js).
function outputKey(env, id, n) { return jobKey(env, id) + ':file:' + n; }
const OUTPUT_TYPES = ['text/html', 'image/svg+xml', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain'];
const PROGRESS_STATES = ['running', 'needs_you', 'draft_opened', 'no_changes', 'failed', 'preview_made', 'made'];

// Cards: while a Claude build runs, the runner may park the job as 'needs_you' with job.ask = { rid, kind, tool,
// detail, questions, expiresAt }. kind 'approval' asks to allow one tool call once; kind 'question' is Claude asking
// Osman something. His answer is written once to answerKey, with a builder_answer approval bound to answerHash.
const ASK_KINDS = ['approval', 'question'];
const RID_RE = /^q-[a-f0-9-]{36}$/;
const MAX_ANSWER = 500;
function answerKey(env, jobId, rid) { return jobKey(env, jobId) + ':answer:' + rid; }
function answerHash(a) {
  const p = a || {};
  const answers = Array.isArray(p.answers) ? p.answers.map((x) => String(x == null ? '' : x)) : [];
  return crypto.createHash('sha256').update(JSON.stringify({ jobId: String(p.jobId || ''), rid: String(p.rid || ''), decision: String(p.decision || ''), answers })).digest('hex');
}
// What decisions fit a card: approval -> allow | deny; question -> answer (one non-empty answer per question) | deny.
function validAnswer(ask, decision, answers) {
  if (!ask || !ASK_KINDS.includes(ask.kind)) return false;
  if (decision === 'deny') return !answers || (Array.isArray(answers) && answers.length === 0);
  if (ask.kind === 'approval') return decision === 'allow' && (!answers || answers.length === 0);
  const qs = Array.isArray(ask.questions) ? ask.questions : [];
  return decision === 'answer' && Array.isArray(answers) && qs.length > 0 && answers.length === qs.length
    && answers.every((x) => typeof x === 'string' && x.trim() && x.length <= MAX_ANSWER);
}
async function readProgress(call, env, id) {
  const rows = await call(['LRANGE', progressKey(env, id), 0, -1]);
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    try {
      const p = JSON.parse(r);
      if (p && typeof p.text === 'string') out.push({ at: String(p.at || '').slice(0, 30), kind: String(p.kind || 'note').slice(0, 12), text: p.text.slice(0, 200) });
    } catch { /* skip a bad row */ }
  }
  return out;
}
function queueKey(env) { return approvals.rootFor(env) + 'builder-jobs:queue'; }

function routeOf(req) {
  const q = queryOf(req);
  const area = String((Array.isArray(q.area) ? q.area[0] : q.area) || '').replace(/^\/+|\/+$/g, '');
  const p = String(req.url || '').split('?')[0].replace(/^\/+|\/+$/g, '').replace(/^ops\//, '');
  const r = area || p;
  return ['os/builder', 'os/builder/approve', 'os/builder/budget', 'os/builder/answer', 'os/builder/file', 'os/builder/preview'].includes(r) ? r : '';
}

async function handleBuilder(req, res, opts) {
  const route = routeOf(req);
  if (!route) return false;
  const env = (opts && opts.env) || process.env;
  const fetchImpl = (opts && opts.fetchImpl) || globalThis.fetch;
  const now = (opts && opts.now) || Date.now();
  if (looksLikeAgentRequest(req)) { json(res, 403, { error: 'agent_denied' }); return true; }
  let session = opts && opts.session !== undefined ? opts.session : null;
  if (!opts || opts.session === undefined) { const { readLiveSession } = require('./_signin_hardening'); session = await readLiveSession(req); }
  if (!session || !session.email) { json(res, 401, { error: 'sign_in_required' }); return true; }
  const method = String(req.method || 'GET').toUpperCase();
  try {
    if (route === 'os/builder') {
      if (method !== 'GET') { json(res, 405, { error: 'method_not_allowed' }); return true; }
      const ids = await approvals.command(env, fetchImpl, ['LRANGE', queueKey(env), 0, 19]);
      const jobs = [];
      for (const id of Array.isArray(ids) ? ids : []) {
        try { const j = JSON.parse(await approvals.command(env, fetchImpl, ['GET', jobKey(env, id)]) || 'null'); if (j) jobs.push(j); } catch { /* skip */ }
      }
      // Live progress only for jobs that ran; queued and held jobs have none yet.
      for (const j of jobs) {
        if (!PROGRESS_STATES.includes(j.state)) continue;
        try { j.progress = await readProgress((a) => approvals.command(env, fetchImpl, a), env, j.id); } catch { j.progress = []; }
      }
      let budget = null;
      try { budget = await budgetState(env, (a) => approvals.command(env, fetchImpl, a), now); } catch { budget = null; }
      json(res, 200, { jobs, budget, draft_only: true });
      return true;
    }
    if (route === 'os/builder/file') {
      // One file a build made, for Osman only. Builder output is untrusted: it is served as its own sandboxed
      // document (no scripts, no access to the OS, its cookies or its pages), never inside the OS page itself.
      if (method !== 'GET') { json(res, 405, { error: 'method_not_allowed' }); return true; }
      if (!approvals.isApprover(session.email)) { json(res, 403, { error: 'approver_not_allowed' }); return true; }
      const q = queryOf(req);
      const jobId = String((Array.isArray(q.job) ? q.job[0] : q.job) || '');
      const n = String((Array.isArray(q.n) ? q.n[0] : q.n) || '');
      if (!/^job-[a-f0-9-]{36}$/.test(jobId) || !/^\d{1,2}$/.test(n)) { json(res, 400, { error: 'file_invalid' }); return true; }
      let f = null;
      try { f = JSON.parse(await approvals.command(env, fetchImpl, ['GET', outputKey(env, jobId, n)]) || 'null'); } catch { f = null; }
      if (!f || !OUTPUT_TYPES.includes(f.type) || typeof f.data !== 'string') { json(res, 404, { error: 'file_not_found' }); return true; }
      const name = String(f.path || 'file').split('/').pop().replace(/[^\w.-]+/g, '_').slice(0, 80) || 'file';
      res.setHeader('Content-Type', f.type + (/^text\//.test(f.type) ? '; charset=utf-8' : ''));
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src data: blob:; media-src data:; style-src 'unsafe-inline'; font-src data:");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Disposition', `inline; filename="${name}"`);
      res.status(200);
      res.send(Buffer.from(f.data, 'base64'));
      return true;
    }
    if (route === 'os/builder/budget') {
      // Osman says "yes, continue": add to this month's allowance (he tops up his credits himself) and lift the pause.
      if (method !== 'POST') { json(res, 405, { error: 'method_not_allowed' }); return true; }
      if (!approvals.isApprover(session.email)) { json(res, 403, { error: 'approver_not_allowed' }); return true; }
      const body = readBody(req) || {};
      if (body.reset === 'month') {
        // Start this month's count again from zero (the old count was flat estimates, not real spend). The extra
        // allowance Osman added stays; only the counted spend, its breakdown and any pause are cleared.
        const keys = [monthKey(env, now), holdKey(env, now)].concat(require('./_os_costs').FIELDS.map((f) => require('./_os_costs').detailKey(env, f, now)));
        for (const k of keys) await approvals.command(env, fetchImpl, ['DEL', k]);
        json(res, 200, { budget: await budgetState(env, (a) => approvals.command(env, fetchImpl, a), now) });
        return true;
      }
      const add = String(body.add || '').trim();
      if (!MONEY.test(add) || !(Number(add) > 0) || Number(add) > 500) { json(res, 400, { error: 'amount_invalid' }); return true; }
      await approvals.command(env, fetchImpl, ['INCRBYFLOAT', extraKey(env, now), add]);
      await approvals.command(env, fetchImpl, ['DEL', holdKey(env, now)]);
      json(res, 200, { budget: await budgetState(env, (a) => approvals.command(env, fetchImpl, a), now) });
      return true;
    }
    if (route === 'os/builder/answer') {
      // Osman answers one card from a running build. One answer per card, bound by a single-use approval.
      if (method !== 'POST') { json(res, 405, { error: 'method_not_allowed' }); return true; }
      if (!approvals.isApprover(session.email)) { json(res, 403, { error: 'approver_not_allowed' }); return true; }
      const b = readBody(req) || {};
      const jobId = String(b.job_id || '');
      const rid = String(b.rid || '');
      const decision = String(b.decision || '');
      const answers = Array.isArray(b.answers) ? b.answers.map((x) => String(x == null ? '' : x).trim()) : undefined;
      if (!/^job-[a-f0-9-]{36}$/.test(jobId) || !RID_RE.test(rid)) { json(res, 400, { error: 'card_invalid' }); return true; }
      let job = null;
      try { job = JSON.parse(await approvals.command(env, fetchImpl, ['GET', jobKey(env, jobId)]) || 'null'); } catch { job = null; }
      if (!job || job.state !== 'needs_you' || !job.ask || job.ask.rid !== rid) { json(res, 409, { error: 'card_not_waiting' }); return true; }
      if (!(Date.parse(job.ask.expiresAt) > now)) { json(res, 409, { error: 'card_expired' }); return true; }
      if (!validAnswer(job.ask, decision, answers)) { json(res, 400, { error: 'answer_invalid' }); return true; }
      if (await approvals.command(env, fetchImpl, ['GET', answerKey(env, jobId, rid)])) { json(res, 409, { error: 'already_answered' }); return true; }
      const clean = decision === 'answer' ? answers : [];
      const hash = answerHash({ jobId, rid, decision, answers: clean });
      const minted = await approvals.mintApproval(env, fetchImpl, session, { action: 'builder_answer', requestHash: hash, summary: `${decision} ${job.ask.tool || ''}`.trim().slice(0, 120) }, now);
      if (minted.status !== 201) { json(res, minted.status, minted.body); return true; }
      const used = await approvals.consumeApproval(env, fetchImpl, { id: minted.body.approval_id, action: 'builder_answer', requestHash: hash, consumer: 'builder_answer:' + rid }, now);
      if (!used.ok) { json(res, used.status, { error: used.error }); return true; }
      const record = { decision, answers: clean, approvalId: minted.body.approval_id, at: new Date(now).toISOString() };
      if (await approvals.command(env, fetchImpl, ['SET', answerKey(env, jobId, rid), JSON.stringify(record), 'NX', 'EX', 3600]) !== 'OK') { json(res, 409, { error: 'already_answered' }); return true; }
      json(res, 200, { ok: true, decision });
      return true;
    }
    if (method !== 'POST') { json(res, 405, { error: 'method_not_allowed' }); return true; }
    if (!approvals.isApprover(session.email)) { json(res, 403, { error: 'approver_not_allowed' }); return true; }
    const body = readBody(req) || {};
    if (route === 'os/builder/preview') {
      const srcId = String(body.job_id || '');
      let src = null;
      try { src = /^job-[a-f0-9-]{36}$/.test(srcId) ? JSON.parse(await approvals.command(env, fetchImpl, ['GET', jobKey(env, srcId)]) || 'null') : null; } catch { src = null; }
      if (!src || src.state !== 'draft_opened' || !src.result || src.previewOf) { json(res, 404, { error: 'build_not_found' }); return true; }
      const srcExec = validBuilder(src.executor || 'codex', src.executor === 'claude' ? String(src.model || 'sonnet') : '') ? (src.executor || 'codex') : 'codex';
      const p2 = { repo: src.repo, branch: src.branch, objective: `Preview only, no code changes: ${String(src.objective || '')}`.slice(0, MAX_OBJECTIVE), executor: srcExec, model: srcExec === 'claude' ? String(src.model || 'sonnet') : '' };
      if (!REPOS.includes(p2.repo) || !validBranch(p2.branch)) { json(res, 400, { error: 'build_not_previewable' }); return true; }
      // One preview at a time per build: a second click while one is waiting is a no-op.
      const pendKey = jobKey(env, srcId) + ':preview';
      const pending = await approvals.command(env, fetchImpl, ['GET', pendKey]);
      if (pending) { json(res, 200, { job_id: pending, state: 'queued', already: true }); return true; }
      const h2 = approvals.requestHash(p2);
      const m2 = await approvals.mintApproval(env, fetchImpl, session, { action: 'code_run', requestHash: h2, summary: p2.objective.slice(0, 120) }, now);
      if (m2.status !== 201) { json(res, m2.status, m2.body); return true; }
      const id2 = 'job-' + crypto.randomUUID();
      const u2 = await approvals.consumeApproval(env, fetchImpl, { id: m2.body.approval_id, action: 'code_run', requestHash: h2, consumer: 'code_run:' + id2 }, now);
      if (!u2.ok) { json(res, u2.status, { error: u2.error }); return true; }
      const job2 = Object.assign({ id: id2, approvalId: m2.body.approval_id, state: 'queued', createdAt: new Date(now).toISOString(), result: null, previewOf: srcId }, p2);
      await approvals.command(env, fetchImpl, ['SET', jobKey(env, id2), JSON.stringify(job2), 'NX']);
      await approvals.command(env, fetchImpl, ['SET', pendKey, id2, 'EX', 6 * 3600]);
      await approvals.command(env, fetchImpl, ['LPUSH', queueKey(env), id2]);
      json(res, 201, { job_id: id2, state: 'queued', preview_of: srcId });
      return true;
    }
    const executor = String(body.executor || 'codex');
    const model = executor === 'claude' ? String(body.model || 'sonnet') : '';
    const payload = { repo: String(body.repo || ''), branch: String(body.branch || ''), objective: String(body.objective || '').trim(), executor, model };
    if (!validBuilder(executor, model)) { json(res, 400, { error: 'builder_not_allowed' }); return true; }
    if (!REPOS.includes(payload.repo)) { json(res, 400, { error: 'repo_not_allowed' }); return true; }
    if (!validBranch(payload.branch)) { json(res, 400, { error: 'branch_not_allowed' }); return true; }
    if (!payload.objective || payload.objective.length > MAX_OBJECTIVE) { json(res, 400, { error: 'objective_invalid' }); return true; }
    const hash = approvals.requestHash(payload);
    const minted = await approvals.mintApproval(env, fetchImpl, session, { action: 'code_run', requestHash: hash, summary: payload.objective.slice(0, 120) }, now);
    if (minted.status !== 201) { json(res, minted.status, minted.body); return true; }
    const id = 'job-' + crypto.randomUUID();
    const used = await approvals.consumeApproval(env, fetchImpl, { id: minted.body.approval_id, action: 'code_run', requestHash: hash, consumer: 'code_run:' + id }, now);
    if (!used.ok) { json(res, used.status, { error: used.error }); return true; }
    const job = Object.assign({ id, approvalId: minted.body.approval_id, state: 'queued', createdAt: new Date(now).toISOString(), result: null }, payload);
    await approvals.command(env, fetchImpl, ['SET', jobKey(env, id), JSON.stringify(job), 'NX']);
    await approvals.command(env, fetchImpl, ['LPUSH', queueKey(env), id]);
    json(res, 201, { job_id: id, approval_id: minted.body.approval_id, state: 'queued', draft_only: true });
    return true;
  } catch {
    json(res, 503, { error: 'store_unavailable' });
    return true;
  }
}

module.exports = { outputKey, OUTPUT_TYPES, answerHash, answerKey, validAnswer, ASK_KINDS, MAX_ANSWER, budgetState, extraKey, holdForOk, holdKey, lockKey, progressKey, readProgress, BUILDERS, CAP_NAME, DEFAULT_OPUS_ESTIMATE_USD, OPUS_ESTIMATE_NAME, validBuilder, DEFAULT_RUN_ESTIMATE_USD, PROTECTED, REPOS, RUN_ESTIMATE_NAME, capCheck, runEstimate, handleBuilder, jobKey, monthKey, queueKey, routeOf, runnerEnabled, validBranch };

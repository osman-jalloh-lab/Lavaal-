// api/ops/_os_costs.js — what the OS really spends, so the Build page's budget is real data, not a flat guess.
//
// Three kinds of spend, kept apart:
//   chat_real   Grok / DeepSeek steps priced from the token counts the provider returned, at its published rates.
//   chat_est    a chat step whose provider returned no token count: the flat estimate, labelled as an estimate.
//   build_est   a build run on an API key (pay per use): the flat run estimate, labelled as an estimate.
// Builds on Osman's own Claude Code or Codex plan login cost nothing extra per run. They are counted (build_plan_runs)
// and, when the CLI reports it, their API-price equivalent (build_plan_equiv), but never charged against the budget.
'use strict';
const approvals = require('./_approvals');

// USD per 1M tokens: [input, cached input, output]. Published rates, checked 28 Nov 2026:
//   xAI       https://docs.x.ai/developers/pricing           (short-context rates)
//   DeepSeek  https://api-docs.deepseek.com/quick_start/pricing/  (PEAK rates, so a cost is never under-counted)
//   Hermes    https://openrouter.ai/api/v1/models (live list). OpenRouter also returns the billed cost per answer, which
//             wins over this table whenever it is there.
// A model not listed here has no real price: its step is charged the flat estimate and labelled as one.
const PRICES = Object.freeze({
  grok: Object.freeze({ 'grok-4.7': [2, 0.5, 6], 'grok-4.6': [2, 0.5, 6], 'grok-4.5': [2, 0.3, 6], 'grok-4.3': [1.25, 0.2, 2.5] }),
  deepseek: Object.freeze({ 'deepseek-flash': [0.3, 0.006, 1.2], 'deepseek-v4-flash': [0.3, 0.006, 1.2], 'deepseek-v4-pro': [1.32, 0.044, 3.96] }),
  hermes: Object.freeze({ 'nousresearch/hermes-4-405b': [1, 1, 3] }),
});
const PRICES_CHECKED = '2026-11-28';

// Real cost of one call from its token counts (the shape _harness_telemetry.normalizeUsage returns), or null.
function costFromUsage(harness, model, usage) {
  // The provider's own billed amount (OpenRouter) is the real number; the price table is the fallback.
  if (usage && typeof usage.billedUsd === 'number' && Number.isFinite(usage.billedUsd) && usage.billedUsd >= 0) return Math.round(usage.billedUsd * 1e6) / 1e6;
  const table = PRICES[harness];
  const p = table && table[String(model || '').toLowerCase()];
  if (!p || !usage) return null;
  const input = Number.isFinite(usage.inputTokens) ? usage.inputTokens : null;
  const output = Number.isFinite(usage.outputTokens) ? usage.outputTokens : null;
  if (input === null && output === null) return null;
  const cached = Math.min(Number.isFinite(usage.cachedInputTokens) ? usage.cachedInputTokens : 0, input || 0);
  const usd = (((input || 0) - cached) * p[0] + cached * p[1] + (output || 0) * p[2]) / 1e6;
  return Math.round(usd * 1e6) / 1e6;
}

const FIELDS = Object.freeze(['chat_real', 'chat_est', 'build_est', 'build_plan_runs', 'build_plan_equiv']);
function month(now) { return new Date(now || Date.now()).toISOString().slice(0, 7); }
function detailKey(env, field, now) { return approvals.rootFor(env) + 'builder-spend-detail:' + month(now) + ':' + field; }

async function record(call, env, field, amount, now) {
  if (!FIELDS.includes(field) || !Number.isFinite(amount) || amount === 0) return;
  try { await call(['INCRBYFLOAT', detailKey(env, field, now), String(amount)]); } catch { /* the total still holds */ }
}

async function detail(call, env, now) {
  const out = {};
  for (const f of FIELDS) {
    let v = 0;
    try { v = Number(await call(['GET', detailKey(env, f, now)]) || 0); } catch { v = 0; }
    out[f] = Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0;
  }
  return out;
}

module.exports = { FIELDS, PRICES, PRICES_CHECKED, costFromUsage, detail, detailKey, record };

// Provider-reported usage only. No fabricated dollar amounts or subscription equivalence.
'use strict';

function nonnegative(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function normalizeUsage(harness, body) {
  const raw = body && body.usage;
  if (!raw || typeof raw !== 'object') return null;
  let input = null, output = null, cached = null;
  if (harness === 'claude') {
    input = nonnegative(raw.input_tokens);
    output = nonnegative(raw.output_tokens);
    cached = nonnegative(raw.cache_read_input_tokens);
    // Anthropic splits cached reads from uncached input; don't sum these into input.
  } else if (harness === 'codex' || harness === 'deepseek' || harness === 'grok' || harness === 'hermes') {
    input = nonnegative(raw.prompt_tokens);
    output = nonnegative(raw.completion_tokens);
    cached = nonnegative(raw.prompt_tokens_details && raw.prompt_tokens_details.cached_tokens);
  } else {
    return null;
  }
  if (input === null && output === null && cached === null) return null;
  // OpenRouter (Hermes) reports what it actually billed for the call, in USD. Other providers do not.
  const billed = harness === 'hermes' && typeof raw.cost === 'number' && Number.isFinite(raw.cost) && raw.cost >= 0 ? raw.cost : null;
  return {
    source: 'provider_response',
    inputTokens: input,
    outputTokens: output,
    cachedInputTokens: cached,
    // Null unless the provider itself reported the billed amount: a usage count does not prove billed cost.
    billedUsd: billed,
    billedUsdStatus: billed === null ? 'not_available' : 'provider_billed',
  };
}

module.exports = { normalizeUsage };

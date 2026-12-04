'use strict';

const crypto = require('crypto');
const { normalizeContactPhone } = require('./phone');
const { createHandoffTransport, HANDOFF_FALLBACK } = require('./handoff-transport');
const FIELDS = [
  'inquiryType', 'name', 'phone', 'email', 'country', 'company', 'subject',
  'message', 'preferredResponse', 'productOrService', 'model', 'quantity',
  'budget', 'deliveryLocation', 'timeline', 'orderNumber', 'issueDescription',
  'installationType', 'projectDescription',
];
const TYPES = [
  'sales-quotation', 'product-availability', 'equipment-procurement',
  'routers-networking', 'servers-infrastructure', 'computers-workstations',
  'fiber-optic', 'structured-cabling', 'installation-services',
  'customer-support', 'technical-support', 'existing-order', 'partnership',
  'general-inquiry', 'other',
];
const COUNTRIES = [
  'Sierra Leone', 'Guinea', 'Guinea-Bissau', 'Liberia', 'Other West Africa', 'Other',
];
const SESSION_TTL = 30 * 60 * 1000;
const CONSENT_TTL = 2 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function token() {
  return crypto.randomBytes(32).toString('hex');
}

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function equal(left, right) {
  return typeof left === 'string' && typeof right === 'string'
    && Buffer.byteLength(left) === Buffer.byteLength(right)
    && crypto.timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function requireOpaque(value, code) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail(code);
}

function requireEvent(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) fail('event');
}

function normalizeFields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(key => !FIELDS.includes(key))) fail('invalid_fields');
  const draft = {};
  for (const key of FIELDS) {
    const value = input[key] === undefined ? '' : input[key];
    const maxLength = key === 'message' ? 2000 : 300;
    if (typeof value !== 'string' || value.length > maxLength
        || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) fail('invalid_fields');
    draft[key] = value.trim();
  }
  return draft;
}

function normalize(input) {
  const draft = normalizeFields(input);
  if (draft.name.length < 2 || draft.name.length > 100
      || !normalizeContactPhone(draft.phone)) fail('invalid_contact');
  if (draft.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email)) fail('invalid_email');
  if (draft.inquiryType && !TYPES.includes(draft.inquiryType)) fail('invalid_type');
  if (draft.preferredResponse && !['email', 'phone'].includes(draft.preferredResponse)) fail('invalid_response');
  if (draft.country && !COUNTRIES.includes(draft.country)) fail('invalid_country');
  draft.phone = normalizeContactPhone(draft.phone);
  return draft;
}

// Retain bounded recent turns, while preserving the first commercial mention of
// each kind plus its latest mentions for the whole session. No model call is involved in the summary.
function recentHistory(history) {
  let budget = 12000;
  return (history || []).filter(turn => ['user', 'assistant'].includes(turn.role)).slice(-24).reverse().map(turn => {
    const text = String(turn.text || '').slice(0, Math.min(2000, budget));
    budget -= text.length;
    return { role: turn.role, text };
  }).filter(turn => turn.text).reverse();
}
function assistantMentions(text, previous = {}) {
  const mentions = { ...previous };
  const months = '(?:Jan(?:uary|vier)?|Feb(?:ruary)?|févr(?:ier)?|Mar(?:ch|s)?|Apr(?:il)?|avr(?:il)?|May|mai|Jun(?:e)?|juin|Jul(?:y)?|juil(?:let)?|Aug(?:ust)?|août|Sep(?:tember|tembre)?|Oct(?:ober|obre)?|Nov(?:ember|embre)?|Dec(?:ember)?|déc(?:embre)?)';
  const patterns = {
    price: /(?:[$€£]\s*\d|\b(?:USD|SLE|SLL|GNF|LRD|EUR|GBP)\s*\d|\d[\d,.]*\s*(?:[$€£]|(?:dollars?|euros?|pounds?|USD|SLE|SLL|GNF|LRD|EUR|GBP)\b)|\b(?:price|prices|pricing|cost|prix|coût|prayz)\b)/i,
    stock: /\b(?:stock|availability|available|ready to ship|disponible|stok)\b/i,
    date: new RegExp('\\b(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?|' + months + '\\s+\\d{1,4}|\\d{1,2}\\s+' + months + '|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|today|tomorrow|next week|within \\d+ (?:hours?|days?|weeks?)|\\d+[-–]\\d+ (?:days?|weeks?))\\b', 'i'),
  };
  for (const [kind, pattern] of Object.entries(patterns)) {
    const quotes = mentions[kind] ? mentions[kind].split(' | ') : [];
    for (const line of String(text || '').split(/(?<=[.!?])\s+|\n/)) {
      const match = pattern.exec(line);
      if (!match) continue;
      const quote = line.slice(Math.max(0, match.index - 60), match.index + 180).replace(/\s+/g, ' ').slice(0, 220);
      if (!quotes.includes(quote)) quotes.push(quote);
    }
    if (quotes.length) mentions[kind] = (quotes.length > 3 ? [quotes[0], ...quotes.slice(-2)] : quotes).join(' | ');
  }
  return mentions;
}
function sessionMentions(context = {}) {
  return context.assistantMentions || (context.history || []).filter(turn => turn.role === 'assistant')
    .reduce((all, turn) => assistantMentions(turn.text, all), {});
}
function trustedPageUrl(value, origins) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && origins.includes(url.origin) ? url.href : '';
  } catch { return ''; }
}
function handoffPayload(input, time, context = {}, pageUrl = '') {
  if (input.consent !== true) fail('privacy_consent');
  const fields = normalizeFields(input.fields);
  if (!fields.name || fields.name.length > 100
      || !/[\p{L}]/u.test(fields.name)
      || !['customer-support', 'quote-request'].includes(fields.inquiryType)
      || !fields.productOrService || !fields.message) fail('invalid_fields');
  if (fields.preferredResponse === 'email') {
    if (fields.phone || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) fail('invalid_contact');
  } else if (fields.preferredResponse === 'phone') {
    if (fields.email || !normalizeContactPhone(fields.phone)) fail('invalid_contact');
  } else fail('invalid_response');
  if (fields.preferredResponse === 'phone') fields.phone = '+' + normalizeContactPhone(fields.phone).replace(/\D/g, '');
  const ownWords = String(input.ownWords || fields.productOrService).slice(-2400);
  const mentions = sessionMentions(context);
  const flags = Object.entries(mentions).map(([kind, quote]) => kind + ': "' + quote + '"').join('; ');
  const botSummary = ['Topic: ' + fields.productOrService.replace(/\s+/g, ' '),
    'Visitor request: ' + ownWords.replace(/\s+/g, ' ').slice(0, 400),
    flags ? 'Bot mentioned (verify with team): ' + flags : 'Bot mentioned no price, stock or date in the retained session.'].join('\n');
  const stamp = zone => new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'medium', timeStyle: 'long' }).format(new Date(time));
  return {
    name: fields.name, whatsapp: fields.phone, email: fields.email,
    country: String(input.country || '').slice(0, 300), city: String(input.city || '').slice(0, 300),
    organisation: String(input.organisation || '').slice(0, 300), topic: fields.productOrService,
    ownWords, botSummary,
    transcript: recentHistory(context.history).map(turn => (turn.role === 'user' ? 'Visitor: ' : 'Assistant: ') + turn.text).join('\n').slice(-6000),
    timeCT: stamp('America/Chicago'), timeGMT: stamp('Africa/Freetown'),
    preferredChannel: fields.email ? 'email' : 'whatsapp', consent: input.consent === true,
    pageUrl, sourcePage: 'chatbot',
    ...(fields.email ? { replyTo: fields.email } : {}),
    kind: 'chat-handoff', test: true, route: 'customer-success', owner: 'Alison',
    flag: fields.inquiryType === 'quote-request' ? 'Someone reached out wanting a quote for ' + fields.productOrService + '.' : 'Someone reached out wanting to talk to you about ' + fields.productOrService + '.',
    fields, summary: botSummary, createdAt: new Date(time).toISOString(),
    topicKnownFromChat: Boolean(input.topicKnownFromChat),
  };
}

function digestKey(draftId) {
  return hash('submission:' + draftId);
}

function compactProducts(products) {
  if (!Array.isArray(products)) return [];
  return products.slice(0, 24).map(product => ({
    id: product.id,
    name: product.name,
    brand: product.brand,
    family: product.family,
    categoryId: product.categoryId,
    options: product.options || [],
  }));
}

function compactNarrow(narrow) {
  if (!narrow || typeof narrow !== 'object') return null;
  const scope = {};
  for (const key of ['categoryId', 'brand', 'family', 'term', 'modelId']) {
    if (typeof narrow.scope?.[key] === 'string') scope[key] = narrow.scope[key];
  }
  const state = {
    level: narrow.level,
    scope,
    labels: Array.isArray(narrow.labels) ? narrow.labels.slice(0, 24) : [],
  };
  // Large slices are reconstructed from scope on the next turn. Truncating IDs
  // would silently restrict the catalogue choices to an arbitrary first page.
  if (Array.isArray(narrow.ids) && narrow.ids.length <= 200) state.ids = narrow.ids;
  return state;
}

function createService({ store, now = Date.now, salt, billing, alert = () => {}, transport, chat, previewDebug = false, previewLimits = false, handoffSink = 'test-store', handoffFetch = createHandoffTransport(), env = {}, runtime, trustedOrigins = [] }) {
  if (!store || typeof store.transaction !== 'function'
      || typeof salt !== 'string' || salt.length < 8 || salt.length > 256) fail('unconfigured');

  const liveHandoff = runtime !== 'preview' && env.VERCEL_ENV !== 'preview' && process.env.VERCEL_ENV !== 'preview' &&
    Boolean(env.CHAT_HANDOFF_WEBHOOK_URL && env.CHAT_HANDOFF_WEBHOOK_SECRET) && typeof handoffFetch === 'function';

  const hourMax = previewLimits ? 20 : 3;
  const dayMax = previewLimits ? 30 : 6;
  const turnMax = previewLimits ? 20 : 10;

  function transaction(operation) {
    return store.transaction(records => {
      const time = now();
      for (const [key, value] of records) {
        if (value.exp <= time) records.delete(key);
      }
      return operation(records, time);
    });
  }

  function increment(records, key, maximum, expires) {
    const counter = records.get(key) || { n: 0, exp: expires };
    if (counter.n >= maximum) fail('quota');
    counter.n++;
    records.set(key, counter);
  }

  function browserSession(records, id, proof, csrf, time) {
    requireOpaque(id, 'session');
    requireOpaque(proof, 'session');
    requireOpaque(csrf, 'csrf');
    const session = records.get('s:' + id);
    if (!session || session.exp <= time || !equal(session.proof, hash(proof))) fail('session');
    if (!equal(csrf, session.csrf)) fail('csrf');
    return session;
  }

  function currentDraft(records, session, id, draftId) {
    requireOpaque(draftId, 'draft');
    const draft = records.get('draft:' + draftId);
    if (!draft || draft.id !== id || session.draft !== draftId) fail('draft');
    return draft;
  }

  async function start(ip) {
    if (typeof ip !== 'string' || !ip.length || ip.length > 128) fail('invalid_ip');
    return transaction((records, time) => {
      const ipHash = crypto.createHmac('sha256', salt).update(ip).digest('hex');
      const hour = Math.floor(time / HOUR);
      const day = Math.floor(time / DAY);
      increment(records, 'h:' + ipHash + hour, hourMax, (hour + 1) * HOUR);
      increment(records, 'd:' + ipHash + day, dayMax, (day + 1) * DAY);
      const id = token();
      const proof = token();
      const csrf = token();
      records.set('s:' + id, { proof: hash(proof), csrf, turns: 0, exp: time + SESSION_TTL });
      return { sessionId: id, proof, csrf };
    });
  }

  async function draft(id, fields, eventId) {
    requireOpaque(id, 'session');
    requireEvent(eventId);
    const fieldsToStore = normalize(fields);
    return transaction((records, time) => {
      const session = records.get('s:' + id);
      if (!session) fail('session');
      const eventKey = 'event:' + id + ':' + eventId;
      const digest = hash(JSON.stringify(fieldsToStore));
      const previous = records.get(eventKey);
      if (previous) {
        if (previous.digest !== digest) fail('replay');
        return { draftId: previous.id };
      }
      if (session.draft && records.get('draft:' + session.draft)?.result) fail('already_consumed');
      const draftId = token();
      if (session.draft) records.delete('draft:' + session.draft);
      records.set('draft:' + draftId, {
        id, fields: fieldsToStore, digest, exp: Math.min(session.exp, time + SESSION_TTL),
      });
      session.draft = draftId;
      records.set(eventKey, { id: draftId, digest, exp: session.exp });
      return { draftId };
    });
  }

  async function review(id, proof, csrf, draftId) {
    return transaction((records, time) => {
      const session = browserSession(records, id, proof, csrf, time);
      const draft = currentDraft(records, session, id, draftId);
      if (draft.result) fail('draft');
      draft.consent = token();
      draft.consentExp = Math.min(time + CONSENT_TTL, session.exp);
      draft.bound = draft.digest;
      return {
        draftId, token: draft.consent, idempotencyKey: digestKey(draftId),
        summary: draft.fields, skipped: FIELDS.filter(key => !draft.fields[key]),
      };
    });
  }

  async function waitForConfirmation(draftId) {
    // Never retry transport. Briefly wait for an existing attempt; if it stalls,
    // freeze uncertain so a late acknowledgement cannot change its final result.
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5));
      const state = await transaction(records => {
        const draft = records.get('draft:' + draftId);
        return draft ? { pending: draft.pending, result: draft.result } : null;
      });
      if (!state) return { status: 'uncertain' };
      if (!state.pending) return state.result;
    }
    return transaction(records => {
      const draft = records.get('draft:' + draftId);
      if (draft) draft.pending = false;
      return draft?.result || { status: 'uncertain' };
    });
  }

  async function confirm(id, proof, csrf, draftId, consent, key, privacyConsent) {
    requireOpaque(consent, 'consent');
    requireOpaque(key, 'draft');
    if (privacyConsent !== true) fail('privacy_consent');
    const reservation = await transaction((records, time) => {
      const session = browserSession(records, id, proof, csrf, time);
      const draft = currentDraft(records, session, id, draftId);
      if (key !== digestKey(draftId)) fail('draft');
      if (draft.result) return { result: draft.result, pending: draft.pending };
      if (!equal(consent, draft.consent) || draft.consentExp <= time
          || draft.bound !== draft.digest) fail('consent');
      increment(records, 'sub:' + Math.floor(time / DAY), 20, (Math.floor(time / DAY) + 1) * DAY);
      // Commit before I/O: a crash can never authorize another send.
      draft.consent = '';
      draft.result = { status: 'uncertain' };
      draft.pending = true;
      return { fields: draft.fields };
    });
    if (reservation.result) {
      return reservation.pending ? waitForConfirmation(draftId) : reservation.result;
    }
    let result = { status: 'uncertain' };
    try {
      const response = await transport(reservation.fields, key);
      if (response.ok && (await response.json()).ok === true) result = { status: 'accepted' };
    } catch {
      // Delivery may already have happened. Keep uncertain, without an auto retry.
    }
    return transaction(records => {
      const draft = records.get('draft:' + draftId);
      if (!draft) return { status: 'uncertain' };
      if (draft.pending) {
        draft.result = result;
        draft.pending = false;
      }
      return draft.result;
    });
  }

  function verifiedBill(time) {
    const bill = billing && billing();
    const month = new Date(time).toISOString().slice(0, 7);
    if (!bill || bill.enforced !== true || !Number.isSafeInteger(bill.asOf)
        || bill.publicBypass !== false || !Number.isSafeInteger(bill.allInCents)
        || bill.allInCents < 0 || time - bill.asOf > 60000 || bill.asOf > time
        || bill.month !== month) fail('billing_unverified');
    return bill;
  }

  async function turn(id, proof, eventId, reserveCents, csrf, text, request = {}) {
    if (text !== undefined) return chatTurn(id, proof, eventId, csrf, text, request);
    // Retain A1 reservation-only semantics solely for the existing mock tests.
    if (store.kind !== 'mock') fail('fields');
    requireEvent(eventId);
    if (!Number.isSafeInteger(reserveCents) || reserveCents <= 0) fail('cost');
    return transaction((records, time) => {
      const session = browserSession(records, id, proof, csrf, time);
      const eventKey = 'turn:' + id + ':' + eventId;
      if (records.has(eventKey)) return records.get(eventKey).result;
      if (session.turns >= turnMax) fail('quota');
      const bill = verifiedBill(time);
      const monthKey = 'cost:' + bill.month;
      const date = new Date(time);
      const ledger = records.get(monthKey) || {
        n: 0, exp: Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1),
      };
      const total = ledger.n + bill.allInCents + reserveCents;
      if (total > 2500) fail('cost_cap');
      // Retain reservations even when reported billing includes them. This may
      // stop early; the fake ledger is not evidence of vendor cap enforcement.
      ledger.n += reserveCents;
      records.set(monthKey, ledger);
      session.turns++;
      if (total >= 2000 && !ledger.alerted) {
        ledger.alerted = true;
        try { alert({ threshold: 80 }); } catch { /* No outbound alert in A1. */ }
      }
      const result = { allowed: true };
      records.set(eventKey, { result, exp: session.exp });
      return result;
    });
  }

  // Explicit injection only: createHandler() never installs a live fetch transport.
  async function chatTurn(id, proof, eventId, csrf, text, request) {
    requireEvent(eventId);
    if (typeof text !== 'string' || text.length > 2000) fail('fields');
    const { respond } = require('./responder');
    const { shouldSkipModel, buildMessages, respondWithLlm } = require('./llm-responder');
    const { reservationCents, SpendCapError } = require('./llm-gateway');
    const eventKey = 'turn:' + id + ':' + eventId;
    const digest = hash(text);
    // Determine whether this turn submits a handoff before reserving it. The
    // reservation checks again so a concurrent context change cannot bypass it.
    const handoff = await transaction((records, time) => {
      const session = browserSession(records, id, proof, csrf, time);
      return Boolean(respond(text, session.context || {}, request).handoffPayload);
    });
    if (handoff && request.verifyHandoff) await request.verifyHandoff();
    const reservation = await transaction((records, time) => {
      const session = browserSession(records, id, proof, csrf, time);
      const previous = records.get(eventKey);
      if (previous) {
        if (previous.privacyConsentRequired && request.privacyConsent !== true) fail('privacy_consent');
        if (previous.digest !== digest) fail('replay');
        if (!previous.result) fail('turn_pending');
        return { result: previous.result };
      }
      if (session.turns >= turnMax) fail('quota');
      const context = session.context || {};
      if (!text.trim() && !['handoff-location', 'handoff-organisation'].includes(context.awaiting)) fail('fields');
      const rule = respond(text, context, request);
      if (rule.handoffPayload && request.verifyHandoff && !handoff) fail('turn_pending');
      const skip = shouldSkipModel(rule);
      if (!skip && typeof chat !== 'function') fail('unconfigured');
      const estimate = skip ? 0 : reservationCents(buildMessages(text, rule, context));
      const date = new Date(time);
      const monthKey = 'cost:' + date.toISOString().slice(0, 7);
      const ledger = records.get(monthKey) || { n: 0, exp: Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 2, 1) };
      // Read the shared ledger in this transaction on every turn: an earlier
      // request or another instance may have consumed the remaining budget.
      if (ledger.n + estimate > 2500 || ledger.n >= 2500) throw new SpendCapError();
      const spent = ledger.n;
      ledger.n += estimate;
      const notify = ledger.n >= 2000 && !ledger.alerted;
      if (notify) ledger.alerted = true;
      records.set(monthKey, ledger);
      session.turns++;
      records.set(eventKey, { digest, privacyConsentRequired: Boolean(rule.handoffPayload), exp: session.exp });
      return { rule, skip, context, estimate, monthKey, spent, reserved: ledger.n, notify };
    });
    if (reservation.result) return reservation.result;
    // Side effects run only after the store commits, never inside a retried CAS.
    if (reservation.notify) {
      try { await alert({ threshold: 80 }); } catch { /* Alert failure cannot reopen the budget. */ }
    }
    if (!reservation.skip) console.info('CHAT_SPEND', JSON.stringify({
      month: reservation.monthKey.slice(5), n: reservation.spent,
      estimate: reservation.estimate, reserved: reservation.reserved,
    }));
    let response;
    try {
      response = reservation.skip ? reservation.rule : await respondWithLlm(text, { session: reservation.context, chat });
    } catch (error) {
      // Gateway accounts for every attempt; unknown failures keep the reservation.
      response = { costUsd: error.costUsd, text: "I couldn't complete that reply. You can reach us at support@lavaall.com." };
    }
    const result = { text: response.text };
    if (Array.isArray(response.chips)) result.chips = response.chips.slice(0, 6);
    if (response.reset) result.reset = true;
    if (previewDebug && process.env.VERCEL_ENV !== 'production') result.debug = {
      model: ['deepseek-flash', 'openai/gpt-4o-mini'].includes(response.llmModel) ? response.llmModel : null,
      provider: ['deepseek', 'gateway'].includes(response.llmProvider) ? response.llmProvider : null,
      skipped: reservation.skip || response.llmSkipped || null,
    };
    const completion = await transaction((records, time) => {
      let delivery, receiptKey;
      const event = records.get(eventKey);
      if (!event) fail('session');
      if (response.handoffPayload) {
        if (request.privacyConsent !== true) fail('privacy_consent');
        event.privacyConsentRequired = true;
        const pageUrl = trustedPageUrl(request.pageUrl, trustedOrigins);
        const payload = handoffPayload(response.handoffPayload, time, reservation.context, pageUrl);
        receiptKey = 'handoff-receipt:' + id + ':' + (reservation.context.handoffId || eventId);
        const previousReceipt = records.get(receiptKey);
        if (previousReceipt) {
          result.handoff = previousReceipt.receipt;
          if (previousReceipt.receipt.test !== true && previousReceipt.receipt.status !== 'received') {
            result.text = HANDOFF_FALLBACK;
          }
        } else if (liveHandoff) {
          // Reserve one attempt before I/O; duplicate turns cannot send again.
          // Do not claim receipt until the router returns 2xx with ok:true.
          const receiptText = result.text;
          result.text = HANDOFF_FALLBACK;
          result.handoff = { status: 'uncertain', test: false, route: payload.route };
          delivery = { ...payload, test: false, action: 'chat-handoff', secret: env.CHAT_HANDOFF_WEBHOOK_SECRET, receiptText };
        } else if (handoffSink === 'test-store') {
          const sink = 'test-handoff:' + token();
          records.set(sink, { payload, exp: time + DAY });
          result.handoff = { status: 'received', test: true, route: payload.route };
          if (result.debug) result.debug.handoff = { sink, payload };
        }
        if (result.handoff && !previousReceipt) records.set(receiptKey, { receipt: result.handoff, exp: time + DAY });
      }
      const ledger = records.get(reservation.monthKey);
      if (!reservation.skip && Number.isFinite(response.costUsd) && response.costUsd >= 0) {
        const actual = Math.ceil(response.costUsd * 100 * 1000000) / 1000000;
        // Replace the reservation with usage cost (or conservative uncertain cost).
        ledger.n = Math.ceil((ledger.n - reservation.estimate + actual) * 1000000) / 1000000;
      }
      event.result = result;
      const session = records.get('s:' + id);
      if (session) {
        const blockedHandoff = (response.events || []).includes('handoff-intake')
          && (response.events || []).some(event => event === 'refused-injection' || event.startsWith('blocked-sensitive:'));
        const safeUserText = blockedHandoff || response.sensitiveBlocked ? '' : text;
        const model = response.lastModel && { name: response.lastModel.name, options: response.lastModel.options || [], family: response.lastModel.family, id: response.lastModel.id };
        session.context = {
          lastUser: safeUserText,
          lastLanguage: response.language,
          lastQty: response.fields?.quantity || (!response.reset && session.context?.lastQty) || null,
          slots: response.slots || (!response.reset && session.context?.slots) || null,
          pendingSamsung: response.pendingSamsung || null,
          lastProducts: compactProducts(Array.isArray(response.lastProducts) ? response.lastProducts : (!response.reset && session.context && session.context.lastProducts) || []),
          lastFamily: response.lastFamily || (!response.reset && session.context && session.context.lastFamily) || null,
          lastModel: Object.hasOwn(response, 'lastModel') ? model || null : (!response.reset && session.context && session.context.lastModel) || null,
          awaiting: response.awaiting || null,
          narrow: Object.hasOwn(response, 'narrow') ? compactNarrow(response.narrow) : (!response.reset && session.context?.narrow) || null,
          lastTopic: response.lastTopic || null,
          formDraft: response.formDraft || null,
          handoffDraft: response.handoffDraft || null,
          handoffId: response.handoffDraft ? session.context?.handoffId || token() : null,
          selectedVariant: Object.hasOwn(response, 'selectedVariant') ? response.selectedVariant || null : (!response.reset && session.context?.selectedVariant) || null,
          history: recentHistory([...(session.context?.history || []), { role: 'user', text: safeUserText }, { role: 'assistant', text: result.text }]),
          assistantMentions: assistantMentions(result.text, sessionMentions(session.context)),
        };
      }
      return { result, delivery, receiptKey };
    });
    const { result: completed, delivery, receiptKey } = completion;
    if (delivery) {
      const { receiptText, ...requestBody } = delivery;
      const requestId = token();
      let status = 'uncertain';
      let httpStatus = 'network';
      const started = Date.now();
      try {
        // One attempt, no retries: Apps Script may already have delivered.
        const sent = await handoffFetch(env.CHAT_HANDOFF_WEBHOOK_URL, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
        });
        httpStatus = Number.isFinite(sent && sent.status) ? sent.status : 'network';
        let body = null;
        try { body = await sent.json(); } catch { body = null; }
        if (sent && sent.ok && body && body.ok === true) status = 'received';
      } catch (error) {
        // Leave delivery uncertain and do not retry: it may already have arrived.
        httpStatus = error?.name === 'AbortError' ? 'timeout' : 'network';
      }
      console.info('CHAT_HANDOFF', JSON.stringify({ id: requestId, status: httpStatus, ms: Date.now() - started }));
      return transaction(records => {
        const event = records.get(eventKey);
        if (event?.result) {
          event.result.handoff.status = status;
          if (status === 'received' && receiptText) {
            event.result.text = receiptText;
            const session = records.get('s:' + id);
            const history = session && session.context && session.context.history;
            const last = Array.isArray(history) && history.length ? history[history.length - 1] : null;
            if (last && last.role === 'assistant') last.text = receiptText;
          }
        }
        const receipt = records.get(receiptKey);
        if (receipt) receipt.receipt.status = status;
        return event?.result || completed;
      });
    }
    if (completed.debug?.handoff) {
      const { sink, payload } = completed.debug.handoff;
      console.info('TEST_HANDOFF', JSON.stringify({
        id: sink, route: payload.route, topicKnownFromChat: Boolean(payload.topicKnownFromChat),
        hasPhone: Boolean(payload.fields.phone), hasEmail: Boolean(payload.fields.email),
      }));
    }
    return completed;
  }

  return { start, draft, review, confirm, turn };
}

module.exports = { createService, normalize, handoffPayload, FIELDS, TYPES, equal, requireOpaque, HANDOFF_FALLBACK };

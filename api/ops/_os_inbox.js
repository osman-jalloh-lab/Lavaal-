// api/ops/_os_inbox.js — the /os Inbox: the business Gmail inbox (OPS_GMAIL_FROM), sorted into piles. Read-only.
// Underscore-prefixed, so Vercel does not treat it as a function.
//
// GET /ops/os/inbox (founder sign-in, agents refused) lists recent inbox threads through the existing
// OPS_GMAIL_* refresh token and sorts each one into a pile by plain, visible rules. Nothing is sent, labelled,
// archived or marked read. Mail text is untrusted: it is length-capped here and escaped by the client.
// Cached for 60 seconds per instance so reloading /os does not hammer Gmail. Never logs mail or tokens.

const { json, looksLikeAgentRequest, queryOf } = require('./_lib');
const { readLiveSession } = require('./_signin_hardening');
const gmail = require('./_gmail');
const osGoogle = require('./_os_google');

const CACHE_MS = 60 * 1000;
const MAX_THREADS = 20;
const PILES = Object.freeze([
  { id: 'reply', label: 'Reply today' },
  { id: 'sales', label: 'Sales and quotes' },
  { id: 'hiring', label: 'Hiring' },
  { id: 'security', label: 'Security' },
  { id: 'updates', label: 'Updates' },
  { id: 'other', label: 'Everything else' },
]);

let cache = null;

function isOsInboxRequest(req) {
  const q = queryOf(req);
  const area = String((Array.isArray(q.area) ? q.area[0] : q.area) || '');
  const pathOnly = String(req.url || '').split('?')[0];
  return /(^|\/)os\/inbox\/?$/.test(area) || /\/ops\/os\/inbox\/?$/.test(pathOnly);
}

function clip(value, max) {
  return String(value || '').replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, max);
}

// First matching rule wins. Order matters: security alerts before updates, real people before newsletters.
function pileFor(t) {
  const from = String(t.from || '').toLowerCase();
  const text = `${t.subject || ''} ${t.snippet || ''}`.toLowerCase();
  const automated = /no-?reply|do-?not-?reply|notifications?@|newsletter|mailer|updates?@|news@|marketing@|info@.*(mailchimp|hubspot)/.test(from);
  if (/security alert|sign-?in|new device|verification code|password|2-step|suspicious|unusual activity/.test(text)) return 'security';
  if (/\b(rfq|quote|quotation|price|pricing|order|purchase|invoice|proforma|po\b|supplier|stock|delivery)\b/.test(text)) return 'sales';
  if (/\b(cv|resume|résumé|application|applicant|job|vacancy|interview|salonehire|saloneworks|hiring)\b/.test(text)) return 'hiring';
  if (automated) return 'updates';
  if (t.unread) return 'reply';
  return 'other';
}

function toItem(t) {
  return {
    id: clip(t.gmailThreadId, 40),
    from: clip(t.from, 160),
    to: clip(t.to, 200),
    subject: clip(t.subject, 200) || '(no subject)',
    snippet: clip(t.snippet, 240),
    unread: Boolean(t.unread),
    receivedAt: Number(t.receivedAt) || 0,
    pile: pileFor(t),
  };
}

// The account connected with "Connect Google" in /os (support@lavaall.com), read with its own token.
// box: 'inbox' or 'sent' (Outreach shows what Osman sent).
async function listWithToken(token, fetchImpl, box) {
  const get = async (path) => {
    const res = await fetchImpl(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error('gmail');
    return res.json();
  };
  const list = await get(`threads?maxResults=${MAX_THREADS}&q=${encodeURIComponent(box === 'sent' ? 'in:sent' : 'in:inbox')}`);
  const out = [];
  for (const t of (Array.isArray(list.threads) ? list.threads : []).slice(0, MAX_THREADS)) {
    const data = await get(`threads/${encodeURIComponent(t.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`);
    const msgs = Array.isArray(data.messages) ? data.messages : [];
    const last = msgs[msgs.length - 1] || {};
    const headers = (last.payload && last.payload.headers) || [];
    const h = (n) => { const x = headers.find((y) => String(y.name).toLowerCase() === n); return x ? x.value : ''; };
    out.push({ gmailThreadId: data.id || t.id, from: h('from'), to: h('to'), subject: h('subject') || '(no subject)', snippet: data.snippet || '',
      unread: msgs.some((m) => Array.isArray(m.labelIds) && m.labelIds.includes('UNREAD')), receivedAt: Number(last.internalDate) || Date.parse(h('date')) || 0 });
  }
  return out;
}

async function loadInbox(opts) {
  const now = (opts && opts.now) || Date.now();
  const box = opts && opts.box === 'sent' ? 'sent' : 'inbox';
  const ck = (via) => `${via}:${box}`;
  const env = (opts && opts.env) || process.env;
  const fetchImpl = (opts && opts.fetchImpl) || globalThis.fetch;
  if (!(opts && opts.listThreads)) {
    let conn = null;
    try { conn = await osGoogle.accessToken(env, fetchImpl); } catch { conn = null; }
    if (conn) {
      if (cache && cache.via === ck('google') && now - cache.at < CACHE_MS && !(opts && opts.fresh)) return cache.value;
      const threads = await listWithToken(conn.token, fetchImpl, box);
      const value = { connected: true, via: 'google', box, mailbox: clip(conn.record.email, 120), mailboxVerified: true, piles: PILES,
        items: threads.map(toItem).sort((a, b) => b.receivedAt - a.receivedAt), fetchedAt: now };
      cache = { at: now, via: ck('google'), value };
      return value;
    }
  }
  const configured = opts && opts.configured !== undefined ? opts.configured : gmail.gmailConfigured();
  if (!configured) {
    return { connected: false, mailbox: '', piles: PILES, items: [], message: 'Gmail is not connected on this deployment (OPS_GMAIL_* are not all set).' };
  }
  if (cache && cache.via === ck('keys') && now - cache.at < CACHE_MS && !(opts && opts.fresh)) return cache.value;
  const list = (opts && opts.listThreads) || gmail.listGmailThreads;
  const profile = (opts && opts.readProfile) || gmail.readGmailProfile;
  const threads = await list({ max: MAX_THREADS, box });
  // Show the account Google says the key reads, so Osman can confirm it is the right inbox.
  let account = '';
  try { account = clip((await profile()).emailAddress, 120); } catch { account = ''; }
  const fromAddress = clip(gmail.gmailFromAddress(), 120);
  const value = {
    connected: true,
    box,
    mailbox: account || fromAddress,
    mailboxVerified: Boolean(account),
    mailboxMatchesFrom: Boolean(account) && account === fromAddress,
    piles: PILES,
    items: threads.map(toItem).sort((a, b) => b.receivedAt - a.receivedAt),
    fetchedAt: now,
  };
  cache = { at: now, via: ck('keys'), value };
  return value;
}

async function handleOsInbox(req, res, opts) {
  if (!isOsInboxRequest(req)) return false;
  if (looksLikeAgentRequest(req)) { json(res, 403, { error: 'agent_denied' }); return true; }
  const session = opts && opts.session !== undefined ? opts.session : await readLiveSession(req);
  if (!session || !session.email) { json(res, 401, { error: 'sign_in_required' }); return true; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { json(res, 405, { error: 'method_not_allowed' }); return true; }
  try {
    const q = queryOf(req);
    json(res, 200, await loadInbox(Object.assign({ fresh: q.fresh === '1', box: q.box === 'sent' ? 'sent' : 'inbox' }, opts || {})));
  } catch {
    json(res, 502, { error: 'gmail_unavailable', message: 'Gmail did not answer. Try again in a minute.' });
  }
  return true;
}

function resetOsInbox() { cache = null; }

module.exports = { PILES, handleOsInbox, isOsInboxRequest, loadInbox, pileFor, resetOsInbox, toItem };

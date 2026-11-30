/* LAVAALL OS (/os) shell. Served from /os/app.js. No inline handlers: the CSP is script-src 'self'.
   Views register with OS.registerView(id, { render(ctx) -> html, mount(root, ctx), unmount() }). */
(function () {
  'use strict';

  var OS = (window.OS = window.OS || {});
  var doc = document;

  function $(sel, root) { return (root || doc).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var ICONS = {
    home: '<rect x="3" y="3" width="7" height="9"/><rect x="14" y="3" width="7" height="5"/><rect x="14" y="12" width="7" height="9"/><rect x="3" y="16" width="7" height="5"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    scale: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    timer: '<path d="M10 2h4"/><path d="m12 14 3-3"/><circle cx="12" cy="14" r="8"/>',
    notes: '<path d="M2 6h4M2 10h4M2 14h4M2 18h4"/><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9.5 8h5M9.5 12H16M9.5 16H14"/>',
    brain: '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="12" r="2.5"/><circle cx="19" cy="12" r="2.5"/><circle cx="12" cy="19" r="2.5"/><path d="m10.4 6.9-3.8 3.2M13.6 6.9l3.8 3.2M7.5 12h9M6.6 13.9l3.8 3.2M17.4 13.9l-3.8 3.2"/>',
    council: '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
    spend: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    settings: '<path d="M4 7h16"/><circle cx="9" cy="7" r="2"/><path d="M4 17h16"/><circle cx="15" cy="17" r="2"/>',
    command: '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    theme: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    sunrise: '<path d="M12 2v8"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/>',
    chev: '<path d="m9 18 6-6-6-6"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
    fit: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    build: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    harness: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/><path d="M16 8h2a3 3 0 0 1 3 3v1M8 16H6a3 3 0 0 1-3-3v-1"/>'
  };
  function icon(name) {
    return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  // id, label, icon, shortcut hint, key after "g", crumb, one-line purpose, data source key
  var NAV = [
    { id: 'home', label: 'Home', icon: 'home', hint: 'G H', key: 'h', about: 'What needs you today.', src: null },
    { id: 'build', label: 'Build', icon: 'build', hint: 'G U', key: 'u', about: 'What Claude and the agents are building, and what waits on you.', src: 'build' },
    { id: 'progress', label: 'Progress', icon: 'timer', hint: 'G P', key: 'p', about: 'Goals for the week, month and quarter.', src: null },
    { id: 'recap', label: 'End of day', icon: 'sunrise', hint: 'G E', key: 'e', about: 'What every agent did today, what is blocked, and your own recap.', src: 'recap' },
    { id: 'saved', label: 'Saved memory', icon: 'brain', hint: 'G M', key: 'm', about: 'Things you asked the OS to remember.', src: null },
    { id: 'desks', label: 'Desks', icon: 'users', hint: 'G D', key: 'd', about: 'The desks, their rules and routines.', src: 'desks' },
    { id: 'talk', label: 'Desk chats', icon: 'council', hint: 'G T', key: 't', about: 'One-on-one chats with the desks.', src: null },
    { id: 'calendar', label: 'Calendar', icon: 'timer', hint: 'G K', key: 'k', about: 'Your Google calendar.', src: null },
    { id: 'inbox', label: 'Inbox', icon: 'inbox', hint: 'G I', key: 'i', about: 'Business Gmail sorted into piles. Read-only.', src: null },
    { id: 'decisions', label: 'Decisions', icon: 'scale', hint: 'G J', key: 'j', about: 'Decision log with Jev scores.', src: 'decisions' },
    { id: 'outreach', label: 'Outreach', icon: 'send', hint: 'G O', key: 'o', about: 'Leads by stage. View only; nothing is sent from here.', src: 'outreach' },
    { id: 'routines', label: 'Routines', icon: 'timer', hint: 'G R', key: 'r', about: 'Schedules, last runs and health.', src: 'routines' },
    { id: 'notes', label: 'Notes', icon: 'notes', hint: 'G N', key: 'n', about: 'Founder notes.', src: 'notes' },
    { id: 'brain', label: 'Brain', icon: 'brain', hint: 'G B', key: 'b', about: 'How desks, rules, skills, routines and decisions connect.', src: 'desks' },
    { id: 'council', label: 'Review rounds', icon: 'council', hint: 'G C', key: 'c', about: 'Drafter and reviewer rounds, read from stored records.', src: 'council' },
    { id: 'roundtable', label: 'AI council', icon: 'council', hint: 'G X', key: 'x', about: 'Bring a new business or idea: a market scout, an operator and a skeptic debate it, then a chair writes the plan.', src: null },
    { id: 'settings', label: 'Settings', icon: 'settings', hint: 'G ,', key: ',', about: 'Connection status. Names only, never values.', src: 'settings' },
    { id: 'harness', label: 'AI models', icon: 'harness', hint: 'G A', key: 'a', about: 'Type a request to ChatGPT, Claude, DeepSeek, Grok or Hermes for a project. Gemini is off.', src: 'harness' }
  ];
  // Sidebar sections, grouped like an agentic OS: each section opens its first view, and a section with several
  // views shows them as tabs. Every view keeps its own route (#talk, #brain, ...), so old links still work.
  var SECTIONS = [
    { id: 'home', label: 'Home', icon: 'home', group: 'Today', views: ['home'] },
    { id: 'build', label: 'Build', icon: 'build', group: 'Today', views: ['build'] },
    { id: 'progress', label: 'Progress', icon: 'timer', group: 'Today', views: ['progress'] },
    { id: 'recap', label: 'End of day', icon: 'sunrise', group: 'Today', views: ['recap'] },
    { id: 'chat', label: 'AI', icon: 'harness', group: 'Work', views: ['harness'] },
    { id: 'aicouncil', label: 'AI council', icon: 'council', group: 'Work', views: ['roundtable'] },
    { id: 'inbox', label: 'Inbox', icon: 'inbox', group: 'Work', views: ['inbox'] },
    { id: 'calendar', label: 'Calendar', icon: 'timer', group: 'Work', views: ['calendar'] },
    { id: 'decisions', label: 'Decisions', icon: 'scale', group: 'Work', views: ['decisions'] },
    { id: 'outreach', label: 'Outreach', icon: 'send', group: 'Work', views: ['outreach'] },
    { id: 'memory', label: 'Memory', icon: 'brain', group: 'Knowledge', views: ['saved', 'notes', 'brain'], tabs: { saved: 'Saved', notes: 'Notes', brain: 'Graph' } },
    { id: 'agents', label: 'Agents', icon: 'users', group: 'Knowledge', views: ['desks', 'talk', 'routines', 'council'], tabs: { desks: 'Desks', talk: 'Desk chats', routines: 'Routines', council: 'Review rounds' } },
    { id: 'settings', label: 'Settings', icon: 'settings', group: 'System', views: ['settings'] }
  ];
  function sectionOf(viewId) {
    for (var i = 0; i < SECTIONS.length; i++) if (SECTIONS[i].views.indexOf(viewId) !== -1) return SECTIONS[i];
    return SECTIONS[0];
  }
  function sectionById(id) {
    for (var i = 0; i < SECTIONS.length; i++) if (SECTIONS[i].id === id) return SECTIONS[i];
    return null;
  }
  // Phone tab bar: four sections, then "More" for the rest, so every section is reachable.
  var TABS = ['home', 'chat', 'build', 'decisions'];
  var MORE = ['progress', 'recap', 'inbox', 'calendar', 'aicouncil', 'outreach', 'memory', 'agents', 'settings'];

  function readData() {
    var node = $('#os-data');
    try { return JSON.parse(node ? node.textContent : '{}') || {}; } catch (e) { return {}; }
  }

  OS.data = readData();
  OS.nav = NAV;
  // Sidebar card: is an agent working right now? From the Build log only (active items). Click to talk to Jarvis.
  function agentCardHtml(data) {
    var items = (data && data.build && Array.isArray(data.build.items)) ? data.build.items : [];
    var active = items.filter(function (i) { return i.status === 'active' && OS.inBusiness(i.project); });
    var waiting = items.filter(function (i) { return i.status === 'waiting' && OS.inBusiness(i.project); }).length;
    return '<span class="ac-orb' + (active.length ? ' busy' : '') + '" aria-hidden="true"></span>' +
      '<span class="ac-t"><b>' + (active.length ? (active.length === 1 ? 'An agent is working' : active.length + ' agents are working') : 'All quiet') + '</b>' +
      '<small>' + esc(active.length ? active[0].title : waiting ? waiting + ' waiting on you' : 'Tap to talk to Jarvis') + '</small></span>';
  }
  OS.agentCardHtml = agentCardHtml;
  function paintAgentCard() {
    var el = $('#agentcard');
    if (!el) return;
    el.innerHTML = agentCardHtml(OS.data);
    if (!el.getAttribute('data-wired')) {
      el.setAttribute('data-wired', '1');
      el.addEventListener('click', function () { if (OS.jarvis && OS.jarvis.start) OS.jarvis.start(); });
    }
  }
  OS.sections = SECTIONS;

  // ---- Business switch: All, or one of Osman's businesses. Filters Build, Progress, Memory and AI models chat.
  // Remembered per browser (a convenience only; nothing is stored on the server).
  // Fixed businesses, plus any other project group from the harness pack (its name comes from the server data).
  var BUSINESSES = [
    { id: 'all', label: 'All businesses' },
    { id: 'lavaall', label: 'LAVAALL' },
    { id: 'web', label: 'LAVAALL Web' }
  ];
  // Osman, 28 Nov 2026: four businesses (LAVAALL, LAVAALL Web, his private group, SaloneHire). SaloneWorks is SaloneHire's codebase, not a business of its own, so a group
  // or an old item called saloneworks belongs to SaloneHire.
  var SAME_AS = { saloneworks: 'salonehire', 'salone-works': 'salonehire' };
  ((OS.data.harness && OS.data.harness.groups) || []).forEach(function (g) {
    var id = String(g && g.id || '');
    if (SAME_AS[id]) return;
    if (/^[a-z0-9-]{2,40}$/.test(id) && id !== 'salonehire' && !BUSINESSES.some(function (b) { return b.id === id; })) BUSINESSES.push({ id: id, label: String(g.label || id) });
  });
  // Private groups (from the server data, never named in shipped code) sit before SaloneHire, which comes last.
  BUSINESSES.push({ id: 'salonehire', label: 'SaloneHire' });
  // Which business a Build item or goal belongs to, from its project id.
  var BUSINESS_OF = { 'lavaall-os': 'lavaall', website: 'lavaall', agents: 'lavaall', lavaall: 'lavaall', saloneworks: 'salonehire', 'salone-works': 'salonehire', salonehire: 'salonehire' };
  BUSINESSES.forEach(function (b) { if (b.id !== 'all' && !BUSINESS_OF[b.id]) BUSINESS_OF[b.id] = b.id; });
  var business = 'all';
  try { var saved = localStorage.getItem('os-business'); if (SAME_AS[saved]) saved = SAME_AS[saved]; if (saved && BUSINESS_OF[saved] || saved === 'all') business = saved || 'all'; } catch (e) { /* default */ }
  OS.businesses = BUSINESSES;
  OS.businessOf = function (project) { return BUSINESS_OF[project] || 'lavaall'; };
  OS.business = function () { return business; };
  OS.inBusiness = function (project) { return business === 'all' || OS.businessOf(project) === business; };
  OS.setBusiness = function (id) {
    if (!BUSINESSES.some(function (b) { return b.id === id; })) return;
    business = id;
    try { localStorage.setItem('os-business', id); } catch (e) { /* per-browser only */ }
    var sel = $('#bizsel');
    if (sel) sel.value = id;
    render();
  };
  OS.businessLabel = function (id) { var want = id || business; var hit = BUSINESSES.filter(function (b) { return b.id === want; })[0]; return hit ? hit.label : want; };

  // ---- Ask anything: route a question to the best ready model, then open AI models with it filled in ----
  // Simple, visible rules (no extra model call): code work -> Codex, quick text jobs -> DeepSeek (cheapest),
  // news and X/trends -> Grok, everything else -> Claude. A model whose key is missing is skipped.
  var ASK_ORDER = ['claude', 'codex', 'deepseek', 'hermes', 'grok'];
  OS.routeAsk = function (text) {
    var t = String(text || '');
    var pick = /\b(code|coding|bug|fix|refactor|pr|pull request|deploy|build|test|tests|function|api|repo|github|script)\b/i.test(t) ? 'codex'
      : /\b(grok|x\.com|twitter|tweet|trend|trending|news)\b/i.test(t) ? 'grok'
        : /\b(translate|summari[sz]e|summary|rewrite|shorten|list|quick)\b/i.test(t) ? 'deepseek'
          : 'claude';
    var status = (OS.data.harness && OS.data.harness.status) || [];
    var ready = {};
    status.forEach(function (s) { ready[s.id] = s.state === 'ready'; });
    if (!status.length || ready[pick]) return pick;
    for (var i = 0; i < ASK_ORDER.length; i++) if (ready[ASK_ORDER[i]]) return ASK_ORDER[i];
    return pick;
  };
  var pendingAsk = null;
  OS.ask = function (text) {
    var q = String(text || '').trim();
    if (!q) return;
    pendingAsk = { text: q.slice(0, 8000), harness: OS.routeAsk(q) };
    OS.go('harness');
  };
  OS.takeAsk = function () { var a = pendingAsk; pendingAsk = null; return a; };

  // ---- AI bar: which models are connected, at a glance, on every page ----
  OS.aiBar = function () {
    var status = (OS.data.harness && OS.data.harness.status) || [];
    if (!status.length) return '';
    return status.map(function (s) {
      var ok = s.state === 'ready';
      return '<a class="aichip' + (ok ? ' ok' : '') + '" href="#harness" title="' + esc(s.label + ': ' + (s.detail || s.state)) + '"><i aria-hidden="true"></i>' + (OS.logo ? OS.logo(s.id) : '') + esc(s.label.split(' ')[0]) +
        '<span class="sr">' + (ok ? ' connected' : ' not connected') + '</span></a>';
    }).join('');
  };
  OS.sectionOf = sectionOf;
  OS.esc = esc;
  OS.icon = icon;
  OS.$ = $;
  OS.$$ = $$;
  OS.views = {};
  OS.registerView = function (id, view) { OS.views[id] = view; };

  function navItem(id) {
    for (var i = 0; i < NAV.length; i++) if (NAV[i].id === id) return NAV[i];
    return null;
  }

  // ---- Chicago dates -----------------------------------------------------
  var dayFmt = null;
  var hourFmt = null;
  OS.fmtDate = function (ms) {
    if (!(ms > 0)) return '';
    try {
      dayFmt = dayFmt || new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', day: 'numeric', month: 'short' });
      var p = {};
      dayFmt.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
      return p.day + ' ' + p.month;
    } catch (e) { return ''; }
  };
  // "23 Oct, 6:02 PM CT": day, month and clock time in America/Chicago (message times in Talk).
  var timeFmt = null;
  OS.fmtTime = function (ms) {
    if (!(ms > 0)) return '';
    try {
      timeFmt = timeFmt || new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
      var p = {};
      timeFmt.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
      return p.day + ' ' + p.month + ', ' + p.hour + ':' + p.minute + ' ' + String(p.dayPeriod || '').toUpperCase() + ' CT';
    } catch (e) { return ''; }
  };
  OS.chicagoHour = function () {
    try {
      hourFmt = hourFmt || new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hour12: false });
      return parseInt(hourFmt.format(new Date()), 10) % 24;
    } catch (e) { return 12; }
  };

  // ---- shared view builders ------------------------------------------------
  OS.source = function (key) {
    var s = OS.data.sources && OS.data.sources[key];
    return s && s.from ? s.from : '';
  };
  // One-line reason plus where the data would come from. Never filler numbers.
  OS.empty = function (title, key) {
    var src = key ? OS.source(key) : '';
    return '<div class="empty"><b>' + esc(title) + '</b>' + (src ? '<small>Source: ' + esc(src) + '</small>' : '') + '</div>';
  };
  // PASS at 0.75 and above, FLAG below, "Jev: not run" when there is no score.
  OS.jev = function (score) {
    if (typeof score !== 'number' || !isFinite(score)) return '<span class="pill">Jev: not run</span>';
    var pass = score >= 0.75;
    return '<span class="pill ' + (pass ? 'pass' : 'flag') + ' num">' + (pass ? 'PASS' : 'FLAG') + ' ' + score.toFixed(2) + '</span>';
  };
  // US dollars, from whole cents or dollars. Never rounds a missing value into a number.
  OS.money = function (dollars) {
    if (typeof dollars !== 'number' || !isFinite(dollars)) return '—';
    try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(dollars); } catch (e) { return '$' + dollars.toFixed(2); }
  };
  OS.level = function (level) { return '<span class="lv num' + (level === 'L3' || level === 'L4' ? ' hi' : '') + '">' + esc(level || '—') + '</span>'; };
  // One place that turns a desk id (lavaall-ceo, technical, ...) into what people read ("CEO", "Technical").
  // Looks the id up by registry id, short name or full name; an unknown id is tidied, never shown raw.
  var DESK_COLORS = ['var(--accent)', 'var(--c-orange)', 'var(--c-violet)', 'var(--ok)', 'var(--c-amber)', 'var(--c-skill)', 'var(--c-note)'];
  function findDesk(id) {
    var want = String(id || '').trim().toLowerCase();
    var list = (OS.data && OS.data.desks) || [];
    if (!want) return null;
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      if ([d.id, d.short, d.name].some(function (k) { return String(k || '').toLowerCase() === want; })) return { desk: d, index: i };
    }
    return null;
  }
  OS.deskShort = function (id) {
    var hit = findDesk(id);
    if (hit) return hit.desk.short || hit.desk.name || '';
    var raw = String(id || '').trim();
    return raw ? raw.replace(/[-_]+/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); }) : '';
  };
  OS.deskChip = function (id) {
    var name = OS.deskShort(id);
    if (!name) return '<span class="dim">—</span>';
    var hit = findDesk(id);
    var color = DESK_COLORS[(hit ? hit.index : DESK_COLORS.length - 1) % DESK_COLORS.length];
    return '<span class="dchip"><i class="dot" style="background:' + color + '"></i>' + esc(name) + '</span>';
  };
  OS.fmtLongDate = function (ms) {
    if (!(ms > 0)) return '';
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Chicago', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(ms));
    } catch (e) { return ''; }
  };

  // ---- toast -------------------------------------------------------------
  OS.toast = function (message) {
    var el = doc.createElement('div');
    el.className = 'toast';
    el.innerHTML = icon('check') + '<span>' + esc(message) + '</span>';
    $('#toasts').appendChild(el);
    setTimeout(function () {
      el.style.transition = 'opacity .2s';
      el.style.opacity = '0';
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 200);
    }, 2600);
  };

  // ---- theme -------------------------------------------------------------
  var root = doc.documentElement;
  function storedTheme() {
    try { var t = localStorage.getItem('os-theme'); return t === 'light' || t === 'dark' ? t : ''; } catch (e) { return ''; }
  }
  function setTheme(theme) {
    root.setAttribute('data-theme', theme);
    try { localStorage.setItem('os-theme', theme); } catch (e) { /* storage may be blocked */ }
    if (OS.onTheme) OS.onTheme(theme);
  }
  function toggleTheme() { setTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'); }
  OS.toggleTheme = toggleTheme;
  if (storedTheme()) root.setAttribute('data-theme', storedTheme());

  // ---- clock (Chicago) ---------------------------------------------------
  var clockFmt = null;
  function clockText() {
    try {
      clockFmt = clockFmt || new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Chicago', weekday: 'short', day: 'numeric', month: 'short',
        hour: 'numeric', minute: '2-digit', hour12: true
      });
      var p = {};
      clockFmt.formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
      return p.weekday + ' ' + p.day + ' ' + p.month + ' · ' + p.hour + ':' + p.minute + ' ' + String(p.dayPeriod || '').toUpperCase() + ' CT';
    } catch (e) { return ''; }
  }
  function tickClock() { var el = $('#clock'); if (el) el.textContent = clockText(); }

  // ---- nav ---------------------------------------------------------------
  var cur = 'home';
  function renderNav() {
    var active = sectionOf(cur).id;
    var group = '';
    paintAgentCard();
    $('#nav').innerHTML = SECTIONS.map(function (sec) {
      var first = navItem(sec.views[0]);
      var lbl = sec.group !== group ? '<div class="navlbl">' + esc(sec.group) + '</div>' : '';
      group = sec.group;
      return lbl + '<a href="#' + sec.views[0] + '" data-nav="' + sec.id + '"' + (sec.id === active ? ' class="on" aria-current="page"' : '') + '>' +
        icon(sec.icon) + esc(sec.label) + '<kbd>' + esc(first.hint) + '</kbd></a>';
    }).join('');
    $('#tabbar').innerHTML = TABS.map(function (id) {
      var sec = sectionById(id);
      return '<a href="#' + sec.views[0] + '"' + (id === active ? ' class="on" aria-current="page"' : '') + '>' + icon(sec.icon) + esc(sec.label) + '</a>';
    }).join('') + '<button type="button" id="tab-more" class="tab' + (MORE.indexOf(active) !== -1 ? ' on' : '') + '" aria-haspopup="dialog" aria-expanded="false" aria-controls="sheet">' + icon('more') + 'More</button>';
  }

  // ---- router ------------------------------------------------------------
  var mounted = null;
  function parseHash() {
    var raw = location.hash.replace(/^#/, '');
    var i = raw.indexOf('/');
    var id = i < 0 ? raw : raw.slice(0, i);
    var sub = '';
    if (i >= 0) { try { sub = decodeURIComponent(raw.slice(i + 1)); } catch (e) { sub = raw.slice(i + 1); } }
    return { id: navItem(id) ? id : 'home', sub: sub };
  }
  function hashFor(id, sub) {
    return '#' + id + (sub ? '/' + encodeURIComponent(sub).replace(/%3A/gi, ':') : '');
  }
  OS.go = function (id, sub) {
    var next = hashFor(id, sub);
    if (location.hash === next) render(); else location.hash = next;
  };

  function placeholder(n) {
    var src = n.src && OS.data.sources ? OS.data.sources[n.src] : null;
    var from = src && src.from ? '<small>Data source: ' + esc(src.from) + '</small>' : '';
    return '<div class="ph"><div><h1>' + esc(n.label) + '</h1><p>' + esc(n.about) + '</p></div></div>' +
      '<div class="card empty"><b>This view is not built yet.</b>' + from + '</div>';
  }

  function render() {
    var route = parseHash();
    var n = navItem(route.id);
    if (mounted && mounted.unmount) { try { mounted.unmount(); } catch (e) { /* ignore */ } }
    mounted = null;
    var moved = cur !== route.id;
    cur = route.id;
    var sec = sectionOf(route.id);
    var tabLabel = sec.tabs && sec.tabs[route.id];
    $('#crumb').textContent = tabLabel ? sec.label + ' / ' + tabLabel : n.label;
    doc.title = (tabLabel ? sec.label + ': ' + tabLabel : n.label) + ' · LAVAALL OS';
    renderNav();
    closeMore();
    closeDrawer();
    var view = OS.views[route.id];
    var ctx = { id: route.id, sub: route.sub, data: OS.data, esc: esc, icon: icon, go: OS.go };
    var host = $('#view');
    var tabs = sec.views.length > 1 ? '<nav class="subtabs" aria-label="' + esc(sec.label) + '">' + sec.views.map(function (id) {
      return '<a href="#' + id + '"' + (id === route.id ? ' class="on" aria-current="page"' : '') + '>' + esc((sec.tabs && sec.tabs[id]) || navItem(id).label) + '</a>';
    }).join('') + '</nav>' : '';
    host.innerHTML = '<div class="fade">' + tabs + (view ? view.render(ctx) : placeholder(n)) + '</div>';
    // A new page opens at its top: the scroll position of the page you left must not carry over (it hid the tabs).
    if (moved) { host.scrollTop = 0; try { if (doc.scrollingElement) doc.scrollingElement.scrollTop = 0; } catch (e) { /* no scroll */ } }
    if (view) {
      mounted = view;
      if (view.mount) view.mount(host, ctx);
    }
    motionPass(host);
  }

  // Motion pass (Claude Design Blueprint, hack 03): cards and sections rise in with a 40ms stagger, and whole KPI
  // numbers count up once in under a second. Only transform and opacity move. Reduced motion turns it all off.
  function reducedMotion() { try { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
  function motionPass(host) {
    if (!host || !host.querySelectorAll || reducedMotion()) return;
    var cards = host.querySelectorAll('.fade > .grid > .card, .fade > .card, .fade > section.card, .bz, .launch, .rc, .kpi');
    for (var i = 0; i < cards.length && i < 16; i++) { cards[i].classList.add('reveal'); cards[i].style.setProperty('--i', String(i)); }
    // Drop the class once it has played, so its final frame does not hold the hover lift down.
    var done = cards;
    window.setTimeout(function () { for (var j = 0; j < done.length; j++) done[j].classList.remove('reveal'); }, 16 * 40 + 340);
    var nums = host.querySelectorAll('.kpi b.num, .bz-n b.num, .launch-n');
    for (var k = 0; k < nums.length; k++) countUp(nums[k]);
  }
  function countUp(el) {
    var m = /^(\D*)(\d{1,6})(\D*)$/.exec(String(el.textContent || '').trim());
    if (!m || !window.requestAnimationFrame) return;
    var to = Number(m[2]), start = 0, ms = 800;
    if (to < 2) return;
    function tick(now) {
      if (!start) start = now;
      var t = Math.min(1, (now - start) / ms), v = Math.round(to * (1 - Math.pow(1 - t, 3)));
      el.textContent = m[1] + v + m[3];
      if (t < 1) window.requestAnimationFrame(tick);
    }
    el.textContent = m[1] + '0' + m[3];
    window.requestAnimationFrame(tick);
  }

  // ---- More sheet (phone) ------------------------------------------------
  function openMore() {
    var panel = $('#sheet-panel');
    var active = sectionOf(cur).id;
    panel.innerHTML = '<div class="sheet-h">More</div>' + MORE.map(function (id) {
      var sec = sectionById(id);
      return '<a class="sheet-i' + (id === active ? ' on' : '') + '" href="#' + sec.views[0] + '"' + (id === active ? ' aria-current="page"' : '') + '>' + icon(sec.icon) + '<span>' + esc(sec.label) + '</span></a>';
    }).join('');
    $('#sheet').classList.add('on');
    $('#tab-more').setAttribute('aria-expanded', 'true');
    var first = panel.querySelector('a');
    if (first) first.focus();
  }
  function closeMore() {
    var sheet = $('#sheet');
    if (!sheet.classList.contains('on')) return;
    sheet.classList.remove('on');
    var tab = $('#tab-more');
    if (tab) tab.setAttribute('aria-expanded', 'false');
  }
  OS.openMore = openMore;
  OS.closeMore = closeMore;
  OS.mobile = { TABS: TABS, MORE: MORE };

  // ---- drawer ------------------------------------------------------------
  function openDrawer(html) {
    $('#drawer').innerHTML = html;
    $('#drawer').classList.add('on');
    $('#drawer').setAttribute('aria-hidden', 'false');
    $('#scrim').classList.add('on');
  }
  function closeDrawer() {
    $('#drawer').classList.remove('on');
    $('#drawer').setAttribute('aria-hidden', 'true');
    $('#scrim').classList.remove('on');
  }
  OS.openDrawer = openDrawer;
  OS.closeDrawer = closeDrawer;
  // User-initiated close (scrim, Esc, close button): drop the #view/sub deep link too.
  function dismissDrawer() {
    var route = parseHash();
    if (route.sub && $('#drawer').classList.contains('on')) OS.go(route.id);
    else closeDrawer();
  }
  OS.dismissDrawer = dismissDrawer;

  // ---- command palette ---------------------------------------------------
  var CMDS = NAV.map(function (n) {
    return { label: n.label, icon: n.icon, hint: n.hint, run: function () { OS.go(n.id); } };
  }).concat([
    { label: 'Open Brain graph', icon: 'brain', hint: 'G B', run: function () { OS.go('brain'); } },
    { label: 'Search Brain…', icon: 'search', hint: '', run: function () {
      OS.go('brain');
      setTimeout(function () { var q = $('#bq'); if (q) q.focus(); }, 250);
    } },
    { label: 'Toggle theme', icon: 'theme', hint: 'T', run: toggleTheme }
  ]);
  var psel = 0;
  var shown = [];
  function renderPalette() {
    var q = $('#pq').value.trim().toLowerCase();
    shown = CMDS.filter(function (c) { return c.label.toLowerCase().indexOf(q) !== -1; });
    psel = Math.max(0, Math.min(psel, shown.length - 1));
    $('#plist').innerHTML = shown.length ? shown.map(function (c, i) {
      return '<div class="pi' + (i === psel ? ' sel' : '') + '" data-i="' + i + '" role="option">' + icon(c.icon) + esc(c.label) +
        (c.hint ? '<kbd>' + esc(c.hint) + '</kbd>' : '') + '</div>';
    }).join('') : '<div class="pnone">No matching command.</div>';
  }
  function openPalette() {
    $('#pal').classList.add('on');
    $('#pq').value = '';
    psel = 0;
    renderPalette();
    $('#pq').focus();
  }
  function closePalette() { $('#pal').classList.remove('on'); }
  function runCommand(i) {
    var cmd = shown[i];
    closePalette();
    if (cmd) cmd.run();
  }
  OS.openPalette = openPalette;

  // ---- wiring ------------------------------------------------------------
  function typing(el) {
    var tag = el && el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el && el.isContentEditable);
  }
  var gAt = 0;

  function init() {
    var email = (OS.data.me && OS.data.me.email) || '';
    $('#me-av').textContent = (email.split('@')[0] || '?').slice(0, 2).toUpperCase();
    $('#side-theme').innerHTML = icon('theme');
    $('#hdr-theme').innerHTML = icon('theme');
    $('#hdr-pal').innerHTML = icon('command');

    $('#side-search').addEventListener('click', openPalette);
    $('#hdr-pal').addEventListener('click', openPalette);
    $('#side-theme').addEventListener('click', toggleTheme);
    $('#hdr-theme').addEventListener('click', toggleTheme);
    $('#drawer').addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('[data-close]')) dismissDrawer();
    });
    // Any element with data-go="view" or data-go="view/sub" navigates.
    doc.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-go]') : null;
      if (!el) return;
      var parts = String(el.getAttribute('data-go')).split('/');
      OS.go(parts[0], parts.slice(1).join('/'));
    });
    $('#scrim').addEventListener('click', dismissDrawer);
    // The More tab is re-rendered with the nav, so listen on the bar itself.
    $('#tabbar').addEventListener('click', function (e) {
      var more = e.target.closest ? e.target.closest('#tab-more') : null;
      if (!more) return;
      if ($('#sheet').classList.contains('on')) closeMore(); else openMore();
    });
    $('#sheet').addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('.sheet-i')) closeMore(); // the link itself navigates
      else if (e.target.id === 'sheet' || (e.target.closest && e.target.closest('.sheet-back'))) closeMore();
    });
    window.addEventListener('resize', function () { if (window.innerWidth >= 760) closeMore(); });
    $('#pal').addEventListener('click', function (e) { if (e.target === this) closePalette(); });
    $('#plist').addEventListener('click', function (e) {
      var row = e.target.closest ? e.target.closest('.pi') : null;
      if (row) runCommand(+row.getAttribute('data-i'));
    });
    $('#plist').addEventListener('mousemove', function (e) {
      var row = e.target.closest ? e.target.closest('.pi') : null;
      if (row && +row.getAttribute('data-i') !== psel) { psel = +row.getAttribute('data-i'); renderPalette(); }
    });
    $('#pq').addEventListener('input', function () { psel = 0; renderPalette(); });
    $('#pq').addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { psel = Math.min(psel + 1, shown.length - 1); renderPalette(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { psel = Math.max(0, psel - 1); renderPalette(); e.preventDefault(); }
      else if (e.key === 'Enter') { runCommand(psel); e.preventDefault(); }
      else if (e.key === 'Escape') closePalette();
    });

    doc.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
      if (e.key === 'Escape') { if ($('#sheet').classList.contains('on')) { closeMore(); var t = $('#tab-more'); if (t) t.focus(); } else if ($('#pal').classList.contains('on')) closePalette(); else dismissDrawer(); return; }
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 't') { toggleTheme(); return; }
      if (e.key === 'g') { gAt = Date.now(); return; }
      if (Date.now() - gAt < 800) {
        for (var i = 0; i < NAV.length; i++) {
          if (NAV[i].key === e.key) { gAt = 0; OS.go(NAV[i].id); return; }
        }
      }
    });

    window.addEventListener('hashchange', render);
    var bar = $('#aibar');
    if (bar) bar.innerHTML = OS.aiBar();
    var biz = $('#bizsel');
    if (biz) {
      biz.innerHTML = BUSINESSES.map(function (b) { return '<option value="' + b.id + '"' + (b.id === business ? ' selected' : '') + '>' + esc(b.label) + '</option>'; }).join('');
      biz.addEventListener('change', function () { OS.setBusiness(biz.value); });
    }
    if (OS.mountJarvis) OS.mountJarvis(doc.body);
    tickClock();
    setInterval(tickClock, 30000);
    render();
  }

  // Later view files are concatenated after this one; start once they have registered.
  setTimeout(init, 0);
})();

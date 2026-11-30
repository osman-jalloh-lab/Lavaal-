/* LAVAALL OS Build: one place to ask the team for work (project manager or one builder), the month's budget, which
   agents are working (and why one is not), and every project as a pipeline of steps. The build-log feed sits in a
   drawer at the bottom: lanes in the order Osman acts on them, nothing invented, https links only. */
(function () {
  'use strict';
  var OS = window.OS;
  var esc = OS.esc;

  var LANES = [
    { key: 'waiting', label: 'Waiting on you', tint: 'o', empty: 'Nothing is waiting on you.' },
    { key: 'active', label: 'In progress', tint: 'b', empty: 'Nothing is in progress.' },
    { key: 'done', label: 'Done', tint: 'g', empty: 'Nothing finished yet.' },
    { key: 'next', label: 'Up next', tint: 'v', empty: 'Nothing queued.' }
  ];
  var PROJECTS = { 'lavaall-os': 'LAVAALL OS', salonehire: 'SaloneHire', saloneworks: 'SaloneHire', agents: 'Agents', website: 'Website' };

  function safeUrl(u) { return typeof u === 'string' && /^https:\/\/[^\s@]+$/.test(u) ? u : ''; }

  function item(it) {
    var url = safeUrl(it.url);
    return '<div class="bl-item">' +
      '<div class="bl-top"><span class="tag">' + esc(PROJECTS[it.project] || (OS.businessLabel ? OS.businessLabel(it.project) : it.project)) + '</span><span class="bl-title">' + esc(it.title) + '</span></div>' +
      (it.detail ? '<p class="bl-detail">' + esc(it.detail) + '</p>' : '') +
      '<div class="bl-meta"><span class="num">' + esc(OS.fmtTime(it.updatedAt)) + '</span>' +
      (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">Open</a>' : '') + '</div>' +
      '</div>';
  }

  // ---- Business overview: one card per business with progress, launch countdown and what is left ----
  function groupOf(id) {
    var gs = (OS.data.harness && OS.data.harness.groups) || [];
    for (var i = 0; i < gs.length; i++) if (gs[i].id === id) return gs[i];
    return null;
  }
  function daysTo(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return null;
    var t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.ceil((new Date(day + 'T00:00:00').getTime() - t.getTime()) / 86400000);
  }
  function overviewCard(b, items) {
    var mine = items.filter(function (i) { return OS.businessOf(i.project) === b.id; });
    var count = function (k) { return mine.filter(function (i) { return i.status === k; }).length; };
    var done = count('done'), total = mine.length, left = total - done;
    var pct = total ? Math.round(done * 100 / total) : 0;
    var g = groupOf(b.id) || {};
    var lead = (g.projects || [])[0] || {};
    var d = daysTo(g.launch);
    var launch = d == null ? '' : '<span class="pill ' + (d <= 7 ? 'flag' : '') + '">' + (d > 1 ? d + ' days to launch' : d === 1 ? 'Launches tomorrow' : d === 0 ? 'Launch day' : 'Launched') + '</span>';
    var remaining = mine.filter(function (i) { return i.status !== 'done'; })
      .sort(function (x, y) { var o = { waiting: 0, active: 1, next: 2 }; return o[x.status] - o[y.status]; }).slice(0, 4);
    var LBL = { waiting: 'Needs you', active: 'In progress', next: 'Up next' };
    return '<section class="card bz" data-biz="' + esc(b.id) + '">' +
      '<div class="bz-h"><b>' + esc(b.label) + '</b>' + launch + '</div>' +
      (lead.status ? '<p class="note bz-s">' + esc(String(lead.status).slice(0, 140)) + '</p>' : '') +
      '<div class="bz-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="' + esc(b.label) + ' done"><i style="width:' + pct + '%"></i></div>' +
      '<div class="bz-n"><span><b class="num">' + done + '</b> done</span><span><b class="num">' + count('active') + '</b> in progress</span><span><b class="num">' + count('next') + '</b> up next</span>' +
        (count('waiting') ? '<span class="bz-w"><b class="num">' + count('waiting') + '</b> need you</span>' : '') + '</div>' +
      (remaining.length ? '<ul class="bz-left">' + remaining.map(function (i) { return '<li><span class="bz-k ' + i.status + '">' + LBL[i.status] + '</span>' + esc(i.title) + '</li>'; }).join('') +
        (left > remaining.length ? '<li class="note">+' + (left - remaining.length) + ' more</li>' : '') + '</ul>'
        : '<p class="note">' + (total ? 'Everything logged is done.' : 'Nothing logged for this business yet.') + '</p>') +
    '</section>';
  }
  function overviewHtml(items) {
    var list = (OS.businesses || []).filter(function (b) { return b.id !== 'all' && (OS.business() === 'all' || OS.business() === b.id); });
    return '<div class="sect">Businesses</div><div class="bz-grid">' + list.map(function (b) { return overviewCard(b, items); }).join('') + '</div>';
  }
  OS.businessOverviewHtml = function (data) {
    var log = data && data.build;
    return overviewHtml(log && Array.isArray(log.items) ? log.items : []);
  };

  // ---- Build: one place to ask the team for work ----
  // Project manager mode splits each goal into steps and gives each step to the agent best at it; One builder mode sends
  // the task straight to Codex, Claude Sonnet or Claude Opus. Everything opens draft PRs only. One same-origin fetch.
  var BUILDERS = [
    { v: 'codex|', label: 'Codex', cost: '$2' },
    { v: 'claude|sonnet', label: 'Claude Sonnet', cost: '$2' },
    { v: 'claude|opus', label: 'Claude Opus', cost: '$6' }
  ];
  var TEAM = [
    { id: 'grok', label: 'Grok', role: 'Research' },
    { id: 'deepseek', label: 'DeepSeek', role: 'Specs and writing' },
    { id: 'hermes', label: 'Hermes', role: 'Answers and drafts' },
    { id: 'codex-chat', label: 'Codex chat', role: 'Specs (backup)' },
    { id: 'codex', label: 'Codex', role: 'Small code changes', box: true },
    { id: 'claude-sonnet', label: 'Claude Sonnet', role: 'Everyday code', box: true },
    { id: 'claude-opus', label: 'Claude Opus', role: 'Big builds', box: true }
  ];
  var KIND = { research: 'Research', answer: 'Answer', design: 'Design', draft: 'Write', build: 'Build' };
  var STATE = { made: 'Made', preview_made: 'Preview made', draft_opened: 'Draft PR open', no_changes: 'No changes', needs_you: 'Waiting on you', waiting: 'Waiting', running: 'Working', done: 'Done', failed: 'Failed', blocked: 'Blocked', queued: 'Queued for the box', held: 'Waiting', cancelled: 'Cancelled' };
  var mode = 'team';
  var jobs = null;
  var budget = null;
  var pmPlans = null;
  var pmPreview = null;
  var pmTimer = null;
  var check = null;
  var runnerSeenAt = null;

  function builderApi(method, path, body) {
    return window.fetch('/ops/os/builder' + path, {
      method: method, credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) {
        if (!res.ok) throw new Error(d.error || ('HTTP ' + res.status));
        return d;
      });
    });
  }
  function slug(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'task'; }
  // Model answers come back with Markdown (asterisks, #, dashes). Osman wants plain language: strip the marks, keep the
  // words. Lines that were bullets stay as their own lines.
  function plain(t) {
    return String(t || '')
      .replace(/```[a-z]*\n?/gi, '')
      .replace(/\*\*|__/g, '')
      .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s*(?:[-*•–—]|\d+[.)])\s+/gm, '')
      .replace(/^\s*[-*_]{3,}\s*$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  OS.plainText = plain;
  function money(n) { return '$' + (Math.round(Number(n || 0) * 100) / 100).toFixed(2).replace(/\.00$/, ''); }
  function ago(iso) {
    var t = Date.parse(iso || ''); if (!t) return '';
    var m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago';
  }
  function say(root, text) { var m = root.querySelector('#pm-msg'); if (m) m.textContent = text; }

  // ---- side panel: budget, team, box runner ----
  function budgetHtml() {
    if (budget === 'unavailable') return '<div class="bx-k">This month</div><p class="note">Budget not available right now.</p>';
    if (!budget || budget.allowance === null || budget.allowance === undefined) return '<div class="bx-k">This month</div><p class="note">Loading…</p>';
    var pct = Math.min(100, Math.round(Number(budget.spent || 0) * 100 / Number(budget.allowance || 1)));
    var html = '<div class="bx-k">This month</div><div class="bx-money"><b>' + money(budget.spent) + '</b><span>of ' + money(budget.allowance) + '</span></div>' +
      '<div class="bx-bar' + (budget.hold ? ' hold' : budget.warn ? ' warn' : '') + '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="Budget used"><i style="width:' + pct + '%"></i></div>';
    if (budget.hold) {
      html += '<div class="bx-hold" role="alert"><b>Paused at the budget.</b> Waiting: ' + esc(budget.hold.what) + '.' +
        '<button class="btn pri" type="button" data-budget="50">Continue: add $50</button></div>';
    } else if (budget.warn) {
      html += '<p class="note bx-warn">Over 80% used. I will ask before going past it.</p>';
    }
    // Where it went: real token-priced spend first, then estimates, then builds on Osman's own plans (no extra cost).
    var d = budget.detail || {};
    var cents = function (n) { var v = Number(n || 0); return v > 0 && v < 0.01 ? '<$0.01' : money(v); };
    var rows = [];
    rows.push('<li><span>Grok, DeepSeek and Hermes, at real cost</span><b>' + cents(d.chat_real) + '</b></li>');
    if (Number(d.chat_est) > 0) rows.push('<li><span>Chat steps with no token count (estimate)</span><b>' + cents(d.chat_est) + '</b></li>');
    if (Number(d.build_est) > 0) rows.push('<li><span>Builds on an API key (estimate)</span><b>' + cents(d.build_est) + '</b></li>');
    var plan = Number(d.build_plan_runs || 0);
    rows.push('<li><span>Builds on your Claude and Codex plans: ' + plan + (plan === 1 ? ' run' : ' runs') +
      (Number(d.build_plan_equiv) > 0 ? ' (' + cents(d.build_plan_equiv) + ' at API prices)' : '') + '</span><b>$0 extra</b></li>');
    html += '<ul class="bx-spend">' + rows.join('') + '</ul>' +
      '<p class="note">Counts start from when real tracking began. <button class="linkbtn" type="button" data-budget-reset="1">Reset this month\'s count</button></p>';
    return html;
  }
  function teamHtml() {
    var rows = TEAM.map(function (a) {
      var st, why = '';
      if (a.box) {
        var seen = runnerSeenAt ? ago(runnerSeenAt) : '';
        st = seen ? 'ok' : 'off'; why = seen ? 'box seen ' + seen : 'needs the box runner';
      } else if (!check) { st = 'unk'; why = 'not checked yet'; }
      else if (check[a.id] && check[a.id].ok) { st = 'ok'; why = 'working · ' + check[a.id].model; }
      else if (check[a.id]) { st = 'bad'; why = check[a.id].why; }
      else { st = 'unk'; why = 'could not check; press Check now'; }
      return '<li class="bx-agent" data-agent="' + esc(a.id) + '"><i class="dot ' + st + '" aria-hidden="true"></i><div><b>' + (OS.logo ? OS.logo(a.id) : '') + esc(a.label) + ' <span>· ' + esc(a.role) + '</span></b>' +
        '<small class="' + (st === 'bad' ? 'pm-why' : 'dim') + '">' + esc(why) + '</small></div></li>';
    }).join('');
    return '<div class="bx-k">Team <button class="linkbtn" type="button" data-check="1">Check now</button></div><ul class="bx-team">' + rows + '</ul>';
  }
  function paintSide(root) {
    var b = root.querySelector('#bd-budget'); if (b) b.innerHTML = budgetHtml();
    var t = root.querySelector('#bx-team'); if (t) t.innerHTML = teamHtml();
  }

  // ---- live progress: the short lines the box runner writes while a build runs (newest last) ----
  var PROGRESS_SHOWN = 6;
  function jobById(id) {
    for (var i = 0; i < (jobs || []).length; i++) if (jobs[i].id === id) return jobs[i];
    return null;
  }
  function progressRow(p) {
    var k = /^(stage|edit|read|search|plan|tool|note|wait|warn|error|done)$/.test(p.kind) ? p.kind : 'note';
    return '<li class="lp-row k-' + k + '"><i class="dot" aria-hidden="true"></i><span>' + esc(p.text) + '</span><time class="num dim" datetime="' + esc(p.at) + '">' + esc(ago(p.at)) + '</time></li>';
  }
  function progressHtml(j) {
    if (!j) return '';
    var rows = Array.isArray(j.progress) ? j.progress : [];
    var live = j.state === 'running' || j.state === 'needs_you';
    if (!rows.length) return live ? '<div class="lp live"><div class="lp-h"><i class="lp-pulse" aria-hidden="true"></i>Working. The first update shows here in a few seconds.</div></div>' : '';
    var recent = rows.slice(-PROGRESS_SHOWN);
    var older = rows.slice(0, -PROGRESS_SHOWN);
    return '<div class="lp' + (live ? ' live' : '') + '">' +
      '<div class="lp-h">' + (live ? '<i class="lp-pulse" aria-hidden="true"></i>Live' : 'What happened') + '<span class="dim">· ' + rows.length + (rows.length === 1 ? ' update' : ' updates') + '</span></div>' +
      (older.length ? '<details class="lp-more" data-lp="' + esc(j.id) + '"><summary>Show ' + older.length + ' earlier</summary><ol class="lp-list">' + older.map(progressRow).join('') + '</ol></details>' : '') +
      '<ol class="lp-list"' + (live ? ' aria-live="polite"' : '') + '>' + recent.map(progressRow).join('') + '</ol></div>';
  }
  function anyJobMoving() {
    return (jobs || []).some(function (j) { return j.state === 'queued' || j.state === 'running' || j.state === 'needs_you'; });
  }

  // ---- what a finished build made: viewable files open in their own sandboxed tab; the rest are listed ----
  function fileUrl(j, n) { return '/ops/os/builder/file?job=' + encodeURIComponent(j.id) + '&n=' + encodeURIComponent(n); }
  function madeHtml(j) {
    var r = j && j.result;
    if (!r || (!(r.made && r.made.length) && !r.localFolder)) return '';
    var shown = {};
    (r.outputs || []).forEach(function (o) { shown[o.path] = o; });
    var imgs = (r.outputs || []).filter(function (o) { return /^image\//.test(o.type); }).slice(0, 4).map(function (o) {
      return '<a class="mk-thumb" href="' + esc(fileUrl(j, o.n)) + '" target="_blank" rel="noopener"><img src="' + esc(fileUrl(j, o.n)) + '" alt="' + esc(o.path) + '" loading="lazy"></a>';
    }).join('');
    var rows = (r.made || []).slice(0, 20).map(function (p) {
      var o = shown[p];
      return '<li><code>' + esc(p) + '</code>' + (o ? ' <a href="' + esc(fileUrl(j, o.n)) + '" target="_blank" rel="noopener">Open</a>' : '') + '</li>';
    }).join('');
    var more = (r.made || []).length > 20 ? '<li class="dim">and ' + ((r.made || []).length - 20) + ' more in the PR</li>' : '';
    var pv = (r.outputs || []).filter(function (o) { return /^os-previews\//.test(o.path) && o.type === 'text/html'; })[0] || (r.outputs || []).filter(function (o) { return /^os-previews\//.test(o.path); })[0];
    var top = (pv ? '<a class="btn pri" href="' + esc(fileUrl(j, pv.n)) + '" target="_blank" rel="noopener">See it</a>' : '') +
      (r.previewUrl ? '<a class="btn" href="' + esc(r.previewUrl) + '" target="_blank" rel="noopener">Live preview</a>' : '');
    return (top ? '<div class="mk-top">' + top + '</div>' : '') + '<details class="mk"' + (top ? '' : ' open') + '><summary>What it made (' + (r.made || []).length + ')</summary>' +
      (imgs ? '<div class="mk-thumbs">' + imgs + '</div>' : '') +
      (rows ? '<ul class="mk-list">' + rows + more + '</ul>' : '') +
      (r.localFolder ? '<p class="note">Copy on your PC: <code>' + esc(r.localFolder) + '</code></p>' : '') + '</details>';
  }

  // ---- cards: a running Claude build asks Osman to allow one tool call once, or asks him a question ----
  function minsLeft(iso) { var t = Date.parse(iso || ''); return t ? Math.max(0, Math.ceil((t - Date.now()) / 60000)) : 0; }
  function cardHtml(j) {
    var a = j && j.state === 'needs_you' ? j.ask : null;
    if (!a || !a.rid) return '';
    var left = minsLeft(a.expiresAt);
    var when = left ? 'Answer within ' + left + ' min, or Claude is told no.' : 'Time is up; Claude is told no.';
    var head = '<div class="ak-h"><i class="lp-pulse" aria-hidden="true"></i><b>' + (a.kind === 'question' ? 'Claude has a question' : 'Claude wants to use ' + esc(a.tool)) + '</b></div>';
    var body;
    if (a.kind === 'question') {
      body = (a.questions || []).map(function (q, n) {
        var id = 'ak-' + esc(a.rid) + '-' + n;
        var opts = (q.options || []).map(function (o) { return '<button type="button" class="ak-opt" data-ak-pick="' + n + '" data-val="' + esc(o) + '">' + esc(o) + '</button>'; }).join('');
        return '<div class="ak-q"><label for="' + id + '">' + esc(q.question) + '</label>' + (opts ? '<div class="ak-opts">' + opts + '</div>' : '') +
          '<input id="' + id + '" class="ak-in" data-ak-q="' + n + '" maxlength="500" autocomplete="off" placeholder="' + (opts ? 'Pick one, or type your answer' : 'Type your answer') + '"></div>';
      }).join('') +
        '<div class="ak-act"><button class="btn pri" type="button" data-ak="answer">Send answer</button><button class="btn" type="button" data-ak="deny">Skip</button></div>';
    } else {
      body = (a.detail ? '<pre class="ak-detail">' + esc(a.detail) + '</pre>' : '') +
        '<div class="ak-act"><button class="btn pri" type="button" data-ak="allow">Allow once</button><button class="btn" type="button" data-ak="deny">Say no</button></div>';
    }
    return '<div class="ak" role="group" aria-label="Waiting on you" data-ak-job="' + esc(j.id) + '" data-ak-rid="' + esc(a.rid) + '">' + head + body +
      '<p class="ak-msg note" role="status" aria-live="polite">' + esc(when) + '</p></div>';
  }
  function answerCard(root, box, decision) {
    var answers;
    if (decision === 'answer') {
      answers = Array.prototype.map.call(box.querySelectorAll('[data-ak-q]'), function (i) { return i.value.trim(); });
      if (!answers.length || answers.some(function (x) { return !x; })) { box.querySelector('.ak-msg').textContent = 'Answer each question first.'; return; }
    }
    Array.prototype.forEach.call(box.querySelectorAll('button'), function (b) { b.disabled = true; });
    builderApi('POST', '/answer', { job_id: box.getAttribute('data-ak-job'), rid: box.getAttribute('data-ak-rid'), decision: decision, answers: answers })
      .then(function () { box.querySelector('.ak-msg').textContent = 'Sent. The build goes on.'; return loadAll(root); })
      .catch(function (err) {
        Array.prototype.forEach.call(box.querySelectorAll('button'), function (b) { b.disabled = false; });
        box.querySelector('.ak-msg').textContent = 'Not sent: ' + err.message.replace(/_/g, ' ') + '.';
      });
  }

  // ---- projects: one card per plan, steps as a pipeline ----
  function stepHtml(st) {
    var bad = st.state === 'failed' || st.state === 'blocked' || /^Paused:/.test(String(st.output || ''));
    var pr = /Draft PR: (https:\/\/github\.com\/\S+)/.exec(String(st.output || ''));
    var out = !st.output ? '' : bad ? '<div class="pm-why">' + esc(String(st.output).slice(0, 300)) + '</div>'
      : pr ? '<a class="bx-pr" href="' + esc(pr[1]) + '" target="_blank" rel="noopener">Open draft PR</a>'
      : st.direct ? '<div class="px-answer">' + esc(plain(String(st.output).slice(0, 6000))) + '</div>'
      : '<details><summary>Read output</summary><div class="px-answer">' + esc(plain(String(st.output).slice(0, 4000))) + '</div></details>';
    return '<li class="px-step s-' + esc(st.state) + '" data-agent="' + esc(st.agent || '') + '"><div class="px-top"><i class="dot" aria-hidden="true"></i><b>' + esc(KIND[st.kind] || st.kind) + '</b><span class="px-who">' + esc(st.label) + '</span></div>' +
      '<div class="px-st">' + esc(STATE[st.state] || st.state) + '</div><p class="px-why dim">' + esc(st.why) + '</p>' + out +
      (st.kind === 'build' && st.jobId ? cardHtml(jobById(st.jobId)) + madeHtml(jobById(st.jobId)) + progressHtml(jobById(st.jobId)) : '') + '</li>';
  }
  function planHtml(p, preview) {
    // A question or research with nothing to build: the answer shows right on the card.
    var talk = !(p.steps || []).some(function (st) { return st.kind === 'build'; });
    var label = preview ? 'Preview' : p.state === 'approved' ? 'Running' : p.state === 'done' ? 'Done' : p.state === 'stopped' ? 'Stopped' : p.state;
    return '<article class="card px s-' + esc(p.state) + '"><header class="px-h"><span class="px-badge">' + esc(label) + '</span><h3>' + esc(p.goal) + '</h3>' +
      (p.state === 'stopped' ? '<button class="btn" type="button" data-pm-retry="' + esc(p.id) + '">Retry</button>' : '') + '</header>' +
      '<ol class="px-steps' + (talk ? ' px-talk' : '') + '">' + p.steps.map(function (st, n) { return stepHtml(Object.assign({}, st, { direct: talk && n === p.steps.length - 1 })); }).join('') + '</ol>' +
      '<footer class="note">' + esc(OS.businessLabel ? OS.businessLabel(p.business) || p.business : p.business) +
      (talk ? ' · an answer, no code and no PR' : ' · ' + esc(p.repo) + ' · <code>' + esc(p.branch) + '</code>') + '</footer></article>';
  }
  // What Osman asked, in his words: no "PM plan c07, step s3:" prefix, no builder instructions, no preview tag.
  function taskTitle(j) {
    return String((j && j.objective) || '')
      .replace(/^Preview only, no code changes:\s*/i, '')
      .replace(/^PM plan [\w-]+, step [\w-]+:\s*/i, '')
      .replace(/\.?\s*Implement it following the design notes attached to this job\.[\s\S]*$/i, '')
      .trim() || 'A build';
  }
  OS.taskTitle = taskTitle;
  function jobHtml(j) {
    var who = j.executor === 'claude' ? 'Claude ' + (j.model === 'opus' ? 'Opus' : 'Sonnet') : 'Codex';
    var pr = j.result && j.result.prUrl ? '<a class="bx-pr" href="' + esc(j.result.prUrl) + '" target="_blank" rel="noopener">Open draft PR</a>' : '';
    var err = j.result && j.result.error ? '<div class="pm-why">' + esc(j.result.error) + '</div>' : '';
    return '<article class="card px"><header class="px-h"><span class="px-badge">' + esc(STATE[j.state] || j.state) + '</span><h3>' + esc(taskTitle(j).slice(0, 140)) + '</h3></header>' +
      '<p class="note">' + esc(who) + ' · ' + esc(j.repo) + ' · <code>' + esc(j.branch) + '</code></p>' + pr + err + cardHtml(j) + madeHtml(j) + progressHtml(j) + '</article>';
  }
  // Stopped and failed work is hidden by default: Osman sees what is running and what is done. One link shows the rest.
  var showOld = false;
  var OLD_PLAN = ['stopped'];
  var OLD_JOB = ['failed', 'refused', 'cancelled', 'no_changes'];
  function projectsHtml() {
    if (pmPlans === null) return '<p class="note">Loading…</p>';
    var single = (jobs || []).filter(function (j) { return !j.planId; });
    var plans = showOld ? pmPlans : pmPlans.filter(function (p) { return OLD_PLAN.indexOf(p.state) === -1; });
    var solo = showOld ? single : single.filter(function (j) { return OLD_JOB.indexOf(j.state) === -1; });
    var hidden = (pmPlans.length - plans.length) + (single.length - solo.length);
    var toggle = hidden || showOld ? '<p class="note bx-old"><button class="linkbtn" type="button" data-show-old="1">' + (showOld ? 'Hide stopped and failed' : 'Show ' + hidden + ' stopped or failed') + '</button></p>' : '';
    if (!plans.length && !solo.length) return '<div class="empty bx-empty"><b>Nothing running.</b><span>Type a goal above and press Run.</span></div>' + toggle;
    return plans.map(function (p) { return planHtml(p, false); }).join('') + solo.map(jobHtml).join('') + toggle;
  }

  // ---- your builds: everything the builders made, viewable from any device (the files live with the OS, not the PC) ----
  function galleryHtml() {
    if (jobs === null) return '<div class="bx-k">Your builds</div><p class="note">Loading…</p>';
    var done = (jobs || []).filter(function (j) { return (j.state === 'draft_opened' || j.state === 'made') && j.result; })
      .sort(function (a, b) { return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')); });
    var head = '<div class="bx-k">Your builds' + (done.length ? ' <span class="dim">' + done.length + '</span>' : '') + '</div>';
    if (!done.length) return head + '<p class="note">What the team builds shows here: pages, flyers, images and files. Open them from any device, at home or at work. The copy on your PC stays on your PC.</p>';
    return head + '<div class="gl-grid">' + done.slice(0, 12).map(function (j) {
      var r = j.result || {};
      var outs = r.outputs || [];
      // The builder's standalone preview (os-previews/) comes first: that is the thing to look at.
      var isPrev = function (o) { return /^os-previews\//.test(o.path); };
      var img = outs.filter(function (o) { return /^image\//.test(o.type) && isPrev(o); })[0] || outs.filter(function (o) { return /^image\//.test(o.type); })[0];
      var page = outs.filter(function (o) { return o.type === 'text/html' && isPrev(o); })[0] || outs.filter(function (o) { return o.type === 'text/html'; })[0];
      var who = j.executor === 'claude' ? 'Claude ' + (j.model === 'opus' ? 'Opus' : 'Sonnet') : 'Codex';
      var cover = img ? '<img src="' + esc(fileUrl(j, img.n)) + '" alt="" loading="lazy">' : '<span class="gl-type">' + esc(page ? 'Page' : (r.made && r.made.length ? r.made.length + (r.made.length === 1 ? ' file' : ' files') : 'Change')) + '</span>';
      var see = page ? '<a class="btn pri gl-see" href="' + esc(fileUrl(j, page.n)) + '" target="_blank" rel="noopener">See it</a>' : img ? '<a class="btn pri gl-see" href="' + esc(fileUrl(j, img.n)) + '" target="_blank" rel="noopener">See it</a>' : '';
      var live = r.previewUrl ? '<a href="' + esc(r.previewUrl) + '" target="_blank" rel="noopener">Live preview</a>' : '';
      // A build from before builds left previews: offer to make one (the box draws it from the build's branch).
      var making = !page && !img && (jobs || []).some(function (x) { return x.previewOf === j.id && ['queued', 'running', 'needs_you'].indexOf(x.state) !== -1; });
      var mk = page || img ? '' : making ? '<span class="dim gl-mk"><i class="lp-pulse" aria-hidden="true"></i>Making a preview…</span>' : '<button type="button" class="btn pri gl-see" data-mkprev="' + esc(j.id) + '">Make a preview</button>';
      var opens = see + mk + live + outs.filter(function (o) { return o !== page && o !== img && !isPrev(o); }).slice(0, 2).map(function (o) { return '<a href="' + esc(fileUrl(j, o.n)) + '" target="_blank" rel="noopener">Open ' + esc(o.path.split('/').pop()) + '</a>'; }).join('');
      return '<article class="gl-card" data-agent="' + esc(j.executor === 'claude' ? (j.model === 'opus' ? 'claude-opus' : 'claude-sonnet') : 'codex') + '">' +
        (page || img || r.previewUrl ? '<a class="gl-cover" href="' + esc(page ? fileUrl(j, page.n) : img ? fileUrl(j, img.n) : r.previewUrl) + '" target="_blank" rel="noopener">' + cover + '</a>'
          : '<div class="gl-cover">' + cover + '</div>') +
        '<div class="gl-body"><b>' + esc(taskTitle(j).slice(0, 90)) + '</b><span class="dim">' + esc(who) + (j.updatedAt ? ' · ' + esc(ago(j.updatedAt)) : '') + '</span>' +
        '<div class="gl-links">' + opens + (r.prUrl ? '<a href="' + esc(r.prUrl) + '" target="_blank" rel="noopener">Draft PR</a>' : '') + '</div></div></article>';
    }).join('') + '</div>';
  }
  function paintProjects(root) {
    var a = root.querySelector('#pm-plans');
    if (a) {
      // A repaint every few seconds must not close an "earlier updates" list Osman opened.
      var opened = Array.prototype.map.call(a.querySelectorAll('details[data-lp][open]'), function (d) { return d.getAttribute('data-lp'); });
      // Nor wipe an answer Osman is typing into a card, or move his cursor.
      var typed = Array.prototype.map.call(a.querySelectorAll('.ak-in'), function (i) { return { id: i.id, value: i.value, focus: document.activeElement === i, at: i.selectionStart }; });
      a.innerHTML = projectsHtml();
      var g = root.querySelector('#bx-gallery'); if (g) g.innerHTML = galleryHtml();
      opened.forEach(function (id) { var d = a.querySelector('details[data-lp="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]'); if (d) d.open = true; });
      typed.forEach(function (t) {
        var i = document.getElementById(t.id); if (!i || !a.contains(i)) return;
        i.value = t.value;
        if (t.focus) { i.focus(); try { i.setSelectionRange(t.at, t.at); } catch (e) { /* not a text field */ } }
      });
    }
    var b = root.querySelector('#pm-preview'); if (b) b.innerHTML = pmPreview ? pmPreview.map(function (p) { return planHtml(p, true); }).join('') : '';
  }

  // ---- loading and moving plans forward ----
  function loadAll(root) {
    return Promise.all([
      builderApi('GET', '/pm').then(function (d) { pmPlans = Array.isArray(d.plans) ? d.plans : []; }).catch(function () { pmPlans = []; }),
      builderApi('GET', '').then(function (d) { jobs = Array.isArray(d.jobs) ? d.jobs : []; budget = d.budget || 'unavailable'; }).catch(function () { jobs = []; budget = 'unavailable'; })
    ]).then(function () { paintProjects(root); paintSide(root); });
  }
  function runCheck(root) {
    var t = root.querySelector('#bx-team'); if (t) t.classList.add('busy');
    return builderApi('POST', '/pm/check', {}).then(function (d) { check = d.agents || {}; runnerSeenAt = d.runnerSeenAt || null; })
      .catch(function () { check = {}; }).then(function () { if (t) t.classList.remove('busy'); paintSide(root); });
  }
  // While the page is open, every running plan moves one step forward at the same time, every few seconds. A queued or
  // running box build with no open plan still refreshes, so its live progress keeps moving.
  function tickPlans(root) {
    if (!document.body.contains(root)) { clearInterval(pmTimer); pmTimer = null; return; }
    var open = (pmPlans || []).filter(function (p) { return p.state === 'approved'; });
    if (!open.length) { if (anyJobMoving() && !document.hidden) loadAll(root); return; }
    Promise.all(open.map(function (p) { return builderApi('POST', '/pm/advance', { id: p.id }).catch(function () { return null; }); }))
      .then(function () { return loadAll(root); });
  }
  function goals(root) { return root.querySelector('#pm-goals').value.split('\n').map(function (g) { return g.trim(); }).filter(Boolean); }
  function repoFor(text) { return /salone ?hire|saloneworks|salone works|salon hire/i.test(text) ? 'osman-jalloh-lab/saloneworks' : 'osman-jalloh-lab/Lavaal-'; }

  function composerHtml() {
    return '<section class="card bx-compose" id="pm-form"><label class="bx-ask" for="pm-goals">What should the team build?</label>' +
      '<textarea id="pm-goals" rows="5" maxlength="3000" placeholder="One goal per line, up to 5. For example:&#10;Build a landing page for SaloneHire employers&#10;Research 3 competitors for SaloneHire in Sierra Leone&#10;Fix the footer typo on lavaall.com"></textarea>' +
      '<div class="bx-row"><div class="bx-seg" role="radiogroup" aria-label="Who does the work">' +
          '<button type="button" role="radio" aria-checked="true" data-mode="team" class="on">Project manager</button>' +
          '<button type="button" role="radio" aria-checked="false" data-mode="one">One builder</button></div>' +
        '<label class="bx-pick" hidden><span class="sr">Builder</span><select id="bd-builder">' + BUILDERS.map(function (b) { return '<option value="' + b.v + '">' + esc(b.label) + ' · ' + b.cost + '</option>'; }).join('') + '</select></label>' +
        '<span class="bx-grow"></span>' +
        '<button class="btn" type="button" data-pm="plan">Preview</button>' +
        '<button class="btn pri bx-go" type="button" data-pm="approve">Run</button></div>' +
      '<p class="bx-msg" id="pm-msg" role="status" aria-live="polite"></p>' +
      '<div id="pm-preview"></div></section>';
  }

  function mountBuilder(root) {
    loadAll(root).then(function () { if (!check) runCheck(root); });
    if (pmTimer) clearInterval(pmTimer);
    pmTimer = setInterval(function () { tickPlans(root); }, 6000);
    root.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target : null; if (!t) return;
      var modeBtn = t.closest('[data-mode]');
      if (modeBtn) {
        mode = modeBtn.getAttribute('data-mode');
        Array.prototype.forEach.call(root.querySelectorAll('[data-mode]'), function (b) { var on = b === modeBtn; b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
        root.querySelector('.bx-pick').hidden = mode !== 'one';
        root.querySelector('[data-pm="plan"]').hidden = mode === 'one';
        return;
      }
      if (t.closest('[data-check]')) { runCheck(root); return; }
      var akPick = t.closest('[data-ak-pick]');
      if (akPick) {
        var akInput = akPick.closest('.ak-q').querySelector('.ak-in');
        if (akInput) { akInput.value = akPick.getAttribute('data-val'); akInput.focus(); }
        return;
      }
      var ak = t.closest('[data-ak]');
      if (ak) { answerCard(root, ak.closest('.ak'), ak.getAttribute('data-ak')); return; }
      var retry = t.closest('[data-pm-retry]');
      if (retry) {
        builderApi('POST', '/pm/retry', { id: retry.getAttribute('data-pm-retry') })
          .then(function () { say(root, 'Retrying. Keep this page open while it runs.'); return loadAll(root); })
          .then(function () { tickPlans(root); })
          .catch(function (err) { say(root, 'Could not retry: ' + err.message.replace(/_/g, ' ') + '.'); });
        return;
      }
      var mkp = t.closest('[data-mkprev]');
      if (mkp) {
        mkp.disabled = true;
        builderApi('POST', '/preview', { job_id: mkp.getAttribute('data-mkprev') })
          .then(function () { say(root, 'Making a preview on your PC. It shows on the card in a few minutes; nothing in the build changes.'); return loadAll(root); })
          .catch(function (err) { mkp.disabled = false; say(root, 'Could not start the preview: ' + err.message.replace(/_/g, ' ') + '.'); });
        return;
      }
      if (t.closest('[data-show-old]')) { showOld = !showOld; paintProjects(root); return; }
      var reset = t.closest('[data-budget-reset]');
      if (reset) {
        if (!window.confirm('Set this month\'s counted spend back to $0? Use this once to clear the old flat estimates. Your added allowance stays.')) return;
        builderApi('POST', '/budget', { reset: 'month' }).then(function () { return loadAll(root); })
          .catch(function (err) { say(root, 'Could not reset: ' + err.message.replace(/_/g, ' ') + '.'); });
        return;
      }
      var bud = t.closest('[data-budget]');
      if (bud) {
        if (!window.confirm('Add $' + bud.getAttribute('data-budget') + ' to this month and continue? Top up your API credits if needed.')) return;
        builderApi('POST', '/budget', { add: bud.getAttribute('data-budget') }).then(function () { return loadAll(root); })
          .catch(function (err) { say(root, 'Could not continue: ' + err.message.replace(/_/g, ' ') + '.'); });
        return;
      }
      var act = t.closest('[data-pm]');
      if (!act) return;
      var g = goals(root);
      if (!g.length) { say(root, 'Type at least one goal first.'); return; }
      if (act.getAttribute('data-pm') === 'plan') {
        builderApi('POST', '/pm/plan', { goals: g }).then(function (d) { pmPreview = d.plans || []; paintProjects(root); say(root, 'Preview only: nothing is saved or spent. Press Run to start.'); })
          .catch(function (err) { say(root, 'Could not plan: ' + err.message.replace(/_/g, ' ') + '.'); });
        return;
      }
      if (mode === 'one') {
        var pick = root.querySelector('#bd-builder').value.split('|');
        var task = g.join('. ');
        if (pick[1] === 'opus' && !window.confirm('Claude Opus counts $6 toward this month. Run it?')) return;
        builderApi('POST', '/approve', { repo: repoFor(task), branch: 'os-build/' + slug(task), objective: task, executor: pick[0], model: pick[1] })
          .then(function () { root.querySelector('#pm-goals').value = ''; say(root, 'Queued. It runs on the box and opens a draft PR.'); return loadAll(root); })
          .catch(function (err) { say(root, 'Not queued: ' + err.message.replace(/_/g, ' ') + '.'); });
        return;
      }
      if (!window.confirm('Run ' + g.length + (g.length === 1 ? ' goal' : ' goals') + '? Research and design start now; code goes to the box and opens draft PRs.')) return;
      builderApi('POST', '/pm/approve', { goals: g }).then(function () {
        pmPreview = null; root.querySelector('#pm-goals').value = '';
        say(root, 'Running. Keep this page open; steps move forward on their own.');
        return loadAll(root);
      }).then(function () { tickPlans(root); })
        .catch(function (err) { say(root, 'Not started: ' + err.message.replace(/_/g, ' ') + '.'); });
    });
  }

  function logHtml(log, items) {
    var waiting = items.filter(function (i) { return i.status === 'waiting'; }).length;
    var tiles = '<div class="grid g4">' + LANES.map(function (l) {
      var n = items.filter(function (i) { return i.status === l.key; }).length;
      return '<div class="card kpi t-' + l.tint + '"><span>' + esc(l.label) + '</span><b class="num">' + (log ? n : '—') + '</b><i>' + (log ? 'items' : 'no build log yet') + '</i></div>';
    }).join('') + '</div>';
    var body = !log ? '<section class="card mt">' + OS.empty('No build log has been received yet.', 'build') + '</section>'
      : LANES.map(function (l) {
        var rows = items.filter(function (i) { return i.status === l.key; });
        return '<section class="card mt bl-lane' + (l.key === 'waiting' && rows.length ? ' wait' : '') + '"><div class="ch"><h3>' + esc(l.label) + '</h3><div class="r"><span class="num">' + rows.length + '</span></div></div>' +
          (rows.length ? rows.map(item).join('') : '<div class="empty"><b>' + esc(l.empty) + '</b></div>') + '</section>';
      }).join('');
    return '<details class="bx-log"' + (waiting ? ' open' : '') + '><summary>Build log' + (log ? ' · ' + items.length + ' items' + (waiting ? ' · ' + waiting + ' waiting on you' : '') + ' · updated ' + esc(OS.fmtTime(log.receivedAt)) : '') + '</summary>' + tiles + body + '</details>';
  }

  OS.buildPlanHtml = planHtml;
  OS.registerView('build', {
    render: function (ctx) {
      var log = ctx.data.build;
      var items = log && Array.isArray(log.items) ? log.items.filter(function (i) { return !OS.inBusiness || OS.inBusiness(i.project); }) : [];
      var head = '<div class="ph"><div><h1>Build</h1><p>Tell the team what to build' + (OS.business && OS.business() !== 'all' ? ' for ' + esc(OS.businessLabel()) : '') + '. Research, design and code run side by side and come back as draft PRs.</p></div></div>';
      return head +
        '<div class="bx"><div class="bx-main">' + composerHtml() + '<section class="card bx-gallery" id="bx-gallery">' + galleryHtml() + '</section></div>' +
          '<aside class="card bx-side"><div id="bd-budget">' + budgetHtml() + '</div><div id="bx-team">' + teamHtml() + '</div></aside></div>' +
        '<div class="sect">Projects</div><div id="pm-plans" class="bx-projects">' + projectsHtml() + '</div>' +
        logHtml(log, items);
    },
    mount: function (root) { mountBuilder(root); }
  });
})();

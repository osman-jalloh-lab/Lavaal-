/* LAVAALL OS AI council: a round table for a new business or a big idea. Osman types the idea (or tells Jarvis,
   which hands it here), three seats debate it side by side (Market scout, Operator, Skeptic), and a chair writes one
   plan: verdict, where they agreed and disagreed, first five steps, the cheapest test, open questions. "Another round"
   lets each seat answer the others. Answers are plain language. Talks only to /ops/os/council on this site; nothing is
   sent, posted, built or spent beyond the model calls (each at its real cost). */
(function () {
  'use strict';
  var OS = window.OS;
  var esc = OS.esc;

  var sessions = null;   // latest 20 from the server
  var openId = '';       // the session on screen
  var busy = false;
  var pending = '';      // an idea handed over by Jarvis before the page was open

  function api(method, path, body) {
    return window.fetch('/ops/os/council' + path, {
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
  function plain(t) { return OS.plainText ? OS.plainText(t) : String(t || ''); }
  function current() { return (sessions || []).filter(function (s) { return s.id === openId; })[0] || null; }
  function put(s) {
    if (!s) return;
    sessions = (sessions || []).filter(function (x) { return x.id !== s.id; });
    sessions.unshift(s);
  }

  function seatHtml(seat) {
    var body = seat.r1 ? '<div class="rt-text">' + esc(plain(seat.r1)) + '</div>' : seat.error ? '<p class="pm-why">' + esc(seat.error) + '</p>'
      : '<p class="rt-wait"><i class="lp-pulse" aria-hidden="true"></i>Thinking…</p>';
    var r2 = seat.r2 ? '<div class="rt-r2"><div class="bx-k">Round 2</div><div class="rt-text">' + esc(plain(seat.r2)) + '</div></div>' : '';
    return '<article class="rt-seat" data-agent="' + esc(seat.agent || seat.harness || '') + '"><div class="rt-h"><b>' + (OS.logo ? OS.logo(seat.harness) : '') + esc(seat.label) + '</b><span>' + esc(seat.model || seat.harness || 'no model') + '</span></div>' + body + r2 + '</article>';
  }
  function sessionHtml(s) {
    if (!s) return '';
    var chair = s.chair || {};
    var plan = chair.plan ? '<section class="card rt-plan"><div class="bx-k">The plan · chaired by ' + esc(chair.model || chair.harness || '') + '</div><div class="rt-text">' + esc(plain(chair.plan)) + '</div></section>'
      : chair.error ? '<section class="card rt-plan"><p class="pm-why">' + esc(chair.error) + '</p></section>'
        : (s.seats || []).some(function (x) { return x.r1; }) && busy ? '<section class="card rt-plan"><p class="rt-wait"><i class="lp-pulse" aria-hidden="true"></i>The chair is writing the plan…</p></section>' : '';
    var canMore = !busy && (s.seats || []).some(function (x) { return x.r1; }) && !(s.seats || []).every(function (x) { return x.r2 || !x.r1; });
    return '<section class="card rt-idea"><div class="bx-k">The idea</div><p>' + esc(s.idea) + '</p>' +
      (canMore ? '<button class="btn" type="button" data-rt="round2">Another round: let them answer each other</button>' : '') + '</section>' +
      '<div class="rt-seats">' + (s.seats || []).map(seatHtml).join('') + '</div>' + plan;
  }
  function listHtml() {
    if (sessions === null) return '<p class="note">Loading…</p>';
    if (!sessions.length) return '<p class="note">Past ideas show here.</p>';
    return '<ul class="rt-list">' + sessions.map(function (s) {
      return '<li><button type="button" class="' + (s.id === openId ? 'on' : '') + '" data-rt-open="' + esc(s.id) + '">' + esc(String(s.idea).slice(0, 70)) + '<span class="dim">' + esc(OS.fmtTime ? OS.fmtTime(s.createdAt) : s.createdAt) + (s.state === 'done' ? ' · plan ready' : '') + '</span></button></li>';
    }).join('') + '</ul>';
  }
  function paint(root) {
    var a = root.querySelector('#rt-session'); if (a) a.innerHTML = sessionHtml(current());
    var b = root.querySelector('#rt-list'); if (b) b.innerHTML = listHtml();
    var go = root.querySelector('#rt-go'); if (go) go.disabled = busy;
  }
  function say(root, text) { var m = root.querySelector('#rt-msg'); if (m) m.textContent = text || ''; }

  // One debate: every seat speaks at once (one request each, so each gets its own 30 s), then the chair.
  function runRound(root, s, round) {
    busy = true; paint(root);
    var seats = (s.seats || []).filter(function (x) { return round === 1 || x.r1; });
    return Promise.all(seats.map(function (seat) {
      return api('POST', '/seat', { id: s.id, seat: seat.id, round: round }).then(function (d) { put(d.session); paint(root); }).catch(function () { return null; });
    })).then(function () {
      return api('POST', '/chair', { id: s.id }).then(function (d) { put(d.session); }).catch(function (err) { say(root, 'The chair could not finish: ' + err.message.replace(/_/g, ' ') + '.'); });
    }).then(function () { busy = false; paint(root); });
  }
  function start(root, idea) {
    var text = String(idea || '').trim();
    if (!text) { say(root, 'Type the idea first.'); return; }
    if (busy) return;
    say(root, '');
    busy = true; paint(root);
    api('POST', '/start', { idea: text }).then(function (d) {
      put(d.session); openId = d.session.id;
      var box = root.querySelector('#rt-idea'); if (box) box.value = '';
      busy = false;
      return runRound(root, d.session, 1);
    }).catch(function (err) { busy = false; paint(root); say(root, 'Could not start: ' + err.message.replace(/_/g, ' ') + '.'); });
  }

  // Jarvis hands an idea over: open the page and start the debate.
  OS.startCouncil = function (idea) {
    pending = String(idea || '').slice(0, 4000);
    OS.go('roundtable');
  };

  OS.registerView('roundtable', {
    render: function () {
      return '<div class="ph"><div><h1>AI council</h1><p>Bring a new business or a big idea. A market scout, an operator and a skeptic debate it, then a chair writes the plan. You can also just tell Jarvis.</p></div></div>' +
        '<div class="rt"><div class="rt-main"><section class="card bx-compose"><label class="bx-ask" for="rt-idea">What is the idea?</label>' +
        '<textarea id="rt-idea" maxlength="4000" placeholder="For example: a phone repair and parts shop in Freetown that also sells refurbished laptops to students"></textarea>' +
        '<div class="bx-row"><span class="bx-grow"></span><button class="btn pri bx-go" id="rt-go" type="button">Bring it to the council</button></div><p class="bx-msg" id="rt-msg" role="status" aria-live="polite"></p></section>' +
        '<div id="rt-session"></div></div>' +
        '<aside class="card bx-side"><div class="bx-k">Past ideas</div><div id="rt-list"></div></aside></div>';
    },
    mount: function (root) {
      root.addEventListener('click', function (e) {
        var t = e.target;
        if (t.closest('#rt-go')) { start(root, root.querySelector('#rt-idea').value); return; }
        var o = t.closest('[data-rt-open]'); if (o) { openId = o.getAttribute('data-rt-open'); paint(root); return; }
        if (t.closest('[data-rt="round2"]')) { var s = current(); if (s) runRound(root, s, 2); }
      });
      api('GET', '').then(function (d) {
        sessions = Array.isArray(d.sessions) ? d.sessions : [];
        if (!openId && sessions.length) openId = sessions[0].id;
        paint(root);
      }).catch(function () { sessions = []; paint(root); say(root, 'Could not load past ideas.'); })
        .then(function () { if (pending) { var idea = pending; pending = ''; start(root, idea); } });
    }
  });
})();

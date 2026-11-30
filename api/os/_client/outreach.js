/* LAVAALL OS Outreach: a kanban by stage (Drafted / Approved / Sent / Replied / Bounced).
   View only. Nothing is sent from here and nothing is saved: dragging a card moves it on screen
   and it snaps back on the next load. Reads data.outreach (lead cards), which stays null: lead names are not
   stored. The daily Sierra Leone leads routine posts COUNTS ONLY (the outreach-stats feed), read as
   data.outreachStats and shown in the column headers. */
(function () {
  'use strict';
  var OS = window.OS;
  var esc = OS.esc;

  var STAGES = ['Drafted', 'Approved', 'Sent', 'Replied', 'Bounced'];
  var DOT = { Drafted: 'wait', Approved: 'wait', Sent: 'ok', Replied: 'ok', Bounced: 'bad' };

  function stageOf(lead) {
    var s = String(lead && lead.stage || '').toLowerCase();
    for (var i = 0; i < STAGES.length; i++) if (STAGES[i].toLowerCase() === s) return STAGES[i];
    return '';
  }

  function cardHtml(lead) {
    var meta = [lead.kind, lead.place].filter(Boolean).join(' · ');
    return '<div class="kc" draggable="true" data-id="' + esc(lead.id) + '"><b>' + esc(lead.name) + '</b>' +
      (meta ? '<small>' + esc(meta) + '</small>' : '') +
      (lead.note ? '<div class="m"><span class="pill' + (stageOf(lead) === 'Bounced' ? ' bad' : '') + '">' + esc(lead.note) + '</span></div>' : '') + '</div>';
  }

  function board(leads, stats) {
    var byStage = {};
    STAGES.forEach(function (s) { byStage[s] = []; });
    (leads || []).forEach(function (l) { var s = stageOf(l); if (s) byStage[s].push(l); });
    return '<div class="kb">' + STAGES.map(function (s) {
      var n = leads ? byStage[s].length : stats ? stats[s.toLowerCase()] : null;
      return '<div class="col" data-stage="' + s + '"><h4><span class="dot ' + DOT[s] + '"></span>' + s +
        '<span class="num" data-count>' + (n === null ? '—' : n) + '</span></h4>' +
        (leads ? byStage[s].map(cardHtml).join('') : '') + '</div>';
    }).join('') + '</div>';
  }

  OS.registerView('outreach', {
    render: function (ctx) {
      var leads = ctx.data.outreach;
      var stats = ctx.data.outreachStats;
      var head = '<div class="ph"><div><h1>Outreach</h1><p>' + (stats && !leads ? 'Counts by stage. View only; nothing is sent from here.' : 'Leads by stage. View only; nothing is sent from here.') + '</p></div></div>';
      var note = leads !== null ? ''
        : stats
          ? '<p class="note foot">Counts only, as of ' + esc(stats.date) + '. No lead names or addresses are stored here.</p>'
          : '<div class="card mb">' + OS.empty('No outreach counts have been received yet.', 'outreach') + '</div>';
      return head + '<section class="card mb" id="sent-mail"><div class="ch"><h3>Sent emails</h3><div class="r"><button class="btn" type="button" id="sent-refresh">Refresh</button></div></div><div id="sent-body" class="sent-body"><p class="note">Loading your sent mail…</p></div></section>' +
        note + board(leads, stats);
    },
    mount: function (root, ctx) {
      // What Osman actually sent, from his Gmail Sent folder (read-only, same connection as the Inbox).
      function sentRow(m) {
        var when = m.receivedAt ? (OS.fmtTime ? OS.fmtTime(new Date(m.receivedAt).toISOString()) : new Date(m.receivedAt).toLocaleString()) : '';
        return '<li class="sent-row"><div><b>' + esc(m.subject || '(no subject)') + '</b><span class="dim">To ' + esc(m.to || 'unknown') + '</span></div>' +
          '<p>' + esc(m.snippet || '') + '</p><time>' + esc(when) + '</time></li>';
      }
      function loadSent(fresh) {
        var host = root.querySelector('#sent-body');
        if (!host || !OS.loadMail) return;
        OS.loadMail('sent', fresh).then(function (d) {
          if (d.error) { host.innerHTML = '<p class="note">' + esc(d.message || 'Sent mail could not be loaded.') + '</p>'; return; }
          if (!d.connected) { host.innerHTML = '<p class="note">' + esc(d.message || 'Gmail is not connected. Connect Google on the Inbox page.') + '</p>'; return; }
          var items = Array.isArray(d.items) ? d.items : [];
          host.innerHTML = items.length ? '<p class="note">From ' + esc(d.mailbox || 'your Gmail') + ', newest first.</p><ul class="sent-list">' + items.map(sentRow).join('') + '</ul>'
            : '<p class="note">Nothing in the Sent folder of ' + esc(d.mailbox || 'this mailbox') + '.</p>';
        });
      }
      loadSent(false);
      root.addEventListener('click', function (e) { if (e.target.closest('#sent-refresh')) loadSent(true); });
      var dragged = null;
      function recount() {
        Array.prototype.forEach.call(root.querySelectorAll('.col'), function (col) {
          var c = col.querySelector('[data-count]');
          if (c && ctx.data.outreach) c.textContent = col.querySelectorAll('.kc').length;
        });
      }
      root.addEventListener('dragstart', function (e) {
        var c = e.target.closest ? e.target.closest('.kc') : null;
        if (!c) return;
        dragged = c; c.classList.add('drag');
        if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.getAttribute('data-id') || ''); }
      });
      root.addEventListener('dragend', function () { if (dragged) dragged.classList.remove('drag'); dragged = null; });
      root.addEventListener('dragover', function (e) {
        var col = e.target.closest ? e.target.closest('.col') : null;
        if (col && dragged) { e.preventDefault(); col.classList.add('over'); }
      });
      root.addEventListener('dragleave', function (e) {
        var col = e.target.closest ? e.target.closest('.col') : null;
        if (col) col.classList.remove('over');
      });
      root.addEventListener('drop', function (e) {
        var col = e.target.closest ? e.target.closest('.col') : null;
        if (!col || !dragged) return;
        e.preventDefault();
        col.classList.remove('over');
        col.appendChild(dragged);
        recount();
        OS.toast('Moved on screen only. Nothing was saved or sent.');
      });
    }
  });
})();

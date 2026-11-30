/* LAVAALL OS Agents in 3D: the team as a slowly turning constellation. Jarvis sits in the middle; the AI agents (with
   their real logos) and the desks orbit on a sphere, joined to Jarvis by thin lines. Drag to spin it, click a desk to
   open it. Plain DOM and SVG with a small perspective projection: no libraries, no network calls. Holds still when the
   system asks for reduced motion, and stops when the page is hidden or left. */
(function () {
  'use strict';
  var OS = window.OS;
  var esc = OS.esc;

  var AGENTS = [
    { id: 'grok', label: 'Grok', role: 'Research' },
    { id: 'deepseek', label: 'DeepSeek', role: 'Specs and writing' },
    { id: 'hermes', label: 'Hermes', role: 'Answers and drafts' },
    { id: 'codex', label: 'Codex', role: 'Small code changes' },
    { id: 'claude-sonnet', label: 'Claude Sonnet', role: 'Everyday code' },
    { id: 'claude-opus', label: 'Claude Opus', role: 'Big builds' }
  ];

  function nodes(data) {
    // Short desk names on the ring ("LAVAALL Sales & Customer Success" -> "Sales & Customer Success").
    var desks = ((data && data.desks) || []).slice(0, 12).map(function (d) { return { id: String(d.id || ''), label: String(d.name || d.title || d.id || '').replace(/^LAVAALL\s+/i, '').slice(0, 28), role: 'Desk', desk: true }; });
    return AGENTS.map(function (a) { return { id: a.id, label: a.label, role: a.role, desk: false }; }).concat(desks);
  }

  // One tilted orbit round Jarvis, agents and desks taking turns, evenly spaced: nothing sits on the centre and no
  // two cards stack. Each node is an angle on the orbit; the orbit spins and the front (bottom) of it comes closer.
  function rings(list) {
    var ai = list.filter(function (n) { return !n.desk; }), dk = list.filter(function (n) { return n.desk; });
    var order = [];
    for (var i = 0; i < Math.max(ai.length, dk.length); i++) { if (ai[i]) order.push(ai[i]); if (dk[i]) order.push(dk[i]); }
    return list.map(function (n) { return { t: (order.indexOf(n) / Math.max(1, list.length)) * Math.PI * 2 }; });
  }

  OS.agentsSceneHtml = function (data) {
    var list = nodes(data);
    return '<section class="card a3d" aria-label="Your team in 3D"><div class="a3d-h"><div class="bx-k">Your team</div><span class="dim">Drag to spin · click a desk to open it</span></div>' +
      '<div class="a3d-stage" tabindex="0"><svg class="a3d-lines" aria-hidden="true"></svg>' +
      '<div class="a3d-core"><span class="a3d-orb" aria-hidden="true"></span><b>Jarvis</b><small>and the project manager</small></div>' +
      list.map(function (n, i) {
        return '<button type="button" class="a3d-node' + (n.desk ? ' desk' : '') + '" data-i="' + i + '" data-agent="' + esc(n.id) + '"' + (n.desk ? ' data-go="desks/' + esc(n.id) + '"' : ' tabindex="-1"') + '>' +
          (OS.logo ? OS.logo(n.id) : '') + '<b>' + esc(n.label) + '</b><small>' + esc(n.role) + '</small></button>';
      }).join('') + '</div></section>';
  };

  OS.mountAgentsScene = function (root, data) {
    var stage = root.querySelector('.a3d-stage');
    if (!stage) return;
    var els = Array.prototype.slice.call(stage.querySelectorAll('.a3d-node'));
    var svg = stage.querySelector('.a3d-lines');
    var pts = rings(nodes(data));
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var ry = 0.4, rx = -1.1, vy = still ? 0 : 0.0025, drag = null, raf = 0;

    function frame() {
      var w = stage.clientWidth, h = stage.clientHeight, cx = w / 2, cy = h / 2;
      var tilt = 0.55 + 0.45 * Math.abs(Math.sin(rx));   // dragging up and down opens or flattens the orbit
      var Rx = w / 2 - 90, Ry = (h / 2 - 44) * tilt;
      var lines = '';
      els.forEach(function (el, i) {
        var t = pts[i].t + ry, z = Math.sin(t);           // z: -1 at the back (top), 1 at the front (bottom)
        var px = cx + Math.cos(t) * Rx, py = cy + z * Ry;
        var near = (z + 1) / 2;
        el.style.transform = 'translate(' + (px - el.offsetWidth / 2).toFixed(1) + 'px,' + (py - el.offsetHeight / 2).toFixed(1) + 'px) scale(' + (0.8 + near * 0.25).toFixed(3) + ')';
        el.style.zIndex = String(Math.round(60 + near * 40));
        el.style.opacity = (0.62 + near * 0.38).toFixed(2);
        lines += '<line x1="' + cx + '" y1="' + cy + '" x2="' + px.toFixed(1) + '" y2="' + py.toFixed(1) + '" style="opacity:' + (0.1 + near * 0.3).toFixed(2) + '"' + (el.classList.contains('desk') ? ' class="d"' : '') + '/>';
      });
      svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      svg.innerHTML = lines;
    }
    function loop() {
      if (!document.body.contains(stage)) { raf = 0; return; }
      if (!drag && !document.hidden) ry += vy;
      frame();
      raf = still ? 0 : window.requestAnimationFrame(loop);
    }
    stage.addEventListener('pointerdown', function (e) {
      if (e.target.closest('.a3d-node.desk')) return;
      drag = { x: e.clientX, y: e.clientY, ry: ry, rx: rx };
      stage.setPointerCapture && stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', function (e) {
      if (!drag) return;
      ry = drag.ry + (e.clientX - drag.x) * 0.008;
      rx = Math.max(-1.1, Math.min(1.1, drag.rx + (e.clientY - drag.y) * 0.006));
      if (still) frame();
    });
    function end() { drag = null; }
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    stage.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { ry -= 0.2; frame(); } else if (e.key === 'ArrowRight') { ry += 0.2; frame(); }
    });
    stage.addEventListener('click', function (e) {
      var d = e.target.closest('.a3d-node.desk');
      if (d) OS.go('desks', d.getAttribute('data-go').split('/')[1]);
    });
    frame();
    if (!still) raf = window.requestAnimationFrame(loop);
  };
})();

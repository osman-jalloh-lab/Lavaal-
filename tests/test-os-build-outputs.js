// tests/test-os-build-outputs.js — what a build made: a Desktop copy and a "What it made" list on the Build page (Osman, 28 Nov 2026).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.join(__dirname, '..');
const outputs = require(path.join(root, 'scripts/os-runner/outputs.js'));
const builder = require(path.join(root, 'api/ops/_os_builder.js'));
const runner = require(path.join(root, 'scripts/os-runner/index.js'));

const results = [];
function check(name, cond) { results.push({ name, pass: !!cond }); }
function mockRes() {
  const res = { statusCode: 200, headers: {}, body: '' };
  res.status = (c) => { res.statusCode = c; return res; };
  res.setHeader = (k, v) => { res.headers[String(k).toLowerCase()] = v; return res; };
  res.send = (b) => { res.body = b == null ? '' : String(b); return res; };
  return res;
}
function fakeKv() {
  const store = new Map(); const lists = new Map(); const log = [];
  const fetchImpl = async (url, init) => {
    const a = JSON.parse(init.body); log.push(a[0]);
    let result = null;
    if (a[0] === 'GET') result = store.has(a[1]) ? store.get(a[1]) : null;
    else if (a[0] === 'SET') { const nx = a.includes('NX'); if (nx && store.has(a[1])) result = null; else { store.set(a[1], a[2]); result = 'OK'; } }
    else if (a[0] === 'LPUSH') { const l = lists.get(a[1]) || []; l.unshift(a[2]); lists.set(a[1], l); result = l.length; }
    else if (a[0] === 'RPUSH') { const l = lists.get(a[1]) || []; l.push(...a.slice(2)); lists.set(a[1], l); result = l.length; }
    else if (a[0] === 'LTRIM') { const l = lists.get(a[1]) || []; const s = a[2] < 0 ? Math.max(0, l.length + a[2]) : a[2]; const e = a[3] < 0 ? l.length + a[3] : a[3]; lists.set(a[1], l.slice(s, e + 1)); result = 'OK'; }
    else if (a[0] === 'EXPIRE') { store.set('ttl:' + a[1], a[2]); result = 1; }
    else if (a[0] === 'LRANGE') { const l = lists.get(a[1]) || []; result = l.slice(a[2], a[3] < 0 ? l.length + a[3] + 1 : a[3] + 1); }
    else if (a[0] === 'INCRBYFLOAT') { const v = Number(store.get(a[1]) || 0) + Number(a[2]); store.set(a[1], String(v)); result = String(v); }
    else if (a[0] === 'DEL') { store.delete(a[1]); result = 1; }
    return { ok: true, json: async () => ({ result }) };
  };
  return { store, lists, log, fetchImpl };
}
const FOUNDER = { email: 'osmanjalloh104@gmail.com' };
const req = (url, method, body) => ({ url, method, headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' }, body });

(async () => {
  // 1. Where the Desktop copy goes.
  const home = path.join(os.tmpdir(), 'os-out-home');
  const has = (set) => (p) => set.includes(p);
  check('Windows with OneDrive: Desktop under OneDrive', outputs.outputsRoot({ USERPROFILE: home }, has([path.join(home, 'OneDrive', 'Desktop')])) === path.join(home, 'OneDrive', 'Desktop', 'LAVAALL Builds'));
  check('otherwise the plain Desktop', outputs.outputsRoot({ USERPROFILE: home }, has([path.join(home, 'Desktop')])) === path.join(home, 'Desktop', 'LAVAALL Builds'));
  check('OS_RUNNER_OUTPUT_DIR overrides', outputs.outputsRoot({ OS_RUNNER_OUTPUT_DIR: path.join(home, 'x'), USERPROFILE: home }) === path.join(home, 'x'));
  const job = { id: 'job-12345678-1234-1234-1234-1234567890ab', objective: 'Build a flyer for the SaloneHire launch!', repo: 'osman-jalloh-lab/Lavaal-', branch: 'os-build/flyer' };
  check('one folder per build: date, task, id', outputs.folderName(job, Date.UTC(2026, 10, 28)) === '2026-11-28-build-a-flyer-for-the-salonehire-launch-90ab');

  // 2. The copy and the previews.
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'os-out-work-'));
  fs.mkdirSync(path.join(work, 'flyers'));
  fs.writeFileSync(path.join(work, 'flyers', 'launch.html'), '<h1>SaloneHire</h1>');
  fs.writeFileSync(path.join(work, 'flyers', 'launch.png'), Buffer.from([137, 80, 78, 71]));
  fs.writeFileSync(path.join(work, 'app.js'), 'console.log(1)');
  fs.writeFileSync(path.join(work, 'big.html'), 'x'.repeat(outputs.MAX_PREVIEW_BYTES + 1));
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'os-out-root-'));
  const folder = outputs.saveLocal({ work, files: ['flyers/launch.html', 'flyers/launch.png', 'app.js', '../escape.txt', 'missing.txt'], root: rootDir, job, now: Date.UTC(2026, 10, 28), prUrl: 'https://github.com/osman-jalloh-lab/Lavaal-/pull/1' });
  check('the Desktop copy has every changed file, in its folders', fs.existsSync(path.join(folder, 'flyers', 'launch.html')) && fs.existsSync(path.join(folder, 'flyers', 'launch.png')) && fs.existsSync(path.join(folder, 'app.js')));
  check('ABOUT.txt says what was asked and links the draft PR', /Build a flyer/.test(fs.readFileSync(path.join(folder, 'ABOUT.txt'), 'utf8')) && /pull\/1/.test(fs.readFileSync(path.join(folder, 'ABOUT.txt'), 'utf8')));
  check('a path that climbs out of the worktree is never copied', !fs.existsSync(path.join(rootDir, 'escape.txt')) && outputs.safeRel('../escape.txt') === '' && outputs.safeRel('C:/x') === '' && outputs.safeRel('/etc/passwd') === '');
  const pv = outputs.previews({ work, files: ['flyers/launch.html', 'flyers/launch.png', 'app.js', 'big.html'] });
  check('previews: pages and images a browser can show; not code, not oversized files', pv.map((p) => p.path).join() === 'flyers/launch.html,flyers/launch.png' && pv[0].type === 'text/html' && pv[1].type === 'image/png' && Buffer.from(pv[0].data, 'base64').toString() === '<h1>SaloneHire</h1>');
  fs.rmSync(work, { recursive: true, force: true }); fs.rmSync(rootDir, { recursive: true, force: true });

  // 3. The runner keeps the list, the folder and the previews on the job.
  {
    const kv = fakeKv();
    const env = { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', OS_RUNNER_ENABLED: '1', OS_BUILDER_MONTHLY_CAP_USD: '50', OS_RUNNER_CODEX_BILLING: 'plan' };
    const res = mockRes();
    await builder.handleBuilder(req('/ops/os/builder/approve', 'POST', { repo: 'osman-jalloh-lab/Lavaal-', branch: 'os-build/flyer', objective: 'Build a flyer.' }), res, { env, fetchImpl: kv.fetchImpl, session: FOUNDER });
    const sha = 'c'.repeat(40);
    const out = await runner.tick({ env, fetchImpl: kv.fetchImpl, adapter: {
      async execute(j, t, start) { await start(); return { sha, prUrl: 'https://github.com/osman-jalloh-lab/Lavaal-/pull/5', tests: 'passed', made: ['flyers/launch.html', 'app.js'], localFolder: 'C:\\Users\\osman\\OneDrive\\Desktop\\LAVAALL Builds\\2026-11-28-flyer', previews: [{ path: 'flyers/launch.html', type: 'text/html', size: 19, data: Buffer.from('<h1>SaloneHire</h1>').toString('base64') }] }; },
      async githubGet() { return { draft: true, state: 'open', merged: false, head: { ref: 'os-build/flyer', sha, repo: { full_name: 'osman-jalloh-lab/Lavaal-' } }, base: { ref: 'main' } }; },
      async recordActivity() { return true; }, cleanup() {} } });
    const r = out.result;
    check('the job lists what it made and where the Desktop copy is', r.made.join() === 'flyers/launch.html,app.js' && /LAVAALL Builds/.test(r.localFolder) && r.outputs.length === 1 && r.outputs[0].path === 'flyers/launch.html' && !('data' in r.outputs[0]));
    const stored = JSON.parse(kv.store.get(builder.outputKey(env, out.id, 0)));
    check('the preview is kept in KV apart from the job record (the job only lists it)', stored.type === 'text/html' && !/PGgxPl/.test(kv.store.get(builder.jobKey(env, out.id))));
    check('previews expire after 30 days', /'EX', OUTPUT_DAYS \* 86400/.test(fs.readFileSync(path.join(root, 'scripts/os-runner/index.js'), 'utf8')));

    // 4. Serving it: Osman only, sandboxed, the right type.
    const fileReq = (q) => req('/ops/os/builder/file?' + q, 'GET');
    const ok = mockRes();
    await builder.handleBuilder(fileReq(`job=${out.id}&n=0`), ok, { env, fetchImpl: kv.fetchImpl, session: FOUNDER });
    const csp = ok.headers['content-security-policy'] || '';
    check('Osman opens the flyer: its own sandboxed page, no scripts, cannot touch the OS', ok.statusCode === 200 && /^text\/html/.test(ok.headers['content-type']) && /\bsandbox\b/.test(csp) && /default-src 'none'/.test(csp) && !/script-src/.test(csp) && ok.headers['x-content-type-options'] === 'nosniff' && ok.body === '<h1>SaloneHire</h1>');
    const stranger = mockRes();
    await builder.handleBuilder(fileReq(`job=${out.id}&n=0`), stranger, { env, fetchImpl: kv.fetchImpl, session: { email: 'drake@example.com' } });
    const anon = mockRes();
    await builder.handleBuilder(fileReq(`job=${out.id}&n=0`), anon, { env, fetchImpl: kv.fetchImpl, session: null });
    check('nobody else can open it', stranger.statusCode === 403 && anon.statusCode === 401);
    const bad = mockRes();
    await builder.handleBuilder(fileReq('job=../../x&n=0'), bad, { env, fetchImpl: kv.fetchImpl, session: FOUNDER });
    const gone = mockRes();
    await builder.handleBuilder(fileReq(`job=${out.id}&n=7`), gone, { env, fetchImpl: kv.fetchImpl, session: FOUNDER });
    check('a bad id is refused; a missing file is a 404', bad.statusCode === 400 && gone.statusCode === 404);
    kv.store.set(builder.outputKey(env, out.id, 1), JSON.stringify({ path: 'x.js', type: 'application/javascript', data: 'YQ==' }));
    const js = mockRes();
    await builder.handleBuilder(fileReq(`job=${out.id}&n=1`), js, { env, fetchImpl: kv.fetchImpl, session: FOUNDER });
    check('only page, image, PDF and text types are ever served', js.statusCode === 404);
  }
  // 5. See it (29 Nov 2026: "when it builds it, I could actually click and see what I need, not just the repo").
  {
    const job = { objective: 'Build a flyer for the SaloneHire launch', repo: 'osman-jalloh-lab/saloneworks', branch: 'os-build/x' };
    check('the builder is asked for a standalone preview of anything visual, kept out of the PR', /os-previews\/<short-name>\.html/.test(runner.promptFor(job)) && /no template tags, no scripts/.test(runner.promptFor(job)) && /will not be committed/.test(runner.promptFor(job)));
    const w = fs.mkdtempSync(path.join(os.tmpdir(), 'os-lift-'));
    fs.mkdirSync(path.join(w, 'work', 'os-previews'), { recursive: true });
    fs.writeFileSync(path.join(w, 'work', 'os-previews', 'flyer.html'), '<h1>Flyer</h1>');
    fs.writeFileSync(path.join(w, 'work', 'os-previews', 'run.js'), 'x');
    const got = runner.liftPreviews(path.join(w, 'work'), path.join(w, 'out'));
    check('previews are lifted out of the checkout (never committed); only pages and images', got.join() === 'flyer.html' && !fs.existsSync(path.join(w, 'work', 'os-previews')) && fs.existsSync(path.join(w, 'out', 'os-previews', 'flyer.html')));
    fs.rmSync(w, { recursive: true, force: true });
    const calls = [];
    const gh = async (e) => { calls.push(e); return /statuses/.test(e) ? [{ state: 'success', environment_url: 'https://lavaal-git-x-osman14.vercel.app' }] : [{ id: 7 }]; };
    check('a website build gets its live Vercel preview from GitHub', (await runner.livePreview('osman-jalloh-lab/Lavaal-', 'a'.repeat(40), gh, { tries: 1 })) === 'https://lavaal-git-x-osman14.vercel.app');
    const bad = async (e) => (/statuses/.test(e) ? [{ state: 'success', environment_url: 'javascript:alert(1)' }] : [{ id: 7 }]);
    check('only an https preview link is ever kept', (await runner.livePreview('osman-jalloh-lab/Lavaal-', 'a'.repeat(40), bad, { tries: 1, wait: async () => {} })) === '');
    const pf = require(path.join(root, 'scripts/os-runner/platform.js'));
    const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    check('on Windows the picture is taken with Edge (or Chrome) already on the PC', pf.browserPath({ 'ProgramFiles(x86)': 'C:\\Program Files (x86)' }, { platform: 'win32', exists: (p) => p === edge }) === edge && pf.resolveBin(edge, { platform: 'win32' }).cmd === edge);
    const src = fs.readFileSync(path.join(root, 'scripts/os-runner/index.js'), 'utf8');
    check('the picture is taken with scripts off, a throwaway profile, and a 30 s limit', /scriptEnabled=false/.test(src) && /--user-data-dir=\$\{profile\}/.test(src) && /timeout: 30000/.test(src));
  }
  // 6. Make a preview for a build from before builds left previews (29 Nov 2026: old builds still opened the repo).
  {
    const kv = fakeKv();
    const env = { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', OS_RUNNER_ENABLED: '1', OS_BUILDER_MONTHLY_CAP_USD: '50', OS_RUNNER_CODEX_BILLING: 'plan' };
    const hitB = async (url, body, session) => { const res = mockRes(); await builder.handleBuilder(req(url, 'POST', body), res, { env, fetchImpl: kv.fetchImpl, session: session === undefined ? FOUNDER : session }); return { res, out: JSON.parse(res.body || '{}') }; };
    await hitB('/ops/os/builder/approve', { repo: 'osman-jalloh-lab/saloneworks', branch: 'os-build/flyer-old', objective: 'Build a launch flyer.' });
    const sha = 'd'.repeat(40);
    const old = await runner.tick({ env, fetchImpl: kv.fetchImpl, adapter: {
      async execute(j, t, start) { await start(); return { sha, prUrl: 'https://github.com/osman-jalloh-lab/saloneworks/pull/91', tests: 'passed', made: ['templates/flyer.html'], previews: [{ path: 'notes.txt', type: 'text/plain', size: 2, data: 'aGk=' }] }; },
      async githubGet() { return { draft: true, state: 'open', merged: false, head: { ref: 'os-build/flyer-old', sha, repo: { full_name: 'osman-jalloh-lab/saloneworks' } }, base: { ref: 'main' } }; },
      async recordActivity() { return true; }, cleanup() {} } });
    check('an old build has no preview to see', old.state === 'draft_opened' && !old.result.outputs.some((o) => /^os-previews\//.test(o.path)));
    const stranger = await hitB('/ops/os/builder/preview', { job_id: old.id }, { email: 'drake@example.com' });
    const nojob = await hitB('/ops/os/builder/preview', { job_id: 'job-00000000-0000-0000-0000-000000000000' });
    check('only Osman can ask, and only for a real finished build', stranger.res.statusCode === 403 && nojob.res.statusCode === 404);
    const mk = await hitB('/ops/os/builder/preview', { job_id: old.id });
    const again = await hitB('/ops/os/builder/preview', { job_id: old.id });
    const pj = JSON.parse(kv.store.get(builder.jobKey(env, mk.out.job_id)));
    check('Make a preview queues one preview-only job on the same branch, with its own approval; a second click reuses it', mk.res.statusCode === 201 && again.out.job_id === mk.out.job_id && again.out.already === true && pj.previewOf === old.id && pj.branch === 'os-build/flyer-old' && pj.repo === 'osman-jalloh-lab/saloneworks' && /^Preview only, no code changes: Build a launch flyer\./.test(pj.objective) && pj.approvalId);
    check('the preview job tells the builder to change nothing and draw what the branch built', /Do not change, fix or add anything/.test(runner.promptFor(pj, ['templates/flyer.html'])) && /templates\/flyer\.html/.test(runner.promptFor(pj, ['templates/flyer.html'])) && /os-previews\/<short-name>\.html/.test(runner.promptFor(pj)));
    let pushed = false;
    const done = await runner.tick({ env, fetchImpl: kv.fetchImpl, adapter: {
      async execute(j, t, start) { await start(); return { sha: '', prUrl: '', previewOnly: true, tests: 'not run (preview only)', previews: [{ path: 'os-previews/flyer.png', type: 'image/png', size: 4, data: 'iVBORw==' }, { path: 'os-previews/flyer.html', type: 'text/html', size: 14, data: Buffer.from('<h1>Flyer</h1>').toString('base64') }] }; },
      async githubGet() { pushed = true; return null; }, async recordActivity() { pushed = true; return true; }, cleanup() {} } });
    const src = JSON.parse(kv.store.get(builder.jobKey(env, old.id)));
    check('the preview lands on the old build: picture and page first, its own files kept, nothing pushed', done.state === 'preview_made' && !pushed && src.state === 'draft_opened' && src.result.prUrl === 'https://github.com/osman-jalloh-lab/saloneworks/pull/91'
      && src.result.outputs.map((o) => o.path).join() === 'os-previews/flyer.png,os-previews/flyer.html,notes.txt' && src.result.outputs[0].n === 1 && src.result.outputs[2].n === 0
      && JSON.parse(kv.store.get(builder.outputKey(env, old.id, 2))).type === 'text/html');
    check('once made, the build can ask again later (the pending mark is cleared)', !kv.store.has(builder.jobKey(env, old.id) + ':preview'));
    const ofPreview = await hitB('/ops/os/builder/preview', { job_id: done.id });
    check('a preview job itself cannot be previewed', ofPreview.res.statusCode === 404);
    const pg = fs.readFileSync(path.join(root, 'api/os/_client/build.js'), 'utf8');
    check('the Build page offers Make a preview on old builds, shows it is making one, and no longer sends the cover to the repo', /data-mkprev="/.test(pg) && /builderApi\('POST', '\/preview', \{ job_id:/.test(pg) && /Making a preview…/.test(pg) && !/r\.previewUrl \|\| r\.prUrl \|\| '#'/.test(pg));
  }
  // 7. A build that makes the thing itself as a page and changes no code (30 Nov 2026: "it says done, but I'm not seeing it").
  {
    const kv = fakeKv();
    const env = { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', OS_RUNNER_ENABLED: '1', OS_BUILDER_MONTHLY_CAP_USD: '50', OS_RUNNER_CODEX_BILLING: 'plan' };
    await builder.handleBuilder(req('/ops/os/builder/approve', 'POST', { repo: 'osman-jalloh-lab/saloneworks', branch: 'os-build/one-page-flyer', objective: 'Make a one page flyer for SaloneHire.' }), mockRes(), { env, fetchImpl: kv.fetchImpl, session: FOUNDER });
    let checked = false;
    const out = await runner.tick({ env, fetchImpl: kv.fetchImpl, adapter: {
      async execute(j, t, start) { await start(); return { sha: '', prUrl: '', tests: 'passed; no code changes', madeOnly: true, made: [], localFolder: 'C:\\Users\\osman\\Desktop\\LAVAALL Builds\\x', previews: [{ path: 'os-previews/flyer.png', type: 'image/png', size: 4, data: 'iVBORw==' }, { path: 'os-previews/flyer.html', type: 'text/html', size: 14, data: Buffer.from('<h1>Flyer</h1>').toString('base64') }] }; },
      async githubGet() { checked = true; return null; }, async recordActivity() { return true; }, cleanup() {} } });
    check('a flyer made as a page (no code changes) is kept: state Made, pictures stored, Desktop folder noted, no PR looked for', out.state === 'made' && !checked && out.result.outputs.map((o) => o.path).join() === 'os-previews/flyer.png,os-previews/flyer.html' && /LAVAALL Builds/.test(out.result.localFolder) && !out.result.prUrl
      && JSON.parse(kv.store.get(builder.outputKey(env, out.id, 1))).type === 'text/html');
    const src = fs.readFileSync(path.join(root, 'scripts/os-runner/index.js'), 'utf8');
    check('the runner keeps the lifted previews when there is nothing to commit, instead of returning no changes', /if \(!lifted\.length\) return \{ sha: '', prUrl: '', tests: 'passed; no changes'/.test(src) && /madeOnly: true, previews: shownOnly/.test(src));
    const pmSrc = fs.readFileSync(path.join(root, 'api/ops/_os_pm.js'), 'utf8');
    const pg = fs.readFileSync(path.join(root, 'api/os/_client/build.js'), 'utf8');
    check('the plan step counts Made as done, and Your builds shows Made builds', /job\.state === 'draft_opened' \|\| job\.state === 'made' \? 'done'/.test(pmSrc) && /j\.state === 'draft_opened' \|\| j\.state === 'made'/.test(pg));
  }
  const page = fs.readFileSync(path.join(root, 'api/os/_client/build.js'), 'utf8');
  check('the Build page puts See it and Live preview first, before the file list and the PR', /gl-see/.test(page) && /See it/.test(page) && /Live preview/.test(page) && /os-previews/.test(page));
  check('the Build page shows "What it made" with Open links and the PC folder', /What it made/.test(page) && /\/ops\/os\/builder\/file\?job=/.test(page) && /Copy on your PC/.test(page));
  check('the page still makes exactly one fetch call', (page.match(/window\.fetch\(/g) || []).length === 1);

  results.forEach((r) => console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}`));
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// LAVAALL OS (29 Nov 2026): builds show what Osman asked (not "PM plan c07, step s3"), visual builds get the design file
// and design skills in their instructions (builders often work in another repository), and Grok gets time to think.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const runner = require(path.join(root, 'scripts/os-runner/index.js'));
const pm = require(path.join(root, 'api/ops/_os_pm.js'));
const results = [];
function check(name, cond) { results.push({ name, pass: !!cond }); }

// 1. Titles.
const win = {};
const sandbox = { window: win, document: { querySelector: () => null, querySelectorAll: () => [], documentElement: { setAttribute() {}, getAttribute: () => 'dark' } }, location: { hash: '' }, setTimeout: () => 0, setInterval: () => 0, Intl };
vm.createContext(sandbox);
['core.js', 'build.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, 'api/os/_client', f), 'utf8'), sandbox, { filename: f }));
const title = win.OS.taskTitle;
check('a PM build shows Osman\'s goal, not the plan and step ids or the builder instructions', title({ objective: pm.buildObjective({ id: 'c07a1b2c', goal: 'Make a launch flyer for SaloneHire' }, { id: 's3' }) }) === 'Make a launch flyer for SaloneHire');
check('a preview job shows the build it previews', title({ objective: 'Preview only, no code changes: Build a flyer.' }) === 'Build a flyer.');
check('a plain build keeps its words', title({ objective: 'Fix the login button' }) === 'Fix the login button' && title({}) === 'A build');
const page = fs.readFileSync(path.join(root, 'api/os/_client/build.js'), 'utf8');
check('the job card and the gallery both use the clean title', (page.match(/esc\(taskTitle\(j\)/g) || []).length === 2 && !/esc\(String\(j\.objective/.test(page));

// 2. Design rules for visual builds.
const flyer = runner.promptFor({ objective: 'Build a flyer for the SaloneHire launch', repo: 'osman-jalloh-lab/saloneworks', branch: 'os-build/x' });
check('a visual build gets the LAVAALL design file and the ad-maker, copy-check and design-system skills', /### docs\/design\/DESIGN\.md/.test(flyer) && /### \.claude\/skills\/ad-maker\/SKILL\.md/.test(flyer) && /### \.claude\/skills\/copy-check\/SKILL\.md/.test(flyer) && /### \.claude\/skills\/os-design-system\/SKILL\.md/.test(flyer) && /Colour tokens/.test(flyer));
check('it is told to avoid the AI look and to score its work before finishing', /not generic AI output/.test(flyer) && /no purple-to-blue gradients/.test(flyer) && /score it out of 10/.test(flyer) && /own brand, colours, fonts or logo, use those first/.test(flyer));
check('the design files go in as reference data, inside the untrusted markers, and stay a sensible size', /reference; follow them\):\n<<<UNTRUSTED-CONTENT>>>\n### docs/.test(flyer) && flyer.length < 16000);
const fix = runner.promptFor({ objective: 'Fix the failing pytest in the jobs API', repo: 'osman-jalloh-lab/saloneworks', branch: 'os-build/y' });
check('a non-visual build is not given design rules', !/DESIGN\.md/.test(fix) && !/AI look/.test(fix));
const prev = runner.promptFor({ objective: 'Preview only, no code changes: Build a poster', previewOf: 'job-x', repo: 'osman-jalloh-lab/saloneworks', branch: 'os-build/z' }, ['a.html']);
check('a preview of a visual build gets the design rules too', /Do not change, fix or add anything/.test(prev) && /DESIGN\.md/.test(prev));
check('the files are read from the runner\'s own repository, so SaloneHire builds get them too', runner.designBrief().length > 4000 && runner.designBrief(path.join(root, 'nowhere')) === '');

// 3. Grok has time to think, and a slow answer reads differently from no connection.
check('a plan step gets 25 s and the agent check 20 s (Vercel stops /ops at 30 s)', pm.STEP_TIMEOUT_MS === 25000 && pm.CHECK_TIMEOUT_MS === 20000);
const abortErr = Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
check('our time limit reads as "took too long", a failed connection as "could not connect"', pm.thrown(abortErr) === 'provider_timeout' && pm.thrown(new Error('ECONNRESET')) === 'provider_unavailable'
  && /took too long/.test(pm.explainError('provider_timeout')) && /could not connect/.test(pm.explainError('provider_unavailable')));
const chat = fs.readFileSync(path.join(root, 'api/ops/_harness_chat.js'), 'utf8');
check('chat gives up at 27 s, inside the 30 s limit, so a slow model ends with a clear message', /controller\.abort\(\), 27000\)/.test(chat));

(async () => {
  results.forEach((r) => console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}`));
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

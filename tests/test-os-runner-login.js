// LAVAALL OS runner (30 Nov 2026): a build refreshes the COPY of Osman's Claude/Codex login, and the provider retires
// the original. The refreshed copy must go back after the run, or the next build fails with "OAuth session expired".
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.join(__dirname, '..');
const runner = require(path.join(root, 'scripts/os-runner/index.js'));
const results = [];
function check(name, cond) { results.push({ name, pass: !!cond }); }

const d = fs.mkdtempSync(path.join(os.tmpdir(), 'os-login-'));
const src = path.join(d, 'real.json');
const copy = path.join(d, 'copy.json');
const OLD = JSON.stringify({ claudeAiOauth: { refreshToken: 'old-placeholder', expiresAt: 1 } });
const NEW = JSON.stringify({ claudeAiOauth: { refreshToken: 'new-placeholder', expiresAt: 2 } });
const reset = () => { fs.writeFileSync(src, OLD); fs.writeFileSync(copy, OLD); return runner.holdLogin(src, copy); };

let rec = reset();
check('an unchanged copy is left alone', runner.returnLogin(rec) === false && fs.readFileSync(src, 'utf8') === OLD);
rec = reset(); fs.writeFileSync(copy, NEW);
check('a refreshed copy goes back to the real login after the run', runner.returnLogin(rec) === true && fs.readFileSync(src, 'utf8') === NEW && !fs.readdirSync(d).some((f) => /\.tmp$/.test(f)));
rec = reset(); fs.writeFileSync(copy, NEW); fs.writeFileSync(src, JSON.stringify({ claudeAiOauth: { refreshToken: 'osman-signed-in-again' } }));
check('if Osman signed in again meanwhile, his new login wins', runner.returnLogin(rec) === false && /osman-signed-in-again/.test(fs.readFileSync(src, 'utf8')));
rec = reset(); fs.writeFileSync(copy, '{not json');
check('a broken copy never overwrites the real login', runner.returnLogin(rec) === false && fs.readFileSync(src, 'utf8') === OLD);
rec = reset(); fs.rmSync(copy);
check('a missing copy changes nothing', runner.returnLogin(rec) === false && fs.readFileSync(src, 'utf8') === OLD && runner.returnLogin(null) === false);
fs.rmSync(d, { recursive: true, force: true });

const s = fs.readFileSync(path.join(root, 'scripts/os-runner/index.js'), 'utf8');
check('every build holds the login it copied and hands it back in cleanup, before the folder is deleted', /login = job\.executor === 'claude' \? holdLogin\(claudeAuthSource\(env\), prepareClaudeHome\(env, home\)\) : holdLogin\(codexAuthSource\(env\), prepareCodexHome\(env, home\)\)/.test(s)
  && /cleanup\(\) \{\n\s*try \{ returnLogin\(login\); \}[\s\S]{0,80}if \(dir\) fs\.rmSync/.test(s));
check('a dead sign-in says what to do (run claude, then /login, then Retry), not "execution failed"', /OAuth session expired\|Failed to authenticate/.test(s) && /run claude, type \/login, then press Retry/.test(s) && /run codex login, then press Retry/.test(s));

results.forEach((r) => console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}`));
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);

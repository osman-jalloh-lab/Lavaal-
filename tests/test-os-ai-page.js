// LAVAALL OS: the AI page reads cleanly. Replies show as plain text, the business notes show in full with their date,
// every page opens at its top, and the 3D team spaces its cards on one orbit. No network.
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const results = [];
function check(name, cond) { results.push({ name, pass: !!cond }); }

const harness = fs.readFileSync(path.join(root, 'api/os/_client/harness.js'), 'utf8');
const grab = (src, name) => { const a = src.indexOf('function ' + name + '('); let d = 0, i = src.indexOf('{', a); for (; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}' && --d === 0) break; } return src.slice(a, i + 1); };
// eslint-disable-next-line no-new-func
const chatText = new Function(grab(harness, 'chatText') + '; return chatText;')();
const reply = '## Next Steps\n\n1. **Review & adjust prices** — These are suggestions.\n2. **Approve feature lists**\n- one\n* two\n\n---\n\n**Does this structure work?**\nUse `npm test`.';
const out = chatText(reply);
check('replies lose ** , # headings, --- lines, bullet dashes and backticks', !/\*|#|^---$|`/m.test(out) && !/^\s*[-*]\s/m.test(out));
check('numbered steps keep their numbers, and the words stay', /^1\. Review & adjust prices: These are suggestions\./m.test(out) && /^2\. Approve feature lists$/m.test(out) && /^one$/m.test(out) && /Does this structure work\?/.test(out) && /Use npm test\./.test(out));
check('the bubble shows the cleaned text for the model, the raw text for Osman', /msg\.role === 'user' \? \(msg\.text \|\| ''\) : chatText\(msg\.text\)/.test(harness));

// eslint-disable-next-line no-new-func
const metaHtml = new Function('esc', grab(harness, 'metaHtml') + '; return metaHtml;')((s) => String(s).replace(/</g, '&lt;'));
const m = metaHtml({ summary: '25 Nov 2026 (verified on GitHub): interview tools (#65) are in the MVP branch; #69 merged today. Launch gaps: two pages.' });
check('business notes: dated label up front, first part shown, the rest behind Show all, never cut off', /Notes from 25 Nov 2026/.test(m) && /interview tools \(#65\) are in the MVP branch;/.test(m) && /<details class="hx-more"><summary>Show all<\/summary><span>#69 merged today\. Launch gaps: two pages\.<\/span>/.test(m) && !/verified on GitHub/.test(m));
check('a short note has no Show all', !/Show all/.test(metaHtml({ summary: 'Umbrella project.' })) && /Notes<\/span> Umbrella project\./.test(metaHtml({ summary: 'Umbrella project.' })));
const css = fs.readFileSync(path.join(root, 'api/os/_client/os.css'), 'utf8');
check('the notes line is no longer clamped to two lines', !/harness-meta\{[^}]*line-clamp/.test(css));

const chatSrv = fs.readFileSync(path.join(root, 'api/ops/_harness_chat.js'), 'utf8');
check('the chat models are asked for plain text with no Markdown', /Write plain text for a chat bubble that shows no formatting: no Markdown, no asterisks/.test(chatSrv));

const core = fs.readFileSync(path.join(root, 'api/os/_client/core.js'), 'utf8');
check('a new page opens at its top (the last page\'s scroll does not carry over)', /var moved = cur !== route\.id;/.test(core) && /if \(moved\) \{ host\.scrollTop = 0;/.test(core));
check('AI council has its own sidebar item under AI', /\{ id: 'chat', label: 'AI', icon: 'harness', group: 'Work', views: \['harness'\] \},\n\s*\{ id: 'aicouncil', label: 'AI council', icon: 'council', group: 'Work', views: \['roundtable'\] \}/.test(core));

const a3d = fs.readFileSync(path.join(root, 'api/os/_client/agents3d.js'), 'utf8');
check('the 3D team sits on one orbit, agents and desks taking turns, evenly spaced', /if \(ai\[i\]\) order\.push\(ai\[i\]\); if \(dk\[i\]\) order\.push\(dk\[i\]\);/.test(a3d) && /order\.indexOf\(n\) \/ Math\.max\(1, list\.length\)/.test(a3d));
check('the 3D stage fits the screen height instead of a fixed 420px', /\.a3d-stage\{position:relative;height:clamp\(300px,46vh,420px\)/.test(css));

results.forEach((r) => console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}`));
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);

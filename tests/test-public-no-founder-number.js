// Check public output and chatbot knowledge for the founder's private number.
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const A = '737'.split('').reverse().join('');
const B = '407'.split('').reverse().join('');
const C = '2814'.split('').reverse().join('');
const digits = A + B + C;
const separated = `${A}\\D{0,8}${B}\\D{0,8}${C}`;
const patterns = [
  ['contiguous', new RegExp(digits)],
  ['separated', new RegExp(separated)],
  ['local', new RegExp(`${B}\\D{0,3}${C}`)],
  ['wa.me', new RegExp(`wa\\.me/\\+?1?${separated}`, 'i')],
  ['tel', new RegExp(`tel:\\+1\\D{0,8}${separated}`, 'i')],
  ['whatsapp-api', new RegExp(`api\\.whatsapp\\.com/send\\?phone=\\+?1?${separated}`, 'i')]
];
const entities = { nbsp: ' ', '#160': ' ', '#8209': '\u2011', '#45': '-', '#40': '(', '#41': ')', '#43': '+', ndash: '\u2013', minus: '\u2212' };
function decode(text) {
  return text.replace(/&(nbsp|#160|#8209|#45|#40|#41|#43|ndash|minus);/gi, (_, name) => entities[name.toLowerCase()])
    .replace(/%(20|28|29|2b|2d)/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}
function matches(text) {
  const decoded = decode(text);
  return patterns.filter(([, pattern]) => pattern.test(text) || pattern.test(decoded)).map(([name]) => name);
}
let total = 0, passed = 0;
function check(name, condition) {
  total++;
  if (condition) { passed++; console.log(`PASS ${name}`); }
  else { console.error(`FAIL ${name}`); process.exitCode = 1; }
}
const positive = [
  `${A}-${B}-${C}`, `(${A}) ${B}-${C}`, `+1 ${A} ${B} ${C}`,
  `${A} ${B} ${C}`, `wa.me/1${digits}`, `${A}&nbsp;${B}&#8209;${C}`,
  `${A}\u2013${B}\u2212${C}`, `tel:%2B1%20%28${A}%29%20${B}%2D${C}`,
  `api.whatsapp.com/send?phone=1${digits}`
];
positive.forEach((value, index) => check(`positive self-test ${index + 1}`, matches(value).length > 0));
['+232 76 658 960', '2026-11-30', '$1,234.56'].forEach((value, index) =>
  check(`negative self-test ${index + 1}`, matches(value).length === 0));
for (const [name, value] of [
  ['wa.me', `wa.me/1${digits}`], ['tel', `tel:+1${digits}`],
  ['whatsapp-api', `api.whatsapp.com/send?phone=1${digits}`]
]) check(`${name} pattern self-test`, matches(value).includes(name));

const files = new Set();
const rootTypes = new Set(['.html', '.txt', '.xml', '.json', '.js', '.css', '.webmanifest']);
const textTypes = new Set([...rootTypes, '.svg', '.md']);
const imageTypes = new Set(['.svg', '.json', '.txt', '.html', '.xml', '.js', '.css']);
for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
  if (entry.isFile() && rootTypes.has(path.extname(entry.name).toLowerCase())) files.add(entry.name);
}
function walk(dir, types) {
  const absolute = path.join(root, dir);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) return;
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(relative, types);
    else if (entry.isFile() && types.has(path.extname(entry.name).toLowerCase())) files.add(relative);
  }
}
for (const dir of ['assets', 'mascot', 'sierra-leone', 'api/web/_site', 'api/_chat/knowledge', 'netlify']) walk(dir, textTypes);
walk('images', imageTypes);
const required = ['index.html', 'api/web/_site/index.html', 'api/web/_site/app.js', 'api/_chat/knowledge/pack.v1.json'];
for (const file of required) check(`visited ${file}`, files.has(file));
check('visited more than 40 files', files.size > 40);
for (const file of [...files].sort()) {
  const hits = matches(fs.readFileSync(path.join(root, file), 'utf8'));
  for (const name of hits) console.error(`HIT ${file} ${name}`);
  check(`clean ${file}`, hits.length === 0);
}
let pack;
try { pack = JSON.parse(fs.readFileSync(path.join(root, required[3]), 'utf8')); }
catch (_) { /* Report the failure without echoing file contents. */ }
check('knowledge pack parses as JSON', pack !== undefined);
function strings(value) {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}
if (pack !== undefined) {
  const hits = new Set(strings(pack).flatMap(matches));
  for (const name of hits) console.error(`HIT ${required[3]} ${name}`);
  check('knowledge pack string values clean', hits.size === 0);
}
console.log(`Scanned ${files.size} files`);
console.log(`${passed}/${total} passed`);

// scripts/os-runner/outputs.js — what a build made, where Osman can see it.
//
// After a build, the runner:
//   1. copies every file the builder added or changed into a folder on Osman's Desktop:
//        Desktop\LAVAALL Builds\<date>-<task>-<id>\  (+ ABOUT.txt: the task, repo, branch and draft PR link)
//      (OneDrive Desktop when Windows keeps the Desktop there; OS_RUNNER_OUTPUT_DIR overrides the parent folder);
//   2. picks the files a browser can show (pages, images, PDFs, text) for the Build page's "What it made" list.
// Both are best effort: a problem here never fails a build that already opened its draft PR.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const TYPES = Object.freeze({
  '.html': 'text/html', '.htm': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf',
  '.md': 'text/plain', '.txt': 'text/plain', '.css': 'text/plain', '.csv': 'text/plain', '.json': 'text/plain',
});
// Each preview is stored in the OS's KV store, so it stays small: 600 KB a file, 2 MB a build, 12 files.
const MAX_PREVIEW_BYTES = 600 * 1024;
const MAX_PREVIEW_TOTAL = 2 * 1024 * 1024;
const MAX_PREVIEW_FILES = 12;
// The Desktop copy: skip anything over 20 MB, and stop at 100 MB a build (the PC's disk is nearly full).
const MAX_COPY_FILE = 20 * 1024 * 1024;
const MAX_COPY_TOTAL = 100 * 1024 * 1024;

function typeOf(p) { return TYPES[path.extname(String(p)).toLowerCase()] || ''; }

// The folder that holds every build's copy.
function outputsRoot(env, exists) {
  const e = env || {};
  const has = typeof exists === 'function' ? exists : fs.existsSync;
  if (e.OS_RUNNER_OUTPUT_DIR) return path.resolve(String(e.OS_RUNNER_OUTPUT_DIR));
  const home = e.USERPROFILE || e.HOME || '';
  if (!home) return '';
  const candidates = [path.join(home, 'OneDrive', 'Desktop'), path.join(home, 'Desktop')];
  const desktop = candidates.find((d) => has(d)) || home;
  return path.join(desktop, 'LAVAALL Builds');
}

function slug(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'build';
}
function folderName(job, now) {
  const day = new Date(Number.isFinite(now) ? now : Date.now()).toISOString().slice(0, 10);
  return `${day}-${slug(job && job.objective)}-${String((job && job.id) || '').replace(/[^a-z0-9]/gi, '').slice(-4) || 'job'}`;
}

// Only plain relative paths inside the worktree (git gives these; checked anyway).
function safeRel(p) {
  const s = String(p || '').replace(/\\/g, '/');
  return s && !s.startsWith('/') && !/^[a-z]:/i.test(s) && !s.split('/').includes('..') ? s : '';
}

// Copy the changed files to the Desktop folder. Returns the folder, or '' when nothing was copied.
function saveLocal({ work, files, root, job, now, prUrl, fsImpl }) {
  const fsx = fsImpl || fs;
  if (!root || !work) return '';
  const dest = path.join(root, folderName(job, now));
  let total = 0;
  let copied = 0;
  for (const f of files || []) {
    const rel = safeRel(f);
    if (!rel) continue;
    const src = path.join(work, rel);
    let st;
    try { st = fsx.statSync(src); } catch { continue; }
    if (!st.isFile() || st.size > MAX_COPY_FILE || total + st.size > MAX_COPY_TOTAL) continue;
    const to = path.join(dest, rel);
    fsx.mkdirSync(path.dirname(to), { recursive: true });
    fsx.copyFileSync(src, to);
    total += st.size;
    copied += 1;
  }
  if (!copied) return '';
  const about = [
    `What you asked for: ${String((job && job.objective) || '').trim()}`,
    `Repository: ${(job && job.repo) || ''}`,
    `Branch: ${(job && job.branch) || ''}`,
    `Draft PR: ${prUrl || '(not opened)'}`,
    `Built: ${new Date(Number.isFinite(now) ? now : Date.now()).toISOString()}`,
    '',
    'These are copies of the files the builder made or changed. The real change is the draft PR above; nothing here is live.',
  ].join('\r\n');
  fsx.writeFileSync(path.join(dest, 'ABOUT.txt'), about);
  return dest;
}

// The files a browser can show, small enough to keep: [{ path, type, size, data (base64) }].
function previews({ work, files, fsImpl }) {
  const fsx = fsImpl || fs;
  const out = [];
  let total = 0;
  for (const f of files || []) {
    if (out.length >= MAX_PREVIEW_FILES) break;
    const rel = safeRel(f);
    const type = typeOf(rel);
    if (!rel || !type) continue;
    let buf;
    try { buf = fsx.readFileSync(path.join(work, rel)); } catch { continue; }
    if (buf.length > MAX_PREVIEW_BYTES || total + buf.length > MAX_PREVIEW_TOTAL) continue;
    total += buf.length;
    out.push({ path: rel, type, size: buf.length, data: buf.toString('base64') });
  }
  return out;
}

module.exports = { MAX_PREVIEW_BYTES, MAX_PREVIEW_FILES, MAX_PREVIEW_TOTAL, TYPES, folderName, outputsRoot, previews, safeRel, saveLocal, typeOf };

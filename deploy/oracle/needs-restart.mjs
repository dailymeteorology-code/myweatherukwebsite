#!/usr/bin/env node
/* Does the site have to be started again for these changes? (30 Dec 2026: every update did it, for the version number in package.json and the
   translations' lists under tools/, and each time the model maps being made were lost. Eighteen times that day: new runs stood still.)

     git diff --name-only OLD NEW | node deploy/oracle/needs-restart.mjs      prints the files that call for it; nothing: the new page is enough

   What the running site has read: every file its code imports, from server/index.js on (the shared ones in src/lib too), whatever else lies in
   server/ but its tests, and its Python in tools/. A change of the packages is told by update.sh, which sees more than names. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');

/** every file of ours that `entry` reads as code or as data beside it, itself included */
export function used(entry, root = ROOT) {
  const seen = new Set(), todo = [path.join(root, entry)];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f) || !fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
    seen.add(f);
    if (!/\.m?jsx?$/.test(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/(?:from\s*|import\s*\(?\s*|new URL\(\s*)['"]([^'"\n]+)['"]/g)) {
      const to = m[1].startsWith('@/') ? path.join(root, 'src', m[1].slice(2)) : m[1].startsWith('.') ? path.resolve(path.dirname(f), m[1]) : null;
      if (to) for (const end of ['', '.js', '.jsx', '.json', '/index.js']) todo.push(to + end);
    }
    /* files named in pieces: path.join(ROOT, 'src', 'lib', 'x.json') */
    for (const m of text.matchAll(/['"](src|tools|scripts)['"]((?:\s*,\s*['"][\w.-]+['"])+)/g)) todo.push(path.join(root, m[1], ...[...m[2].matchAll(/['"]([\w.-]+)['"]/g)].map((x) => x[1])));
  }
  return new Set([...seen].map((f) => path.relative(root, f).split(path.sep).join('/')));
}
export function callsForRestart(changed, files = used('server/index.js')) {
  return changed.filter((f) => files.has(f) || (/^server\//.test(f) && !/\.test\.js$/.test(f)) || (/^tools\//.test(f) && !/^tools\/(i18n|tcm-nova|tcm-frost\/(?!static))/.test(f) && !/\.md$/.test(f)));
}

if (process.argv[1] && rel(path.resolve(process.argv[1])) === 'deploy/oracle/needs-restart.mjs') {
  const out = callsForRestart(fs.readFileSync(0, 'utf8').split(/\r?\n/).filter(Boolean));
  if (out.length) console.log(out.join('\n'));
}

/* Every address of the site's own that a page asks for is there on the server. (29 Dec 2026: an address was taken away as
   nobody's, and a graphic tool still asked for it. A search in one version of a file is easily one search too few.) */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const code = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
  const f = `${dir}/${e.name}`;
  if (e.isDirectory()) return ['data', 'node_modules'].includes(e.name) ? [] : code(f);
  return /\.(jsx?|mjs)$/.test(e.name) && !/\.test\./.test(e.name) ? [f] : [];
});
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');

/* what is put into a text as it is written: ${…}, one more pair of braces within it */
const HOLE = '\\$\\{(?:[^{}]|\\{[^{}]*\\})*\\}';

/** The addresses the server answers: [{ path, re }]. */
function routes() {
  const out = [];
  for (const f of code('server')) {
    for (const [, verb, a] of read(f).matchAll(/\.(get|post|put|patch|delete|all|use|head)\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*"|`[^`]*`|\/(?:\\.|[^/\n])+\/[a-z]*)/g)) {
      const each = a.startsWith('[') ? [...a.matchAll(/['"`]([^'"`]+)['"`]/g)].map((x) => x[1]) : [a.replace(/^['"`]|['"`]$/g, '')];
      for (const p of each) {
        if (!p.includes('api') || p === '/api') continue;
        if (/^\/[\^\\]/.test(p)) { out.push({ path: p, re: new RegExp(p.slice(1, p.lastIndexOf('/'))) }); continue; }
        const plain = p.replace(new RegExp(HOLE, 'g'), ':x');
        const re = plain.replace(/[.+()]/g, '\\$&').replace(/\/:\w+\?/g, '(?:/[^/]+)?').replace(/:\w+/g, '[^/]+').replace(/\*\w*/g, '.*');
        out.push({ path: plain, re: new RegExp(`^${re}${verb === 'use' ? '(?:/|$)' : '/?$'}`) });
      }
    }
  }
  return out;
}
/** The addresses the pages ask for: Map(address, § for what is only known then -> the files). */
function asked() {
  const out = new Map();
  for (const f of code('src')) {
    for (const [, , a] of read(f).matchAll(new RegExp(`(['"\`])(/api/(?:${HOLE}|(?!\\1)[^\\\\\\n])*)\\1`, 'g'))) {
      const at = a.replace(new RegExp(HOLE, 'g'), '§').split(/[?#]/)[0];
      out.set(at, [...new Set([...(out.get(at) || []), f])]);
    }
  }
  return out;
}
/** Is it answered? One put together from parts, `/api/modeldata` and what comes after, is where an address begins. */
function answered(a, all) {
  const as = [a.replace(/§/g, 'x'), a.replace(/§$/, ''), a.replace(/§/g, '')];
  if (as.some((t) => all.some((r) => r.re.test(t)))) return true;
  const start = a.split('§')[0].replace(/\/$/, '');
  return a !== start + '/x' && all.some((r) => r.path.startsWith(`${start}/`));
}

test('every address a page asks for has an answer on the server', () => {
  const all = routes(), pages = asked();
  assert.ok(all.length > 100 && pages.size > 60, `${all.length} addresses on the server, ${pages.size} asked for`);
  const lost = [...pages].filter(([a]) => !answered(a, all)).map(([a, files]) => `${a} (${files.join(', ')})`);
  assert.deepEqual(lost, []);
});

test('one that is not there is found out', () => {
  const all = routes();
  assert.ok(answered('/api/pastfuture/climate', all) && answered('/api/modeldata', all) && answered('/api/entities/§/§', all));
  for (const a of ['/api/pastfuture/likelihoods', '/api/pastfuture/likely', '/api/nowhere', '/api/nowhere/§', '/api/modeldata/framed/§/§/§']) assert.equal(answered(a, all), false, a);
});

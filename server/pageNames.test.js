/* The names a page gives its parts must not be ones that ad blockers hide (29 Dec 2026). Admin Settings called its frame "ad-root", which
   EasyList, the list nearly every blocker uses, hides on every site: with a blocker on, the whole page was blank. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : /\.(jsx?|css)$/.test(e.name) ? [path.join(d, e.name)] : []));

test('no part of a page has a name that ad blockers hide', () => {
  const bad = [];
  for (const f of files(SRC)) {
    /* a style name such as .ad-root, or one in a list of them; colour variables (--ad-…) are not names of parts */
    const hit = fs.readFileSync(f, 'utf8').match(/(?<![\w-])(ads?|advert|advertisement|sponsor|banner-ad)-(root|main|side|top|btn|card|tile|hero|content|box|container|wrap|wrapper|banner|slot)(?![\w-])/);
    if (hit) bad.push(`${path.relative(SRC, f)}: ${hit[0]}`);
  }
  assert.deepEqual(bad, []);
});

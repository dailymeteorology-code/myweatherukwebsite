/* The pages as they are sent (pageHead.js) and the list of what each is called (src/lib/pageMeta.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { headOf, mountPages, shorten, withHead } from './pageHead.js';
import { openPages, pageAt, titleOf } from '../src/lib/pageMeta.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const STORIES = [
  { id: 'one', title: 'Rain & "wind" <b>', body: '**First**\n\nThe *first* paragraph, with **bold** words.\n\n[[img:/uploads/a-map.png|A map]]', published: true, updated_date: '2026-12-02T09:00:00Z' },
  { id: 'two', title: 'A draft', body: 'Not yet.', published: false },
  { id: 'three', title: 'No picture', body: `${'word '.repeat(80)}`, published: true, published_at: '2026-11-01T09:00:00Z' },
];
const db = { list: (kind) => ({ NewsArticle: STORIES, SiteSettings: [{ description: 'The site’s own line' }] })[kind] || [] };

test('every address of the menu and of App.jsx has a name', () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const nav = [...read('src/components/nav/SiteNav.jsx').matchAll(/path: '(\/[^']*)'/g)].map((m) => m[1]);
  const routes = [...read('src/App.jsx').matchAll(/<Route path="(\/[^"*:]*)"/g)].map((m) => m[1]);
  assert.ok(nav.length > 12 && routes.length > 25, `${nav.length} ${routes.length}`);
  assert.deepEqual([...nav, ...routes, '/Home', '/Hub', '/More', '/Radar', '/Warnings', '/Settings'].filter((p) => !pageAt(p)), []);
});

test('an address is found whatever its capitals, and an old one is the page it leads to', () => {
  assert.equal(pageAt('/lightning/').path, '/Lightning');
  assert.equal(pageAt('/TCMLightning').path, '/Lightning');
  assert.equal(pageAt('').path, '/');
  assert.equal(pageAt('/nowhere'), null);
  assert.equal(titleOf(pageAt('/').title), 'MyWeatherUK');
  assert.equal(titleOf(pageAt('/News').title), 'News · MyWeatherUK');
  assert.ok(openPages().length > 18 && openPages().every((p) => !/Admin|login|Settings/i.test(p.path)));
});

test('a page, a story, a draft and an address with nothing at it', () => {
  assert.equal(headOf('/', { db }).description, 'The site’s own line');
  const one = headOf('/News?a=one&utm=x', { db });
  assert.equal(one.title, 'Rain & "wind" <b> · MyWeatherUK');
  assert.equal(one.description, 'The *first* paragraph, with bold words.');
  assert.deepEqual([one.path, one.picture, one.large, one.type, one.status], ['/News?a=one', '/api/img/a-map.png?w=1200', true, 'article', 200]);
  assert.ok(headOf('/news?a=three', { db }).description.length <= 200);
  for (const lost of ['/News?a=two', '/News?a=nothing', '/nowhere']) { const h = headOf(lost, { db }); assert.deepEqual([h.status, h.hidden], [404, true], lost); assert.doesNotMatch(h.title, /draft/i); }
  assert.equal(headOf('/AdminSettings', { db }).hidden, true);
  assert.equal(shorten('one two three four', 12), 'one two…');
});

test('the head goes into the page as it is built, once, with nothing let through as markup', () => {
  const out = withHead(HTML, headOf('/News?a=one', { db }), 'https://example.org');
  assert.equal(out.match(/<title>/g).length, 1);
  assert.equal(out.match(/name="description"/g).length, 1);
  assert.match(out, /<title>Rain &amp; &quot;wind&quot; &lt;b&gt; · MyWeatherUK<\/title>/);
  assert.match(out, /property="og:title" content="Rain &amp; &quot;wind&quot; &lt;b&gt;"/);
  assert.match(out, /property="og:image" content="https:\/\/example\.org\/api\/img\/a-map\.png\?w=1200"/);
  assert.match(out, /rel="canonical" href="https:\/\/example\.org\/News\?a=one"/);
  assert.match(out, /rel="icon"[^>]*href="\/icons\/app\/app-192\.png"/);
  assert.doesNotMatch(out, /href="\/logo\.png"/);
  assert.doesNotMatch(out, /noindex/);
  assert.match(out, /<div id="root"><\/div>/);
  /* a title with a $ in it is that title, not a replacement pattern */
  assert.match(withHead(HTML, { ...headOf('/News', { db }), title: "It cost $& and $' more" }, ''), /<title>It cost \$&amp; and \$&#39; more<\/title>/);
});

test('over the wire: pages, a page that is not there, files, robots and the site map, and a new build', async () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-dist-'));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), HTML);
  fs.writeFileSync(path.join(dist, 'assets', 'a.js'), 'export default 1;');
  const app = express();
  app.get('/api/x', (req, res) => res.json({ ok: 1 }));
  app.use(express.static(dist, { index: false, redirect: false }));
  mountPages(app, { dist, db, site: 'https://example.org' });
  const server = app.listen(0);
  try {
    await new Promise((r) => server.once('listening', r));
    const get = async (p) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; };
    const home = await get('/');
    assert.equal(home.status, 200);
    assert.match(home.text, /content="The site’s own line"/);
    assert.match((await get('/Lightning?x=1')).text, /<title>Lightning · MyWeatherUK<\/title>/);
    assert.match((await get('/index.html')).text, /<title>/);
    assert.equal((await get('/assets/a.js')).status, 200);
    const gone = await get('/assets/a-of-an-earlier-build.js');
    assert.equal(gone.status, 404);
    assert.doesNotMatch(gone.type, /html/);
    const lost = await get('/nowhere/at/all');
    assert.equal(lost.status, 404);
    assert.match(lost.text, /noindex/);
    assert.match(lost.text, /<div id="root">/);                          // the site's own "page not found" draws in it
    assert.match((await get('/robots.txt')).text, /Sitemap: https:\/\/example\.org\/sitemap\.xml/);
    const map = await get('/sitemap.xml');
    assert.match(map.type, /xml/);
    assert.match(map.text, /<loc>https:\/\/example\.org\/News\?a=one<\/loc><lastmod>2026-12-02<\/lastmod>/);
    assert.doesNotMatch(map.text, /a=two|AdminSettings/);
    fs.writeFileSync(path.join(dist, 'index.html'), HTML.replace('id="root"', 'id="root" data-new'));
    fs.utimesSync(path.join(dist, 'index.html'), new Date(), new Date(Date.now() + 5000));
    assert.match((await get('/')).text, /data-new/);
  } finally {
    server.close();
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

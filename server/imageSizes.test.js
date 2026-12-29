/* web-sized copies (server/imageSizes.js): of the admin's pictures and of those that come with the site */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { mountImageSizes } from './imageSizes.js';

const ICONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons', 'app');

test('a picture is found among the uploads and among those that come with the site', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'img-')), at = (...p) => path.join(dir, ...p);
  for (const d of ['uploads', 'with-the-site']) fs.mkdirSync(at(d));
  const some = fs.readdirSync(ICONS).find((f) => /\.png$/.test(f));
  fs.copyFileSync(path.join(ICONS, some), at('uploads', 'mine.png')); fs.copyFileSync(path.join(ICONS, some), at('with-the-site', 'story.png'));
  fs.writeFileSync(at('uploads', 'not-a-picture.png'), 'GIF89a, or so it says');
  const app = express(); mountImageSizes(app, [at('uploads'), at('with-the-site')], { cache: at('cache') });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const get = (f) => fetch(`http://127.0.0.1:${server.address().port}/api/img/${f}`, { redirect: 'manual' });
  try {
    for (const f of ['mine.png?w=480', 'story.png?w=480']) {
      const r = await get(f);
      /* a web-sized copy; where there is no Python to make it, the way to the picture itself */
      if (r.status === 200) { assert.equal(r.headers.get('content-type'), 'image/webp'); assert.equal(Buffer.from(await r.arrayBuffer()).toString('latin1', 8, 12), 'WEBP'); } else { assert.equal(r.status, 302); assert.equal(r.headers.get('location'), `/uploads/${f.split('?')[0]}`); }
    }
    assert.equal((await get('nowhere.png')).status, 404); assert.equal((await get('notes.txt')).status, 400); assert.equal((await get('..%2Findex.js')).status, 400);
    assert.equal((await get('not-a-picture.png')).status, 302, 'what cannot be read is not copied');
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

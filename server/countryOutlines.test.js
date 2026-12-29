/* The land behind the charts drawn by hand (src/lib/countryOutlines.js, src/lib/synopticGeo.js), from the site's own outlines: a frame shows all of
   its countries, none missing and none cut off inside it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadSynopticGeo } from '../src/lib/synopticGeo.js';

const file = readFileSync(new URL('../public/geo/europe-countries.json', import.meta.url), 'utf8');
let asked = 0;
globalThis.fetch = async (url) => { asked += 1; assert.equal(url, '/geo/europe-countries.json'); return { ok: true, json: async () => JSON.parse(file) }; };

/** Whether a pixel lies on the land of one of the paths. */
const onLand = (paths, x, y) => paths.some((d) => {
  let inside = false;
  for (const ring of d.slice(1, -1).split('ZM')) {
    const p = ring.split('L').map((q) => q.split(' ').map(Number));
    for (let i = 0, j = p.length - 1; i < p.length; j = i, i += 1) if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) inside = !inside;
  }
  return inside;
});
const look = async (extent, places) => {
  const g = await loadSynopticGeo({ extent, viewW: 840, viewH: 720 });
  return Object.keys(places).filter((k) => onLand(g.paths, ...g.project(places[k][1], places[k][0])));
};

const HOME = { London: [51.52, -0.1], Cardiff: [51.52, -3.25], Birmingham: [52.48, -1.9], Glasgow: [55.86, -4.25], Lerwick: [60.15, -1.2], Stornoway: [58.22, -6.4], Belfast: [54.57, -6.0], Dublin: [53.33, -6.3], Snaefell: [54.26, -4.46] };
const SEA = { 'Irish Sea': [53.8, -5.0], 'North Sea': [55.5, 2.0], Channel: [50.1, -2.0], Atlantic: [52, -14] };

test('the UK and Ireland alone', async () => {
  assert.deepEqual(await look('uk', { ...HOME, ...SEA, Calais: [50.85, 1.95] }), Object.keys(HOME));
});

test('with northern France: all the land around, to the edge of the frame', async () => {
  const around = { Paris: [48.85, 2.35], Brussels: [50.85, 4.35], Utrecht: [52.09, 5.12], Cologne: [50.94, 6.96], Luxembourg: [49.7, 6.1], Bergen: [60.4, 5.5] };
  assert.deepEqual(await look('uk-france', { ...HOME, ...SEA, ...around }), [...Object.keys(HOME), ...Object.keys(around)]);
});

test('north-west Europe: no country is a hole in the map', async () => {
  const around = { Iceland: [64.8, -18.5], Faroes: [62.13, -7.05], Paris: [48.85, 2.35], Prague: [50.08, 14.43], Milan: [45.46, 9.19], Vienna: [48.2, 16.3], Ljubljana: [46.05, 14.5], Budapest: [47.4, 19.0], Warsaw: [52.2, 19.9], Stockholm: [59.4, 17.8], Oslo: [59.95, 10.7], Copenhagen: [55.65, 12.3], Toulouse: [43.6, 1.44], Bilbao: [43.2, -2.9] };
  assert.deepEqual(await look('nw-europe', { ...HOME, ...SEA, Biscay: [45.5, -5], Baltic: [56.2, 18.9], ...around }), [...Object.keys(HOME), ...Object.keys(around)]);
});

test('a place comes back from its pixel, the paths are numbers near the frame, and the file is read once', async () => {
  for (const extent of ['uk', 'uk-france', 'nw-europe']) {
    const g = await loadSynopticGeo({ extent, viewW: 840, viewH: 720 });
    const [lon, lat] = g.unproject(...g.project(-3.2, 55.95));
    assert.ok(Math.abs(lon + 3.2) < 1e-9 && Math.abs(lat - 55.95) < 1e-9);
    const n = g.landPathD.match(/-?[\d.]+/g).map(Number);
    assert.ok(n.length > 1500 && n.every((v) => v > -120 && v < 960), `${extent}: ${n.length} numbers, ${Math.min(...n)} to ${Math.max(...n)}`);
    assert.ok(g.landPathD.length < 250_000, `${extent}: ${g.landPathD.length} characters`);
  }
  assert.equal(asked, 1);
});

/* The layer picker of Model Data: its families and its search (src/lib/layerFamilies.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { families, familyOf, findLayers } from '../src/lib/layerFamilies.js';

const L = (key, label, desc = '', group = 'x') => ({ key, label, desc, group, unit: '' });
const items = [
  L('precip_rate', 'Precipitation rate', 'How hard rain, sleet or snow is falling'), L('ptype', 'Precipitation type', 'Rain, sleet, snow and ice'), L('precip_total', 'Total precipitation'),
  L('precip_24h', 'Precipitation in the last 24 hours'), L('snow_depth', 'Snow depth', 'How deep the snow on the ground is'), L('snow_acc', 'New snow that settles'), L('snow_acc24', 'New snow lying, last 24 hours'),
  L('gust10', 'Wind gusts', 'The strongest gusts'), L('gust_peak', 'Max gust so far (this run)'), L('wind10', 'Wind speed (10 m)'), L('wind250', 'Jet stream (250 hPa wind)'), L('wind300', 'Wind 300 hPa'),
  L('mslp', 'Mean sea-level pressure'), L('t2', 'Temperature (2 m)'), L('t850', 'Temperature 850 hPa'), L('t500', 'Temperature 500 hPa'), L('cape_mu', 'CAPE (most unstable)', 'Energy for storms'),
];
const find = (q, how) => findLayers(items, q, how).map((x) => x.key);

test('what belongs together is one family; one layer is itself', () => {
  const f = families(items), much = f.find((x) => x.name === 'How much falls');
  assert.deepEqual(much.parts, [{ key: 'precip_total', name: 'Whole run' }, { key: 'precip_24h', name: '24 hours' }]);
  assert.ok(f.some((x) => x.id === 't2' && x.parts.length === 1));
  assert.ok(f.some((x) => x.id === 'precip_rate' && x.name === 'Precipitation rate'), 'the only one of its family here: under its own name');
  assert.equal(f.flatMap((x) => x.parts).length, items.length);
  assert.equal(new Set(f.flatMap((x) => x.parts.map((p) => p.key))).size, items.length, 'each layer once');
});
test('the search takes the words in any order, and what people call things', () => {
  assert.equal(find('depth snow')[0], 'snow_depth');
  assert.equal(find('jetstream')[0], 'wind250');
  assert.equal(find('isobars')[0], 'mslp');
  assert.equal(find('gust')[0], 'gust10');
  assert.equal(find('thunder')[0], 'cape_mu');
  assert.equal(find('sleet')[0], 'ptype');
  assert.equal(find('850')[0], 't850');
});
test('a slip of the finger is forgiven, nonsense finds nothing', () => {
  assert.equal(find('temprature')[0], 't2');
  assert.equal(find('presure')[0], 'mslp');
  assert.deepEqual(find('xyzzy'), []);
  assert.deepEqual(find('  '), []);
});
test('its name in the language of the page, and the most-used first in a draw', () => {
  assert.equal(find('Schneehöhe', { more: (it) => (it.key === 'snow_depth' ? ['Schneehöhe'] : []) })[0], 'snow_depth');
  assert.equal(find('temperature', { first: ['t2'] })[0], 't2');
});
test('no layer is in two families', () => { assert.equal(familyOf('snow_acc').part, 'Whole run'); assert.equal(familyOf('orog'), null); });

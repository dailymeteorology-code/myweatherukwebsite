/* What other public bodies say about a place (server/location/outside.js): Scotland's flood warnings.
   27 Dec 2026: SEPA's feed goes on listing a warning for hours after it has ended, and the page showed six ended ones as in force. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { districtOf, gaugesIn, gaugesNear, outsideAt, sepaInForce } from './location/outside.js';
import { withLate } from '../src/lib/location/outside.js';

const item = (title, category, text = '', id = 1) => `<item>
 <title>${title}</title>
 <link>https://floodline.sepa.org.uk/live-flood-information/info/group-id/${id}/</link>
 <description><![CDATA[

${text || `${title}.`}

Remain vigilant and remember, it is your responsibility to take actions which help protect yourself and your property.
]]></description>
 <pubDate>Sun, 27 Dec 2026 10:11:00 +0000</pubDate>
 <category>${category}</category>
</item>`;
const feed = (...xs) => `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>SEPA Floodwarning</title>${xs.join('\n')}</channel></rss>`;

test('a flood warning that has ended is no longer shown as in force', () => {
  const ended = ['Scottish Borders', 'Shetland', 'Dumfries and Galloway'].map((a, i) => item(`The FLOOD ALERT for ${a} is No longer in force`, 'alertended', `The Flood Alert for ${a} is no longer in force.`, i));
  assert.deepEqual(sepaInForce(feed(...ended)), []);
  /* by its category alone, or by its words alone */
  assert.deepEqual(sepaInForce(feed(item('The FLOOD WARNING for Hawick', 'warningended'), item('The FLOOD WARNING for Peebles is No longer in force', 'warning'))), []);
  assert.deepEqual(sepaInForce(feed()), []);
});

test('those in force come the worst first, each by its own name', () => {
  const xs = sepaInForce(feed(
    item('The FLOOD ALERT for Ayrshire and Arran is Still in force', 'alert', '', 3), item('The FLOOD ALERT for Central is No longer in force', 'alertended', '', 4),
    item('The FLOOD WARNING for Hawick is In force', 'warning', 'Remain vigilant until it is no longer in force.', 5), item('The SEVERE FLOOD WARNING for Perth is In force', 'severe', '', 6)));
  assert.deepEqual(xs.map((x) => [x.level, x.title]), [[1, 'Severe flood warning for Perth'], [2, 'Flood warning for Hawick'], [3, 'Flood alert for Ayrshire and Arran']]);
  assert.match(xs[0].link, /group-id\/6\/$/);
  assert.ok(xs.every((x) => !('ended' in x) && x.at));
});

test('whose average a place in Scotland is held against: Shetland and Orkney are in the north', () => {
  const of = (lat, lon) => districtOf(lat, lon, { country: 'Scotland' });
  assert.deepEqual([[60.15, -1.15], [59.25, -2.57], [58.98, -2.96], [57.48, -4.22], [58.21, -6.39]].map((p) => of(...p)), Array(5).fill('Scotland_N'));      // Lerwick, Sanday, Kirkwall, Inverness, Stornoway
  assert.deepEqual([[57.15, -2.09], [57.69, -2.01], [55.95, -3.19], [55.86, -4.25], [55.07, -3.6]].map((p) => of(...p)), ['Scotland_E', 'Scotland_E', 'Scotland_E', 'Scotland_W', 'Scotland_W']);
});

test('the tide gauges near a place come from the list of all of them, within 12 km and the nearest first', () => {
  const level = (id, unitName = 'mAOD', qualifier = 'Tidal Level') => ({ '@id': `http://x/measures/${id}`, qualifier, unitName });
  const all = gaugesIn([
    { label: 'Leith', lat: 55.99, long: -3.18, measures: [level('leith-local', 'm'), level('leith')] },
    { label: 'Hull', lat: 53.74, long: -0.33, measures: level('hull') },                                            // one measure alone comes without its list
    { label: 'Dover', lat: 51.12, long: 1.32, measures: [level('dover', 'm')] },                                     // from a zero of its own
    { label: 'A river', lat: 53.75, long: -0.34, measures: [level('river', 'mAOD', 'Stage')] },                      // no tide there
    { label: 'Nowhere', measures: [level('nowhere')] },
    { label: 'New Holland', lat: 53.70, long: -0.36, measures: [level('holland')] },
  ]);
  assert.deepEqual(all.map((g) => [g.name, g.measure]), [['Leith', 'http://x/measures/leith'], ['Hull', 'http://x/measures/hull'], ['New Holland', 'http://x/measures/holland']]);
  assert.deepEqual(gaugesNear(all, 53.74, -0.33).map((g) => [g.name, Math.round(g.km)]), [['Hull', 0], ['New Holland', 5]]);
  assert.deepEqual(gaugesNear(all, 53.8, -1.55), []);                                                               // Leeds
});

test('a slow source holds nothing else up: what is late is named, and is there when it is asked for again', async () => {
  const real = globalThis.fetch, soon = (ms, v) => new Promise((ok) => { setTimeout(() => ok(v), ms); });
  const asked = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    asked.push(u);
    const say = (v) => ({ ok: true, status: 200, json: async () => v, text: async () => String(v) });
    if (u.includes('postcodes.io')) return say({ result: [{ country: 'England', region: 'Yorkshire and The Humber', admin_district: 'Hull' }] });
    if (u.includes('/id/floods')) return soon(150, say({ items: [{ severityLevel: 2, description: 'River Hull at Hull', floodAreaID: 'H1' }] }));
    if (u.includes('/id/stations')) return soon(150, say({ items: [['Silent', 53.76, -0.4], ['Hull', 53.74, -0.33]].map(([label, lat, long]) => ({ label, lat, long, measures: [{ '@id': `http://x/measures/${label}`, qualifier: 'Tidal Level', unitName: 'mAOD' }] })) }));
    if (u.includes('Silent/readings')) return say({ items: [] });                                                    // the nearest has nothing to say: the next one is asked
    if (u.includes('/readings')) return say({ items: Array.from({ length: 12 }, (_, i) => ({ dateTime: new Date(Date.now() - i * 9e5).toISOString(), value: i / 10 })) });
    if (u.includes('ukhsa')) return say([]);
    return say('<rss></rss>');
  };
  try {
    const t0 = Date.now(), first = await outsideAt(53.76, -0.4, 40);
    assert.ok(Date.now() - t0 < 140, 'it does not wait for the slow ones');
    assert.deepEqual([first.late.sort(), first.floods, first.tide], [['floods', 'tide'], null, null]);
    assert.ok(first.normal?.tmax?.length === 12 && first.where.country === 'England');
    await soon(200);
    const next = await outsideAt(53.76, -0.4, 40);
    assert.ok(!('late' in next));
    assert.deepEqual([next.floods.england[0].area, next.floods.england[0].level, next.tide.station, next.tide.points.length], ['River Hull at Hull', 2, 'Hull', 12]);
    assert.equal(asked.filter((u) => u.includes('/id/stations')).length, 1);                                       // one list for every place
    /* asked for everything, it waits */
    const whole = await outsideAt(53.9, -0.4);
    assert.ok(!('late' in whole) && whole.floods.england.length === 1);
    assert.equal(asked.filter((u) => u.includes('/id/stations')).length, 1);
  } finally { globalThis.fetch = real; }
});

test('what a page showed stays while its source is slow', () => {
  const had = { floods: { england: [1] }, tide: { station: 'Hull' }, air: null };
  assert.deepEqual(withLate({ late: ['floods', 'air'], floods: null, tide: null, air: null }, had), { late: ['floods', 'air'], floods: { england: [1] }, tide: null, air: null });
  assert.deepEqual(withLate({ floods: null, tide: null }, had), { floods: null, tide: null });                      // not late: the warning is over
  assert.deepEqual(withLate({ late: ['floods'], floods: null }, null), { late: ['floods'], floods: null });
});

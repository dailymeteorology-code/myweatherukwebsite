/* What other public bodies say about a place (server/location/outside.js): Scotland's flood warnings.
   27 Dec 2026: SEPA's feed goes on listing a warning for hours after it has ended, and the page showed six ended ones as in force. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { districtOf, sepaInForce } from './location/outside.js';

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

/* what a warning says in figures (src/lib/warningFacts.js), on the Met Office's own sentences */
import test from 'node:test';
import assert from 'node:assert/strict';
import { factsOf, stormOf } from '../src/lib/warningFacts.js';

const say = (type, furtherDetails, more = {}) => factsOf({ type, furtherDetails, ...more }).map((f) => `${f.value} | ${f.about}${f.chance ? ' | small chance' : ''}`);

test('snow, with the height each amount is for', () => {
  assert.deepEqual(say('Snow', 'Storm Eric will track southeastwards. Some snow accumulations will be possible on hills mainly above 100-150 m elevation where 2-5 cm could accumulate in some places, with a small chance of 5-10 cm locally, more especially above 300 m.'),
    ['2–5 cm | snow above 100–150 m', '5–10 cm | snow above 300 m | small chance']);
  assert.deepEqual(say('Snow & Ice', 'Accumulations of 2-5cm are expected above 200m, with 5-10cm above 300m and up to 20cm above 400m, with accumulations persisting into Thursday.'),
    ['2–5 cm | snow above 200 m', '5–10 cm | snow above 300 m', 'Up to 20 cm | snow above 400 m']);
  assert.deepEqual(say('Snow', 'It is likely to turn to snow, mainly affecting locations at 100-200 m altitude or higher. Where snow does accumulate, depths of 1-5 cm are likely; some locations above 300-400 m could see 5-15 cm.'),
    ['1–5 cm | snow', '5–15 cm | snow above 300–400 m']);
  assert.deepEqual(say('Ice', 'No more than 1-2 cm is likely at lower levels, with higher ground perhaps seeing up to 4 or 5 cm from these wintry showers.'),
    ['Up to 2 cm | snow at lower levels', 'Up to 5 cm | snow on higher ground']);
  assert.deepEqual(say('Ice', 'A risk of temporary accumulations of 1-2cm above 100m elevation, and perhaps 2-5cm above 300m over Scotland. Further south, a risk of 1-2cm above 200m elevation, and perhaps 2-5cm above 400m.'),
    ['1–2 cm | snow above 100–200 m', '2–5 cm | snow above 300–400 m']);
});
test('wind', () => {
  assert.deepEqual(say('Wind', 'Peak gusts of 60-70 mph are possible in exposed areas, with a small chance, though less likely, that gusts could exceed 80 mph. Large waves are also expected.'),
    ['60–70 mph | gusts in exposed areas', 'Over 80 mph | gusts | small chance']);
});
test('rain', () => {
  assert.deepEqual(say('Rain', 'Many areas will see 20 to 30 mm with some places seeing around 40 mm.'), ['20–30 mm | rain in many areas', 'About 40 mm | rain in places']);
  assert.deepEqual(say('Rain', '40-60 mm is expected quite widely across the warning area, with some of the wettest spots in the West Highlands possibly picking up over 100 mm over the two days.'),
    ['40–60 mm | rain widely', 'Over 100 mm | rain in the wettest spots']);
  assert.deepEqual(say('Rain', 'Event totals of 30-60 mm are expected fairly widely, with 60-90 mm over exposed hills, whilst the high ground of south Wales could receive as much as 150 mm.'),
    ['30–60 mm | rain widely', '60–90 mm | rain on exposed hills', 'Up to 150 mm | rain on higher ground']);
  assert.deepEqual(say('Rain', 'Accumulations of 25-50 mm are likely fairly widely, with potentially in excess of 100 mm over Dartmoor.'), ['25–50 mm | rain widely', 'Over 100 mm | rain over Dartmoor']);
  assert.deepEqual(say('Thunderstorm', '20-30 mm could fall in less than an hour in some places.'), ['20–30 mm | rain in less than an hour']);
});
test('fog is measured by how far one sees, never by a height', () => {
  assert.deepEqual(say('Fog', 'Visibility could fall as low as 100m in some places.'), ['Down to 100 m | visibility in places']);
  assert.deepEqual(say('Fog', 'Patchy, dense fog, with the visibility falling to less than 50 metres in places.'), ['Under 50 m | visibility in places']);
  assert.deepEqual(say('Fog', 'Fog on hills above 200 m. Visibilities lowering to 50m or less in some locations.'), ['50 m or less | visibility in places']);
});
test('no amount in the text, no figure; no other kind\'s amount either', () => {
  assert.deepEqual(say('Ice', 'Icy patches forming down to around 300m.'), []);
  assert.deepEqual(say('Rain', 'Snow of 5-10 cm falls on the hills.'), []);
  assert.deepEqual(factsOf({}), []);
});
test('the storm\'s name', () => {
  assert.equal(stormOf({ furtherDetails: 'As Storm Eric, named by Meteo-France, tracks southeastwards' }), 'Storm Éric');
  assert.equal(stormOf({ description: 'Storm Bram will bring strong winds' }), 'Storm Bram');
  assert.equal(stormOf({ description: 'Storm force winds, and a Storm Surge' }), '');
});

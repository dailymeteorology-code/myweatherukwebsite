/* The places a warning names, found on the map (src/lib/ukWarningAreas.js): a warning that names a place must count there. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bookOf, isWholeUk, lookUp, normaliseAreaName } from '../src/lib/ukWarningAreas.js';
import { insideGeometries, placesNamed } from '../src/lib/warningRules.js';

const raw = JSON.parse(readFileSync(new URL('../public/geo/uk-ie-counties.json', import.meta.url), 'utf8'));
const book = bookOf(raw);
const TOWNS = {
  Maidstone: [51.2704, 0.5227], Dover: [51.129, 1.309], Brighton: [50.827, -0.14], Exeter: [50.725, -3.527], Plymouth: [50.376, -4.143], Lincoln: [53.231, -0.541],
  Grimsby: [53.558, -0.09], York: [53.958, -1.08], Leeds: [53.8, -1.549], Sheffield: [53.383, -1.466], Hull: [53.75, -0.35], Norwich: [52.628, 1.293], Cambridge: [52.205, 0.12],
  London: [51.507, -0.128], Birmingham: [52.48, -1.9], Shrewsbury: [52.708, -2.754], Kendal: [54.326, -2.746], Cardiff: [51.482, -3.18], Bangor: [53.227, -4.128],
  Inverness: [57.478, -4.224], Stornoway: [58.209, -6.387], Kirkwall: [58.981, -2.958], Glasgow: [55.861, -4.25], Stirling: [56.117, -3.937], Belfast: [54.597, -5.93], Derry: [54.997, -7.319],
};
/** Which of the towns lie in the places named. */
const towns = (names, councils) => { const { shapes } = lookUp(names, book, councils); return Object.keys(TOWNS).filter((t) => insideGeometries(shapes, ...TOWNS[t])); };
const box = (s, w, n, e) => [[[s, w], [s, e], [n, e], [n, w], [s, w]]];
const COUNCILS = [
  { name: 'Lincoln', rings: box(53.2, -0.6, 53.26, -0.5) }, { name: 'North Lincolnshire', rings: box(53.5, -0.95, 53.7, -0.3) }, { name: 'North East Lincolnshire', rings: box(53.45, -0.25, 53.62, 0.02) },
  { name: 'Stirling', rings: box(56, -4.8, 56.5, -3.8) }, { name: 'Highland', rings: box(56.5, -6, 58.7, -3) },
];

test('a county is found whole, however it is written', () => {
  assert.deepEqual(towns(['Kent']), ['Maidstone', 'Dover']);                       // found nowhere, and so missing there, before
  assert.deepEqual(towns(['Devon']), ['Exeter', 'Plymouth']);
  assert.deepEqual(towns(['lincolnshire ']), ['Lincoln', 'Grimsby']);              // was its two northern councils
  assert.deepEqual(towns(['Yorkshire']), ['York', 'Leeds', 'Sheffield', 'Hull']);  // was the East Riding alone
  assert.deepEqual(towns(['East Sussex', 'County Durham']), ['Brighton']);
  assert.deepEqual(towns(['Westmorland and Furness']), ['Kendal']);
  assert.deepEqual(towns(['Londonderry']), towns(['Derry']));
});

test('regions and countries, in the words of the Met Office and in everyday ones', () => {
  assert.deepEqual(towns(['London & South East England']), ['Maidstone', 'Dover', 'Brighton', 'London']);
  assert.deepEqual(towns(['East of England']), ['Norwich', 'Cambridge']);
  assert.deepEqual(towns(['West Midlands']), ['Birmingham', 'Shrewsbury']);        // the region, which holds the county of that name
  assert.deepEqual(towns(['Highlands & Eilean Siar', 'Orkney & Shetland']), ['Inverness', 'Stornoway', 'Kirkwall']);
  assert.deepEqual(towns(['Central, Tayside & Fife', 'Strathclyde']), ['Glasgow', 'Stirling']);
  assert.deepEqual(towns(['Wales']), ['Cardiff', 'Bangor']);
  assert.deepEqual(towns(['North Wales']), ['Bangor']);
  assert.deepEqual(towns(['Northern Ireland']), ['Belfast', 'Derry']);
  for (const region of ['Orkney & Shetland', 'Highlands & Eilean Siar', 'Grampian', 'Strathclyde', 'Central, Tayside & Fife', 'SW Scotland, Lothian Borders', 'Northern Ireland', 'Wales',
    'North West England', 'North East England', 'West Midlands', 'East Midlands', 'East of England', 'South West England', 'London & South East England']) assert.deepEqual(lookUp([region], book).unknown, [], region);
});

test('every name the outlines are looked up by leads to one, and none runs in a circle', () => {
  for (const a of raw.areas) for (const name of [a.name, a.group, a.country]) assert.deepEqual([lookUp([name], book).unknown, lookUp([name], book, COUNCILS).short], [[], false], name);
  for (const name of ['Yorkshire & Humber', 'Humberside', 'Sussex', 'The Midlands', 'East Anglia', 'Cumberland', 'West Northamptonshire', 'Northern England', 'Southern England', 'Eastern England',
    'South East', 'South West', 'North East', 'North West', 'Mid Wales', 'South Wales', 'West Wales', 'Glamorgan', 'The Highlands', 'Na h-Eileanan Siar', 'Outer Hebrides', 'Orkney', 'Shetland',
    'Northern Scotland', 'The Borders', 'Lothians', 'SW Scotland', 'Lothian Borders', 'Ulster', 'Republic of Ireland', 'Great Britain', 'Channel Islands']) {
    assert.deepEqual([lookUp([name], book, COUNCILS).unknown, lookUp([name], book, COUNCILS).short], [[], false], name);
  }
});

test('the councils come after, the one of exactly the name before those that only hold it', () => {
  assert.equal(lookUp(['Stirling'], book).short, true);                            // so the councils are asked for
  assert.deepEqual(towns(['Stirling'], COUNCILS), ['Stirling']);
  assert.deepEqual(towns(['Lincoln'], COUNCILS), ['Lincoln']);                      // North Lincolnshire holds the word too
  assert.deepEqual(towns(['Humberside'], COUNCILS), ['Grimsby', 'Hull']);
  assert.deepEqual(towns(['Highland Council'], COUNCILS), ['Inverness']);
  assert.deepEqual(lookUp(['Kent', 'The Weald'], book, COUNCILS).unknown, ['The Weald']);
  assert.equal(normaliseAreaName('Edinburgh, City of'), normaliseAreaName('City of Edinburgh'));
});

test('the whole of the UK, and the names of a warning in any shape', () => {
  assert.deepEqual(['UK', 'the UK', 'United Kingdom', 'All of the UK', 'Nationwide', 'Whole UK'].map(isWholeUk), Array(6).fill(true));
  assert.deepEqual(['Kent', 'Ukraine', 'National Forest', ''].map(isWholeUk), Array(4).fill(false));
  assert.deepEqual(placesNamed({ areas: [{ region: 'Central, Tayside & Fife', authorities: ['Angus', 'Fife'] }, { region: 'Wales', authorities: [] }], regions: ['Grampian'] }), ['Angus', 'Fife', 'Wales']);
  assert.deepEqual(placesNamed({ areas: ['Kent', 'Medway', 'Kent'] }), ['Kent', 'Medway']);
  assert.deepEqual([placesNamed({ regions: ['South West England', 'Wales'] }), placesNamed({ region: 'Kent' }), placesNamed({}), placesNamed(null)], [['South West England', 'Wales'], ['Kent'], [], []]);
});

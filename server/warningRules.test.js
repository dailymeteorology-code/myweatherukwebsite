/* The rules about warnings that every page shares (src/lib/warningRules.js): which stand, where they are, and when one of our own takes
   over from one of the Met Office's. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { areaOf, drawnArea, isWithdrawn, pointInGeometry, rankOf, spanOf, stillTheirs, takesOver, warningKind, spanWords } from '../src/lib/warningRules.js';
import { featureToWarning } from './functions/nswws.js';

const box = (s, w, n, e) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
const drawing = (s, w, n, e) => [{ latLngs: [[s, w], [s, e], [n, e], [n, w]] }];
const T = (h) => new Date(Date.UTC(2026, 11, 30, h)).toISOString();
const NOW = Date.parse('2026-12-29T13:00:00Z');

/* as the Met Office's feed gives one */
const issued = (over = {}) => featureToWarning({
  geometry: over.geometry || box(55, -5, 57, -3),
  properties: { weatherType: ['SNOW', 'ICE'], warningLevel: 'YELLOW', warningStatus: 'ISSUED', warningHeadline: 'Snow and ice', validFromDate: T(3), validToDate: T(23), affectedAreas: [{ regionName: 'Strathclyde', subRegions: ['Glasgow'] }], ...over.properties },
});
const ours = (over = {}) => ({ type: 'Snow & Ice', severity: 'Yellow', valid_from: T(3), valid_to: T(23), area_drawing: drawing(55, -5, 57, -3), is_published: true, ...over });

test('a warning from the feed stands, and holds the places inside its area', () => {
  const w = issued();
  assert.equal(w.type, 'Snow & Ice');
  assert.equal(w.status, 'ISSUED');
  assert.equal(isWithdrawn(w), false);                                                      // "active" was looked for, and every one of them left out
  assert.equal(areaOf(w).some((g) => pointInGeometry(g, 55.86, -4.25)), true);              // Glasgow
  assert.equal(areaOf(w).some((g) => pointInGeometry(g, 53.8, -1.55)), false);              // Leeds
  assert.deepEqual([null, undefined, '', 'active', 'ISSUED', 'UPDATED'].map((status) => isWithdrawn({ status })), Array(6).fill(false));
  assert.deepEqual(['CANCELLED', 'canceled', 'Withdrawn'].map((status) => isWithdrawn({ status })), Array(3).fill(true));
});

test('a hole in an area is not inside it, and every part of a scattered one is', () => {
  const ring = box(50, -4, 54, 0).coordinates[0], hole = box(51, -3, 53, -1).coordinates[0];
  assert.deepEqual([[50.5, -3.5], [52, -2], [55, -2]].map(([la, lo]) => pointInGeometry({ type: 'Polygon', coordinates: [ring, hole] }, la, lo)), [true, false, false]);
  const two = { type: 'MultiPolygon', coordinates: [box(50, -4, 51, -3).coordinates, box(57, -4, 58, -3).coordinates] };
  assert.deepEqual([[50.5, -3.5], [57.5, -3.5], [54, -3.5]].map(([la, lo]) => pointInGeometry(two, la, lo)), [true, true, false]);
  assert.equal(pointInGeometry(null, 50, 0) || pointInGeometry({ type: 'Point', coordinates: [0, 50] }, 50, 0), false);
});

test('type, severity and time are read however they are written', () => {
  assert.equal(warningKind({ type: 'Thunderstorms' }), warningKind({ type: 'thunderstorm ' }));
  assert.notEqual(warningKind({ type: 'Snow' }), warningKind({ type: 'Snow & Ice' }));
  assert.deepEqual([{ severity: 'amber' }, { severity: 'Red' }, { severity: 'YELLOW' }, {}].map(rankOf), [2, 3, 1, 0]);
  assert.deepEqual(spanOf({ valid_from: T(3) }), [Date.parse(T(3)), Infinity]);
  assert.deepEqual(spanOf({ validFrom: 'soon', validTo: '' }), [-Infinity, Infinity]);
  assert.equal(drawnArea({ area_drawing: [{ latLngs: [[50, 0], [51, 0]] }] }), null);       // two points are no area
});

test('one of ours takes over from the Met Office’s it was drawn for', () => {
  const met = issued();
  assert.equal(takesOver(ours(), met, NOW), true);
  assert.equal(takesOver(ours({ area_drawing: drawing(55, -5, 56.4, -3) }), met, NOW), true);                 // more closely: 70 % of it
  assert.equal(takesOver(ours({ severity: 'Amber' }), met, NOW), true);
  assert.equal(takesOver(ours({ valid_from: null, valid_to: null }), met, NOW), true);                       // until it is taken away
  assert.equal(takesOver(ours({ valid_from: T(6) }), met, Date.parse(T(7))), true);                          // both have begun
  assert.deepEqual(stillTheirs([met], [ours()], NOW), []);
});

test('and from no other: what the Met Office says and ours does not stays in view', () => {
  const met = issued(), stays = (own, m = met, now = NOW) => assert.equal(takesOver(own, m, now), false);
  stays(ours({ area_drawing: null }));                                                                        // nothing drawn
  stays(ours({ type: 'Snow' }));                                                                              // another kind
  stays(ours(), issued({ geometry: box(51, -4, 52.5, -2) }));                                                 // the same kind in another part of the country
  stays(ours({ area_drawing: drawing(55, -5, 55.6, -3) }));                                                   // less than half of it
  stays(ours(), issued({ properties: { warningLevel: 'AMBER' } }));                                           // more serious than ours
  stays(ours(), issued({ properties: { validToDate: new Date(Date.UTC(2026, 11, 31, 6)).toISOString() } }));  // made longer since
  stays(ours({ valid_from: T(9) }));                                                                          // theirs begins six hours before
  assert.deepEqual(stillTheirs([met, issued({ properties: { warningStatus: 'CANCELLED' } })], [], NOW), [met]);
});

test('read from the web page, theirs has no outline: the areas named decide', () => {
  const page = { type: 'Rain', severity: 'Yellow', regions: ['Angus', 'Fife', 'Highland'], validFrom: T(3), validTo: T(23) };
  assert.equal(takesOver(ours({ type: 'Rain', areas: ['Angus', 'fife '] }), page, NOW), true);
  assert.equal(takesOver(ours({ type: 'Rain', areas: ['Kent'] }), page, NOW), false);
});

test('when one runs, in words and by the UK’s clock', () => {
  const said = (from, to) => spanWords({ validFrom: from, validTo: to });
  assert.equal(said('2026-12-30T03:00:00Z', '2026-12-30T23:59:59Z'), 'Wed 30 Dec, 03:00 – 23:59');
  assert.equal(said('2026-10-23T17:00:00Z', '2026-10-24T05:00:00Z'), 'Fri 23 Oct, 18:00 – Sat 24 Oct, 06:00');   // summer time, and across midnight
  assert.equal(said('2026-12-30T03:00:00Z', '2026-12-31T00:00:00Z'), 'Wed 30 Dec, 03:00 – 00:00');               // midnight ends the day
  assert.equal(said('2026-12-30T03:00:00Z', null), 'Wed 30 Dec, 03:00 onwards');
  assert.equal(said(null, '2026-12-30T23:59:00Z'), 'Until Wed 30 Dec, 23:59');
  assert.equal(spanWords({ valid_from: null }), 'Until further notice');
});

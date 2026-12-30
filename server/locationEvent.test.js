import test from 'node:test';
import assert from 'node:assert/strict';
import { eventIn, eventSay } from '../src/lib/location/event.js';

const D = (s) => Date.parse(`${s}Z`);
const e = { name: 'Storm Éric', from: D('2027-01-01T00:00'), to: D('2027-01-03T00:00'), snow: 2.5, most: 5.5, p1: 32, p5: 14, p10: 0, gust: 33, gustMost: 43, g50: 4, first: '2027-01-01T09:00:00.000Z', last: '2027-01-01T16:00:00.000Z' };
const now = D('2026-12-30T18:00');

test('the event in words: its own chance, hours and reach', () => {
  const s = eventSay(e, now);
  assert.equal(s.title, 'Storm Éric: 32% chance of 1 cm of snow'); assert.equal(s.hours, '09:00–16:00'); assert.equal(s.day, '2027-01-01'); assert.match(s.more, /^Could reach [56] cm$/);
});
test('nothing is said where it does not matter, or when it is over', () => {
  assert.equal(eventSay({ ...e, p1: 3, g50: 4 }, now), null); assert.equal(eventSay(e, D('2027-01-03T00:00')), null); assert.equal(eventSay(null, now), null);
  assert.equal(eventSay({ ...e, p1: 1, g50: 47, gustMost: 61, first: null, last: null }, now).title, 'Storm Éric: 47% chance of 50 mph gusts');
});
test('only the part of the day it snows in has its chance', () => {
  const s = eventSay(e, now);
  assert.ok(eventIn(s, D('2027-01-01T06:00'), D('2027-01-01T18:00'))); assert.equal(eventIn(s, D('2027-01-01T18:00'), D('2027-01-02T06:00')), null); assert.equal(eventIn(null, 0, 1), null);
});

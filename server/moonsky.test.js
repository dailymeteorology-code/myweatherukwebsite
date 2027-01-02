import test from 'node:test';
import assert from 'node:assert/strict';
import { moonState } from '../src/components/location/scene/moon.js';

const near = (a, b, by, what) => assert.ok(Math.abs(((a - b + 540) % 360) - 180) <= by, `${what}: ${a} against ${b}`);

test('the Moon of Meeus’s examples (12 April 1992): how much is lit, how it sways and how its axis leans', () => {
  const m = moonState(Date.UTC(1992, 3, 12, 0, 0, 0) - 59e3, 51.5, 0);
  near(m.lit * 100, 67.86, 0.4, 'lit'); near(m.earth[0], -1.206, 0.15, 'longitude overhead'); near(m.earth[1], 4.194, 0.1, 'latitude overhead'); near(m.axis, 15.08, 0.3, 'axis');
  near(m.sun[0], 67.89, 0.4, 'the Sun’s longitude on it'); near(m.sun[1], 1.461, 0.15, 'the Sun’s latitude on it'); near(m.dist, 368410, 150, 'distance');
});

test('full, new and half Moons fall when they do', () => {
  for (const [t, lit, phase] of [[Date.UTC(2026, 11, 24, 1, 28), 1, 0.5], [Date.UTC(2026, 11, 9, 0, 52), 0, 0], [Date.UTC(2026, 7, 12, 17, 37), 0, 0], [Date.UTC(2026, 11, 17, 5, 43), 0.5, 0.25]]) {
    const m = moonState(t, 51.5, 0), off = Math.abs(((m.phase - phase + 1.5) % 1) - 0.5);
    assert.ok(Math.abs(m.lit - lit) < 0.01 && off < 0.004, `${new Date(t).toISOString()}: ${m.lit}, ${m.phase}`);
  }
});

test('where it stands: highest in the south, and the lit side towards the Sun', () => {
  /* the full Moon of 24 December 2026 stood high in the south over London about midnight */
  let best = null;
  for (let h = 18; h < 32; h += 0.1) { const m = moonState(Date.UTC(2026, 11, 23, 0) + h * 36e5, 51.5, 0); if (!best || m.el > best.el) best = { ...m, h }; }
  assert.ok(best.el > 60 && best.el < 67 && Math.abs(best.az - 180) < 3 && best.h > 23 && best.h < 25, JSON.stringify(best));
  const evening = moonState(Date.UTC(2026, 11, 14, 17), 51.5, 0);                        // a young Moon: lit on its right, tipped down to the Sun that has set
  assert.ok(evening.phase < 0.25 && evening.sun[0] > 90 && evening.el > 0 && evening.az > 180);
  const south = moonState(Date.UTC(2026, 11, 24, 12), -33.9, 151.2), north = moonState(Date.UTC(2026, 11, 24, 0), 51.5, 0);
  assert.ok(Math.abs(Math.abs(south.tilt - north.tilt) - 180) < 60, `upside down from Sydney: ${south.tilt}, ${north.tilt}`);
});

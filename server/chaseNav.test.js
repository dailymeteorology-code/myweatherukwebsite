/* Storm chase's way of guiding you (src/lib/chaseNav.js) and its driving camera (src/components/radar/chase/chaseCamera.js), tried on routes
   made up here, their corners in metres east and north of a point in the Peak District. 29 Dec 2026: every one of these went wrong on real
   routes, Dunstable to Leeds and Glasgow to Fort William. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTracker, destination, metres, pickSimilar, pointAt, prepareRoute, routeBearing, sameWay, sparedBy, warningSpeech } from '../src/lib/chaseNav.js';
import { cameraTarget, nextMode, queueAhead, wantedMode } from '../src/components/radar/chase/chaseCamera.js';

const KM = 1000, at = ([e, n]) => [53 + n / 111195, -1.5 + e / (111195 * Math.cos((53 * Math.PI) / 180))];
/* a route as the server sends it: a point every 50 m or so, 13 m a second. turns: [corner number, manoeuvre, anything more] */
function route(corners, turns = [], more = {}) {
  const points = [at(corners[0])], index = [0], along = [0];
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1], corners[i]], d = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(d / 50));
    for (let k = 1; k <= n; k++) points.push(at([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]));
    index.push(points.length - 1);
    along.push(along[i - 1] + d);
  }
  const say = (i, maneuver, x) => ({ index: index[i], offsetM: along[i], timeS: along[i] / 13, maneuver, roads: [], ...x });
  const last = corners.length - 1;
  return prepareRoute({ points, lengthM: along[last], timeS: along[last] / 13, delayS: 0, traffic: [],
    instructions: [say(0, 'DEPART', { type: 'LOCATION_DEPARTURE' }), ...turns.map(([i, m, x]) => say(i, m, x)), say(last, 'ARRIVE', { type: 'LOCATION_ARRIVAL' })], ...more });
}
/* somebody driving it, a position a second, each a few metres out as a phone's are: what the tracker answers, with where they really are */
function drive(pr, { tracker = createTracker(pr), speed = 13, from = 0, to = pr.total, out = 8, t = 1e12 } = {}) {
  const seen = [];
  for (let d = from, k = 0; d <= to; d += speed, k++) {
    const p = destination(destination(pointAt(pr, d), 90, out * Math.sin(k / 7)), 0, out * Math.cos(k / 11));
    seen.push({ d, u: tracker.update({ lat: p[0], lon: p[1], speed, heading: routeBearing(pr, d, 25), accuracy: 10, t: t + k * 1000 }) });
  }
  return seen;
}

test('a route that passes close by itself is followed all the way', () => {
  /* out along one carriageway and back along the other, round a block, and once over its own line */
  const there = route([[0, 0], [3 * KM, 0], [3 * KM, 18], [1 * KM, 18], [1 * KM, 400], [1100, 400], [1100, -600], [4 * KM, -600]], [[1, 'MAKE_UTURN'], [3, 'TURN_RIGHT'], [5, 'TURN_RIGHT'], [6, 'TURN_LEFT']]);
  for (const speed of [6, 13, 28]) {
    const seen = drive(there, { speed });
    assert.equal(seen.filter((x) => x.u.offRoute).length, 0, `${speed} m/s: taken for off the route`);
    assert.ok(seen.every((x) => Math.abs(x.u.along - x.d) < 90), `${speed} m/s: taken for somewhere else on it`);
    assert.ok(seen.at(-1).u.arrived);
  }
});

test('turning round, a wrong turn, a short cut and a long tunnel are all noticed for what they are', () => {
  const pr = route([[0, 0], [2 * KM, 0], [2 * KM, 1 * KM], [3 * KM, 1 * KM], [3 * KM, 0], [6 * KM, 0]], [[1, 'TURN_LEFT'], [2, 'TURN_RIGHT'], [3, 'TURN_RIGHT'], [4, 'TURN_LEFT']]);
  const step = (tracker, p, heading, t, speed = 13) => tracker.update({ lat: at(p)[0], lon: at(p)[1], speed, heading, accuracy: 10, t });

  /* back the way you came */
  let tracker = createTracker(pr), t = 1e12, when = null;
  drive(pr, { tracker, to: 1 * KM });
  for (let k = 1; k <= 30 && when == null; k++) if (step(tracker, [1 * KM - 13 * k, 0], 270, t += 1000).offRoute) when = k;
  assert.ok(when != null && when < 20, `turned round: noticed after ${when} s`);

  /* straight on where the route turns: off it, but not at the first position beside it */
  tracker = createTracker(pr); t = 1e12; when = null;
  drive(pr, { tracker, to: 2 * KM });
  for (let k = 1; k <= 30 && when == null; k++) if (step(tracker, [2 * KM + 13 * k, 0], 90, t += 1000).offRoute) when = k;
  assert.ok(when >= 7 && when <= 14, `a wrong turn: noticed after ${when} s`);

  /* straight on, and so back onto the route where it comes down again: there, not where it was left */
  let u = null;
  for (let k = when + 1; k * 13 <= 1400; k++) u = step(tracker, [2 * KM + 13 * k, 0], 90, t += 1000);
  assert.ok(u.off < 5 && Math.abs(u.along - 5.4 * KM) < 60, `a short cut: found ${Math.round(u.along)} m along`);

  /* a minute and a half with no position */
  tracker = createTracker(pr);
  drive(pr, { tracker, to: 500 });
  u = step(tracker, [2 * KM, 700], 0, 1e12 + 170e3);
  assert.ok(u.off < 5 && Math.abs(u.along - 2.7 * KM) < 20 && !u.offRoute);
});

test('you arrive once, though the arrival can be sent twice', () => {
  const pr = route([[0, 0], [1 * KM, 0], [1 * KM, 120]], [[1, 'ARRIVE_LEFT', { type: 'LOCATION_ARRIVAL' }]]);
  assert.deepEqual(pr.instructions.map((x) => [x.maneuver, x.k]), [['DEPART', 0], ['ARRIVE', 1]]);
  const lines = drive(pr, { out: 3 }).flatMap((x) => x.u.say);
  assert.equal(lines.filter((s) => /arrived|You're here/.test(s)).length, 1, lines.join(' | '));
});

test('the way you picked is kept to, however far on it parts from the others', () => {
  const start = [[0, 0], [60 * KM, 0]];
  const fastest = route([...start, [60 * KM, 50 * KM]]), picked = route([...start, [110 * KM, 0], [110 * KM, 50 * KM], [60 * KM, 50 * KM]]);
  const other = route([[0, 0], [0, 50 * KM], [60 * KM, 50 * KM]]);
  /* five minutes on: the same three asked for again from there */
  const later = (r, d) => { const i = r.cum.findIndex((c) => c >= d); return prepareRoute({ ...r, points: r.points.slice(i), instructions: [] }); };
  assert.equal(pickSimilar(picked, [later(fastest, 5 * KM), other, later(picked, 5 * KM)]), 2);
  assert.equal(pickSimilar(fastest, [later(fastest, 5 * KM), other, later(picked, 5 * KM)]), 0);
  assert.equal(pickSimilar(picked, [later(picked, 5 * KM), later(picked, 5 * KM)]), 0, 'the faster of two that go the same way');
  assert.equal(pickSimilar(picked, [later(fastest, 5 * KM), other]), -1, 'none of them goes that way');
  assert.ok(sameWay(picked, fastest, 15) === 1 && Math.abs(sameWay(picked, fastest) - 60 / 110) < 0.01);
  assert.ok(sameWay(fastest, other) < 0.01);
});

test('a new way is put down to a queue only when it goes round it', () => {
  const jam = (pr, from, to, x) => { const i = (d) => pr.cum.findIndex((c) => c >= d); return { ...pr, traffic: [{ from: i(from), to: i(to), kind: 'queue', delayS: 600, ...x }] }; };
  const old = route([[0, 0], [30 * KM, 0], [30 * KM, 30 * KM]]), fresh = route([[0, 0], [15 * KM, 0], [15 * KM, 30 * KM], [30 * KM, 30 * KM]]);
  assert.equal(sparedBy(fresh, jam(old, 20 * KM, 22 * KM), 0)?.delayS, 600);
  assert.equal(sparedBy(fresh, jam(old, 5 * KM, 7 * KM), 0), null, 'both ways go through this one');
  assert.equal(sparedBy(fresh, jam(old, 20 * KM, 22 * KM), 23 * KM), null, 'this one is behind you');
  assert.equal(sparedBy(fresh, jam(old, 20 * KM, 22 * KM, { delayS: 60 }), 0), null, 'a minute is not worth a word');
});

test('the camera looks at a junction only while it is ahead of you, and at a queue only while there is one', () => {
  /* a turn at 1 km, the next one 60 km on; a queue 5 km after the turn */
  const base = route([[0, 0], [1 * KM, 0], [1 * KM, 60 * KM], [2 * KM, 60 * KM]], [[1, 'TURN_LEFT'], [2, 'TURN_RIGHT']]);
  const i = (d) => base.cum.findIndex((c) => c >= d);
  const pr = { ...base, traffic: [{ from: i(6 * KM), to: i(7 * KM), kind: 'queue', delayS: 300, magnitude: 3 }] };
  const tracker = createTracker(pr), modes = [];
  let state = null, t = 1e12;
  for (let d = 0; d < 9 * KM; ) {
    const speed = d > 850 && d < 1050 ? 4 : 13;                    // braking for the turn
    d += speed; t += 1000;
    const p = pointAt(pr, d), u = tracker.update({ lat: p[0], lon: p[1], speed, heading: routeBearing(pr, d, 25), accuracy: 5, t });
    const queue = queueAhead(u.trafficAhead);
    state = nextMode(state, wantedMode({ speed, next: u.next, queue, motorway: false }), t, { next: u.next, queue });
    const view = cameraTarget(state.mode, { pr, along: u.along, car: p, heading: 0, speed, next: u.next, queue, visH: 500 });
    assert.ok(Number.isFinite(view.zoom) && Number.isFinite(view.heading) && Number.isFinite(view.tilt), `${Math.round(d)} m, ${state.mode}: a view with no zoom`);
    if (state.mode === 'junction') assert.ok(metres(p, view.centre) < 500, `${Math.round(d)} m: looking ${Math.round(metres(p, view.centre))} m away`);
    if (state.mode !== modes.at(-1)?.[0]) modes.push([state.mode, Math.round(d)]);
  }
  assert.deepEqual(modes.map((m) => m[0]), ['follow', 'junction', 'follow', 'traffic', 'follow'], JSON.stringify(modes));
  assert.ok(modes[1][1] > 780 && modes[1][1] < 1000 && modes[2][1] < 1030, 'the junction is on show from before it until you are through it, braking or not');
  assert.ok(modes[4][1] < 7030, 'the queue leaves the screen as you leave it');
  /* and with nothing to show, any view is the one from behind you */
  for (const mode of ['junction', 'traffic', 'motorway', 'follow']) assert.ok(Number.isFinite(cameraTarget(mode, { pr, along: 0, car: pr.points[0] }).zoom), mode);
});

test('a warning is said in good English, and of the route where it lies on it', () => {
  assert.equal(warningSpeech({ severity: 'Amber', what: 'wind' }, true), 'There’s an amber warning for wind on your route.');
  assert.equal(warningSpeech({ severity: 'Red', what: 'rain' }, true), 'There’s a red warning for rain on your route.');
  assert.equal(warningSpeech({ severity: 'Yellow', what: 'snow' }, false), 'There’s a yellow warning for snow where you are.');
});

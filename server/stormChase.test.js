/* server/stormChase.js against a stand-in TomTom (no key, no network): the exact request URLs, validation, the
   compact answers, caching, per-visitor limits, the daily allowance, and that the key never comes back out. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  createStormChase, routeUrl, flowTileUrl, incidentsUrl, compactRoute, compactRoutes, compactIncidents, snapBox, parsePoint, redact, INCIDENT_FIELDS,
} from './stormChase.js';

const KEY = 'TEST-KEY-not-real-123';

/* a TomTom Calculate Route answer, shaped as docs.tomtom.com documents it (Dunstable to Luton, shortened) */
const ROUTE = {
  formatVersion: '0.0.12',
  routes: [{
    summary: {
      lengthInMeters: 8123, travelTimeInSeconds: 840, trafficDelayInSeconds: 120, trafficLengthInMeters: 900,
      departureTime: '2026-12-10T21:00:00+00:00', arrivalTime: '2026-12-10T21:14:00+00:00',
      noTrafficTravelTimeInSeconds: 700, historicTrafficTravelTimeInSeconds: 760, liveTrafficIncidentsTravelTimeInSeconds: 840,
    },
    legs: [{ summary: {}, points: [
      { latitude: 51.88591, longitude: -0.52091 }, { latitude: 51.88612, longitude: -0.51802 }, { latitude: 51.88612, longitude: -0.51802 },
      { latitude: 51.88700, longitude: -0.50001 }, { latitude: 51.88301, longitude: -0.45012 }, { latitude: 51.87901, longitude: -0.41720 },
    ] }],
    sections: [
      { startPointIndex: 0, endPointIndex: 5, sectionType: 'TRAVEL_MODE', travelMode: 'car' },
      { startPointIndex: 3, endPointIndex: 4, sectionType: 'TRAFFIC', simpleCategory: 'JAM', effectiveSpeedInKmh: 12, delayInSeconds: 120, magnitudeOfDelay: 2, tec: { effectCode: 4, causes: [{ mainCauseCode: 1 }] } },
    ],
    guidance: {
      instructions: [
        { routeOffsetInMeters: 0, travelTimeInSeconds: 0, point: { latitude: 51.88591, longitude: -0.52091 }, pointIndex: 0, instructionType: 'LOCATION_DEPARTURE', street: 'High Street North', drivingSide: 'LEFT', maneuver: 'DEPART', message: 'Leave from <street>High Street North</street>' },
        { routeOffsetInMeters: 210, travelTimeInSeconds: 30, point: { latitude: 51.88612, longitude: -0.51802 }, pointIndex: 1, instructionType: 'TURN', roadNumbers: ['A505'], street: 'Luton Road', turnAngleInDecimalDegrees: 90, drivingSide: 'LEFT', maneuver: 'TURN_RIGHT', message: 'Turn right onto the A505' },
        { routeOffsetInMeters: 8123, travelTimeInSeconds: 840, point: { latitude: 51.87901, longitude: -0.41720 }, pointIndex: 4, instructionType: 'LOCATION_ARRIVAL', drivingSide: 'LEFT', maneuver: 'ARRIVE', message: 'You have arrived at your destination' },
      ],
      instructionGroups: [{ firstInstructionIndex: 0, lastInstructionIndex: 2, groupLengthInMeters: 8123 }],
    },
  }],
};
const INCIDENTS = {
  incidents: [
    { type: 'Feature', geometry: { type: 'LineString', coordinates: [[-0.50, 51.887], [-0.48, 51.886], [-0.45, 51.883]] },
      properties: { id: 'abc', iconCategory: 6, magnitudeOfDelay: 2, events: [{ description: 'Stationary traffic', code: 101, iconCategory: 6 }], from: 'Dunstable', to: 'Luton', length: 900, delay: 120, roadNumbers: ['A505'] } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [-0.43, 51.88] },
      properties: { id: 'def', iconCategory: 8, magnitudeOfDelay: 4, events: [{ description: 'Closed', code: 401, iconCategory: 8 }], roadNumbers: [] } },
  ],
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

/* a stand-in fetch that records every URL and answers like TomTom */
function fakeTomTom({ status = 200, body = null } = {}) {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    const u = new URL(url);
    if (u.pathname.startsWith('/routing/1/calculateRoute/')) return new Response(JSON.stringify(body ?? ROUTE), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname.startsWith('/traffic/map/4/tile/flow/')) return new Response(PNG, { status, headers: { 'content-type': 'image/png' } });
    if (u.pathname === '/traffic/services/5/incidentDetails') return new Response(JSON.stringify(body ?? INCIDENTS), { status, headers: { 'content-type': 'application/json' } });
    return new Response('{}', { status: 404 });
  };
  return { calls, impl };
}

async function serve(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chase-test-'));
  const chase = createStormChase({ budgetFile: path.join(dir, 'b.json'), ...opts });
  const app = express();
  app.use('/api/chase', chase.router);
  const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const get = async (p, headers = {}) => {
    const r = await fetch(base + p, { headers });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
  return { get, chase, close: () => new Promise((ok) => srv.close(ok)) };
}

test('request URLs are exactly TomTom’s documented ones', () => {
  const u = new URL(routeUrl(KEY, { lat: 51.885911, lon: -0.520912 }, { lat: 52.04, lon: -0.76 }, 274));
  assert.equal(u.origin, 'https://api.tomtom.com');
  assert.equal(u.pathname, '/routing/1/calculateRoute/51.885911,-0.520912:52.040000,-0.760000/json');
  assert.deepEqual([...u.searchParams], [
    ['key', KEY], ['traffic', 'true'], ['travelMode', 'car'], ['routeType', 'fastest'], ['departAt', 'now'], ['routeRepresentation', 'polyline'],
    ['instructionsType', 'text'], ['language', 'en-GB'], ['computeTravelTimeFor', 'all'], ['sectionType', 'traffic'], ['maxAlternatives', '2'],
    ['sectionType', 'lanes'], ['sectionType', 'motorway'], ['vehicleHeading', '274'],
  ]);
  assert.equal(new URL(routeUrl(KEY, { lat: 51, lon: -1 }, { lat: 52, lon: -1 })).searchParams.has('vehicleHeading'), false);
  /* the fallback: exactly the 10 Dec request but for the alternatives */
  const plain = new URL(routeUrl(KEY, { lat: 51, lon: -1 }, { lat: 52, lon: -1 }, null, { extras: false }));
  assert.deepEqual(plain.searchParams.getAll('sectionType'), ['traffic']);
  assert.equal(plain.searchParams.get('maxAlternatives'), '2');

  const t = new URL(flowTileUrl(KEY, 12, 2041, 1360, true));
  assert.equal(t.pathname, '/traffic/map/4/tile/flow/relative0-dark/12/2041/1360.png');
  assert.deepEqual(Object.fromEntries(t.searchParams), { key: KEY, tileSize: '256' });
  assert.equal(new URL(flowTileUrl(KEY, 12, 1, 2)).pathname, '/traffic/map/4/tile/flow/relative0/12/1/2.png');

  const i = new URL(incidentsUrl(KEY, [-0.6, 51.8, -0.3, 52]));
  assert.equal(i.pathname, '/traffic/services/5/incidentDetails');
  assert.deepEqual(Object.fromEntries(i.searchParams), {
    key: KEY, bbox: '-0.6000,51.8000,-0.3000,52.0000', fields: INCIDENT_FIELDS, language: 'en-GB', timeValidityFilter: 'present',
  });
});

test('input checks', () => {
  assert.deepEqual(parsePoint('51.88,-0.52'), { lat: 51.88, lon: -0.52 });
  assert.equal(parsePoint('40.7,-74'), null);               // New York: outside the area
  assert.equal(parsePoint('51.88;-0.52'), null);
  assert.equal(parsePoint('abc'), null);
  assert.equal(parsePoint(undefined), null);
  assert.deepEqual(snapBox('-0.55,51.83,-0.31,51.97'), [-0.6, 51.8, -0.3, 52]);
  assert.equal(snapBox('1,2,3'), null);
  assert.equal(snapBox('-0.3,51.8,-0.6,52'), null);          // west of east
  const big = snapBox('-5,50,1,56');                         // far over 10,000 km²: shrunk about its middle
  const km2 = (big[3] - big[1]) * 111.2 * (big[2] - big[0]) * 111.2 * Math.cos((((big[1] + big[3]) / 2) * Math.PI) / 180);
  assert.ok(km2 <= 9000, `area ${km2}`);
  assert.equal(redact(`https://api.tomtom.com/x?key=${KEY}&a=1`), 'https://api.tomtom.com/x?key=***&a=1');
});

test('compact route keeps the line, times, traffic and instructions', () => {
  const r = compactRoute(ROUTE);
  assert.equal(r.points.length, 5);                          // the repeated point dropped
  assert.deepEqual(r.points[0], [51.88591, -0.52091]);
  assert.equal(r.lengthM, 8123); assert.equal(r.timeS, 840); assert.equal(r.delayS, 120); assert.equal(r.noTrafficS, 700);
  /* TomTom's indices moved past the dropped point (12 Dec 2026: they were left as sent, one point late after it):
     its points 3-4 are ours 2-3, its point 4 (the arrival) ours 3 */
  assert.deepEqual(r.traffic, [{ from: 2, to: 3, kind: 'queue', delayS: 120, magnitude: 2, speedKmh: 12 }]);
  assert.deepEqual(r.points[r.traffic[0].from], [51.887, -0.50001]);
  assert.equal(r.instructions[2].index, 3);
  assert.deepEqual(r.points[r.instructions[2].index], [51.88301, -0.45012]);
  assert.deepEqual(r.lanes, []); assert.deepEqual(r.motorway, []);
  assert.equal(r.instructions.length, 3);
  assert.equal(r.instructions[0].message, 'Leave from High Street North');   // tags taken out
  assert.equal(r.instructions[1].maneuver, 'TURN_RIGHT');
  assert.deepEqual(r.instructions[1].roads, ['A505']);
  assert.equal(compactRoute({ routes: [] }), null);
  const inc = compactIncidents(INCIDENTS);
  assert.equal(inc.length, 2);
  assert.equal(inc[0].kind, 'Queue'); assert.equal(inc[0].text, 'Stationary traffic'); assert.deepEqual(inc[0].at, [51.886, -0.48]);
  assert.equal(inc[1].kind, 'Road closed'); assert.equal(inc[1].line, null);
});

test('with no key: status says off, every route answers 503 and TomTom is never called', async () => {
  const tt = fakeTomTom();
  const s = await serve({ env: {}, fetchImpl: tt.impl });
  try {
    assert.deepEqual((await s.get('/api/chase/status')).body, { navigation: false, traffic: false, incidents: false, routesLeft: 0, attribution: null });
    const r = await s.get('/api/chase/route?from=51.88,-0.52&to=52.04,-0.76');
    assert.equal(r.status, 503);
    assert.equal(r.body.message, "Navigation isn't switched on yet");
    assert.equal((await s.get('/api/chase/traffic/10/510/340.png')).status, 503);
    assert.equal((await s.get('/api/chase/incidents?bbox=-0.6,51.8,-0.3,52')).status, 503);
    assert.equal(tt.calls.length, 0);
  } finally { await s.close(); }
});

test('route: validated, proxied, cached, and the key never comes back', async () => {
  const tt = fakeTomTom();
  const s = await serve({ env: { TOMTOM_KEY: KEY }, fetchImpl: tt.impl });
  try {
    assert.equal((await s.get('/api/chase/status')).body.navigation, true);
    assert.equal((await s.get('/api/chase/route?from=40.7,-74&to=52.04,-0.76')).status, 400);
    assert.equal((await s.get('/api/chase/route?from=51.88,-0.52&to=52.04,-0.76&heading=400')).status, 400);
    assert.equal((await s.get('/api/chase/route?from=51.88,-0.52&to=51.88,-0.52')).status, 400);
    assert.equal(tt.calls.length, 0);

    const a = await s.get('/api/chase/route?from=51.88591,-0.52091&to=51.87901,-0.41720&heading=91.6');
    assert.equal(a.status, 200);
    assert.equal(a.body.route.timeS, 840);
    assert.equal(a.body.attribution, '© TomTom');
    assert.equal(tt.calls.length, 1);
    assert.equal(new URL(tt.calls[0]).searchParams.get('vehicleHeading'), '92');
    assert.ok(!JSON.stringify(a.body).includes(KEY));
    /* asked again at once: from the cache */
    const b = await s.get('/api/chase/route?from=51.88591,-0.52091&to=51.87901,-0.41720&heading=95');
    assert.equal(b.status, 200);
    assert.equal(tt.calls.length, 1);
  } finally { await s.close(); }
});

test('route: TomTom errors become plain words without the key', async () => {
  const s1 = await serve({ env: { TOMTOM_KEY: KEY }, fetchImpl: fakeTomTom({ status: 400, body: { formatVersion: '0.0.12', detailedError: { code: 'MAP_MATCHING_FAILURE', message: 'Engine error: MAP_MATCHING_FAILURE Destination' } } }).impl });
  try {
    const r = await s1.get('/api/chase/route?from=51.88,-0.52&to=52.04,-0.76');
    assert.equal(r.status, 422);
    assert.match(r.body.message, /no road near/);
  } finally { await s1.close(); }
  const thrown = async (url) => { throw new Error(`fetch failed for ${url}`); };
  const logged = [];
  const warn = console.warn;
  console.warn = (...a) => logged.push(a.join(' '));
  const s2 = await serve({ env: { TOMTOM_KEY: KEY }, fetchImpl: thrown });
  try {
    const r = await s2.get('/api/chase/route?from=51.88,-0.52&to=52.04,-0.76');
    assert.equal(r.status, 502);
    assert.ok(!JSON.stringify(r.body).includes(KEY));
    assert.ok(logged.length >= 1);
    assert.ok(logged.every((l) => !l.includes(KEY)), logged.join('\n'));
  } finally { console.warn = warn; await s2.close(); }
});

test('route: each visitor is limited, and so is the day', async () => {
  const tt = fakeTomTom();
  const s = await serve({ env: { TOMTOM_KEY: KEY, TOMTOM_ROUTE_DAY: '25' }, fetchImpl: tt.impl });
  try {
    const go = (i, ip) => s.get(`/api/chase/route?from=51.8${String(i).padStart(2, '0')},-0.52&to=52.04,-0.76`, { 'x-forwarded-for': ip });
    for (let i = 0; i < 20; i++) assert.equal((await go(i, '81.2.69.1')).status, 200);
    assert.equal((await go(20, '81.2.69.1')).status, 429);           // 21st in ten minutes from one visitor
    for (let i = 21; i < 26; i++) assert.equal((await go(i, '81.2.69.2')).status, 200);
    const r = await go(26, '81.2.69.2');                             // the day's 26th: allowance spent
    assert.equal(r.status, 503);
    assert.equal(r.body.error, 'allowance');
    assert.equal(tt.calls.length, 25);
  } finally { await s.close(); }
});

test('traffic tiles: proxied once, cached, area and zoom checked', async () => {
  const tt = fakeTomTom();
  const s = await serve({ env: { TOMTOM_KEY: KEY }, fetchImpl: tt.impl });
  try {
    /* z12 over Luton: x 2042, y 1360 */
    const a = await s.get('/api/chase/traffic/12/2042/1360.png?dark=1&v=5');
    assert.equal(a.status, 200);
    assert.equal(a.headers.get('content-type'), 'image/png');
    assert.deepEqual(a.body, PNG);
    assert.match(a.headers.get('cache-control'), /max-age=60/);
    await s.get('/api/chase/traffic/12/2042/1360.png?dark=1&v=6');
    assert.equal(tt.calls.length, 1);
    assert.match(tt.calls[0], /\/flow\/relative0-dark\/12\/2042\/1360\.png\?key=/);
    await s.get('/api/chase/traffic/12/2042/1360.png');
    assert.equal(tt.calls.length, 2);                                // light is its own tile
    assert.equal((await s.get('/api/chase/traffic/12/0/0.png')).status, 204);     // not over these islands
    assert.equal((await s.get('/api/chase/traffic/3/3/2.png')).status, 400);
    assert.equal((await s.get('/api/chase/traffic/12/a/0.png')).status, 400);
    assert.equal(tt.calls.length, 2);
  } finally { await s.close(); }
});

test('incidents: snapped box, cached, and a spent allowance gives an empty list', async () => {
  const tt = fakeTomTom();
  const s = await serve({ env: { TOMTOM_KEY: KEY, TOMTOM_INCIDENT_DAY: '1' }, fetchImpl: tt.impl });
  try {
    assert.equal((await s.get('/api/chase/incidents?bbox=nope')).status, 400);
    const a = await s.get('/api/chase/incidents?bbox=-0.55,51.83,-0.31,51.97');
    assert.equal(a.status, 200);
    assert.equal(a.body.incidents.length, 2);
    assert.equal(new URL(tt.calls[0]).searchParams.get('bbox'), '-0.6000,51.8000,-0.3000,52.0000');
    await s.get('/api/chase/incidents?bbox=-0.58,51.81,-0.32,51.99');   // snaps to the same box
    assert.equal(tt.calls.length, 1);
    const c = await s.get('/api/chase/incidents?bbox=-1.55,51.83,-1.31,51.97');
    assert.equal(c.status, 200);
    assert.deepEqual(c.body.incidents, []);
    assert.equal(c.body.limited, 'day');
    assert.equal(tt.calls.length, 1);
  } finally { await s.close(); }
});

test('the day’s allowance survives a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chase-budget-'));
  const file = path.join(dir, 'b.json');
  const tt = fakeTomTom();
  const one = createStormChase({ env: { TOMTOM_KEY: KEY, TOMTOM_ROUTE_DAY: '5' }, fetchImpl: tt.impl, budgetFile: file });
  assert.equal(one.budget.take('route'), true);
  assert.equal(one.budget.take('route'), true);
  one.budget.flush();
  const two = createStormChase({ env: { TOMTOM_KEY: KEY, TOMTOM_ROUTE_DAY: '5' }, fetchImpl: tt.impl, budgetFile: file });
  assert.equal(two.budget.left('route'), 3);
  /* a new day: a new allowance */
  let t = Date.now();
  const three = createStormChase({ env: { TOMTOM_KEY: KEY, TOMTOM_ROUTE_DAY: '5' }, fetchImpl: tt.impl, budgetFile: file, now: () => t });
  t += 86400e3;
  assert.equal(three.budget.left('route'), 5);
});

/* 12 Dec 2026: three routes in one answer, lane guidance and motorway sections (shaped as TomTom's Calculate
   Route documents them: routes[] fastest first, sections LANES with lanes[].directions / follow, MOTORWAY) */
const alt = (dLon, time, extra = {}) => ({
  summary: { lengthInMeters: 9000 + dLon * 1e5, travelTimeInSeconds: time, trafficDelayInSeconds: 0, noTrafficTravelTimeInSeconds: time },
  legs: [{ points: [
    { latitude: 51.88591, longitude: -0.52091 }, { latitude: 51.893, longitude: -0.50 + dLon }, { latitude: 51.89, longitude: -0.45 + dLon }, { latitude: 51.87901, longitude: -0.41720 },
  ] }],
  sections: [{ startPointIndex: 0, endPointIndex: 3, sectionType: 'TRAVEL_MODE', travelMode: 'car' }, ...(extra.sections || [])],
  guidance: { instructions: [
    { routeOffsetInMeters: 0, travelTimeInSeconds: 0, pointIndex: 0, instructionType: 'LOCATION_DEPARTURE', maneuver: 'DEPART', message: 'Leave' },
    { routeOffsetInMeters: 3000, travelTimeInSeconds: 200, pointIndex: 1, instructionType: 'TURN', maneuver: 'TAKE_EXIT', roadNumbers: ['M1', 'E13'], exitNumber: '10', signpostText: 'Luton/Airport', junctionType: 'BIFURCATION', turnAngleInDecimalDegrees: 20, message: 'Take exit 10 onto M1 toward Luton' },
    { routeOffsetInMeters: 9000, travelTimeInSeconds: time, pointIndex: 3, instructionType: 'LOCATION_ARRIVAL', maneuver: 'ARRIVE', message: 'You have arrived' },
  ] },
});
const THREE = {
  formatVersion: '0.0.12',
  routes: [
    alt(0, 700, { sections: [
      { startPointIndex: 0, endPointIndex: 1, sectionType: 'LANES', lanes: [{ directions: ['STRAIGHT'] }, { directions: ['STRAIGHT', 'SLIGHT_LEFT'], follow: 'SLIGHT_LEFT' }, { directions: ['WIBBLE'], follow: 'WIBBLE' }], laneSeparators: ['SOLID', 'LONG_DASHED', 'SOLID', 'SOLID'] },
      { startPointIndex: 1, endPointIndex: 2, sectionType: 'MOTORWAY' },
    ] }),
    alt(0.01, 760),
    alt(-0.01, 820),
  ],
};

test('three routes: compacted in order, with lanes and motorway sections', () => {
  const all = compactRoutes(THREE);
  assert.equal(all.length, 3);
  assert.deepEqual(all.map((r) => r.timeS), [700, 760, 820]);
  assert.deepEqual(all[0].lanes, [{ from: 0, to: 1, lanes: [{ dirs: ['STRAIGHT'], follow: null }, { dirs: ['STRAIGHT', 'SLIGHT_LEFT'], follow: 'SLIGHT_LEFT' }, { dirs: [], follow: null }] }]);
  assert.deepEqual(all[0].motorway, [{ from: 1, to: 2 }]);
  const x = all[0].instructions[1];
  assert.equal(x.exit, '10'); assert.equal(x.signpost, 'Luton/Airport'); assert.equal(x.junction, 'BIFURCATION'); assert.equal(x.angle, 20);
  assert.deepEqual(x.roads, ['M1', 'E13']);
  assert.deepEqual(all[1].lanes, []);
  /* an alternative with no line is left out; more than three are not passed on */
  assert.equal(compactRoutes({ routes: [THREE.routes[0], { legs: [] }, THREE.routes[1]] }).length, 2);
  assert.equal(compactRoutes({ routes: [...THREE.routes, ...THREE.routes] }).length, 3);
  assert.deepEqual(compactRoutes(null), []);
});

test('route: all three routes for one call against the allowance', async () => {
  const tt = fakeTomTom({ body: THREE });
  const s = await serve({ env: { TOMTOM_KEY: KEY }, fetchImpl: tt.impl });
  try {
    const a = await s.get('/api/chase/route?from=51.88591,-0.52091&to=51.87901,-0.41720');
    assert.equal(a.status, 200);
    assert.equal(a.body.routes.length, 3);
    assert.deepEqual(a.body.route, a.body.routes[0]);               // the fastest, for pages loaded before
    assert.equal(tt.calls.length, 1);
    assert.equal(s.chase.budget.snapshot().route.used, 1);
    const u = new URL(tt.calls[0]);
    assert.equal(u.searchParams.get('maxAlternatives'), '2');
    assert.deepEqual(u.searchParams.getAll('sectionType'), ['traffic', 'lanes', 'motorway']);
    assert.ok(!JSON.stringify(a.body).includes(KEY));
  } finally { await s.close(); }
});

test('route: a refused request is asked once more without the extras, and they stay off', async () => {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    const extras = new URL(url).searchParams.getAll('sectionType').length > 1;
    if (extras) return new Response(JSON.stringify({ formatVersion: '0.0.12', detailedError: { code: 'INVALID_REQUEST', message: 'sectionType lanes is not supported' } }), { status: 400, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify(ROUTE), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const logged = [];
  const warn = console.warn;
  console.warn = (...a) => logged.push(a.join(' '));
  const s = await serve({ env: { TOMTOM_KEY: KEY }, fetchImpl: impl });
  try {
    const a = await s.get('/api/chase/route?from=51.88591,-0.52091&to=51.87901,-0.41720');
    assert.equal(a.status, 200);
    assert.equal(a.body.routes.length, 1);
    assert.equal(calls.length, 2);
    assert.deepEqual(new URL(calls[1]).searchParams.getAll('sectionType'), ['traffic']);
    /* the next trip goes straight to the plain request */
    const b = await s.get('/api/chase/route?from=51.80,-0.52&to=51.87901,-0.41720');
    assert.equal(b.status, 200);
    assert.equal(calls.length, 3);
    assert.deepEqual(new URL(calls[2]).searchParams.getAll('sectionType'), ['traffic']);
    assert.ok(logged.every((l) => !l.includes(KEY)), logged.join('\n'));
  } finally { console.warn = warn; await s.close(); }
  /* a place TomTom cannot route is an answer, not a refusal: no second call */
  const tt = fakeTomTom({ status: 400, body: { formatVersion: '0.0.12', detailedError: { code: 'MAP_MATCHING_FAILURE', message: 'Destination' } } });
  const s2 = await serve({ env: { TOMTOM_KEY: KEY }, fetchImpl: tt.impl });
  try {
    assert.equal((await s2.get('/api/chase/route?from=51.88,-0.52&to=52.04,-0.76')).status, 422);
    assert.equal(tt.calls.length, 1);
  } finally { await s2.close(); }
});

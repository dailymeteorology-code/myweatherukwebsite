/* Model Data: a road by its number (16 Nov 2026, "route forecast along roads"): the M6, the A9... from OpenStreetMap (Overpass API), its
   pieces joined into one line from its south or west end, a point every kilometre, kept for 90 days.

   29 Dec 2026: sixteen of the main roads were "not found", the M5, the M6, the M40 and the M60 among them. When OpenStreetMap's server runs
   out of time it answers as usual, with an empty list and the reason in "remark"; on 16 November that empty list was kept as the road. Such
   an answer counts as none now, the question is one it answers in seconds, and of a number that both Great Britain and Ireland have (the M8,
   the M9, the M18, the M50) Great Britain's road is meant, not the longer one. */
import fs from 'fs';
import path from 'path';

const KEEP_MS = 90 * 86400e3;
const HOSTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const BOX = '49.8,-11,61,2.1';                      // the UK and Ireland; French numbers are written with a space ("A 16")
export const MAIN_ROADS = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M8', 'M9', 'M11', 'M18', 'M20', 'M23', 'M25', 'M27', 'M40', 'M42', 'M48', 'M50', 'M53', 'M54',
  'M55', 'M56', 'M58', 'M60', 'M61', 'M62', 'M65', 'M66', 'M69', 'M74', 'M77', 'M80', 'M90', 'M180', 'A1', 'A1(M)', 'A2', 'A3', 'A5', 'A6', 'A9', 'A11',
  'A12', 'A14', 'A30', 'A303', 'A34', 'A35', 'A38', 'A39', 'A47', 'A55', 'A66', 'A69', 'A74(M)', 'A75', 'A76', 'A77', 'A82', 'A83', 'A85', 'A86', 'A87',
  'A90', 'A92', 'A93', 'A95', 'A96', 'A99', 'A470', 'A483', 'A487', 'A835'];

/** What is asked for a road: every piece that carries its number, alone or with others ("A5;A483"); and, where that takes too long, those
    that carry it alone. */
export function questions(ref) {
  const esc = ref.replace(/[()]/g, (c) => `\\\\${c}`);           // A1(M): the brackets escaped in Overpass's regex
  return [`["ref"~"(^|;) *${esc} *(;|$)"]`, `["ref"="${ref}"]`]
    .map((which) => `[out:json][timeout:60];way${which}["highway"~"^(motorway|trunk|primary)$"](${BOX});out geom;`);
}
/** OpenStreetMap's answer if it is one: a server that gave up says so in "remark", beside an empty or a part list. */
export function answered(json) {
  if (!Array.isArray(json?.elements)) throw new Error('no answer');
  if (/error|timed out/i.test(json.remark || '')) throw new Error('it ran out of time');
  return json;
}
/* the island of Ireland, for a number that Great Britain has too: west of the Irish Sea and the North Channel, not Kintyre, Islay or Cornwall */
const inIreland = ([x, y]) => x < -5.35 && y > 51.3 && y < 55.5 && !(y > 55.25 && x > -5.95);

const km = (a, b) => { const r0 = Math.PI / 180, x = (b[0] - a[0]) * r0 * Math.cos(((a[1] + b[1]) / 2) * r0), y = (b[1] - a[1]) * r0; return 6371 * Math.hypot(x, y); };
const lenOf = (line) => line.reduce((s0, pt, i) => (i ? s0 + km(line[i - 1], pt) : 0), 0);

/** The pieces ({ pts: [[lon, lat], ...], oneway }) as one line: { km, points }, or null when there are none. */
export function roadLine(all) {
  const british = all.filter((w) => !inIreland(w.pts[0])), ways = british.length ? british : all;
  if (!ways.length) return null;
  /* the pieces joined end to end into chains: a one-way piece (a motorway carriageway) only the way
     it runs, so a chain never turns back down the other carriageway */
  const key = (pt) => `${pt[0].toFixed(5)},${pt[1].toFixed(5)}`;
  const starts = new Map(), endsAt = new Map();
  const add = (m, k, i) => { if (!m.has(k)) m.set(k, []); m.get(k).push(i); };
  ways.forEach((w, i) => { add(starts, key(w.pts[0]), i); add(endsAt, key(w.pts[w.pts.length - 1]), i); });
  const used = new Set();
  /* at each joint the piece that carries straight on, never one turning back (where a dual
     carriageway meets a single one, the other carriageway turns back) */
  const heading = (a, b) => Math.atan2(b[1] - a[1], (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180));
  const turn = (h1, h2) => { const d = Math.abs(h1 - h2) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
  const pick = (cands, h0) => {
    let best = null;
    for (const c of cands) {
      const s = h0 == null ? 0 : turn(h0, heading(c.pts[0], c.pts[Math.min(3, c.pts.length - 1)]));
      if (s <= 2.1 && (!best || s < best.s)) best = { ...c, s };
    }
    return best;
  };
  const forward = (line) => {
    for (;;) {
      const n = line.length, k = key(line[n - 1]);
      const h0 = n > 1 ? heading(line[Math.max(0, n - 4)], line[n - 1]) : null;
      const cands = [...(starts.get(k) || []).filter((j) => !used.has(j)).map((j) => ({ j, pts: ways[j].pts })),
        ...(endsAt.get(k) || []).filter((j) => !used.has(j) && !ways[j].oneway).map((j) => ({ j, pts: [...ways[j].pts].reverse() }))];
      const c = pick(cands, h0);
      if (!c) return line;
      used.add(c.j);
      line = line.concat(c.pts.slice(1));
    }
  };
  const backward = (line) => {
    for (;;) {
      const k = key(line[0]);
      const h0 = line.length > 1 ? heading(line[Math.min(3, line.length - 1)], line[0]) : null;   // going back along the line
      const cands = [...(endsAt.get(k) || []).filter((j) => !used.has(j)).map((j) => ({ j, pts: [...ways[j].pts].reverse() })),
        ...(starts.get(k) || []).filter((j) => !used.has(j) && !ways[j].oneway).map((j) => ({ j, pts: ways[j].pts }))];
      const c = pick(cands, h0);
      if (!c) return line;
      used.add(c.j);
      line = [...c.pts].reverse().slice(0, -1).concat(line);
    }
  };
  const chains = [];
  ways.forEach((w, i) => { if (!used.has(i)) { used.add(i); chains.push(backward(forward([...w.pts]))); } });
  /* whether a chain runs beside another all the way: the other carriageway */
  const near = (pt, line) => line.some((q, i) => i % 2 === 0 && km(pt, q) < 0.3);
  const beside = (c, k) => { const some = c.filter((_, i) => i % Math.max(1, Math.floor(c.length / 25)) === 0); return some.filter((pt) => near(pt, k)).length >= 0.6 * some.length; };
  /* a chain that still ends where it began went up one carriageway and back: cut at its far point, the longer half kept. Unless the two
     halves are nowhere near each other: a ring (the M60), kept whole */
  for (let i = 0; i < chains.length; i++) {
    const c = chains[i];
    if (c.length > 4 && km(c[0], c[c.length - 1]) < 1.5 && lenOf(c) > 5) {
      let far = 0;
      c.forEach((pt, j) => { if (km(c[0], pt) > km(c[0], c[far])) far = j; });
      const a0 = c.slice(0, far + 1), b0 = c.slice(far);
      if (beside(b0, a0)) chains[i] = lenOf(a0) >= lenOf(b0) ? a0 : b0;
    }
  }
  chains.sort((a, b) => lenOf(b) - lenOf(a));
  /* a chain alongside one already kept is the other carriageway: left out */
  const kept = [];
  for (const c of chains) if (!kept.length || (lenOf(c) >= 1 && !kept.some((k) => beside(c, k)))) kept.push(c);
  /* then joined across short gaps (a roundabout, a stretch shared with another number), only where
     the road carries on away from where it began */
  let route = kept.shift();
  for (let joined = true; joined && kept.length;) {
    joined = false;
    let best = null;
    kept.forEach((c, i) => {
      const h = route[0], t = route[route.length - 1];
      /* [the gap, the joined line, the piece's far end, the route's end it joins, the route's other end] */
      for (const [gap, make, far, end, from] of [
        [km(t, c[0]), () => route.concat(c), c[c.length - 1], t, h], [km(t, c[c.length - 1]), () => route.concat([...c].reverse()), c[0], t, h],
        [km(h, c[c.length - 1]), () => c.concat(route), c[0], h, t], [km(h, c[0]), () => [...c].reverse().concat(route), c[c.length - 1], h, t]]) {
        if (gap < 25 && km(far, from) > km(end, from) && (!best || gap < best.gap)) best = { gap, make, i };
      }
    });
    if (best) { route = best.make(); kept.splice(best.i, 1); joined = true; }
  }
  if ((route[0][1] - route[route.length - 1][1]) + (route[0][0] - route[route.length - 1][0]) * 0.6 > 0) route.reverse();   // from the south or west end
  /* every kilometre along it */
  const pts = [route[0]];
  let total = 0, carry = 0;
  for (let i = 1; i < route.length; i++) {
    const d = km(route[i - 1], route[i]);
    let used0 = 0;
    while (carry + (d - used0) >= 1) {
      const f = (used0 + (1 - carry)) / d;
      pts.push([route[i - 1][0] + f * (route[i][0] - route[i - 1][0]), route[i - 1][1] + f * (route[i][1] - route[i - 1][1])]);
      used0 += 1 - carry; carry = 0; total += 1;
    }
    carry += d - used0;
  }
  return { km: Math.round(total + carry), points: pts.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]) };
}

/** The roads kept in `dir`: road(ref) gives { ref, km, points, source }, null when no road has that number, and throws when OpenStreetMap
    could not be asked; warm(refs) has the main ones ready before anybody asks. */
export function createRoads({ dir, get = fetch }) {
  const fileOf = (ref, ext) => path.join(dir, `${ref.replace(/[^A-Za-z0-9]/g, '_')}.${ext}.json`);
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const isNew = (f) => { try { return Date.now() - fs.statSync(f).mtimeMs < KEEP_MS; } catch { return false; } };
  const write = (f, body) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(body)); };
  /* its main road server, then its mirrors, each tried in turn (they turn work away when busy) */
  async function ask(ref) {
    const [full, alone] = questions(ref);
    let last = null;
    for (const [host, q] of [[HOSTS[0], full], [HOSTS[0], alone], [HOSTS[1], full], [HOSTS[2], full]]) {
      try {
        const r = await get(host, { method: 'POST', body: `data=${encodeURIComponent(q)}`, signal: AbortSignal.timeout(75e3),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'road-lines/1.0' } });
        if (!r.ok) throw new Error(`said ${r.status}`);
        return answered(await r.json());
      } catch (e) { last = e; }
    }
    throw new Error(`OpenStreetMap's road servers are busy (${last?.message || 'no answer'})`);
  }
  async function road(ref) {
    const f = fileOf(ref, 'v3'), raw = fileOf(ref, 'osm'), kept = read(f);
    if (kept && isNew(f)) return kept;
    /* what was fetched before, by the date of the map inside it: the file's own date was renewed each time it was read */
    let json = null;
    try { json = answered(read(raw)); if (!(Date.now() - Date.parse(json.osm3s?.timestamp_osm_base) < KEEP_MS)) json = null; } catch { /* not fetched yet, or no answer */ }
    if (!json) {
      try { json = await ask(ref); } catch (e) { if (kept) return kept; throw e; }
      write(raw, json);
    }
    /* roundabouts left out: round one, a line can come back down the other carriageway (the join bridges the gap) */
    const line = roadLine(json.elements.filter((w) => w.type === 'way' && w.geometry?.length > 1 && !['roundabout', 'circular'].includes(w.tags?.junction))
      .map((w) => ({ pts: w.geometry.map((g) => [g.lon, g.lat]), oneway: w.tags?.highway === 'motorway' || ['yes', '1', 'true'].includes(w.tags?.oneway) })));
    if (!line) return null;
    const out = { ref, ...line, source: 'OpenStreetMap contributors (ODbL)' };
    write(f, out);
    return out;
  }
  /* the main roads fetched once in the background, one at a time with a pause between (OpenStreetMap's
     road servers are shared), so a route is usually ready the moment it is asked for */
  const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });
  async function warm(refs = MAIN_ROADS) {
    await sleep(3 * 60e3);
    let fails = 0;
    for (const ref of refs) {
      const f = fileOf(ref, 'v3');
      try { if (Date.now() - fs.statSync(f).mtimeMs < KEEP_MS - 10 * 86400e3) continue; } catch { /* not kept yet */ }
      try { await road(ref); fails = 0; } catch { fails += 1; }
      await sleep(fails >= 3 ? 30 * 60e3 : 20e3);
      if (fails >= 3) fails = 0;
    }
  }
  return { road, warm };
}

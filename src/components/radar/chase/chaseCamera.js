/* ════════════════════════════════════════════════════════════════════════════
   Storm chase: the driving camera (12 Dec 2026; the user: "have it be zoomed in by a lot and have a 3D motorway
   view and intersection view with the camera auto changing it self depending where it is, and the camera by
   default is zoom in pretty close, but it changes if there is a junction you need to take or if there's traffic
   and etc. Also make it so when you leave the default view you can press a button to return to it.").

   Leaflet draws a flat, north-up map and cannot tilt or turn it, and no other map library may be added, so the
   tilt is done by the browser: the whole Leaflet map is given a CSS 3D transform,
       perspective(P) rotateX(tilt) scale(s) rotateZ(-heading)
   about one point of the screen (the "pivot", a little above the middle of the part of the map you can see).
   The map's own element is made a square of side S centred on that pivot (larger than the screen, so the far,
   tilted edge still has map in it), and the map's centre is kept at the pivot, so the transform turns and tilts
   the map about the map's centre. What lies beyond the square is hidden under a soft sky at the top.

   The Leaflet zoom stays a whole number and the rest of the zoom is the CSS scale (2^(zoom - Leaflet's zoom),
   about 0.66 to 1.5), so a change of view zooms smoothly; Leaflet's zoom is moved a step only when the scale
   would leave that band (the map's own tiles are then fetched for the new step, while the old ones stay shown).

   While tilted the map takes no touches (Leaflet works out where a finger is on a flat map): the first touch,
   click or wheel leaves the driving view, the map flattens back to north-up 2D with a short animation, and the
   page offers Re-centre. Points pressed on the tilted map are worked out here (screenToLatLng).

   The camera's modes, picked from where you are (wantedMode / nextMode), and their views (cameraTarget):
     follow    in town: about zoom 17, tilted 50°, you low on the screen with the road ahead above you
     motorway  on a motorway or above about 54 mph: further out (16.4), tilted more (58°), looking further ahead
     junction  coming up to a turn (about 700 m ahead at motorway speed, 400 m at 30-45 mph, 170 m in town):
               closer, less tilted (34°), turned to face the turn, and centred between you and it
     traffic   a queue or closure within 3 km: pulled out and nearly flat (20°) to show the whole queue
   ════════════════════════════════════════════════════════════════════════════ */
import { bearing, destination, pointAt, routeBearing, trafficClass } from '../../../lib/chaseNav.js';     // (its place in full: node tests this file too)

const D = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** the shortest turn from a to b, degrees (-180..180) */
export const turnBy = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;

export const PRESETS = {
  follow: { tilt: 50, zoom: 17.2, carAt: 0.74 },
  motorway: { tilt: 58, zoom: 16.4, carAt: 0.76 },
  junction: { tilt: 34 },
  traffic: { tilt: 20 },
};
/** how far before a manoeuvre the junction view takes over, by speed (m/s) */
export const junctionRange = (speed) => (speed > 22 ? 700 : speed > 13 ? 400 : 170);

/** the queue or closure worth showing whole: the first ahead (from chaseNav trafficAhead) within 3 km that holds
    you up (a closure, a minute or more, or slow-moving traffic) */
export function queueAhead(list) {
  return (list || []).find((t) => t.distM < 3000 && (t.kind === 'closure' || t.delayS >= 60 || ['queue', 'stopped'].includes(trafficClass(t)))) || null;
}

/** the view wanted for where you are now */
export function wantedMode({ speed = 0, next = null, queue = null, motorway = false }) {
  if (next && next.distM < junctionRange(speed) && next.distM > -20) return 'junction';
  if (queue) return 'traffic';
  if (motorway || speed > 24) return 'motorway';
  return 'follow';
}
/** Changing views calmly: the junction view comes in at once; any other change only once it has been wanted for
    2 s and the view on show has been there 3 s (so a gap in a queue, or a moment over 54 mph, does not swing the
    camera about). But a view ends at once when what it showed is gone, the junction behind you or the queue over
    (29 Dec 2026: kept those seconds longer, it went on to look at the next turn, 70 miles on, or at no queue at
    all); and the junction on show stays till you are through it, as slowing down for it must not put it out of range.
    state: { mode, since, want, wantSince, turn } (null to start); next, queue: as wantedMode has them. */
export function nextMode(state, want, now, { next = null, queue = null } = {}) {
  const turn = next ? next.x.k : null;
  const show = (mode) => ({ mode, since: now, want: mode, wantSince: now, turn: mode === 'junction' ? turn : null });
  if (!state) return show(want);
  const to = state.mode === 'junction' && turn != null && turn === state.turn && next.distM < 1000 ? 'junction' : want;
  if (to === state.mode) return { ...state, want: to, wantSince: now, turn: to === 'junction' ? turn : null };
  if (to === 'junction' || state.mode === 'junction' || (state.mode === 'traffic' && !queue)) return show(to);
  const wantSince = to === state.want ? state.wantSince : now;
  return now - wantSince >= 2000 && now - state.since >= 3000 ? show(to) : { ...state, want: to, wantSince };
}

/** the zoom at which `m` metres fill `px` screen pixels at latitude `lat` */
export const fitZoom = (m, px, lat) => Math.log2((px * 156543.03392 * Math.cos(lat * D)) / Math.max(1, m));

/** The view for a mode: { tilt, heading, zoom, centre ([lat, lon], or null: ahead of you so you sit carAt of the
    way down the part of the map you can see), carAt }.
    pr: the prepared route (or null), along: where you are on it, car [lat, lon], heading: your own (degrees or
    null), speed m/s, next { x, distM }, queue (queueAhead), visH: the height of the map you can see, px. */
export function cameraTarget(mode, { pr, along = 0, car, heading = null, speed = 0, next = null, queue = null, visH = 600 }) {
  const rb = pr ? routeBearing(pr, along, speed > 20 ? 160 : 60) : null;
  const h = rb ?? heading ?? 0;
  if (mode === 'junction' && pr && next) {
    const d = Math.max(30, next.distM);
    const j = pointAt(pr, along + d);
    return {
      tilt: PRESETS.junction.tilt,
      heading: d > 60 ? bearing(car, j) : h,
      zoom: clamp(fitZoom(d * 1.3, visH * 0.6, car[0]), 15.6, 18.4),
      centre: pointAt(pr, along + d * 0.5),
      carAt: null,
    };
  }
  if (mode === 'traffic' && pr && queue) {
    const span = Math.min(9000, queue.distM + Math.max(400, queue.lengthM || 0));
    const end = pointAt(pr, along + span);
    return {
      tilt: PRESETS.traffic.tilt,
      heading: span > 100 ? bearing(car, end) : h,
      zoom: clamp(fitZoom(span * 1.2, visH * 0.72, car[0]), 12.5, 16.6),
      centre: pointAt(pr, along + span * 0.5),
      carAt: null,
    };
  }
  const p = PRESETS[mode]?.zoom ? PRESETS[mode] : PRESETS.follow;      // (a junction or a queue with nothing to show: behind you, as ever)
  return { tilt: p.tilt, heading: h, zoom: p.zoom, centre: null, carAt: p.carAt };
}

/* ── the projection: a point of the map's square (px from its centre) to the screen (px from the pivot) ── */

/** forward: map-square offset (a, b) -> screen offset [X, Y], or null behind the eye */
export function project(cam, a, b) {
  const h = cam.heading * D, th = cam.tilt * D, s = cam.scale;
  const x1 = a * Math.cos(h) + b * Math.sin(h), y1 = -a * Math.sin(h) + b * Math.cos(h);
  const x2 = s * x1, y2 = s * y1;
  const w = 1 - (y2 * Math.sin(th)) / cam.P;
  if (w <= 0.05) return null;
  return [x2 / w, (y2 * Math.cos(th)) / w];
}
/** inverse: screen offset (X, Y) -> map-square offset [a, b], or null above the horizon */
export function unproject(cam, X, Y) {
  const h = cam.heading * D, th = cam.tilt * D, s = cam.scale;
  const den = Math.cos(th) + (Y * Math.sin(th)) / cam.P;
  if (den <= 0.02) return null;
  const y2 = Y / den, w = 1 - (y2 * Math.sin(th)) / cam.P;
  const x1 = (X * w) / s, y1 = y2 / s;
  return [x1 * Math.cos(h) - y1 * Math.sin(h), x1 * Math.sin(h) + y1 * Math.cos(h)];
}
/** how far down from the top of the screen the sky must come so the screen never shows past the map's square:
    the highest row whose both ends still fall inside it (radius r of the square's centre) */
export function skyLine(cam, { pivot, W, r }) {
  if (cam.tilt < 1) return 0;
  const inside = (u) => [-pivot[0], W - pivot[0]].every((X) => { const q = unproject(cam, X, -u); return q && Math.hypot(q[0], q[1]) <= r; });
  let lo = 0, hi = pivot[1];
  if (inside(hi)) return 0;
  for (let k = 0; k < 18; k++) { const mid = (lo + hi) / 2; if (inside(mid)) lo = mid; else hi = mid; }
  return Math.max(0, pivot[1] - lo);
}
/** how far ahead of you (metres) the map's centre goes so you sit `dy` px below the pivot */
export function lookAheadM(cam, dy, zoom, lat) {
  const th = cam.tilt * D;
  const y = (dy * cam.P) / (cam.P * Math.cos(th) + dy * Math.sin(th));     // map px at that zoom, below the centre
  return Math.max(0, y) * ((156543.03392 * Math.cos(lat * D)) / 2 ** zoom);
}

/* ── the controller ─────────────────────────────────────────────────────── */

const HANDLERS = ['dragging', 'touchZoom', 'scrollWheelZoom', 'doubleClickZoom', 'boxZoom', 'keyboard', 'tap'];

/** The camera on a Leaflet map. layout(): the screen to work in, { W, H, pivot: [x, y], visTop, visBottom } in
    px of the map's parent (asked again on a resize). onFrame({ puck: { x, y, rot } | null, sky }) each frame, to
    place the car and the sky (outside the tilted map, so they stay upright). onLeave() when the map is flat
    again after leave(). */
export function createCamera(map, { layout, reduced = () => false, onFrame = null, onLeave = null }) {
  const el = map.getContainer();
  let state = 'off', lay = null, S = 0, P = 900, Zl = 0;
  const cam = { tilt: 0, heading: 0, zv: 0 };
  let tgt = { tilt: 0, heading: 0, zv: 0 };
  let car = null, pan = null, raf = 0, lastT = 0, saved = [], enterTimer = 0;

  const scale = () => 2 ** (cam.zv - Zl);
  const view = () => ({ tilt: cam.tilt, heading: cam.heading, scale: scale(), P });
  const size = () => {
    lay = layout();
    S = Math.round(clamp(Math.max(lay.W, lay.H) * 1.9, 1200, 2600));
    P = clamp(lay.H * 1.1, 700, 1100);
  };
  const box = () => {
    const st = el.style;
    st.left = `${Math.round(lay.pivot[0] - S / 2)}px`; st.top = `${Math.round(lay.pivot[1] - S / 2)}px`;
    st.width = `${S}px`; st.height = `${S}px`; st.right = 'auto'; st.bottom = 'auto';
    st.transformOrigin = '50% 50%';
    el.classList.add('sc-3d');
  };
  const unbox = () => {
    for (const k of ['left', 'top', 'width', 'height', 'right', 'bottom', 'transform', 'transformOrigin']) el.style[k] = '';
    el.classList.remove('sc-3d');
  };
  /* the 2D map's centre that puts `ll` at the pivot */
  const centreFor = (ll, z) => {
    const sz = map.getSize();
    return map.unproject(map.project(ll, z).add([sz.x / 2 - lay.pivot[0], sz.y / 2 - lay.pivot[1]]), z);
  };
  const handlersOff = () => { saved = HANDLERS.filter((h) => map[h]?.enabled?.()); saved.forEach((h) => map[h].disable()); };
  const handlersOn = () => { saved.forEach((h) => map[h]?.enable?.()); saved = []; };

  function startLoop() { if (!raf) { lastT = 0; raf = requestAnimationFrame(frame); } }
  function panTo(c, ms) {
    pan = { c, until: performance.now() + ms };
    try { map.panTo(c, { animate: !reduced() && ms > 0, duration: Math.max(0.05, ms / 1000), easeLinearity: 1, noMoveStart: true }); } catch { /* not laid out */ }
  }

  function frame(t) {
    raf = 0;
    if (state === 'off') return;
    const dt = lastT ? Math.min(0.12, (t - lastT) / 1000) : 0.016;
    lastT = t;
    const snapNow = reduced();
    const k = (tau) => (snapNow ? 1 : 1 - Math.exp(-dt / tau));
    cam.tilt += (tgt.tilt - cam.tilt) * k(0.8);
    cam.heading = (cam.heading + turnBy(cam.heading, tgt.heading) * k(0.55) + 360) % 360;
    cam.zv += (tgt.zv - cam.zv) * k(0.9);
    /* Leaflet's zoom a step on when the CSS scale would leave its band */
    const want = clamp(Math.round(cam.zv), map.getMinZoom(), map.getMaxZoom());
    if (state === 'on' && want !== Zl && Math.abs(cam.zv - Zl) > 0.6) {
      try {
        map.setView(map.getCenter(), want, { animate: false });
        Zl = want;
        if (pan && pan.until > t) panTo(pan.c, pan.until - t);
      } catch { /* not laid out */ }
    }
    const v = view();
    el.style.transform = `perspective(${P.toFixed(0)}px) rotateX(${cam.tilt.toFixed(2)}deg) scale(${v.scale.toFixed(4)}) rotateZ(${(-cam.heading).toFixed(2)}deg)`;
    /* the car, between its last two places, in step with the map's own glide */
    let puck = null;
    if (car && state !== 'off') {
      const f = car.dur > 0 ? clamp((t - car.t0) / car.dur, 0, 1) : 1;
      const ll = [car.a[0] + (car.b[0] - car.a[0]) * f, car.a[1] + (car.b[1] - car.a[1]) * f];
      car.now = ll;
      try {
        const p = map.latLngToContainerPoint(ll);
        const q = project(v, p.x - S / 2, p.y - S / 2);
        if (q) puck = { x: lay.pivot[0] + q[0], y: lay.pivot[1] + q[1], rot: car.hd == null ? null : turnBy(cam.heading, car.hd) };
      } catch { /* not laid out */ }
    }
    const sky = skyLine(v, { pivot: lay.pivot, W: lay.W, r: S / 2 - 48 });
    onFrame?.({ puck, sky, tilt: cam.tilt });
    if (state === 'leaving' && Math.abs(cam.tilt) < 0.4 && Math.abs(turnBy(cam.heading, 0)) < 0.4 && Math.abs(cam.zv - Zl) < 0.01) { finishLeave(); return; }
    raf = requestAnimationFrame(frame);
  }

  function goTilted() {
    clearTimeout(enterTimer);
    if (state !== 'entering') return;
    size();
    const ll = map.containerPointToLatLng(lay.pivot);
    const z = map.getZoom();
    box();
    map.invalidateSize({ pan: false });
    map.setView(ll, z, { animate: false });
    Zl = z;
    Object.assign(cam, { tilt: 0, heading: 0, zv: z });
    state = 'on';
    startLoop();
  }
  function finishLeave() {
    cancelAnimationFrame(raf); raf = 0;
    try { map.stop(); } catch { /* none */ }
    let ll = null, z = Zl;
    try { ll = map.getCenter(); } catch { /* none */ }
    unbox();
    try {
      map.invalidateSize({ pan: false });
      if (ll) map.setView(centreFor(ll, z), z, { animate: false });
    } catch { /* not laid out */ }
    handlersOn();
    state = 'off';
    car = null; pan = null;
    onFrame?.({ puck: null, sky: 0, tilt: 0 });
    onLeave?.();
  }

  return {
    get state() { return state; },
    get mode3d() { return state === 'on' || state === 'entering'; },
    /** Into the driving view: first a flat glide (Leaflet's own) to the place and zoom, then the tilt. */
    enter({ centre, zoom }) {
      if (state === 'on' || state === 'entering') return;
      if (state === 'leaving') { state = 'on'; startLoop(); return; }     // the touches are still off
      size();
      state = 'entering';
      handlersOff();
      const z = clamp(Math.round(zoom), map.getMinZoom(), map.getMaxZoom());
      const c = centreFor(L_(centre), z);
      if (reduced() || !map._loaded) { try { map.setView(c, z, { animate: false }); } catch { /* none */ } goTilted(); return; }
      map.once('moveend', goTilted);
      enterTimer = setTimeout(goTilted, 1400);
      try { map.flyTo(c, z, { duration: 0.9 }); } catch { goTilted(); }
    },
    /** Out of it: the map flattens and turns north-up, then is a flat map again (onLeave). */
    leave() {
      if (state === 'off' || state === 'leaving') return;
      if (state === 'entering') { clearTimeout(enterTimer); map.off('moveend', goTilted); state = 'off'; handlersOn(); onLeave?.(); return; }
      state = 'leaving';
      tgt = { tilt: 0, heading: 0, zv: Zl };
      try { map.stop(); } catch { /* none */ }
      if (reduced()) { finishLeave(); return; }
      startLoop();
    },
    /** Each new position: where to look, and the car's move to its new place over `ms` (the time between fixes). */
    update({ car: at, carHeading = null, ms = 1000, target }) {
      if (state !== 'on' && state !== 'entering') return;
      /* a wide screen (a computer) sees so far sideways that a steep tilt would show more sky than road: less of it */
      const flatter = lay && lay.W > lay.H * 1.25 ? 0.72 : 1;
      tgt = { tilt: target.tilt * flatter, heading: target.heading, zv: target.zoom };
      const now = performance.now();
      /* a jump (a new route, the signal back after a tunnel) is not glided across: the car would cut corners */
      const from = car?.now || at;
      const jump = Math.abs(from[0] - at[0]) + Math.abs(from[1] - at[1]) * 0.6 > 0.004;
      car = { a: jump ? at : from, b: at, t0: now, dur: reduced() || jump ? 0 : ms, hd: carHeading, now: jump ? at : from };
      if (jump && state === 'on') { try { map.stop(); } catch { /* none */ } }
      if (state !== 'on') return;
      let c = target.centre;
      if (!c) {
        const dy = lay.visTop + (target.carAt ?? 0.8) * (lay.visBottom - lay.visTop) - lay.pivot[1];
        const ahead = lookAheadM({ tilt: tgt.tilt, P }, dy, tgt.zv, at[0]);
        c = destination(at, target.heading, ahead);
      }
      panTo(c, jump ? 0 : ms);
    },
    /** the screen changed size */
    relayout() {
      if (state !== 'on') return;
      const c = map.getCenter();
      size(); box();
      map.invalidateSize({ pan: false });
      map.setView(c, Zl, { animate: false });
    },
    /** a point of the screen (px in the map's parent) to the place on the map under it, tilted or not */
    screenToLatLng(x, y) {
      if (state !== 'on' && state !== 'leaving') return map.containerPointToLatLng([x, y]);
      const q = unproject(view(), x - lay.pivot[0], y - lay.pivot[1]);
      return q ? map.containerPointToLatLng([q[0] + S / 2, q[1] + S / 2]) : null;
    },
    destroy() {
      cancelAnimationFrame(raf); raf = 0; clearTimeout(enterTimer);
      map.off('moveend', goTilted);
      if (state !== 'off') {
        let ll = null;
        try { map.stop(); ll = map.getCenter(); } catch { /* none */ }
        unbox();
        try { map.invalidateSize({ pan: false }); if (ll && lay) map.setView(centreFor(ll, map.getZoom()), map.getZoom(), { animate: false }); } catch { /* none */ }
        handlersOn();
      }
      state = 'off';
    },
  };
}
/* [lat, lon] or a Leaflet LatLng, as Leaflet takes it */
const L_ = (p) => (Array.isArray(p) ? { lat: p[0], lng: p[1] } : p);

/* The camera of the stream's maps (31 Dec 2026, the user: "improve the transitions between the auto play"): it sets off and arrives gently, and a map that
   takes over from another opens on exactly what that one shows, so that the two are one map to whoever watches. */
import L from 'leaflet';

/** What is on its way now, in this window: a change of scene, a map in flight. The away mode brings its words once all is still. */
export const moving = new Set();
const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** The camera goes to a place and a zoom in `secs`. The point that is the same on both views stays where it is, so the way there is a straight one. */
export function glide(m, to, zoom, secs, done) {
  m.stop();
  const P = (ll) => m.project(ll, 0), a = P(m.getCenter()), b = P(L.latLng(to)), z0 = m.getZoom(), dz = zoom - z0, me = {}, t0 = performance.now();
  if (secs <= 0 || (Math.abs(dz) < 0.002 && a.distanceTo(b) * 2 ** zoom < 1)) { m.setView(to, zoom, { animate: false }); done?.(); return () => {}; }
  let over = false; const end = () => { if (over) return; over = true; moving.delete(me); m.off('unload', end); done?.(); };
  m.fire('towards', { to: L.latLng(to), zoom }); moving.add(me); m.on('unload', end); m._moveStart(true, false);
  const step = () => {
    if (over) return;
    const t = Math.min(1, (performance.now() - t0) / (secs * 1000)), e = ease(t), z = z0 + dz * e, k = Math.abs(dz) < 0.03 ? e : (1 - 2 ** -(dz * e)) / (1 - 2 ** -dz);
    if (t < 1) { m._flyToFrame = L.Util.requestAnimFrame(step); m._move(m.unproject(a.add(b.subtract(a).multiplyBy(k)), 0), z, { flyTo: true }); } else { m._move(L.latLng(to), zoom)._moveEnd(true); end(); }
  };
  step();
  return () => { if (!over) { m.stop(); end(); } };
}

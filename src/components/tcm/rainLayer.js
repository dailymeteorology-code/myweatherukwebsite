/* ════════════════════════════════════════════════════════════════════════════
   Hyper-Short's rain on a Leaflet map, drawn on the graphics card (22 Dec 2026).

   Two pictures of the run are held at a time, with how the rain moves from the one to the next. Any moment between them is
   drawn by carrying the first forward and the second back along that motion and crossing from one to the other, so the rain
   travels across the map instead of jumping from picture to picture. The values are smoothed between the 1.5 km cells and
   only then coloured, so the edges stay clean however far in you zoom.

   The run's grid (British National Grid) is laid over the web map as a net of small triangles, placed once; moving or
   zooming the map only moves the net. Without WebGL the map shows no rain layer and `works()` says so.
   ════════════════════════════════════════════════════════════════════════════ */
import L from 'leaflet';
import { RADAR_STEPS, SLEET_STEPS, SNOW_STEPS } from '@/lib/rainColours';
import { rateOf } from '@/lib/hyperRun';

const VERT = `
attribute vec2 p; attribute vec2 q;
uniform vec4 T; uniform vec2 S; varying vec2 st;
void main() { st = q; vec2 c = p * T.xy + T.zw; gl_Position = vec4(c.x / S.x * 2.0 - 1.0, 1.0 - c.y / S.y * 2.0, 0.0, 1.0); }`;
/* the rain is read with a Catmull-Rom filter in nine linear reads: rounder than linear, and as sharp as the cells */
const FRAG = `
#extension GL_OES_standard_derivatives : enable
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 st;
uniform sampler2D A, B, F, P; uniform vec2 N; uniform vec2 M; uniform float t, alpha, stroke, L[6];
vec2 cell(sampler2D s, vec2 uv) {
  vec2 x = uv * N, c = floor(x - 0.5) + 0.5, f = x - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, o = w2 / w12, a = (c - 1.0) / N, b = (c + o) / N, d = (c + 2.0) / N;
  vec2 v = texture2D(s, vec2(b.x, a.y)).ra * w12.x * w0.y + texture2D(s, vec2(a.x, b.y)).ra * w0.x * w12.y
         + texture2D(s, b).ra * w12.x * w12.y + texture2D(s, vec2(d.x, b.y)).ra * w3.x * w12.y + texture2D(s, vec2(b.x, d.y)).ra * w12.x * w3.y;
  return clamp(v / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y), 0.0, 1.0);
}
void main() {
  vec2 d = (texture2D(F, st).ra * 255.0 - 127.0) * M;
  vec2 a = cell(A, st - d * t), b = cell(B, st + d * (1.0 - t)), v = mix(a, b, t);
  float snow = v.x > 0.004 ? (a.x * a.y * (1.0 - t) + b.x * b.y * t) / max(a.x * (1.0 - t) + b.x * t, 0.004) : 0.0;
  float row = snow > 0.7 ? 0.8333 : snow > 0.25 ? 0.5 : 0.1667;
  vec4 c = texture2D(P, vec2(v.x, row));
  if (stroke > 0.0) {                                                    // the outlook's look: a dark line where a level starts
    float w = max(fwidth(v.x), 0.0005), n = 9.0;
    for (int i = 0; i < 6; i++) if (v.x >= L[i]) n = min(n, (v.x - L[i]) / w);
    if (n < stroke) c = vec4(c.rgb * 0.55, 0.94);
  }
  vec2 e = min(st, 1.0 - st) * N;
  float k = c.a * alpha * clamp(min(e.x, e.y) / 20.0, 0.0, 1.0);
  gl_FragColor = vec4(c.rgb * k, k);
}`;

export const LUT = 1024;
/** The rain's colours: 1024 steps of the byte scale (hyperRun.rateOf), a row each for rain, sleet and snow. */
export function rainPalette() {
  const px = new Uint8Array(LUT * 3 * 4);
  [RADAR_STEPS, SLEET_STEPS, SNOW_STEPS].forEach((steps, row) => {
    const cs = steps.map(([v, h]) => [v, parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
    for (let i = 0; i < LUT; i++) {
      const r = rateOf((i / (LUT - 1)) * 255);
      let k = -1;
      while (k + 1 < cs.length && r >= cs[k + 1][0]) k += 1;
      if (k < 0) continue;
      const o = (row * LUT + i) * 4;
      px[o] = cs[k][1]; px[o + 1] = cs[k][2]; px[o + 2] = cs[k][3];
      px[o + 3] = Math.round(255 * (r < 0.1 ? 0.5 : r < 0.2 ? 0.72 : r < 0.6 ? 0.84 : 0.93));
    }
  });
  return px;
}
/** A palette for a 0-1 field from `colour(value)` → [r, g, b, a 0-255] or null. */
export function sharePalette(colour) {
  const px = new Uint8Array(LUT * 3 * 4);
  for (let i = 0; i < LUT; i++) {
    const c = colour(i / (LUT - 1));
    if (c) for (let row = 0; row < 3; row++) px.set(c.map(Math.round), (row * LUT + i) * 4);
  }
  return px;
}
const mercY = (lat) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
const mercX = (lon) => lon / 360 + 0.5;

/* the grid's net: where every 12th cell lies on the web map ([0,1] from its north-west corner), worked back from the
   British National Grid with a few steps of Newton's method on the forward projection */
function net(grid, toBNG) {
  const K = 12, cx = Math.ceil(grid.nx / K), cy = Math.ceil(grid.ny / K), P = new Float32Array((cx + 1) * (cy + 1) * 4), D = 1e-3;
  const where = (E, N, lat, lon) => {
    for (let k = 0; k < 6; k++) {
      const [x, y] = toBNG(lat, lon), [xa, ya] = toBNG(lat + D, lon), [xo, yo] = toBNG(lat, lon + D);
      const a = (xa - x) / D, b = (xo - x) / D, c = (ya - y) / D, d = (yo - y) / D, det = a * d - b * c, ex = E - x, ey = N - y;
      lat += (d * ex - b * ey) / det; lon += (a * ey - c * ex) / det;
      if (Math.abs(ex) + Math.abs(ey) < 5) break;
    }
    return [lat, lon];
  };
  const O = [mercX(-14), mercY(63)];                              // a corner near the map, so the numbers stay small and exact
  let lat = 49, lon = -9;
  for (let j = 0; j <= cy; j++) {
    for (let i = 0; i <= cx; i++) {
      const gi = Math.min(grid.nx, i * K), gj = Math.min(grid.ny, j * K), k = (j * (cx + 1) + i) * 4;
      [lat, lon] = where(grid.x0 + gi * grid.dx_m, grid.y0 + gj * grid.dx_m, lat, i ? lon : -9);
      P[k] = mercX(lon) - O[0]; P[k + 1] = mercY(lat) - O[1]; P[k + 2] = gi / grid.nx; P[k + 3] = gj / grid.ny;
    }
  }
  const I = new Uint16Array(cx * cy * 6);
  for (let j = 0, k = 0; j < cy; j++) for (let i = 0; i < cx; i++) { const a = j * (cx + 1) + i; I.set([a, a + 1, a + cx + 1, a + 1, a + cx + 2, a + cx + 1], k); k += 6; }
  return { P, I, O };
}

export const RainLayer = L.Layer.extend({
  options: { pane: 'rain', opacity: 0.92, padding: 0.1 },
  initialize(grid, toBNG, options) { L.setOptions(this, options); this._grid = grid; this._toBNG = toBNG; this._t = 0; this._tex = new Map(); this._pair = [null, null, null]; },
  works() { return !!this._gl; },
  onAdd(map) {
    this._map = map;
    const pane = map.getPane('rain') || map.createPane('rain');
    pane.style.zIndex = 390; pane.style.pointerEvents = 'none';
    const c = this._c = L.DomUtil.create('canvas', 'rain-gl leaflet-layer', pane);
    if (map.options.zoomAnimation && L.Browser.any3d) L.DomUtil.addClass(c, 'leaflet-zoom-animated');
    c.style.position = 'absolute';
    this._start();
    c.addEventListener('webglcontextlost', this._lost = (e) => { e.preventDefault(); this._gl = null; });
    c.addEventListener('webglcontextrestored', this._back = () => { this._tex.clear(); this._pair = [null, null, null]; this._start(); this._place(); this.options.onrestore?.(); });
    map.on('move', this._soon, this).on('moveend resize viewreset', this._place, this).on('zoom', this._zooming, this);
    if (map.options.zoomAnimation) map.on('zoomanim', this._zoomTo, this);
    this._place();
  },
  onRemove(map) {
    map.off('move', this._soon, this).off('moveend resize viewreset', this._place, this).off('zoom', this._zooming, this).off('zoomanim', this._zoomTo, this);
    cancelAnimationFrame(this._raf); this._raf = 0;
    this._gl?.getExtension('WEBGL_lose_context')?.loseContext();
    this._gl = null; this._tex.clear();
    L.DomUtil.remove(this._c); this._c = null; this._map = null;
  },
  /** Show the moment `t` (0-1) between two pictures: { key, data } each (hyperRun.rainOf, chanceOf; the data may be let go
      once a picture is on the card: `holds(key)`); `flow` how the rain moves from the first to the second, over `seconds`.
      One picture alone: leave the second out. */
  show(a, b = null, t = 0, flow = null, seconds = 0) {
    this._pair = [a, b || a, b ? flow : null]; this._t = b ? t : 0; this._secs = seconds;
    this._draw();
    return this;
  },
  setOpacity(o) { this.options.opacity = o; this._draw(); return this; },
  /** The colours: a palette (rainPalette, sharePalette) and, for the outlook's look, where its levels start (0-1). */
  setLook(px, levels = null) { this._look = { px, levels }; if (this._gl) { this._colours(); this._draw(); } return this; },
  holds(key) { return this._tex.has(key); },
  /** Put a picture on the card before it is wanted, so that showing it takes no time. */
  ready(pic) { if (this._gl && pic.data) this._picTex(pic); return this; },
  /** Let go of pictures no longer near what is on show (keys to keep). */
  keep(keys) { for (const [k, v] of this._tex) if (!keys.has(k) && this._gl) { this._gl.deleteTexture(v); this._tex.delete(k); } },

  _start() {
    const gl = this._gl = this._c.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
    if (!gl) return;
    gl.getExtension('OES_standard_derivatives'); this._ft = null; this._flow = null;
    const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = this._pr = gl.createProgram();
    gl.attachShader(pr, make(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, make(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr); gl.useProgram(pr);
    this._net = this._net || net(this._grid, this._toBNG);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, this._net.P, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._net.I, gl.STATIC_DRAW);
    const p = gl.getAttribLocation(pr, 'p'), q = gl.getAttribLocation(pr, 'q');
    gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(q); gl.vertexAttribPointer(q, 2, gl.FLOAT, false, 16, 8);
    this._u = Object.fromEntries(['T', 'S', 'A', 'B', 'F', 'P', 'N', 'M', 't', 'alpha', 'stroke', 'L'].map((n) => [n, gl.getUniformLocation(pr, n)]));
    gl.uniform1i(this._u.A, 0); gl.uniform1i(this._u.B, 1); gl.uniform1i(this._u.F, 2); gl.uniform1i(this._u.P, 3);
    gl.uniform2f(this._u.N, this._grid.nx, this._grid.ny);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this._pt = gl.createTexture(); this._look = this._look || { px: rainPalette(), levels: null }; this._colours();
    this._still = this._flowTex({ nx: 1, ny: 1, uv: new Int8Array(2) });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  },
  _colours() {
    const gl = this._gl, { px, levels } = this._look;
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this._pt);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, LUT, 3, 0, gl.RGBA, gl.UNSIGNED_BYTE, px); this._params(gl.NEAREST);
    gl.uniform1f(this._u.stroke, levels ? 1.6 : 0);
    if (levels) gl.uniform1fv(this._u.L, Float32Array.from({ length: 6 }, (_, i) => levels[i] ?? 9));
  },
  _params(f) { const gl = this._gl; for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); },
  _picTex(pic) {
    let tx = this._tex.get(pic.key);
    if (!tx) {
      const gl = this._gl;
      tx = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, this._grid.nx, this._grid.ny, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, pic.data); this._params(gl.LINEAR);
      this._tex.set(pic.key, tx);
    }
    return tx;
  },
  _flowTex(f) {
    const gl = this._gl, tx = gl.createTexture(); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tx);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, f.nx, f.ny, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, Uint8Array.from(f.uv, (v) => v + 127)); this._params(gl.LINEAR);
    return tx;
  },
  /* the canvas over the view and a little more, and where the net lies in it */
  _place() {
    const m = this._map, c = this._c;
    if (!m || !c) return;
    const s = m.getSize(), pad = this.options.padding, px = Math.round(s.x * pad), py = Math.round(s.y * pad), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = s.x + 2 * px, H = s.y + 2 * py;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = `${W}px`; c.style.height = `${H}px`; }
    L.DomUtil.setPosition(c, m.containerPointToLayerPoint([-px, -py]));
    this._at = { zoom: m.getZoom(), corner: m.containerPointToLatLng([-px, -py]) };
    const k = 256 * 2 ** m.getZoom(), o = m.latLngToContainerPoint([0, 0]);
    this._T = [k, k, o.x + px - k / 2 + this._net_O(0) * k, o.y + py - k / 2 + this._net_O(1) * k, W, H];
    this._draw();
  },
  _net_O(i) { return this._net ? this._net.O[i] : 0; },
  _soon() { if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; if (this._map && !this._map._animatingZoom) this._place(); }); },
  _zooming() { this._fit(this._map.getCenter(), this._map.getZoom()); },
  _zoomTo(e) { this._fit(e.center, e.zoom); },
  _fit(centre, zoom) {
    if (!this._at) return;
    const m = this._map;
    L.DomUtil.setTransform(this._c, m._latLngToNewLayerPoint(this._at.corner, zoom, centre), m.getZoomScale(zoom, this._at.zoom));
  },
  _draw() {
    const gl = this._gl, [a, b, flow] = this._pair;
    if (!gl || !this._T) return;
    gl.viewport(0, 0, this._c.width, this._c.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!a) return;
    const u = this._u, T = this._T, ta = this._picTex(a), tb = this._picTex(b);
    if (flow && flow !== this._flow) { if (this._ft) gl.deleteTexture(this._ft); this._ft = this._flowTex(flow); this._flow = flow; }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ta);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tb);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, flow ? this._ft : this._still);
    const m = (0.5 * (this._secs || 0)) / this._grid.dx_m;                                           // half metres a second over the step, in cells
    gl.uniform2f(u.M, flow ? m / this._grid.nx : 0, flow ? m / this._grid.ny : 0);
    gl.uniform4f(u.T, T[0], T[1], T[2], T[3]); gl.uniform2f(u.S, T[4], T[5]); gl.uniform1f(u.t, this._t); gl.uniform1f(u.alpha, this.options.opacity);
    gl.drawElements(gl.TRIANGLES, this._net.I.length, gl.UNSIGNED_SHORT, 0);
  },
});

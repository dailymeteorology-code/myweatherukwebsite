/* ════════════════════════════════════════════════════════════════════════════
   A storm map's field on a Leaflet map, drawn on the graphics card (23 Dec 2026, the user: "improve the quality of the
   outlooks as they are extremely blocky, when zoomed in or out").

   The field's numbers go on the card, made ready by lib/outlookPaint.js, and each pixel of the screen works out its own value
   from the sixteen cells about it, then its colour and whether an outline runs through it. So an outline is as fine zoomed
   right in as it is over the whole of Europe, and it never shows the cells it was made from.

   Any grid lib/stormArea.js knows can be shown, one after another. A browser without WebGL gets a picture of the view, painted
   by the processor with the same sums, each time the map comes to rest.
   ════════════════════════════════════════════════════════════════════════════ */
import L from 'leaflet';
import { areaOf } from '@/lib/stormArea';
import { LINE, LINE_ALPHA, LINE_DARK, NET_STEP, netOf, pixels, strengthOf } from '@/lib/outlookPaint';

const VERT = `
attribute vec2 p; attribute vec3 q;
uniform vec4 T; uniform vec2 S; varying vec2 g; varying float past;
void main() { g = q.xy; past = q.z; vec2 c = p * T.xy + T.zw; gl_Position = vec4(c.x / S.x * 2.0 - 1.0, 1.0 - c.y / S.y * 2.0, 0.0, 1.0); }`;
const LEVELS = 12, TOP = 16;
/* a cell's texel: its place on the look's scale in red and green (0-16), whether there is one in blue */
const FRAG = `
#extension GL_OES_standard_derivatives : enable
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 g; varying float past;
uniform sampler2D A, B, P; uniform vec2 N; uniform vec4 C[${LEVELS}]; uniform float t, alpha, line, rim, n, span; uniform bool smoothly;
vec4 spline(float f) { float h = 1.0 - f; return vec4(h * h * h / 6.0, 2.0 / 3.0 - f * f * (2.0 - f) / 2.0, 2.0 / 3.0 - h * h * (1.0 + f) / 2.0, f * f * f / 6.0); }
vec2 one(sampler2D s, vec2 c) { vec4 v = texture2D(s, (clamp(c, vec2(0.0), N - 1.0) + 0.5) / N); return vec2((v.r * 65280.0 + v.g * 255.0) / 65535.0 * ${TOP}.0, v.b); }
vec2 row(sampler2D s, vec2 c, vec4 w) {
  vec2 a = one(s, c + vec2(-1.0, 0.0)), b = one(s, c), d = one(s, c + vec2(1.0, 0.0)), e = one(s, c + vec2(2.0, 0.0));
  return vec2(a.x * a.y * w.x + b.x * b.y * w.y + d.x * d.y * w.z + e.x * e.y * w.w, a.y * w.x + b.y * w.y + d.y * w.z + e.y * w.w);
}
vec2 at(sampler2D s) {
  vec2 x = g - 0.5, c = floor(x); vec4 u = spline(x.x - c.x), w = spline(x.y - c.y);
  return row(s, c - vec2(0.0, 1.0), u) * w.x + row(s, c, u) * w.y + row(s, c + vec2(0.0, 1.0), u) * w.z + row(s, c + vec2(0.0, 2.0), u) * w.w;
}
void main() {
  vec2 a = at(A);
  if (t > 0.0) a = mix(a, at(B), t);
  float v = a.y > 0.001 ? a.x / a.y : 0.0, slope = max(length(vec2(dFdx(v), dFdy(v))), 0.0015);
  vec2 e = min(g, N - g);
  float see = alpha * clamp((a.y - 0.25) / 0.5, 0.0, 1.0) * clamp(min(e.x, e.y) / rim, 0.0, 1.0) * clamp(1.0 - past, 0.0, 1.0);
  if (see <= 0.0) { gl_FragColor = vec4(0.0); return; }
  if (smoothly) { vec4 c = texture2D(P, vec2((v / span * 1023.0 + 0.5) / 1024.0, 0.5)); gl_FragColor = vec4(c.rgb * c.a, c.a) * see; return; }
  vec4 o = vec4(0.0);
  for (int i = 0; i < ${LEVELS}; i++) {
    float q = float(i) + 1.0;
    if (q > n) break;
    float d = (v - q) / slope, inside = clamp(d + 0.5, 0.0, 1.0), edge = clamp(line - d + 0.5, 0.0, 1.0), k = mix(C[i].a, ${LINE_ALPHA}, edge);
    o = mix(o, vec4(C[i].rgb * mix(1.0, ${LINE_DARK}, edge) * k, k), inside);
  }
  gl_FragColor = o * see;
}`;
const STEPS = 1024, same = (a, b) => a.crs === b.crs && a.x0 === b.x0 && a.y0 === b.y0 && a.dx_m === b.dx_m && a.nx === b.nx && a.ny === b.ny;

export const OutlookLayer = L.Layer.extend({
  options: { pane: 'outlook', opacity: 1, padding: 0.1, melt: 260 },
  initialize(options) { L.setOptions(this, options); this._tex = new Map(); this._nets = new Map(); this._now = null; this._from = null; this._t = 1; },
  onAdd(map) {
    this._map = map;
    const pane = map.getPane('outlook') || map.createPane('outlook');
    pane.style.zIndex = 385; pane.style.pointerEvents = 'none';
    const c = this._c = L.DomUtil.create('canvas', 'outlook-gl leaflet-layer', pane);
    if (map.options.zoomAnimation && L.Browser.any3d) L.DomUtil.addClass(c, 'leaflet-zoom-animated');
    c.style.position = 'absolute';
    this._start();
    c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this._gl = null; });
    c.addEventListener('webglcontextrestored', () => { this._tex.clear(); this._nets.clear(); this._start(); this._place(); });
    map.on('move', this._soon, this).on('moveend resize viewreset', this._place, this).on('zoom', this._zooming, this);
    if (map.options.zoomAnimation) map.on('zoomanim', this._zoomTo, this);
    this._place();
  },
  onRemove(map) {
    map.off('move', this._soon, this).off('moveend resize viewreset', this._place, this).off('zoom', this._zooming, this).off('zoomanim', this._zoomTo, this);
    cancelAnimationFrame(this._raf); cancelAnimationFrame(this._run); clearTimeout(this._later); this._raf = this._run = 0;
    this._gl?.getExtension('WEBGL_lose_context')?.loseContext();
    this._gl = null; this._tex.clear(); this._nets.clear();
    L.DomUtil.remove(this._c); this._c = null; this._map = null;
  },
  /** Show a made-ready field (outlookPaint.ready), or nothing. One of the same place and look melts into it.
      with: { to, t }: part of the way from this one to another, which the caller moves on by itself. */
  show(field, { to = null, t = 0, melt = this.options.melt } = {}) {
    cancelAnimationFrame(this._run); this._run = 0;
    const was = this._now;
    if (to && same(field.grid, to.grid)) { this._from = field; this._now = to; this._t = t; this._draw(); return this; }
    this._now = field; this._from = null; this._t = 1;
    if (field && was && was !== field && melt && this._gl && was.look === field.look && was.style === field.style && same(was.grid, field.grid)) {
      const start = performance.now();
      this._from = was; this._t = 0.001;
      const step = (now) => {
        const x = Math.min(1, (now - start) / melt);
        this._t = x * x * (3 - 2 * x);
        if (x >= 1) this._from = null;
        this._draw();
        this._run = x < 1 ? requestAnimationFrame(step) : 0;
      };
      this._run = requestAnimationFrame(step);
    }
    this._draw();
    return this;
  },
  setOpacity(o) { this.options.opacity = o; this._draw(); return this; },

  _start() {
    const gl = this._gl = this._c.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
    if (!gl) return;
    try {
      const deep = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
      if (!gl.getExtension('OES_standard_derivatives') || !deep || deep.precision < 20) throw new Error('not fine enough');
      const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      const pr = gl.createProgram();
      gl.attachShader(pr, make(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, make(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr); gl.useProgram(pr);
      this._p = gl.getAttribLocation(pr, 'p'); this._q = gl.getAttribLocation(pr, 'q');
      gl.enableVertexAttribArray(this._p); gl.enableVertexAttribArray(this._q);
      this._u = Object.fromEntries(['T', 'S', 'A', 'B', 'P', 'N', 'C', 't', 'alpha', 'line', 'rim', 'n', 'span', 'smoothly'].map((x) => [x, gl.getUniformLocation(pr, x)]));
      gl.uniform1i(this._u.A, 0); gl.uniform1i(this._u.B, 1); gl.uniform1i(this._u.P, 2);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this._pal = gl.createTexture(); this._look = null;
    } catch (e) { console.warn('Storm maps: drawn without the graphics card', e); this._gl = null; }
  },
  _bind(unit, tx) { const gl = this._gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tx); },
  _params(f) { const gl = this._gl; for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); },
  _texOf(f) {
    let x = this._tex.get(f);
    if (!x) {
      const gl = this._gl, px = new Uint8Array(f.p.length * 4);
      for (let i = 0, o = 0; i < f.p.length; i += 1, o += 4) {
        const v = f.p[i];
        if (v !== v) continue;
        const c = Math.round(Math.max(0, Math.min(TOP - 0.0001, v)) / TOP * 65535);
        px[o] = c >> 8; px[o + 1] = c & 255; px[o + 2] = 255; px[o + 3] = 255;
      }
      x = gl.createTexture(); this._bind(3, x);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, f.nx, f.ny, 0, gl.RGBA, gl.UNSIGNED_BYTE, px); this._params(gl.NEAREST);
      /* the ones longest unused make room: some 25 MB of them at most, and always the few on show */
      let cells = f.p.length;
      for (const old of this._tex.keys()) cells += old.p.length;
      for (const [old, t] of this._tex) { if (cells <= 6e6 || this._tex.size < 3) break; gl.deleteTexture(t); this._tex.delete(old); cells -= old.p.length; }
    } else this._tex.delete(f);
    this._tex.set(f, x);
    return x;
  },
  _netOf(grid) {
    const net = netOf(grid);
    let b = this._nets.get(net);
    if (!b) {
      const gl = this._gl;
      b = { P: gl.createBuffer(), I: gl.createBuffer(), n: net.I.length, O: net.O };
      gl.bindBuffer(gl.ARRAY_BUFFER, b.P); gl.bufferData(gl.ARRAY_BUFFER, net.P, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.I); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, net.I, gl.STATIC_DRAW);
      this._nets.set(net, b);
    }
    return b;
  },
  _lookAt(f) {
    const { look } = f, key = `${look.id}|${f.style}`, gl = this._gl, u = this._u, n = look.colours.length;
    if (this._look === look && this._key === key) return;
    this._look = look; this._key = key;
    const smoothly = f.style === 'hires', span = n + 1;
    gl.uniform1i(u.smoothly, smoothly ? 1 : 0); gl.uniform1f(u.n, Math.min(LEVELS, n)); gl.uniform1f(u.span, span);
    if (!smoothly) { gl.uniform4fv(u.C, Float32Array.from({ length: 4 * LEVELS }, (_, i) => { const c = look.colours[i >> 2]; return !c ? 0 : i % 4 === 3 ? strengthOf(look, i >> 2) : c[i % 4] / 255; })); return; }
    const px = new Uint8Array(STEPS * 4);
    for (let i = 0; i < STEPS; i += 1) { const c = look.colourAt((i / (STEPS - 1)) * span); if (c) px.set(c.map(Math.round), i * 4); }
    this._bind(2, this._pal);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, STEPS, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px); this._params(gl.LINEAR);
  },
  /* the canvas over the view and a little more, and where the web map lies in it */
  _place() {
    const m = this._map, c = this._c;
    if (!m || !c) return;
    const s = m.getSize(), pad = this.options.padding, px = Math.round(s.x * pad), py = Math.round(s.y * pad), dpr = this._gl ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const W = s.x + 2 * px, H = s.y + 2 * py;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = `${W}px`; c.style.height = `${H}px`; }
    L.DomUtil.setPosition(c, m.containerPointToLayerPoint([-px, -py]));
    this._at = { zoom: m.getZoom(), corner: m.containerPointToLatLng([-px, -py]) };
    const k = 256 * 2 ** m.getZoom(), o = m.latLngToContainerPoint([0, 0]);
    this._T = { k, x: o.x + px - k / 2, y: o.y + py - k / 2, W, H, dpr };
    this._draw();
  },
  _soon() { if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; if (this._map && !this._map._animatingZoom) this._place(); }); },
  _zooming() { this._fit(this._map.getCenter(), this._map.getZoom()); },
  _zoomTo(e) { this._fit(e.center, e.zoom); },
  _fit(centre, zoom) {
    if (!this._at) return;
    const m = this._map;
    L.DomUtil.setTransform(this._c, m._latLngToNewLayerPoint(this._at.corner, zoom, centre), m.getZoomScale(zoom, this._at.zoom));
  },
  _draw() {
    const gl = this._gl, f = this._now, T = this._T;
    if (!T || !this._c) return;
    if (!gl) { this._drawPlain(); return; }
    gl.viewport(0, 0, this._c.width, this._c.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!f) return;
    const u = this._u, from = this._from, net = this._netOf(f.grid), a = this._texOf(from || f), b = this._texOf(f);
    this._lookAt(f);
    this._bind(0, a); this._bind(1, b); this._bind(2, this._pal);
    gl.bindBuffer(gl.ARRAY_BUFFER, net.P); gl.vertexAttribPointer(this._p, 2, gl.FLOAT, false, NET_STEP * 4, 0); gl.vertexAttribPointer(this._q, 3, gl.FLOAT, false, NET_STEP * 4, 8);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, net.I);
    gl.uniform4f(u.T, T.k, T.k, T.x + net.O[0] * T.k, T.y + net.O[1] * T.k); gl.uniform2f(u.S, T.W, T.H); gl.uniform2f(u.N, f.nx, f.ny);
    gl.uniform1f(u.t, from ? this._t : 0); gl.uniform1f(u.alpha, this.options.opacity); gl.uniform1f(u.line, LINE * T.dpr); gl.uniform1f(u.rim, areaOf(f.grid).rim / f.grid.dx_m);
    gl.drawElements(gl.TRIANGLES, net.n, gl.UNSIGNED_SHORT, 0);
  },
  _drawPlain() {
    clearTimeout(this._later);
    this._later = setTimeout(() => {
      const c = this._c, f = this._now, T = this._T;
      if (!c) return;
      const g = c.getContext('2d');
      if (!g) return;
      g.clearRect(0, 0, c.width, c.height);
      if (f) g.putImageData(new ImageData(pixels(f, { x0: -T.x / T.k, y0: -T.y / T.k, scale: T.k }, c.width, c.height).data, c.width, c.height), 0, 0);
      c.style.opacity = this.options.opacity;
    }, 60);
  },
});

/** Show a field on a map through a layer kept in `ref`, made when first needed. */
export function showOn(ref, map, field, options) {
  if (!map || (!ref.current && !field)) return;
  if (!ref.current) ref.current = new OutlookLayer().addTo(map);
  ref.current.show(field, options);
}

/* A layer of the stream's map between two pictures (31 Dec 2026, the user: "make it so the forecast on the livestream moves smoothly like in my motion
   graphics"): the graphics card draws it for every frame of the screen at the screen's own pixels. Rain goes along its own way (motion.js): of the picture
   before it is taken from where it was, of the one after from where it will be. At the time of a picture it is that picture exactly. */
import L from 'leaflet';
import { laea } from '@/lib/ukRadar';
import { colourAt, familyColour, PTYPE_FAMILY, scaleFor } from '@/lib/modelViewer';
import { rootOf } from './motion';

/* What has been on the card stays there while it is used: a loop has some ninety pictures, and with room for thirty every one of them was put there anew each
   time round, seven a second (31 Dec 2026, the user: "fix the lag"). */
const N = 2048, NET = 32, KEEP = 130, IDLE = 24e4, spare = [];
const VERT = `#version 300 es
in vec4 v; out highp vec2 p; void main(){ p = v.zw; gl_Position = vec4(v.xy, 0., 1.); }`;
const FRAG = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
in vec2 p; out vec4 o;
uniform sampler2D qa, qb, ka, kb, tab, way, lut;
uniform vec3 ga, gb, gka, gkb; uniform vec4 gw; uniform ivec2 na, nb, nka, nkb;
uniform float u, go, thin, alpha, power; uniform bool two, kinds, fine;
float one(sampler2D s, ivec2 c, int row) { return texelFetch(tab, ivec2(int(texelFetch(s, c, 0).r * 255. + .5), row), 0).r; }
vec4 cub(float t) { return .5 * vec4(((-t + 2.) * t - 1.) * t, (3. * t - 5.) * t * t + 2., ((-3. * t + 4.) * t + 1.) * t, (t - 1.) * t * t); }
float val(sampler2D s, vec3 g, ivec2 n, int row, vec2 m) {
  vec2 f = vec2(m.x - g.x, g.y - m.y) * g.z; ivec2 i = ivec2(floor(f)); if (i.x < 0 || i.y < 0 || i.x >= n.x - 1 || i.y >= n.y - 1) return 0.;
  vec2 t = f - vec2(i); float a = one(s, i, row), b = one(s, i + ivec2(1, 0), row), c = one(s, i + ivec2(0, 1), row), d = one(s, i + ivec2(1, 1), row);
  float hi = max(max(a, b), max(c, d)); if (hi <= 0.) return 0.; if (!fine) return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
  vec4 X = cub(t.x), Y = cub(t.y); float z = 0.;
  for (int r = 0; r < 4; r++) for (int k = 0; k < 4; k++) z += X[k] * Y[r] * one(s, clamp(i + ivec2(k - 1, r - 1), ivec2(0), n - 1), row);
  return clamp(z, min(min(a, b), min(c, d)), hi);
}
void vote(sampler2D s, vec3 g, ivec2 n, vec2 m, float w, inout vec4 v) {
  vec2 f = vec2(m.x - g.x, g.y - m.y) * g.z; ivec2 i = ivec2(floor(f)); if (i.x < 0 || i.y < 0 || i.x >= n.x - 1 || i.y >= n.y - 1) return;
  vec2 t = f - vec2(i);
  for (int r = 0; r < 2; r++) for (int c = 0; c < 2; c++) { int k = int(texelFetch(s, i + ivec2(c, r), 0).r * 255. + .5); if (k < 4) v[k] += w * (c == 1 ? t.x : 1. - t.x) * (r == 1 ? t.y : 1. - t.y); }
}
float at(vec2 m, vec2 d) { float a = val(qa, ga, na, 0, m - d * u); if (!two) return a; float b = val(qb, gb, nb, 1, m + d * (1. - u)); return pow(mix(pow(a, power), pow(b, power), u), 1. / power); }
void main() {
  vec2 d = go > 0. ? texture(way, (vec2(p.x - gw.x, gw.y - p.y) / gw.z + .5) / vec2(textureSize(way, 0))).rg * 1000. * go : vec2(0.);
  vec2 ex = dFdx(p) * .25, ey = dFdy(p) * .25;
  float x = fine ? at(p, d) : (at(p + ex + ey * .5, d) + at(p - ex * .5 + ey, d) + at(p - ex - ey * .5, d) + at(p + ex * .5 - ey, d)) * .25, w = min(fwidth(x), 40.);
  vec4 v = vec4(1., 0., 0., 0.);
  if (kinds) { v = vec4(0.); vote(ka, gka, nka, p - d * u, two ? 1. - u : 1., v); if (two) vote(kb, gkb, nkb, p + d * (1. - u), u, v); float s = v.x + v.y + v.z + v.w; if (s <= 0.) v = vec4(1., 0., 0., 0.); else { v /= s; v *= v * v; v /= v.x + v.y + v.z + v.w; } }
  vec4 c = vec4(0.);
  for (int k = 0; k < 4; k++) { int i = int(clamp(x + (float(k) - 1.5) * .25 * w, 0., ${N - 1}.)); for (int f = 0; f < 4; f++) if (v[f] > .004) { vec4 z = texelFetch(lut, ivec2(i, f), 0); c += vec4(z.rgb * z.a, z.a) * v[f] * .25; } if (!kinds) continue; }
  float e = 1.;
  if (thin > 0.) { vec2 f = vec2(p.x - ga.x, ga.y - p.y) * ga.z; float W = thin * float(na.x); e = clamp(min(min(f.x, float(na.x) - 2. - f.x), min(3. * f.y, float(na.y) - 2. - f.y)) / W, 0., 1.); }
  o = c * alpha * e;
}`;

/* ── what its bytes stand for: a place in the table of colours ── */
const TOP = Math.sqrt(128), cache = new Map(), once = (k, f) => { if (!cache.has(k)) cache.set(k, f()); return cache.get(k); };
const rgba = (row, col) => { const t = new Uint8Array(N * 4 * 4); for (let f = 0; f < 4; f += 1) for (let k = 0; k < N; k += 1) { const c = col(row(k), f); if (c) t.set([c[0], c[1], c[2], c[3] ?? 230], (f * N + k) * 4); } return t; };
const kindsOf = (h) => once(`k${h.lo}|${h.hi}`, () => { const t = new Uint8Array(256).fill(255); for (let q = 0; q < 255; q += 1) { const v = Math.round(h.lo + (q / 254) * (h.hi - h.lo)); if (h.hi > 12) { if (v >= 1 && v <= 252) t[q] = Math.floor((v - 1) / 63); } else if (PTYPE_FAMILY[v] != null) t[q] = PTYPE_FAMILY[v]; } return t; });
/** A picture of the radar or of the forecast's rain, for `show`. */
export const rainOf = (f) => ({ id: f.crop, head: f.crop.head, q: () => f.crop.q, tab: once(`r${f.crop.head.lo}|${f.crop.head.hi}|${f.crop.head.scale}`, () => rootOf(f.crop.head).map((v) => (v / TOP) * (N - 1))), kind: f.tcrop && { id: f.tcrop, head: f.tcrop.head, q: () => { const t = kindsOf(f.tcrop.head), q = f.tcrop.q, z = new Uint8Array(q.length); for (let i = 0; i < z.length; i += 1) z[i] = t[q[i]]; return z; } } });
export const RAIN = { key: 'rain', power: 2, thin: 0.045, lut: () => rgba((k) => ((k / (N - 1)) * TOP) ** 2, (v, f) => (f && familyColour(f, v)) || colourAt(scaleFor('radar'), v)) };
/** An hour of the snow lying (snow.js), for `show`. */
export const snowOf = (f, grid) => ({ id: f, head: { x0: grid.x0, y0: grid.yt, dx: grid.d, nx: grid.nx, ny: grid.ny }, q: () => f.q, tab: f.tab ||= Float32Array.from({ length: 256 }, (_, i) => (i === 255 || !Number.isFinite(f.t[i]) ? 0 : Math.min(N - 1, f.t[i] * 20))) });
export const SNOW = { key: 'snow', power: 1, thin: 0, lut: () => { const sc = scaleFor('snow_depth'); return rgba((k) => k / 20, (v, f) => (f ? null : colourAt(sc, v))); } };

export class Flow {
  constructor() {
    this.cv = document.createElement('canvas'); this.cv.className = 'ls-flow'; this.cv.style.cssText = 'position:absolute;pointer-events:none;display:none';
    this.redo = () => { if (this.now) this.draw(); };
    this.cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.g = null; clearTimeout(this.wait?.t); this.wait = null; }); this.cv.addEventListener('webglcontextrestored', () => { this.start(); this.redo(); });
    this.start();
  }

  /** One for a map's pane: one that another map has done with, with all that is on the card, or a new one. `told`: called when it turns out not to work. */
  static take(map, pane, told) { const f = spare.pop() || new Flow(); f.map = map; f.told = told; f.seen = ''; f.done = ''; f.now = null; f.cv.style.display = 'none'; map.getPane(pane).appendChild(f.cv); map.on('move zoom resize', f.redo); return f; }

  start() {
    this.kept = new Map(); this.luts = null; this.seen = ''; this.done = ''; this.shape = ''; this.tabA = null; this.tabB = null; this.bad = false;
    const g = this.cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'high-performance' }); this.g = null; if (!g) { this.bad = true; return; }
    const P = g.createProgram(), H = [[g.VERTEX_SHADER, VERT], [g.FRAGMENT_SHADER, FRAG]].map(([t, s]) => { const h = g.createShader(t); g.shaderSource(h, s); g.compileShader(h); g.attachShader(P, h); return h; });
    g.bindAttribLocation(P, 0, 'v'); g.linkProgram(P); this.wait = { g, P, H, soon: g.getExtension('KHR_parallel_shader_compile') }; this.finish();
  }

  /* the card makes the program meanwhile: asked for before it is done, the page stands still until it is */
  finish() {
    const w = this.wait; if (!w) return; const { g, P } = w;
    if (w.soon && !g.isContextLost() && !g.getProgramParameter(P, w.soon.COMPLETION_STATUS_KHR)) { w.t = setTimeout(() => this.finish(), 40); return; }
    this.wait = null; if (g.isContextLost()) return; if (!g.getProgramParameter(P, g.LINK_STATUS)) { console.warn('[stream] smooth layer:', w.H.map((h) => g.getShaderInfoLog(h)).join(' '), g.getProgramInfoLog(P)); this.bad = true; this.told?.(); return; }
    g.useProgram(P); this.at = (n) => (this.uni[n] ??= g.getUniformLocation(P, n)); this.uni = {}; ['qa', 'qb', 'ka', 'kb', 'tab', 'way', 'lut'].forEach((n, i) => g.uniform1i(this.at(n), i));
    this.net = g.createBuffer(); this.order = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, this.net); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 4, g.FLOAT, false, 0, 0);
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1); g.clearColor(0, 0, 0, 0); this.tabs = this.tex(); this.none = this.tex(); g.texImage2D(g.TEXTURE_2D, 0, g.RG16F, 1, 1, 0, g.RG, g.FLOAT, new Float32Array(2)); this.g = g; this.redo();
  }

  get works() { return !this.bad; }

  tex(soft) { const g = this.g || this.cv.getContext('webgl2'), t = g.createTexture(); g.activeTexture(g.TEXTURE7); g.bindTexture(g.TEXTURE_2D, t); for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, soft ? g.LINEAR : g.NEAREST); for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE); return t; }

  /* what is on the card already, the last used kept */
  of(id, make, soft) {
    const now = performance.now(); let e = this.kept.get(id); if (e) { this.kept.delete(id); e.at = now; this.kept.set(id, e); return e.t; }
    e = { t: this.tex(soft), at: now }; make(this.g); this.kept.set(id, e);
    for (const [k, o] of this.kept) { if (this.kept.size <= KEEP && now - o.at < IDLE) break; this.kept.delete(k); this.g.deleteTexture(o.t); }
    return e.t;
  }

  /** Puts a picture on the card before it is needed; false when it is there already. */
  ready(a) { if (!this.g) return true; for (const x of [a, a.kind]) if (x && !this.kept.has(x.id)) { this.load(x); return true; } return false; }

  load(x) { const { nx, ny } = x.head; return this.of(x.id, (g) => g.texImage2D(g.TEXTURE_2D, 0, g.R8, nx, ny, 0, g.RED, g.UNSIGNED_BYTE, x.q())); }

  put(unit, t) { this.g.activeTexture(this.g.TEXTURE0 + unit); this.g.bindTexture(this.g.TEXTURE_2D, t); }

  cells(unit, x) { this.put(unit, this.load(x)); }

  /** What is on: look (RAIN, SNOW), the picture before `a` and after `b` (or null), how far between them `u`, the way { of, share } or null, and how solid it is. */
  show(s) {
    const c = this.map.getCenter(), was = this.now; this.now = s;
    /* the map draws it as it moves: the same once more is no gain */
    if (was && this.done === `${c.lat}|${c.lng}|${this.map.getZoom()}` && was.look === s.look && was.a.id === s.a.id && was.a.kind?.id === s.a.kind?.id && was.b?.id === s.b?.id && was.b?.kind?.id === s.b?.kind?.id && was.u === s.u && was.alpha === s.alpha && was.way?.of === s.way?.of) return;
    this.draw();
  }

  hide() { if (!this.now) return; this.now = null; this.cv.style.display = 'none'; }

  /** Its map has gone: it is kept for the next one, so that nothing has to be made or put on the card again. */
  remove() { this.map.off('move zoom resize', this.redo); this.now = null; this.told = null; this.map = null; this.cv.remove(); if (!this.bad && spare.length < 3) { spare.push(this); return; } clearTimeout(this.wait?.t); this.wait = null; this.g?.getExtension('WEBGL_lose_context')?.loseContext(); this.g = null; }

  draw() {
    const { g, map, now: s, cv } = this; if (!g || !s) return;
    const size = map.getSize(), W0 = size.x, H0 = size.y; if (W0 < 2 || H0 < 2) return; const k = Math.min(window.devicePixelRatio || 1, Math.sqrt(2.4e6 / (W0 * H0))), W = Math.round(W0 * k), H = Math.round(H0 * k);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; this.done = ''; }
    cv.style.width = `${W0}px`; cv.style.height = `${H0}px`; cv.style.display = ''; L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
    const c = map.getCenter(), z = map.getZoom(), key = `${c.lat}|${c.lng}|${z}|${W0}|${H0}`;
    if (key !== this.seen) {
      this.seen = key; const nx = Math.ceil(W0 / NET) + 1, ny = Math.ceil(H0 / NET) + 1, v = new Float32Array(nx * ny * 4);
      for (let j = 0, n = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1, n += 4) { const x = i * NET, y = j * NET, ll = map.containerPointToLatLng([x, y]), m = laea(ll.lng, ll.lat); v[n] = (x / W0) * 2 - 1; v[n + 1] = 1 - (y / H0) * 2; v[n + 2] = m[0]; v[n + 3] = m[1]; }
      g.bindBuffer(g.ARRAY_BUFFER, this.net); g.bufferData(g.ARRAY_BUFFER, v, g.DYNAMIC_DRAW);
      if (this.shape !== `${nx}|${ny}`) { this.shape = `${nx}|${ny}`; const o = new Uint16Array((nx - 1) * (ny - 1) * 6); let n = 0; for (let j = 0; j < ny - 1; j += 1) for (let i = 0; i < nx - 1; i += 1) { const a = j * nx + i; o.set([a, a + 1, a + nx, a + 1, a + nx + 1, a + nx], n); n += 6; } g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, this.order); g.bufferData(g.ELEMENT_ARRAY_BUFFER, o, g.STATIC_DRAW); this.count = n; }
      this.metres = (40075016.686 * Math.cos((c.lat * Math.PI) / 180)) / (256 * 2 ** z) / k;
    }
    g.viewport(0, 0, W, H); g.clear(g.COLOR_BUFFER_BIT);
    const { a, b } = s, two = !!b && s.u > 0, grid = (n, h) => g.uniform3f(this.at(n), h.x0, h.y0, 1 / h.dx), count = (n, h) => g.uniform2i(this.at(n), h.nx, h.ny), kinds = !!(a.kind || (two && b.kind));
    this.cells(0, a); grid('ga', a.head); count('na', a.head); this.cells(1, two ? b : a); grid('gb', (two ? b : a).head); count('nb', (two ? b : a).head);
    if (kinds) { const x = a.kind || b.kind, y = (two && b.kind) || x; this.cells(2, x); grid('gka', x.head); count('nka', x.head); this.cells(3, y); grid('gkb', y.head); count('nkb', y.head); } else { this.put(2, this.none); this.put(3, this.none); }
    if (this.tabA !== a.tab || this.tabB !== (b || a).tab) { this.tabA = a.tab; this.tabB = (b || a).tab; const t = new Float32Array(512); t.set(this.tabA); t.set(this.tabB, 256); this.put(4, this.tabs); g.texImage2D(g.TEXTURE_2D, 0, g.R32F, 256, 2, 0, g.RED, g.FLOAT, t); } else this.put(4, this.tabs);
    const w = two && s.way; this.put(5, w ? this.of(w.of, (x) => x.texImage2D(x.TEXTURE_2D, 0, x.RG16F, w.of.nx, w.of.ny, 0, x.RG, x.FLOAT, w.of.d), true) : this.none); if (w) g.uniform4f(this.at('gw'), w.of.x0, w.of.y0, w.of.step, 0);
    this.luts ||= new Map(); if (!this.luts.has(s.look.key)) { const t = this.tex(), d = s.look.lut(); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, N, 4, 0, g.RGBA, g.UNSIGNED_BYTE, d); this.luts.set(s.look.key, t); } this.put(6, this.luts.get(s.look.key));
    g.uniform1f(this.at('u'), two ? s.u : 0); g.uniform1f(this.at('go'), w ? w.share : 0); g.uniform1f(this.at('thin'), s.look.thin); g.uniform1f(this.at('alpha'), s.alpha ?? 1); g.uniform1f(this.at('power'), s.look.power);
    g.uniform1i(this.at('two'), two ? 1 : 0); g.uniform1i(this.at('kinds'), kinds ? 1 : 0); g.uniform1i(this.at('fine'), this.metres < a.head.dx * 0.9 ? 1 : 0);
    g.drawElements(g.TRIANGLES, this.count, g.UNSIGNED_SHORT, 0); this.done = `${c.lat}|${c.lng}|${z}`;
  }
}

/* The ground of the stream's map in its own colours (31 Dec 2026, the user: "fix the lag, on the live stream page as it is horrendous at times"). The tint was a
   filter over the whole map, worked out anew for every picture of the screen, and took more of the graphics card than all the weather together. Each piece of
   the map is tinted once, as it comes in. */
import L from 'leaflet';
import { beside } from './side';
import { SIDE, TONES, tilesOf } from './land';

const TINT = { ground: { dark: 'sepia(1) hue-rotate(178deg) saturate(2.6) brightness(1.12)', light: 'sepia(.55) hue-rotate(172deg) saturate(1.7)' }, names: { dark: 'brightness(1.7) contrast(1.1)', photo: 'brightness(1.7) contrast(1.1)' } };
/** Whether this browser can (older iPads cannot: there the filter over the map stays, live.css .tints). */
export const canTint = typeof document !== 'undefined' && 'filter' in (document.createElement('canvas').getContext?.('2d') || {});

/* Leaflet writes the opacity of every tile anew for each picture of the screen as long as one of them is coming in, and while the map moves one always is: from
   one warning to the next that alone took longer than a picture may. Here only those that are coming in are touched. */
const Ground = L.TileLayer.extend({
  _updateOpacity() {
    if (!this._map) return;
    const now = Date.now(); let more = false, came = false;
    if (this._seen !== this.options.opacity) { this._seen = this.options.opacity; L.DomUtil.setOpacity(this._container, this._seen); }
    for (const t of Object.values(this._tiles)) {
      if (!t.current || !t.loaded || t.full) continue; const f = Math.max(0, Math.min(1, (now - t.loaded) / 200)); L.DomUtil.setOpacity(t.el, f);
      if (f < 1) more = true; else { t.full = true; t.active = true; came = true; }
    }
    if (came && !this._noPrune) this._pruneTiles();
    if (more) { L.Util.cancelAnimFrame(this._fadeFrame); this._fadeFrame = L.Util.requestAnimFrame(this._updateOpacity, this); }
  },
});
const Tinted = Ground.extend({
  createTile(at, done) {
    const cv = document.createElement('canvas'), i = new Image(), tint = this.options.tint; cv.width = 256; cv.height = 256; cv.complete = false;
    i.onload = () => { const g = cv.getContext('2d', { willReadFrequently: true }); g.filter = tint; g.drawImage(i, 0, 0, 256, 256); cv.complete = true; done(null, cv); };
    i.onerror = (e) => { cv.complete = true; done(e, cv); };
    i.src = this.getTileUrl(at); return cv;
  },
});
/* for a browser without WebGL2: a layer of Leaflet's own, `part` 'ground' or 'names' of a base ('dark', 'light', 'photo') */
function plain(url, part, base, options) { const tint = canTint ? TINT[part][base] : null; return tint ? new Tinted(url, { ...options, tint }) : new Ground(url, options); }

/* ── one picture on the graphics card ──
   A map of single tiles stood still whenever they came in: from one warning to the next five to eight times running for an eighth of a second (the user: "the
   biggest lag is in the transition between the 2 warnings of snow and wind"). So the ground is drawn as one picture: its pieces are unpacked by the helper
   beside the page, put on the card a few at a time, and those of the place the camera is on its way to are fetched before it gets there. Until a piece is
   there, the coarser one below it is shown. */
const MOST = 420, AT_ONCE = 14, FADE = 220, spare = [], I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const { sepia, hue, full } = TONES, NAMES = { m: [I3, I3, I3], b: [1.7, 1.1] }, NONE = { m: [I3, I3, I3], b: [1, 1] };
const LOOKS = { ground: { dark: { m: [sepia(1), hue(178), full(2.6)], b: [1.12, 1] }, light: { m: [sepia(0.55), hue(172), full(1.7)], b: [1, 1] } }, names: { dark: NAMES, photo: NAMES } };
const VERT = `#version 300 es
in vec2 q;uniform vec4 at,part;out vec2 p;void main(){p=part.xy+q*part.zw;gl_Position=vec4(at.xy+q*at.zw,0.,1.);}`;
const FRAG = `#version 300 es
precision highp float;in vec2 p;uniform sampler2D t;uniform mat3 a,b,c;uniform vec2 l;uniform float o;out vec4 f;
void main(){vec4 v=texture(t,p);if(v.a<.002){f=vec4(0.);return;}vec3 r=v.rgb/v.a;r=clamp(a*r,0.,1.);r=clamp(b*r,0.,1.);r=clamp(c*r,0.,1.);r=clamp(r*l.x,0.,1.);r=clamp((r-.5)*l.y+.5,0.,1.);f=vec4(r,1.)*v.a*o;}`;

class Land {
  constructor() {
    this.cv = document.createElement('canvas'); this.cv.className = 'ls-land'; this.cv.style.cssText = 'position:absolute;pointer-events:none'; this.kept = new Map(); this.asked = new Map(); this.came = [];
    this.move = () => this.draw(); this.toward = (e) => { this.goal = e; this.next(); }; this.still = () => { this.goal = null; this.draw(); };
    this.cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.g = null; this.kept.clear(); }); this.cv.addEventListener('webglcontextrestored', () => this.start());
    this.start();
  }

  start() {
    const g = this.cv.getContext('webgl2', { alpha: true, antialias: false, depth: false, premultipliedAlpha: true }); this.g = null; if (!g) { this.bad = true; return; }
    const P = g.createProgram(); for (const [t, s] of [[g.VERTEX_SHADER, VERT], [g.FRAGMENT_SHADER, FRAG]]) { const h = g.createShader(t); g.shaderSource(h, s); g.compileShader(h); g.attachShader(P, h); }
    g.bindAttribLocation(P, 0, 'q'); g.linkProgram(P); if (!g.getProgramParameter(P, g.LINK_STATUS) && !g.isContextLost()) { console.warn('[stream] the ground:', g.getProgramInfoLog(P)); this.bad = true; return; }
    g.useProgram(P); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); this.u = Object.fromEntries(['at', 'part', 'a', 'b', 'c', 'l', 'o'].map((n) => [n, g.getUniformLocation(P, n)])); this.g = g; this.tinted = null; if (this.map) this.draw();
  }

  put(map, url, part, base, { pane = 'tilePane', maxNativeZoom, load }) {
    Object.assign(this, { map, url, most: maxNativeZoom, load, look: LOOKS[part][base] || NONE, goal: null, over: part === 'names' }); this.tinted = null; map.getPane(pane).appendChild(this.cv);
    map.on('move zoom resize viewreset', this.move); map.on('towards', this.toward); map.on('moveend', this.still); this.draw(); return this;
  }

  remove() {
    const m = this.map; if (!m) return; m.off('move zoom resize viewreset', this.move); m.off('towards', this.toward); m.off('moveend', this.still); cancelAnimationFrame(this.raf); this.raf = 0; this.map = null; this.load = null; this.cv.remove();
    if (!this.bad && spare.length < 4) spare.push(this); else this.g?.getExtension('WEBGL_lose_context')?.loseContext();
  }

  key(z, x, y) { const n = 2 ** z; return this.url.replace('{z}', z).replace('{y}', y).replace('{x}', ((x % n) + n) % n); }

  tz(z) { return Math.max(0, Math.min(this.most, Math.round(z))); }

  /** What is wanted, in its order: a coarse ground for all of the view, where the camera is going, what is seen now, and what is round it. */
  wanted() {
    const m = this.map, size = m.getSize(), z = m.getZoom(), b = m.getPixelBounds().min, tz = this.tz(z), out = [], add = (l, t) => { for (const [x, y] of l) if (y >= 0 && y < 2 ** t) out.push(this.key(t, x, y)); }; if (size.x < 2) return out;
    const low = Math.max(0, tz - 3); add(tilesOf(b.x, b.y, size.x, size.y, z, low), low);
    if (this.goal) { const to = this.goal, p = m.project(to.to, to.zoom), t = this.tz(to.zoom); add(tilesOf(p.x - size.x / 2, p.y - size.y / 2, size.x, size.y, to.zoom, t), t); }
    add(tilesOf(b.x, b.y, size.x, size.y, z, tz), tz); if (!this.goal) add(tilesOf(b.x - 160, b.y - 160, size.x + 320, size.y + 320, z, tz), tz);
    return out;
  }

  next() {
    if (!this.map || !this.g) return; const now = performance.now();
    for (const url of this.wanted()) {
      if (this.asked.size >= AT_ONCE) break; if (this.kept.has(url) || this.asked.has(url) || this.came.some((c) => c[0] === url) || (this.failed?.get(url) || 0) > now) continue;
      this.asked.set(url, 1); (beside('picture', { url, max: SIDE }) || Promise.reject(new Error('no helper'))).catch(() => new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = no; i.src = url; }))
        .then((pic) => { this.came.push([url, pic]); this.soon(); }).catch(() => { (this.failed ||= new Map()).set(url, performance.now() + 8000); setTimeout(() => this.next(), 8200); }).finally(() => { this.asked.delete(url); this.next(); });
    }
  }

  soon() { if (!this.raf && this.map) this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); }

  take() {
    const { g } = this;
    for (let i = 0; i < 4 && this.came.length; i += 1) {
      const [url, pic] = this.came.shift(), t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !pic.close); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, pic); pic.close?.();
      for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
      this.kept.set(url, { t, at: performance.now() });
    }
    for (const [k, o] of this.kept) { if (this.kept.size <= MOST) break; this.kept.delete(k); g.deleteTexture(o.t); }
  }

  get(z, x, y) { const k = this.key(z, x, y), e = this.kept.get(k); if (e) { this.kept.delete(k); this.kept.set(k, e); } return e; }

  draw() {
    const { g, map, cv } = this; if (!g || !map) return; const size = map.getSize(), w = size.x, h = size.y; if (w < 2 || h < 2) return;
    const d = Math.min(window.devicePixelRatio || 1, 2), W = Math.round(w * d), H = Math.round(h * d); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = `${w}px`; cv.style.height = `${h}px`; }
    L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0])); if (this.came.length) this.take();
    if (this.tinted !== this.look) { this.tinted = this.look; ['a', 'b', 'c'].forEach((n, i) => g.uniformMatrix3fv(this.u[n], true, this.look.m[i])); g.uniform2fv(this.u.l, this.look.b); }
    g.viewport(0, 0, W, H); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
    const z = map.getZoom(), tz = this.tz(z), k = SIDE * 2 ** (z - tz), o = map.getPixelBounds().min, now = performance.now(); let all = true, more = this.came.length > 0;
    const one = (e, x, y, s, part, a) => { const x0 = (x * s - o.x) / w, x1 = ((x + 1) * s - o.x) / w, y0 = (y * s - o.y) / h, y1 = ((y + 1) * s - o.y) / h; g.bindTexture(g.TEXTURE_2D, e.t); g.uniform4f(this.u.at, x0 * 2 - 1, 1 - y0 * 2, (x1 - x0) * 2, (y0 - y1) * 2); g.uniform4f(this.u.part, ...part); g.uniform1f(this.u.o, a); g.drawArrays(g.TRIANGLE_STRIP, 0, 4); };
    for (const [x, y] of tilesOf(o.x, o.y, w, h, z, tz)) {
      const e = this.get(tz, x, y), a = e ? Math.min(1, (now - e.at) / FADE) : 0; if (!e) all = false; if (a < 1 && e) more = true;
      if (a < 1) {
        const under = this.over ? 1 - a : 1; let up = null, r = 1; for (; r <= 6 && tz - r >= 0; r += 1) { const p = this.get(tz - r, x >> r, y >> r); if (p) { up = p; break; } }
        if (up) { const n = 2 ** r; one(up, x, y, k, [(x - (x >> r) * n) / n, (y - (y >> r) * n) / n, 1 / n, 1 / n], under); }
        if (!e && !this.over && tz < this.most) for (let j = 0; j < 2; j += 1) for (let i = 0; i < 2; i += 1) { const c = this.get(tz + 1, x * 2 + i, y * 2 + j); if (c) one(c, x * 2 + i, y * 2 + j, k / 2, [0, 0, 1, 1], 1); }
      }
      if (e) one(e, x, y, k, [0, 0, 1, 1], a);
    }
    if (more) this.soon(); if (all && this.load) { const f = this.load; this.load = null; f(); } this.next();
  }
}

/** The ground of a map, or its names; `load` is called once all that is seen of it is there. */
export function ground(map, url, part, base, options) {
  const f = spare.pop() || new Land(); if (!f.bad) return f.put(map, url, part, base, options);
  const { load, ...o } = options, t = plain(url, part, base, o).addTo(map); if (load) t.once('load', load); return t;
}

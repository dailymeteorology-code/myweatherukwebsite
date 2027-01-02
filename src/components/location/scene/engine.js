/* Draws the sky (shaders.js) on one canvas: the block of cloud made once, the air when the sun has moved, the clouds a few steps a picture laid
   over the pictures before, then everything at full size and what falls over it. One engine can draw any number of different skies in turn
   (`view`): the page's own is one, and the home page's cards share another (cards.js). Numbers from frame.js. */
import { cloudBlock } from './block';
import { AIR, CLOUD, FALLF, FALLV, LAND, QUAD, SCENE } from './shaders';

const AIR_W = 128, AIR_H = 64, BLOCK = 64;

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** The engine, once its programs are made ready (off the page's own thread where the browser can, so that nothing stands still meanwhile); null where the
    browser has no WebGL 2 or cannot draw in half floats: a plain sky takes its place */
export async function makeEngine(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return null;
  const made = [], program = (v, f) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); made.push([p, s]); }
    gl.linkProgram(p);
    return { p };
  };
  const names = (q) => {                                                // asked for when first used, so that the programs are made side by side
    if (q.at) return q;
    q.at = {};
    for (let i = gl.getProgramParameter(q.p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i -= 1) { const u = gl.getActiveUniform(q.p, i); q.at[u.name] = [gl.getUniformLocation(q.p, u.name), u.type]; }
    return q;
  };
  const use = (q, values) => {
    gl.useProgram(names(q).p);
    for (const [k, [at, type]] of Object.entries(q.at)) {
      const v = values[k]; if (v == null) continue;
      if (type === gl.FLOAT) gl.uniform1f(at, v); else if (type === gl.FLOAT_VEC2) gl.uniform2f(at, v[0], v[1]); else if (type === gl.FLOAT_VEC3) gl.uniform3f(at, v[0], v[1], v[2]); else gl.uniform1i(at, v);
    }
  };
  const aside = gl.getExtension('KHR_parallel_shader_compile'), programs = [[QUAD, AIR], [QUAD, CLOUD], [QUAD, LAND], [QUAD, SCENE], [FALLV, FALLF]].map((q) => program(...q)), [air, cloud, ground, scene, fall] = programs, bytes = cloudBlock();
  for (const q of programs) {
    while (aside && !gl.isContextLost() && !gl.getProgramParameter(q.p, aside.COMPLETION_STATUS_KHR)) await wait(25);
    if (gl.isContextLost() || !gl.getProgramParameter(q.p, gl.LINK_STATUS)) { console.warn('[sky]', gl.getProgramInfoLog(q.p), ...made.filter(([p]) => p === q.p).map(([, s]) => gl.getShaderInfoLog(s))); gl.getExtension('WEBGL_lose_context')?.loseContext(); return null; }
  }
  const noise = await bytes;
  if (gl.isContextLost()) return null;

  const texture = (w, h, inner, format, type, data, filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, type, data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const target = (t) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return f; };
  const quad = () => gl.drawArrays(gl.TRIANGLES, 0, 3), on = (unit, kind, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, t); };
  gl.bindVertexArray(gl.createVertexArray());

  /* the block of cloud */
  const block = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, block);
  gl.texStorage3D(gl.TEXTURE_3D, 7, gl.RGBA8, BLOCK, BLOCK, BLOCK);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, BLOCK, BLOCK, BLOCK, gl.RGBA, gl.UNSIGNED_BYTE, noise); gl.generateMipmap(gl.TEXTURE_3D);

  const blank = texture(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  let lost = false;
  const gone = (e) => { e.preventDefault(); lost = true; };
  canvas.addEventListener('webglcontextlost', gone);

  /** one sky of its own: its air, its clouds so far, its land and its moon */
  function view() {
    const airT = texture(AIR_W, AIR_H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null), airF = target(airT);
    let airOf = '', pair = null, size = '', turn = 0, k = 0, ridge = null, moon = null, bolt = null, dead = false, land = null, landOf = '';
    const clear = () => { if (pair) for (const { t, f } of pair) { gl.deleteTexture(t); gl.deleteFramebuffer(f); } pair = null; };
    const picture = (had, src) => { const t = had || texture(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src); return t; };
    return {
      /** the ridges: 2 numbers (height, sea) for `w` places in 4 bands (land.js ridgeMap) */
      land(data, w) { if (ridge) gl.deleteTexture(ridge); ridge = texture(w, 4, gl.RG16F, gl.RG, gl.FLOAT, data, gl.LINEAR, gl.MIRRORED_REPEAT); landOf = ''; },
      moon(image) { moon = picture(moon, image); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); },
      bolt(src) { bolt = picture(bolt, src); },
      /** n: frame.js skyNumbers; W, H: the canvas's pixels to fill; share: the clouds' dots for one of the picture's; steps; `times`: how often the clouds
          are gone over at once (a still picture: some fifteen) */
      draw(n, { W, H, share = 0.6, steps = 14, times = 1, clouds = true }) {
        if (lost || dead || gl.isContextLost()) return false;
        gl.disable(gl.BLEND);
        const was = `${n.SEL.toFixed(2)},${n.HAZY.toFixed(2)}`;
        if (was !== airOf) { airOf = was; gl.bindFramebuffer(gl.FRAMEBUFFER, airF); gl.viewport(0, 0, AIR_W, AIR_H); use(air, { SUN: n.SEL, HAZE: n.HAZY, GAIN: n.GAIN, N1: 28, N2: 8 }); quad(); }
        const cw = Math.max(8, Math.round(W * share)), ch = Math.max(8, Math.round(H * share)), R = [cw, ch], fresh = size !== `${cw},${ch}`;
        if (fresh) {
          clear(); size = `${cw},${ch}`; turn = 0;
          pair = [0, 1].map(() => { const t = texture(cw, ch, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null); return { t, f: target(t) }; });
        }
        if (times > 1) turn = 0;                                     // (a still one: nothing of the sky before it)
        if (clouds || fresh) for (let i = 0; i < (fresh ? Math.max(times, 4) : times); i += 1) {
          const a = pair[k], b = pair[1 - k]; turn += 1; k = 1 - k;
          gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); gl.viewport(0, 0, cw, ch); on(0, gl.TEXTURE_3D, block); on(1, gl.TEXTURE_2D, a.t);
          use(cloud, { ...n, R, V: 0, OLD: 1, N: steps, LS: steps > 11 ? 4 : 3, KEEP: (turn * 0.61803399) % 1, SOFT: turn < 9 ? 1 - 1 / turn : times > 1 ? 0.94 : n.LAG }); quad();
        }
        const now = `${W},${H},${[n.LEFT * 2, n.DAY * 60, n.SEL * 2, n.SHUT * 30, n.FULL * 20, n.WHITE * 30, n.SUMMER * 20, n.FOG * 20, n.RAIN * 12, n.SNOW * 12, n.LOW * 40, n.MUP * 8, n.MLIT * 8, n.DRIFT[0] * 0.2, n.HZ * 200, ...n.H.map((v) => v * 90), ...n.Z.map((v) => v * 60)].map(Math.round).join()}`;
        if (now !== landOf && ridge) {
          if (!land || land.w !== W || land.h !== H) { if (land) { gl.deleteTexture(land.t); gl.deleteFramebuffer(land.f); } const t = texture(W, H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null); land = { t, f: target(t), w: W, h: H }; }
          landOf = now; gl.bindFramebuffer(gl.FRAMEBUFFER, land.f); gl.viewport(0, 0, W, H); on(0, gl.TEXTURE_3D, block); on(1, gl.TEXTURE_2D, airT); on(2, gl.TEXTURE_2D, ridge);
          use(ground, { ...n, R: [W, H], HZT: 1 / H, V: 0, AIRT: 1, RIDGE: 2, BANDS: 4, MUP: moon ? n.MUP : 0 }); quad();
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
        [[gl.TEXTURE_3D, block], [gl.TEXTURE_2D, airT], [gl.TEXTURE_2D, pair[k].t], [gl.TEXTURE_2D, land ? land.t : blank], [gl.TEXTURE_2D, moon || blank], [gl.TEXTURE_2D, bolt || blank]].forEach(([kind, t], i) => on(i, kind, t));
        use(scene, { ...n, R: [W, H], CR: R, HZT: 1 / H, V: 0, AIRT: 1, CLD: 2, LANDT: 3, MOONT: 4, BOLT: 5, MOOND: Math.max(0, Math.log2(192 / (2 * n.MR * H))), MUP: moon ? n.MUP : 0 }); quad();
        if (n.falls.length) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); for (const f of n.falls) { use(fall, { ...f, R: [W, H], T: n.T }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.many); } }
        return true;
      },
      end() { dead = true; clear(); if (land) { gl.deleteTexture(land.t); gl.deleteFramebuffer(land.f); } for (const t of [airT, ridge, moon, bolt]) if (t) gl.deleteTexture(t); gl.deleteFramebuffer(airF); },
    };
  }
  /** waits until all asked of the graphics chip is done: to time a picture with */
  const dot = new Uint8Array(4), finish = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, dot); };
  return { gl, view, finish, get lost() { return lost; }, end() { canvas.removeEventListener('webglcontextlost', gone); gl.getExtension('WEBGL_lose_context')?.loseContext(); } };
}

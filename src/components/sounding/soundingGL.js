/* The 3-D sounding (1.10 update, 10 Dec 2026, the user: "make the 3D extremely cool"), in raw WebGL2 (no library).

   A column of air rises from a small 3-D tile of the ground at the place (AWS Terrain Tiles heights under Esri
   World Imagery; a plain disc when those cannot be had). Around it the profile is drawn as a skew-T wrapped
   around the column: at each height the temperature (red), dew point (green) and the rising air (white, dashed)
   sit on one twisted, see-through sheet, further from the middle the warmer they are (tilted by SKEW °C a km, the
   way a skew-T tilts), so where red and green meet the air is saturated, and the warm gap between the rising air
   and its surroundings (CAPE) glows red on the sheet. Cloud is drawn as soft slices where the air is saturated,
   drifting with the wind at its height; when the air can convect, a cumulonimbus (or cumulus) is built from soft
   puffs, as tall as the rising air goes (EL) and as wide as its energy (CAPE), its anvil blown downwind. Arrows
   and streamers show the wind at each kilometre turning with height; the 0 °C level is a glowing ring; a bubble
   of air rises along the parcel path. Drag to orbit, pinch or scroll to zoom; it turns slowly by itself.

   Units: 1 = 1 km. y up, x east, -z north. */
import { N_GRID, TOP_KM, SKEW } from './soundingData';

export const TWIST = Math.PI * 0.9;            // the sheet's turn from the ground to the top
export const R_IN = 1.1, R_OUT = 9.0;          // radius of the coldest and the warmest
const X_LO = -45, X_HI = 40;                   // skewed temperature at R_IN and R_OUT
export const GROUND_R = 11.5;
const RING_R = 9.5;
const EXAG = 1.8;                              // the ground's heights, exaggerated

export const radiusOf = (x) => R_IN + Math.max(0, Math.min(1, (x - X_LO) / (X_HI - X_LO))) * (R_OUT - R_IN);
export const angleOf = (h) => -0.6 + (TWIST * h) / TOP_KM;
export const skewX = (t, h) => t + SKEW * h;
const at = (t, h) => { const r = radiusOf(skewX(t, h)), a = angleOf(h); return [Math.cos(a) * r, h, Math.sin(a) * r]; };

/* ── small matrix maths ─────────────────────────────────────────────────────────────────────── */
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function lookAt(e, c, up) {
  let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
  let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
}
function mul(a, b) {
  const o = new Float32Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; }
  return o;
}

/* ── shaders ────────────────────────────────────────────────────────────────────────────────── */
const HEAD = '#version 300 es\nprecision highp float;\nprecision highp sampler3D;\n';
const SKY_VS = `${HEAD}const vec2 P[3]=vec2[3](vec2(-1.,-1.),vec2(3.,-1.),vec2(-1.,3.));out vec2 vUv;void main(){vec2 p=P[gl_VertexID];vUv=p*.5+.5;gl_Position=vec4(p,1.,1.);}`;
const SKY_FS = `${HEAD}in vec2 vUv;uniform vec3 uTop,uBot,uGlow;uniform float uAspect;out vec4 o;
void main(){vec3 c=mix(uBot,uTop,smoothstep(0.,1.,vUv.y));vec2 q=(vUv-vec2(.5,.28))*vec2(uAspect,1.);c+=uGlow*exp(-dot(q,q)*3.5);o=vec4(c,1.);}`;

const LINE_VS = `${HEAD}layout(location=0) in vec3 aPos;layout(location=1) in vec3 aPrev;layout(location=2) in vec3 aNext;
layout(location=3) in float aSide;layout(location=4) in float aAlong;layout(location=5) in vec4 aColor;layout(location=6) in vec3 aWCD;
uniform mat4 uVP;uniform vec2 uRes;uniform float uPx;out float vSide;out float vAlong;out vec4 vColor;out vec2 vCD;out float vW;
void main(){vec4 c=uVP*vec4(aPos,1.),p=uVP*vec4(aPrev,1.),n=uVP*vec4(aNext,1.);vec2 asp=vec2(uRes.x/uRes.y,1.);
vec2 sc=c.xy/c.w*asp,sp=p.xy/p.w*asp,sn=n.xy/n.w*asp;vec2 d1=sc-sp,d2=sn-sc;
vec2 dir;if(length(d1)<1e-6)dir=normalize(d2+1e-9);else if(length(d2)<1e-6)dir=normalize(d1);else dir=normalize(normalize(d1)+normalize(d2));
vec2 nrm=vec2(-dir.y,dir.x);vec2 off=nrm*aSide*aWCD.x*uPx*2./uRes.y;off.x/=asp.x;
gl_Position=c+vec4(off*c.w,0.,0.);vSide=aSide;vAlong=aAlong;vColor=aColor;vCD=aWCD.yz;vW=aWCD.x*uPx;}`;
const LINE_FS = `${HEAD}in float vSide;in float vAlong;in vec4 vColor;in vec2 vCD;in float vW;uniform float uDark,uTime;out vec4 o;
void main(){float d=abs(vSide);if(vCD.y>0.&&fract(vAlong/vCD.y-uTime*.6)>.55)discard;float core=vCD.x;float fw=1.2/max(vW,1.);
float a=1.-smoothstep(core-fw,core+fw,d);float g=core<.99?pow(1.-d,2.2)*.55:0.;float al=max(a,g)*vColor.a;
vec3 rgb=mix(vColor.rgb,vec3(1.),a*uDark*.35);o=vec4(rgb*al,al);}`;

const FLAT_VS = `${HEAD}layout(location=0) in vec3 aPos;layout(location=1) in vec4 aColor;uniform mat4 uVP;out vec4 vC;void main(){vC=aColor;gl_Position=uVP*vec4(aPos,1.);}`;
const FLAT_FS = `${HEAD}in vec4 vC;out vec4 o;void main(){o=vec4(vC.rgb*vC.a,vC.a);}`;

const PROF = `uniform sampler2D uProf;vec4 prof(float h){return texture(uProf,vec2((clamp(h,0.,${TOP_KM.toFixed(1)})/${TOP_KM.toFixed(1)})*${((N_GRID - 1) / N_GRID).toFixed(6)}+${(0.5 / N_GRID).toFixed(6)},.5));}`;
const SHEET_VS = `${HEAD}layout(location=0) in vec3 aPos;layout(location=1) in vec2 aXH;uniform mat4 uVP;out vec2 vXH;void main(){vXH=aXH;gl_Position=uVP*vec4(aPos,1.);}`;
const SHEET_FS = `${HEAD}in vec2 vXH;${PROF}uniform float uLfc,uEl,uCape,uDark,uFade;out vec4 o;
void main(){float x=vXH.x,h=vXH.y;float T=x-${SKEW.toFixed(2)}*h;vec4 p=prof(h);
float g=abs(fract(T/10.+.5)-.5)*10.;float w=fwidth(T);float iso=1.-smoothstep(0.,w*1.3,g);
float gh=abs(fract(h/2.+.5)-.5)*2.;float wh=fwidth(h);float hl=1.-smoothstep(0.,wh*1.3,gh);
float zero=1.-smoothstep(0.,w*1.6,abs(T));
vec3 ink=uDark>.5?vec3(.55,.72,1.):vec3(.15,.25,.45);float a=.035+iso*.08+hl*.06;vec3 c=ink;
c=mix(c,vec3(.3,.6,1.),zero);a+=zero*.18;
float lo=min(p.r,p.b),hi=max(p.r,p.b);float inb=step(lo,x)*step(x,hi)*step(-150.,p.b);
if(inb>0.&&p.b>p.r&&h>=uLfc&&h<=uEl&&uCape>0.){c=uDark>.5?vec3(1.,.32,.3):vec3(.86,.15,.15);a=.34;}
else if(inb>0.&&p.b<p.r&&h<uLfc&&uCape>0.){c=uDark>.5?vec3(.35,.6,1.):vec3(.15,.35,.85);a=.26;}
a*=uFade;o=vec4(c*a,a);}`;

const COL_VS = `${HEAD}layout(location=0) in vec3 aPos;layout(location=1) in vec3 aN;uniform mat4 uVP;uniform vec3 uEye;out vec3 vN;out vec3 vV;out float vH;
void main(){vN=aN;vV=normalize(uEye-aPos);vH=aPos.y;gl_Position=uVP*vec4(aPos,1.);}`;
const COL_FS = `${HEAD}in vec3 vN;in vec3 vV;in float vH;${PROF}uniform float uTime,uDark;out vec4 o;
void main(){vec4 p=prof(vH);float T=p.r-${SKEW.toFixed(2)}*vH;float k=clamp((T+60.)/80.,0.,1.);
vec3 c=mix(vec3(.25,.45,1.),vec3(1.,.55,.25),smoothstep(.2,.95,k));float f=pow(1.-abs(dot(normalize(vN),vV)),2.);
float band=.5+.5*sin(vH*6.-uTime*2.2);float a=(.1+f*.55)*(.75+.25*band)*(1.-smoothstep(${(TOP_KM - 1).toFixed(1)},${TOP_KM.toFixed(1)},vH));
if(uDark<.5){c*=.75;a*=.8;}o=vec4(c*a,a);}`;

const NOISE = `uniform sampler3D uNoise;float fbm(vec3 p){return texture(uNoise,p).r*.62+texture(uNoise,p*2.31+.37).r*.38;}`;
const SLICE_VS = `${HEAD}layout(location=0) in vec2 aC;layout(location=1) in vec4 aI;uniform mat4 uVP;uniform float uR;out vec2 vC;out vec3 vW;out vec3 vI;
void main(){vC=aC;vec3 w=vec3(aC.x*uR,aI.x,aC.y*uR);vW=w;vI=aI.yzw;gl_Position=uVP*vec4(w,1.);}`;
const SLICE_FS = `${HEAD}in vec2 vC;in vec3 vW;in vec3 vI;${NOISE}uniform float uTime,uDark,uOpacity;out vec4 o;
void main(){float r=length(vC);if(r>1.)discard;float dens=vI.x;vec2 drift=vI.yz*uTime*.004;
float n=fbm(vec3((vW.xz-drift)*.055,vW.y*.11));float th=1.02-dens*.62;float a=smoothstep(th,th+.2,n)*(1.-smoothstep(.72,1.,r));
float lit=.72+.28*smoothstep(.3,.9,n);vec3 c=uDark>.5?vec3(.70,.76,.88)*lit:vec3(.98,.99,1.)*lit-vec3(.05,.04,.02)*(1.-lit);
a*=(uDark>.5?.3:.36)*uOpacity;o=vec4(c*a,a);}`;

const PUFF_VS = `${HEAD}layout(location=0) in vec2 aC;layout(location=1) in vec4 aP;layout(location=2) in vec2 aS;uniform mat4 uVP;uniform vec3 uRight,uUp;out vec2 vC;out vec2 vS;out float vSeed;
void main(){vC=aC;vS=aS;vSeed=fract(aP.x*1.7+aP.z*3.1+aP.y*.37);vec3 w=aP.xyz+(uRight*aC.x+uUp*aC.y)*aP.w;gl_Position=uVP*vec4(w,1.);}`;
const PUFF_FS = `${HEAD}in vec2 vC;in vec2 vS;in float vSeed;${NOISE}uniform vec3 uSunV;uniform float uDark,uOpacity;out vec4 o;
void main(){float r2=dot(vC,vC);if(r2>1.)discard;vec3 n=vec3(vC,sqrt(1.-r2));float nz=fbm(vec3(vC*.35+vSeed*7.,vSeed*3.));
float edge=1.-smoothstep(.3+nz*.4,1.,sqrt(r2));float dif=clamp(dot(n,normalize(uSunV)),0.,1.);
float shade=mix(.35,1.,vS.x);vec3 lit=uDark>.5?vec3(.9,.92,.98):vec3(1.,.99,.96);vec3 dark=uDark>.5?vec3(.16,.19,.29):vec3(.36,.4,.5);
float k=clamp(.18+dif*.95+nz*.25-.12,0.,1.)*shade;vec3 c=mix(dark,lit,k*k*(3.-2.*k));float a=edge*vS.y*uOpacity;o=vec4(c*a,a);}`;

const GLOW_VS = `${HEAD}layout(location=0) in vec2 aC;layout(location=1) in vec4 aP;layout(location=2) in vec4 aCol;uniform mat4 uVP;uniform vec3 uRight,uUp;out vec2 vC;out vec4 vCol;
void main(){vC=aC;vCol=aCol;vec3 w=aP.xyz+(uRight*aC.x+uUp*aC.y)*aP.w;gl_Position=uVP*vec4(w,1.);}`;
const GLOW_FS = `${HEAD}in vec2 vC;in vec4 vCol;out vec4 o;void main(){float r=length(vC);if(r>1.)discard;float a=(exp(-r*r*5.)*.85+(1.-smoothstep(.12,.2,r))*.9)*vCol.a;
vec3 c=mix(vCol.rgb,vec3(1.),1.-smoothstep(.0,.25,r));o=vec4(c*a,a);}`;

const STREAM_VS = `${HEAD}layout(location=0) in vec2 aC;layout(location=1) in vec4 aI;layout(location=2) in vec4 aCol;uniform mat4 uVP;uniform vec3 uEye;uniform float uTime;out float vA;out vec4 vCol;out float vS;
void main(){float h=aI.x;vec2 wv=aI.yz;float sp=length(wv);vec2 d=sp>.01?wv/sp:vec2(1.,0.);vec2 pr=vec2(-d.y,d.x);float seed=aI.w;
float L=19.;float trav=mod(uTime*(.25+sp*.045)+seed*L*7.31,L)-L*.5;float lat=(fract(seed*13.7)-.5)*17.;
float len=.7+sp*.05;vec2 head=pr*lat+d*trav;vec2 pos2=head-d*len*aC.x;vec3 w=vec3(pos2.x,h+(fract(seed*5.3)-.5)*.35,-pos2.y);
vec3 dir3=vec3(d.x,0.,-d.y);vec3 side=normalize(cross(dir3,normalize(uEye-w)));w+=side*aC.y*.045*(1.+sp*.01);
float rad=length(pos2);float fade=(1.-smoothstep(7.,9.6,rad))*smoothstep(0.,.25,(trav+L*.5)/L)*(1.-smoothstep(.75,1.,(trav+L*.5)/L));
vA=(1.-aC.x)*fade;vS=aC.y;vCol=aCol;gl_Position=uVP*vec4(w,1.);}`;
const STREAM_FS = `${HEAD}in float vA;in vec4 vCol;in float vS;out vec4 o;void main(){float a=vA*(1.-abs(vS))*vCol.a;o=vec4(vCol.rgb*a,a);}`;

const TERR_VS = `${HEAD}layout(location=0) in vec3 aPos;layout(location=1) in vec3 aN;layout(location=2) in vec2 aUv;uniform mat4 uVP;out vec3 vN;out vec2 vUv;out vec3 vW;
void main(){vN=aN;vUv=aUv;vW=aPos;gl_Position=uVP*vec4(aPos,1.);}`;
const TERR_FS = `${HEAD}in vec3 vN;in vec2 vUv;in vec3 vW;uniform sampler2D uImg;uniform float uHasImg,uDark,uFade;uniform vec3 uBg;out vec4 o;
void main(){float r=length(vW.xz);if(r>${GROUND_R.toFixed(2)})discard;vec3 n=normalize(vN);float l=clamp(dot(n,normalize(vec3(-.4,.8,.45))),0.,1.);
vec3 base;if(uHasImg>.5){base=texture(uImg,vUv).rgb;if(uDark>.5){float g=dot(base,vec3(.3,.59,.11));base=mix(vec3(g),base,.6)*.62+vec3(.0,.015,.04);}}
else{base=uDark>.5?vec3(.09,.15,.25):vec3(.80,.86,.92);vec2 gq=abs(fract(vW.xz*.5)-.5);float gl=1.-smoothstep(0.,.04,min(gq.x,gq.y));base+=gl*(uDark>.5?.05:-.05);}
vec3 c=base*(.55+.6*l);float rim=smoothstep(${(GROUND_R - 2.6).toFixed(2)},${GROUND_R.toFixed(2)},r);c=mix(c,uBg,rim*.85);o=vec4(mix(uBg,c,uFade),1.);}`;

/* ── a 3-D noise texture, tileable (value noise, three octaves) ─────────────────────────────── */
function noiseVolume(N = 32) {
  const rnd = new Float32Array(N * N * N);
  let s = 1234567;
  for (let i = 0; i < rnd.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; rnd[i] = s / 0x7fffffff; }
  const out = new Uint8Array(N * N * N);
  const val = (x, y, z, f) => {
    const g = N / f;
    const fx = x / g, fy = y / g, fz = z / g;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz);
    const tx = fx - x0, ty = fy - y0, tz = fz - z0;
    const sm = (t) => t * t * (3 - 2 * t);
    const R = (a, b, c) => rnd[((((a % f) + f) % f) * 7 + (((b % f) + f) % f) * 131 + (((c % f) + f) % f) * 1009) % rnd.length];
    const ux = sm(tx), uy = sm(ty), uz = sm(tz);
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(R(x0, y0, z0), R(x0 + 1, y0, z0), ux), l(R(x0, y0 + 1, z0), R(x0 + 1, y0 + 1, z0), ux), uy),
      l(l(R(x0, y0, z0 + 1), R(x0 + 1, y0, z0 + 1), ux), l(R(x0, y0 + 1, z0 + 1), R(x0 + 1, y0 + 1, z0 + 1), ux), uy), uz);
  };
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const v = val(x, y, z, 4) * 0.55 + val(x, y, z, 8) * 0.3 + val(x, y, z, 16) * 0.15;
    out[(z * N + y) * N + x] = Math.round(Math.min(1, Math.max(0, (v - 0.5) * 1.6 + 0.5)) * 255);
  }
  return { N, data: out };
}

/* deterministic random */
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const hex = (h, a = 1) => { const n = parseInt(h.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, a]; };
/* wind colour by speed (mph): calm teal, through yellow, to magenta at jet strength */
const WIND_STOPS = [[0, '#5eead4'], [20, '#38bdf8'], [40, '#a3e635'], [60, '#facc15'], [90, '#fb923c'], [130, '#f43f5e'], [180, '#d946ef']];
export function windColour(mph, a = 1) {
  let i = 0;
  while (i < WIND_STOPS.length - 2 && mph > WIND_STOPS[i + 1][0]) i++;
  const [m0, c0] = WIND_STOPS[i], [m1, c1] = WIND_STOPS[i + 1];
  const f = Math.max(0, Math.min(1, (mph - m0) / (m1 - m0)));
  const A = hex(c0), B = hex(c1);
  return [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f, A[2] + (B[2] - A[2]) * f, a];
}

/* ── the scene ──────────────────────────────────────────────────────────────────────────────── */
export function createScene(canvas, { dark = true, reducedMotion = false, phone = false } = {}) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const sh = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = (vs, fs) => {
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const cache = {};
    const u = new Proxy(cache, { get: (o, k) => (k in o ? o[k] : (o[k] = gl.getUniformLocation(p, k))) });
    return { p, u };
  };
  const P = {
    sky: prog(SKY_VS, SKY_FS), line: prog(LINE_VS, LINE_FS), flat: prog(FLAT_VS, FLAT_FS), sheet: prog(SHEET_VS, SHEET_FS),
    col: prog(COL_VS, COL_FS), slice: prog(SLICE_VS, SLICE_FS), puff: prog(PUFF_VS, PUFF_FS), glow: prog(GLOW_VS, GLOW_FS),
    stream: prog(STREAM_VS, STREAM_FS), terr: prog(TERR_VS, TERR_FS),
  };

  /* buffers */
  const vao = (setup) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); const extra = setup(); gl.bindVertexArray(null); return { v, ...extra }; };
  const buf = (data, target = gl.ARRAY_BUFFER, usage = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, usage); return b; };
  const attr = (loc, size, stride, off, div = 0) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, off * 4); if (div) gl.vertexAttribDivisor(loc, div); };
  const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
  const skyVao = gl.createVertexArray();

  /* textures */
  const profTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, profTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, N_GRID, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array(N_GRID * 4));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const nv = noiseVolume(32);
  const noiseTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, noiseTex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, nv.N, nv.N, nv.N, 0, gl.RED, gl.UNSIGNED_BYTE, nv.data);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
  const imgTex = gl.createTexture();
  let hasImg = 0;

  /* ── line batches ── */
  function lineBatch() {
    const v = gl.createVertexArray(), vb = gl.createBuffer(), ib = gl.createBuffer();
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    const S = 18;
    attr(0, 3, S, 0); attr(1, 3, S, 3); attr(2, 3, S, 6); attr(3, 1, S, 9); attr(4, 1, S, 10); attr(5, 4, S, 11); attr(6, 3, S, 15);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bindVertexArray(null);
    return {
      v, count: 0,
      set(lines) {
        let nv2 = 0, ni = 0;
        for (const l of lines) { nv2 += l.pts.length * 2; ni += (l.pts.length - 1) * 6; }
        const d = new Float32Array(nv2 * S), ix = new Uint32Array(ni);
        let o = 0, k = 0, base = 0;
        for (const l of lines) {
          const n = l.pts.length;
          let along = 0;
          for (let i = 0; i < n; i++) {
            const p = l.pts[i], pv = l.pts[Math.max(0, i - 1)], nx = l.pts[Math.min(n - 1, i + 1)];
            if (i) along += Math.hypot(p[0] - pv[0], p[1] - pv[1], p[2] - pv[2]);
            const c = l.colours ? l.colours[i] : l.colour;
            for (const side of [-1, 1]) {
              d.set(p, o); d.set(pv, o + 3); d.set(nx, o + 6); d[o + 9] = side; d[o + 10] = along; d.set(c, o + 11);
              d[o + 15] = l.width; d[o + 16] = l.core ?? 1; d[o + 17] = l.dash || 0; o += S;
            }
            if (i < n - 1) { const a = base + i * 2; ix.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], k); k += 6; }
          }
          base += n * 2;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.DYNAMIC_DRAW);
        this.count = ni;
      },
    };
  }
  const staticLines = lineBatch(), dynLines = lineBatch();

  /* flat triangles (wind arrows) */
  const flatVb = gl.createBuffer();
  const flat = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, flatVb); attr(0, 3, 7, 0); attr(1, 4, 7, 3); return {}; });
  let flatCount = 0;

  /* the sheet (triangle strip of 2 x N_GRID) */
  const sheetVb = gl.createBuffer();
  const sheet = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, sheetVb); attr(0, 3, 5, 0); attr(1, 2, 5, 3); return {}; });
  {
    const d = new Float32Array(N_GRID * 2 * 5);
    for (let i = 0; i < N_GRID; i++) {
      const h = (i * TOP_KM) / (N_GRID - 1), a = angleOf(h);
      [[R_IN, X_LO], [R_OUT, X_HI]].forEach(([r, x], j) => { d.set([Math.cos(a) * r, h, Math.sin(a) * r, x, h], (i * 2 + j) * 5); });
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, sheetVb); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
  }

  /* the column: a cylinder of radius 0.45 */
  const col = vao(() => {
    const seg = 40, st = 48, d = [], ix = [];
    for (let j = 0; j <= st; j++) for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, h = (j / st) * TOP_KM;
      d.push(Math.cos(a) * 0.45, h, Math.sin(a) * 0.45, Math.cos(a), 0, Math.sin(a));
    }
    for (let j = 0; j < st; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i, b = a + seg + 1; ix.push(a, b, a + 1, a + 1, b, b + 1); }
    buf(new Float32Array(d)); attr(0, 3, 6, 0); attr(1, 3, 6, 3);
    buf(new Uint16Array(ix), gl.ELEMENT_ARRAY_BUFFER);
    return { count: ix.length };
  });

  /* instanced quads: cloud slices, puffs, glows, streamers */
  const quadVb = buf(quad);
  const inst = (layout) => {
    const ib = gl.createBuffer();
    const v = vao(() => {
      gl.bindBuffer(gl.ARRAY_BUFFER, quadVb); attr(0, 2, 2, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, ib);
      const stride = layout.reduce((s, x) => s + x, 0);
      let off = 0;
      layout.forEach((sz, i) => { attr(i + 1, sz, stride, off, 1); off += sz; });
      return {};
    });
    return { ...v, ib, count: 0, set(data) { gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); this.count = data.length / layout.reduce((s, x) => s + x, 0); } };
  };
  const slices = inst([4]), puffs = inst([4, 2]), glows = inst([4, 4]), streams = inst([4, 4]);
  /* a streamer is a strip: its quad's x runs along it (0 head .. 1 tail), y across it */
  const streamQuad = buf(new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]));
  gl.bindVertexArray(streams.v); gl.bindBuffer(gl.ARRAY_BUFFER, streamQuad); attr(0, 2, 2, 0); gl.bindVertexArray(null);

  /* terrain */
  const TN = phone ? 72 : 96;
  const terrVb = gl.createBuffer(), terrIb = gl.createBuffer();
  const terr = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, terrVb); attr(0, 3, 8, 0); attr(1, 3, 8, 3); attr(2, 2, 8, 6); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, terrIb); return {}; });
  let terrCount = 0, terrFade = 0, terrFadeTo = 1;
  function setTerrainMesh(heightAt, uvAt) {
    const d = new Float32Array((TN + 1) * (TN + 1) * 8), H = new Float32Array((TN + 1) * (TN + 1));
    const s = (GROUND_R * 2) / TN;
    for (let j = 0; j <= TN; j++) for (let i = 0; i <= TN; i++) H[j * (TN + 1) + i] = heightAt(-GROUND_R + i * s, -GROUND_R + j * s);
    for (let j = 0; j <= TN; j++) for (let i = 0; i <= TN; i++) {
      const x = -GROUND_R + i * s, z = -GROUND_R + j * s, k = j * (TN + 1) + i;
      const hl = H[j * (TN + 1) + Math.max(0, i - 1)], hr = H[j * (TN + 1) + Math.min(TN, i + 1)], hd = H[Math.max(0, j - 1) * (TN + 1) + i], hu = H[Math.min(TN, j + 1) * (TN + 1) + i];
      let nx = hl - hr, ny = 2 * s, nz = hd - hu; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const [u, v] = uvAt(x, z);
      d.set([x, H[k], z, nx, ny, nz, u, v], k * 8);
    }
    const ix = new Uint32Array(TN * TN * 6);
    let o = 0;
    for (let j = 0; j < TN; j++) for (let i = 0; i < TN; i++) { const a = j * (TN + 1) + i, b = a + TN + 1; ix.set([a, b, a + 1, a + 1, b, b + 1], o); o += 6; }
    gl.bindBuffer(gl.ARRAY_BUFFER, terrVb); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, terrIb); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW);
    terrCount = ix.length;
  }
  setTerrainMesh(() => 0, (x, z) => [x, z]);

  /* stars, fixed */
  const starData = (() => {
    const r = rng(7), d = [];
    for (let i = 0; i < 260; i++) {
      const a = r() * Math.PI * 2, el = Math.asin(0.05 + r() * 0.95), R = 260;
      d.push(Math.cos(a) * Math.cos(el) * R, Math.sin(el) * R - 20, Math.sin(a) * Math.cos(el) * R, 0.5 + r() * 0.9, 0.8, 0.88, 1, 0.25 + r() * 0.5);
    }
    return new Float32Array(d);
  })();

  /* ── state ── */
  const st = {
    dark, reducedMotion, phone, W: 1, H: 1, dpr: 1,
    yaw: 0.9, pitch: 0.26, zoom: 1, target: [0, 7.4, 0],
    cur: null, from: null, to: null, tweenAt: 0, tweenMs: 900,
    sheetFade: 0, cloudOpacity: 1, labels: [], vp: null, eye: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0],
    lostT: 0,
  };

  /* ── building from a profile state ── */
  function staticGeometry() {
    const lines = [];
    const ink = st.dark ? [0.55, 0.7, 1, 0.16] : [0.1, 0.2, 0.4, 0.16];
    for (let h = 0; h <= TOP_KM; h += 2) {
      const pts = [];
      for (let i = 0; i <= 96; i++) { const a = (i / 96) * Math.PI * 2; pts.push([Math.cos(a) * RING_R, h, Math.sin(a) * RING_R]); }
      lines.push({ pts, colour: h === 0 ? (st.dark ? [0.45, 0.7, 1, 0.5] : [0.1, 0.3, 0.6, 0.45]) : ink, width: h === 0 ? 1.6 : 0.8, core: 1 });
    }
    const rim = [];
    for (let i = 0; i <= 160; i++) { const a = (i / 160) * Math.PI * 2; rim.push([Math.cos(a) * GROUND_R, 0.02, Math.sin(a) * GROUND_R]); }
    lines.push({ pts: rim, colour: st.dark ? [0.35, 0.65, 1, 0.55] : [0.15, 0.35, 0.7, 0.4], width: 4, core: 0.3 });
    /* vertical guides at the sheet's edges */
    for (const r of [R_IN, R_OUT]) {
      const pts = [];
      for (let i = 0; i < N_GRID; i += 4) { const h = (i * TOP_KM) / (N_GRID - 1), a = angleOf(h); pts.push([Math.cos(a) * r, h, Math.sin(a) * r]); }
      lines.push({ pts, colour: ink, width: 0.8, core: 1 });
    }
    staticLines.set(lines);
  }

  const lerp = (a, b, f) => a + (b - a) * f;
  function mixState(A, B, f) {
    if (!A) return B;
    const out = { ...B };
    for (const k of ['t', 'td', 'u', 'v', 'p', 'cloud']) { const a = A[k], b = B[k], o = new Float32Array(N_GRID); for (let i = 0; i < N_GRID; i++) o[i] = lerp(a[i], b[i], f); out[k] = o; }
    const pa = A.parcel, pb = B.parcel, po = new Float32Array(N_GRID);
    for (let i = 0; i < N_GRID; i++) po[i] = Number.isFinite(pa[i]) && Number.isFinite(pb[i]) ? lerp(pa[i], pb[i], f) : f < 0.5 ? pa[i] : pb[i];
    out.parcel = po;
    for (const k of ['lcl', 'lfc', 'el', 'cape', 'sbCape', 'cin', 'frz']) {
      const a = A[k], b = B[k];
      out[k] = a != null && b != null ? lerp(a, b, f) : f < 0.5 ? a : b;
    }
    out.anvil = lerp(A.anvil ?? B.anvil, B.anvil, f);
    return out;
  }

  /* the wind colours, deeper on the light sky */
  const windInk = (mph, a) => { const c = windColour(mph, a); return st.dark ? c : [c[0] * 0.62, c[1] * 0.62, c[2] * 0.62, a]; };

  function upperWindDir(S) {
    const h = Math.min(TOP_KM - 0.5, Math.max(3, S.el ?? 9));
    const i = Math.round((h / TOP_KM) * (N_GRID - 1));
    return Math.atan2(-S.v[i], S.u[i]);           // world angle (x east, z south) of where the wind blows to
  }

  function dynamicGeometry(S) {
    /* profile texture: skewed T, skewed Td, skewed parcel, cloud */
    const tex = new Float32Array(N_GRID * 4);
    for (let i = 0; i < N_GRID; i++) {
      const h = (i * TOP_KM) / (N_GRID - 1);
      tex[i * 4] = skewX(S.t[i], h); tex[i * 4 + 1] = skewX(S.td[i], h);
      tex[i * 4 + 2] = Number.isFinite(S.parcel[i]) ? skewX(S.parcel[i], h) : -200; tex[i * 4 + 3] = S.cloud[i];
    }
    gl.bindTexture(gl.TEXTURE_2D, profTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N_GRID, 1, gl.RGBA, gl.FLOAT, tex);

    const lines = [];
    const tPts = [], dPts = [], pPts = [];
    for (let i = 0; i < N_GRID; i++) {
      const h = (i * TOP_KM) / (N_GRID - 1);
      tPts.push(at(S.t[i], h)); dPts.push(at(S.td[i], h));
      if (Number.isFinite(S.parcel[i])) pPts.push(at(S.parcel[i], h));
    }
    const glowW = st.phone ? 7 : 8;
    lines.push({ pts: dPts, colour: st.dark ? [0.2, 0.95, 0.62, 1] : [0.02, 0.55, 0.38, 1], width: glowW, core: 0.34 });
    lines.push({ pts: tPts, colour: st.dark ? [1, 0.33, 0.36, 1] : [0.82, 0.1, 0.12, 1], width: glowW, core: 0.34 });
    if (pPts.length > 1) lines.push({ pts: pPts, colour: st.dark ? [0.95, 0.97, 1, 0.95] : [0.05, 0.1, 0.2, 0.9], width: 3.2, core: 0.55, dash: 0.42 });
    /* the 0 °C ring, at the freezing level, where the temperature crosses it */
    if (S.frz > 0.02) {
      const r = radiusOf(skewX(0, S.frz)), pts = [];
      for (let i = 0; i <= 120; i++) { const a = (i / 120) * Math.PI * 2; pts.push([Math.cos(a) * r, S.frz, Math.sin(a) * r]); }
      lines.push({ pts, colour: st.dark ? [0.35, 0.72, 1, 0.95] : [0.1, 0.4, 0.9, 0.9], width: 7, core: 0.3 });
    }
    /* ticks from the axis to the parcel's marks */
    for (const [h, c] of [[S.lcl, [1, 1, 1, 0.5]], [S.el, [0.75, 0.6, 1, 0.6]]]) {
      if (h == null || h <= 0 || h > TOP_KM) continue;
      const i = Math.round((h / TOP_KM) * (N_GRID - 1));
      const pc = Number.isFinite(S.parcel[i]) ? S.parcel[i] : S.t[i];
      lines.push({ pts: [[0, h, 0], at(pc, h)], colour: st.dark ? c : [0.1, 0.1, 0.25, 0.5], width: 1.2, core: 1, dash: 0.25 });
    }
    dynLines.set(lines);

    /* wind arrows every km, flat, at the axis, pointing downwind */
    const tri = [];
    for (let h = 0.5; h < TOP_KM; h += 1) {
      const i = Math.round((h / TOP_KM) * (N_GRID - 1)), u = S.u[i], v = S.v[i], mph = Math.hypot(u, v) * 2.236936;
      if (mph < 1) continue;
      const len = Math.min(7, 0.7 + mph * 0.055), dx = u / Math.hypot(u, v), dz = -v / Math.hypot(u, v), px = -dz, pz = dx;
      const c = windInk(mph, 0.9), w = 0.16, hw = 0.5, hl = Math.min(1.3, len * 0.4);
      const tail = [-dx * len * 0.5, -dz * len * 0.5], neck = [dx * (len * 0.5 - hl), dz * (len * 0.5 - hl)], tip = [dx * len * 0.5, dz * len * 0.5];
      const P2 = (p, s) => [p[0] + px * s, h, p[1] + pz * s];
      const push = (...ps) => ps.forEach((p) => tri.push(...p, ...c));
      push(P2(tail, -w), P2(tail, w), P2(neck, w), P2(tail, -w), P2(neck, w), P2(neck, -w), P2(neck, -hw), P2(neck, hw), P2(tip, 0));
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, flatVb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tri), gl.DYNAMIC_DRAW);
    flatCount = tri.length / 7;

    /* streamers */
    const sd = [], r = rng(99);
    const per = st.phone ? 10 : 14;
    for (let h = 0.5; h < TOP_KM; h += 1) {
      const i = Math.round((h / TOP_KM) * (N_GRID - 1)), u = S.u[i], v = S.v[i], mph = Math.hypot(u, v) * 2.236936;
      const c = windInk(mph, st.dark ? 0.75 : 0.9);
      for (let k = 0; k < per; k++) sd.push(h, u, v, r(), ...c);
    }
    streams.set(new Float32Array(sd));

    /* cloud slices, where the air is saturated */
    st.sliceList = [];
    const stepI = st.phone ? 3 : 2;
    for (let i = 0; i < N_GRID; i += stepI) {
      const c = S.cloud[i];
      if (c > 0.06) { const h = (i * TOP_KM) / (N_GRID - 1); st.sliceList.push([h, Math.min(1, c), S.u[i], -S.v[i]]); }
    }
    if (st.sliceList.length > (st.phone ? 30 : 56)) st.sliceList = st.sliceList.filter((_, k) => k % 2 === 0);

    /* the convective cloud */
    st.puffList = buildPuffs(S);
  }

  function buildPuffs(S) {
    const out = [];
    const cape = S.cape ?? 0;
    if (S.lcl == null || S.el == null || cape < 15 || S.el - S.lcl < 0.4) return out;
    const r = rng(4242);
    const base = Math.max(0.2, S.lcl), top = Math.min(TOP_KM - 0.3, S.el);
    const strength = Math.min(1, cape / 1500);
    const deep = cape >= 250 && top - base > 4;
    const Rt = 0.7 + Math.sqrt(cape) / 26;              // the tower's radius, km
    const ad = upperWindDir(S);
    const ax = Math.cos(ad), az = Math.sin(ad);
    const fade = Math.min(1, (cape - 15) / 60);
    const tower = (cx, cz, R, b, t, rows, alpha) => {
      for (let j = 0; j < rows; j++) {
        const f = j / (rows - 1), h = b + (t - b) * f;
        const bulge = 0.75 + 0.35 * Math.sin(f * Math.PI * 0.9) - (deep ? 0.15 * f : 0);
        const tilt = f * f * Math.min(2.2, R * 0.5);        // leaning downwind with height
        const n = 5 + Math.round(R * 1.5);
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2 + r() * 0.8, rr = R * bulge * (0.35 + r() * 0.55);
          out.push([cx + Math.cos(a) * rr + ax * tilt, h + (r() - 0.5) * 0.3, cz + Math.sin(a) * rr + az * tilt, R * (0.55 + r() * 0.35), 0.35 + 0.65 * f, alpha]);
        }
      }
    };
    tower(0, 0, Rt, base, top, Math.max(6, Math.min(22, Math.round((top - base) / 0.45))), 0.92 * fade);
    if (deep) {
      /* the anvil, blown downwind, and the overshooting top */
      const Ra = Math.min(6.2, Rt * (1.3 + strength * 1.2) + 1);
      const n = st.phone ? 46 : 70;
      for (let k = 0; k < n; k++) {
        const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * Ra;
        const ex = Math.cos(a) * rr * 1.15 + ax * Ra * 0.45, ez = Math.sin(a) * rr * 0.9 + az * Ra * 0.45;
        const lift = (1 - rr / Ra) * 0.5;
        out.push([ex, top - 0.4 + lift + (r() - 0.5) * 0.35, ez, 0.9 + r() * 0.8, 0.85 + r() * 0.15, 0.85 * fade]);
      }
      for (let k = 0; k < 6; k++) out.push([ax * 0.4 + (r() - 0.5) * Rt * 0.6, top + 0.3 + r() * 0.6 * strength, az * 0.4 + (r() - 0.5) * Rt * 0.6, Rt * 0.5, 1, 0.9 * fade]);
      /* smaller towers around it */
      for (let m = 0; m < 4; m++) {
        const a = r() * Math.PI * 2, d = 5 + r() * 3;
        const tt = base + (top - base) * (0.25 + r() * 0.35);
        tower(Math.cos(a) * d, Math.sin(a) * d, Rt * (0.4 + r() * 0.25), base, tt, 6, 0.85 * fade);
      }
    } else {
      for (let m = 0; m < 5; m++) {
        const a = r() * Math.PI * 2, d = 3.5 + r() * 4.5;
        tower(Math.cos(a) * d, Math.sin(a) * d, Rt * (0.5 + r() * 0.4), base, base + (top - base) * (0.5 + r() * 0.5), 4, 0.85 * fade);
      }
    }
    return out;
  }

  /* ── camera ── */
  function camera(W, H, yaw = st.yaw) {
    const aspect = W / H, fov = (38 * Math.PI) / 180;
    const fit = Math.max(10.4 / Math.tan(fov / 2), 11.6 / (Math.tan(fov / 2) * aspect)) + 2;
    const dist = fit * st.zoom;
    const t = st.target;
    const eye = [t[0] + dist * Math.cos(st.pitch) * Math.sin(yaw), t[1] + dist * Math.sin(st.pitch), t[2] + dist * Math.cos(st.pitch) * Math.cos(yaw)];
    const view = lookAt(eye, t, [0, 1, 0]);
    const proj = perspective(fov, aspect, 0.5, 900);
    return { vp: mul(proj, view), eye, right: [view[0], view[4], view[8]], up: [view[1], view[5], view[9]], view };
  }

  function project(vp, p, W, H) {
    const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
    const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
    const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    return w <= 0 ? null : [((x / w) * 0.5 + 0.5) * W, (1 - ((y / w) * 0.5 + 0.5)) * H];
  }

  /* ── drawing ── */
  const colours = () => (st.dark
    ? { top: [0.012, 0.03, 0.07], bot: [0.04, 0.09, 0.17], glow: [0.04, 0.09, 0.18], bg: [0.035, 0.08, 0.15] }
    : { top: [0.62, 0.76, 0.9], bot: [0.93, 0.96, 0.99], glow: [0.06, 0.05, 0.02], bg: [0.9, 0.94, 0.98] });

  function draw(timeS, W, H, yaw) {
    const S = st.cur;
    gl.viewport(0, 0, W, H);
    const C = colours();
    const cam = camera(W, H, yaw);
    st.vp = cam.vp; st.eye = cam.eye; st.right = cam.right; st.up = cam.up;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(false);
    gl.useProgram(P.sky.p);
    gl.uniform3fv(P.sky.u.uTop, C.top); gl.uniform3fv(P.sky.u.uBot, C.bot); gl.uniform3fv(P.sky.u.uGlow, C.glow); gl.uniform1f(P.sky.u.uAspect, W / H);
    gl.bindVertexArray(skyVao); gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    const additive = () => gl.blendFunc(gl.ONE, st.dark ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    const over = () => gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const billboard = (pr) => { gl.uniformMatrix4fv(pr.u.uVP, false, cam.vp); gl.uniform3fv(pr.u.uRight, cam.right); gl.uniform3fv(pr.u.uUp, cam.up); };

    /* stars */
    if (st.dark) {
      gl.useProgram(P.glow.p); billboard(P.glow); additive();
      glows.set(starData); gl.bindVertexArray(glows.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, glows.count);
    }

    /* the ground */
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(P.terr.p);
    gl.uniformMatrix4fv(P.terr.u.uVP, false, cam.vp);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, imgTex); gl.uniform1i(P.terr.u.uImg, 2);
    gl.uniform1f(P.terr.u.uHasImg, hasImg); gl.uniform1f(P.terr.u.uDark, st.dark ? 1 : 0); gl.uniform1f(P.terr.u.uFade, terrFade);
    gl.uniform3fv(P.terr.u.uBg, C.bg);
    gl.bindVertexArray(terr.v); gl.drawElements(gl.TRIANGLES, terrCount, gl.UNSIGNED_INT, 0);
    gl.depthMask(false); gl.enable(gl.BLEND);
    if (!S) return cam;

    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, profTex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, noiseTex);
    const dk = st.dark ? 1 : 0;

    /* the column of air */
    additive();
    gl.useProgram(P.col.p);
    gl.uniformMatrix4fv(P.col.u.uVP, false, cam.vp); gl.uniform3fv(P.col.u.uEye, cam.eye); gl.uniform1i(P.col.u.uProf, 0);
    gl.uniform1f(P.col.u.uTime, timeS); gl.uniform1f(P.col.u.uDark, dk);
    gl.bindVertexArray(col.v); gl.drawElements(gl.TRIANGLES, col.count, gl.UNSIGNED_SHORT, 0);

    /* the sheet */
    over();
    gl.useProgram(P.sheet.p);
    gl.uniformMatrix4fv(P.sheet.u.uVP, false, cam.vp); gl.uniform1i(P.sheet.u.uProf, 0);
    gl.uniform1f(P.sheet.u.uLfc, S.lfc ?? 99); gl.uniform1f(P.sheet.u.uEl, S.el ?? -1); gl.uniform1f(P.sheet.u.uCape, (S.sbCape ?? 0) >= 10 ? 1 : 0);
    gl.uniform1f(P.sheet.u.uDark, dk); gl.uniform1f(P.sheet.u.uFade, 1);
    gl.bindVertexArray(sheet.v); gl.drawArrays(gl.TRIANGLE_STRIP, 0, N_GRID * 2);

    /* cloud slices, far to near */
    if (st.sliceList?.length) {
      const list = [...st.sliceList].sort((a, b) => Math.abs(cam.eye[1] - b[0]) - Math.abs(cam.eye[1] - a[0]));
      slices.set(new Float32Array(list.flat()));
      gl.useProgram(P.slice.p);
      gl.uniformMatrix4fv(P.slice.u.uVP, false, cam.vp); gl.uniform1f(P.slice.u.uR, 10.2); gl.uniform1i(P.slice.u.uNoise, 1);
      gl.uniform1f(P.slice.u.uTime, timeS); gl.uniform1f(P.slice.u.uDark, dk); gl.uniform1f(P.slice.u.uOpacity, st.phone ? 1.25 : 1);
      gl.bindVertexArray(slices.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, slices.count);
    }

    /* the convective cloud, far to near */
    if (st.puffList?.length) {
      const e = cam.eye;
      const list = st.puffList.map((p) => [p, (p[0] - e[0]) ** 2 + (p[1] - e[1]) ** 2 + (p[2] - e[2]) ** 2]).sort((a, b) => b[1] - a[1]);
      const d = new Float32Array(list.length * 6);
      list.forEach(([p], i) => d.set(p, i * 6));
      puffs.set(d);
      gl.useProgram(P.puff.p); billboard(P.puff);
      const sun = [0.5, 0.75, 0.35];
      const v = cam.view;
      gl.uniform3fv(P.puff.u.uSunV, [v[0] * sun[0] + v[4] * sun[1] + v[8] * sun[2], v[1] * sun[0] + v[5] * sun[1] + v[9] * sun[2], v[2] * sun[0] + v[6] * sun[1] + v[10] * sun[2]]);
      gl.uniform1i(P.puff.u.uNoise, 1); gl.uniform1f(P.puff.u.uDark, dk); gl.uniform1f(P.puff.u.uOpacity, 1);
      gl.bindVertexArray(puffs.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, puffs.count);
    }

    /* wind arrows and streamers */
    over();
    gl.useProgram(P.flat.p); gl.uniformMatrix4fv(P.flat.u.uVP, false, cam.vp);
    gl.bindVertexArray(flat.v); gl.drawArrays(gl.TRIANGLES, 0, flatCount);
    additive();
    gl.useProgram(P.stream.p); gl.uniformMatrix4fv(P.stream.u.uVP, false, cam.vp); gl.uniform3fv(P.stream.u.uEye, cam.eye); gl.uniform1f(P.stream.u.uTime, timeS);
    gl.bindVertexArray(streams.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, streams.count);

    /* lines: guides, then the profile */
    gl.useProgram(P.line.p);
    gl.uniformMatrix4fv(P.line.u.uVP, false, cam.vp); gl.uniform2f(P.line.u.uRes, W, H); gl.uniform1f(P.line.u.uPx, W / Math.max(1, st.W));
    gl.uniform1f(P.line.u.uDark, dk); gl.uniform1f(P.line.u.uTime, st.reducedMotion ? 0 : timeS);
    over();
    gl.bindVertexArray(staticLines.v); gl.drawElements(gl.TRIANGLES, staticLines.count, gl.UNSIGNED_INT, 0);
    additive();
    gl.bindVertexArray(dynLines.v); gl.drawElements(gl.TRIANGLES, dynLines.count, gl.UNSIGNED_INT, 0);

    /* glows: the place, the marks, the rising bubble */
    const g = [];
    g.push(0, 0.05, 0, 0.9, ...(st.dark ? [0.4, 0.75, 1, 1] : [0.1, 0.35, 0.8, 0.9]));
    const mark = (h, c, size = 0.42) => {
      if (h == null || h <= 0 || h >= TOP_KM) return;
      const i = Math.round((h / TOP_KM) * (N_GRID - 1));
      const pc = Number.isFinite(S.parcel[i]) ? S.parcel[i] : S.t[i];
      g.push(...at(pc, h), size, ...c);
    };
    mark(S.lcl, [1, 1, 1, 0.9]); mark(S.lfc, [1, 0.35, 0.35, 0.95]); mark(S.el, [0.7, 0.55, 1, 0.95]);
    /* the bubble: rises from the ground to the tops (or the cloud base), again and again */
    const valid = [];
    for (let i = 0; i < N_GRID; i++) if (Number.isFinite(S.parcel[i])) valid.push(i);
    if (valid.length > 2) {
      const topH = Math.min(TOP_KM - 0.2, (S.el ?? S.lcl ?? 2) + 0.2);
      const cyc = 7, f = st.reducedMotion ? 0.6 : (timeS % cyc) / cyc;
      const h = topH * (1 - (1 - f) ** 1.6);
      const i = Math.min(valid[valid.length - 1], Math.round((h / TOP_KM) * (N_GRID - 1)));
      const pc = Number.isFinite(S.parcel[i]) ? S.parcel[i] : S.t[i];
      const fadeIn = Math.min(1, f * 8) * (1 - Math.max(0, (f - 0.9) * 10));
      g.push(...at(pc, (i * TOP_KM) / (N_GRID - 1)), 0.75, ...(st.dark ? [1, 0.9, 0.7, 0.95 * fadeIn] : [0.9, 0.45, 0.1, 0.85 * fadeIn]));
    }
    glows.set(new Float32Array(g));
    gl.useProgram(P.glow.p); billboard(P.glow); additive();
    gl.bindVertexArray(glows.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, glows.count);
    gl.bindVertexArray(null);
    return cam;
  }

  /* labels in screen space (CSS px), for the overlay */
  function labels(cam, W, H, fmt) {
    const S = st.cur;
    if (!S) return [];
    const out = [];
    const L = (p, text, colour, align = 'left', weight = 700, size = 11) => { const q = project(cam.vp, p, W, H); if (q) out.push({ x: q[0], y: q[1], text, colour, align, weight, size }); };
    const ink = st.dark ? 'rgba(220,232,250,0.82)' : 'rgba(11,26,49,0.78)';
    /* heights on the ring at the screen's left */
    const rx = -cam.right[0], rz = -cam.right[2], rl = Math.hypot(rx, rz) || 1;
    for (let h = 0; h <= 14; h += 2) {
      const i = Math.round((h / TOP_KM) * (N_GRID - 1));
      L([(rx / rl) * RING_R, h, (rz / rl) * RING_R], h === 0 ? `Ground · ${Math.round(S.p[0])} hPa` : `${h} km · ${Math.round(S.p[i])} hPa`, ink, 'right', 650, 10.5);
    }
    /* temperature and dew point at a few heights */
    const fT = fmt?.temp || ((c) => `${Math.round(c)}°`);
    for (const hk of [0, 3, 6, 9]) {
      const i = Math.round((hk / TOP_KM) * (N_GRID - 1));
      const tP = at(S.t[i], hk), dP = at(S.td[i], hk);
      L(tP, fT(S.t[i]), st.dark ? '#ff8a8d' : '#b91c1c', 'left', 800, 12);
      if (hk <= 3 && Math.abs(S.t[i] - S.td[i]) > 3) L(dP, fT(S.td[i]), st.dark ? '#6ee7b7' : '#047857', 'right', 800, 12);
    }
    /* the 0 °C ring's label at its front, nearest the viewer */
    if (S.frz > 0.02) {
      const r = radiusOf(skewX(0, S.frz)), ex = cam.eye[0], ez = cam.eye[2], el = Math.hypot(ex, ez) || 1;
      const q = project(cam.vp, [(ex / el) * r, S.frz, (ez / el) * r], W, H);
      if (q) out.push({ x: q[0], y: q[1] + 14, text: `0 °C · ${S.frz.toFixed(1)} km`, colour: st.dark ? '#7cc4ff' : '#1d4ed8', align: 'center', weight: 800, size: 11.5 });
    }
    const pm = (h) => { const i = Math.round((h / TOP_KM) * (N_GRID - 1)); return at(Number.isFinite(S.parcel[i]) ? S.parcel[i] : S.t[i], h); };
    if (S.lcl != null && S.lcl > 0.05) L(pm(S.lcl), '  Cloud base', st.dark ? '#ffffff' : '#0b1a31', 'left', 800, 11);
    if (S.el != null && S.el < TOP_KM && (S.cape ?? 0) >= 15) L(pm(S.el), '  Tops', st.dark ? '#c4b5fd' : '#6d28d9', 'left', 800, 11);
    L([0, 0.1, -GROUND_R - 0.6], 'N', ink, 'center', 800, 12);
    return out;
  }

  /* ── the loop ── */
  let raf = 0, last = 0, simT = 0, running = false, dragging = false, idleSince = 0;
  const onFrameCbs = new Set();
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, last ? (now - last) / 1000 : 0);
    last = now;
    if (!st.reducedMotion) simT += dt;
    if (!st.reducedMotion && !dragging && now - idleSince > 3500) st.yaw += dt * 0.11;
    if (st.to) {
      const f = st.reducedMotion ? 1 : Math.min(1, (now - st.tweenAt) / st.tweenMs);
      const e = f < 0.5 ? 4 * f * f * f : 1 - (-2 * f + 2) ** 3 / 2;
      st.cur = mixState(st.from, st.to, e);
      dynamicGeometry(st.cur);
      if (f >= 1) { st.cur = st.to; st.from = null; st.to = null; }
    }
    if (terrFade < terrFadeTo) terrFade = Math.min(terrFadeTo, terrFade + dt * 1.8);
    const cam = draw(simT, canvas.width, canvas.height, st.yaw);
    for (const cb of onFrameCbs) cb(cam, simT);
  }

  const api = {
    gl, state: st,
    start() { if (!running) { running = true; last = 0; raf = requestAnimationFrame(frame); } },
    stop() { running = false; cancelAnimationFrame(raf); },
    onFrame(cb) { onFrameCbs.add(cb); return () => onFrameCbs.delete(cb); },
    resize(cssW, cssH, dpr) {
      st.W = cssW; st.H = cssH; st.dpr = dpr;
      canvas.width = Math.max(1, Math.round(cssW * dpr)); canvas.height = Math.max(1, Math.round(cssH * dpr));
    },
    setTheme(isDark) { st.dark = isDark; staticGeometry(); if (st.cur) dynamicGeometry(st.cur); },
    setReducedMotion(v) { st.reducedMotion = v; },
    setProfile(g, { animate = true } = {}) {
      const next = { ...g, anvil: 0 };
      if (!st.cur || !animate || st.reducedMotion) { st.cur = next; st.from = null; st.to = null; dynamicGeometry(next); return; }
      st.from = st.cur; st.to = next; st.tweenAt = performance.now();
    },
    /** the ground at the place: heights (m, a function of x, z km) and the imagery's UVs, or null for the plain disc */
    setGround(ground) {
      if (ground) {
        setTerrainMesh((x, z) => ground.heightAt(x, z) * EXAG, ground.uvAt);
        gl.bindTexture(gl.TEXTURE_2D, imgTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        if (ground.image) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ground.image);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          hasImg = 1;
        } else hasImg = 0;
      } else { setTerrainMesh(() => 0, (x, z) => [x, z]); hasImg = 0; }
      terrFade = 0; terrFadeTo = 1;
    },
    setDragging(v) { dragging = v; if (!v) idleSince = performance.now(); else idleSince = Infinity; },
    poke() { idleSince = performance.now(); },
    orbit(dx, dy) { st.yaw -= dx * 0.008; st.pitch = Math.max(-0.05, Math.min(1.3, st.pitch + dy * 0.006)); },
    zoomBy(f) { st.zoom = Math.max(0.42, Math.min(1.9, st.zoom * f)); },
    labels: (cam, W, H, fmt) => labels(cam, W, H, fmt),
    /** one frame drawn at a size (device px) and a yaw, for exports: returns the camera used */
    renderAt(W, H, yaw, t) {
      const ow = canvas.width, oh = canvas.height;
      canvas.width = W; canvas.height = H;
      const cam = draw(t ?? simT, W, H, yaw);
      return { cam, restore: () => { canvas.width = ow; canvas.height = oh; } };
    },
    get yaw() { return st.yaw; },
    get time() { return simT; },
    /* the context is left to the canvas (freed with it): forcing it lost would break a remount on the same canvas */
    destroy() { api.stop(); onFrameCbs.clear(); },
  };
  staticGeometry();
  return api;
}

/* ── the ground tile: AWS Terrain Tiles (terrarium heights) and Esri World Imagery ───────────── */
const TERRAIN = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const IMAGERY = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
const loadImg = (url) => new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = url; });

async function mosaic(urlOf, z, lat, lon, radiusKm) {
  const n = 2 ** z;
  const xt = ((lon + 180) / 360) * n;
  const yt = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
  const kmPerTile = (40075.016686 * Math.cos((lat * Math.PI) / 180)) / n;
  const span = radiusKm / kmPerTile;
  const x0 = Math.floor(xt - span), x1 = Math.floor(xt + span), y0 = Math.floor(yt - span), y1 = Math.floor(yt + span);
  const cv = document.createElement('canvas');
  cv.width = (x1 - x0 + 1) * 256; cv.height = (y1 - y0 + 1) * 256;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const jobs = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jobs.push(loadImg(urlOf(z, ((x % n) + n) % n, y)).then((im) => ctx.drawImage(im, (x - x0) * 256, (y - y0) * 256)));
  await Promise.all(jobs);
  const pxPerKm = 256 / kmPerTile;
  /* world x (east, km) and z (south, km) -> pixel in the mosaic */
  const toPx = (x, zz) => [(xt - x0) * 256 + x * pxPerKm, (yt - y0) * 256 + zz * pxPerKm];
  return { cv, ctx, toPx };
}

/** The ground at a place, or null when the tiles cannot be had. */
export async function loadGround(lat, lon) {
  if (Math.abs(lat) > 80) return null;
  const R = GROUND_R + 0.5;
  try {
    const [dem, img] = await Promise.all([
      mosaic(TERRAIN, 10, lat, lon, R),
      mosaic(IMAGERY, 11, lat, lon, R).catch(() => null),
    ]);
    const { data, width, height } = dem.ctx.getImageData(0, 0, dem.cv.width, dem.cv.height);
    const hAt = (px, py) => {
      const x = Math.max(0, Math.min(width - 1, Math.round(px))), y = Math.max(0, Math.min(height - 1, Math.round(py)));
      const k = (y * width + x) * 4;
      return Math.max(0, data[k] * 256 + data[k + 1] + data[k + 2] / 256 - 32768);
    };
    const c = dem.toPx(0, 0);
    const h0 = hAt(c[0], c[1]);
    let image = null, uvAt = (x, z) => [x, z];
    if (img) {
      /* the imagery cropped to the disc's square, at most 1024 px */
      const a = img.toPx(-R, -R), b = img.toPx(R, R);
      const side = Math.min(1024, Math.round(b[0] - a[0]));
      const out = document.createElement('canvas'); out.width = side; out.height = side;
      out.getContext('2d').drawImage(img.cv, a[0], a[1], b[0] - a[0], b[1] - a[1], 0, 0, side, side);
      image = out;
      uvAt = (x, z) => [(x + R) / (2 * R), (z + R) / (2 * R)];
    }
    return { heightAt: (x, z) => { const p = dem.toPx(x, z); return (hAt(p[0], p[1]) - h0) / 1000; }, uvAt, image, elevation: h0 };
  } catch {
    return null;
  }
}

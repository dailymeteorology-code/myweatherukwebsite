/* The live sky behind the Location page.

   A gradient for the weather and the sun's height (day, dawn, dusk, night), cross-faded when it
   changes, and one canvas on top for what moves: clouds drifting with the wind in two layers,
   stars, the sun's glow or the moon, rain slanting with the wind, snow, hail, fog banks, gusts,
   blown leaves and lightning. Everything comes from the hour being shown, so scrubbing through
   the forecast changes the sky.

   Nothing jumps. Every quantity (how hard it rains, snows or hails, the wind and the slant it
   gives the rain, the cloud cover and its shade, fog, stars, the sun's glow) glides to its new
   value over a second or two, drawn from particle pools made once for the window's size: heavier
   rain is more of the same drops, faster and longer, not a new set. The cloud shade cross-fades.

   Each weather has its own sky: a blizzard is a whiteout with snow driven sideways, torrential
   rain hangs sheets and spray, freezing rain is icy, a hot day shimmers, and a windy one races
   its clouds and blows leaves and gust streaks across. Wind changes every other sky too: the
   stronger it is, the more the rain slants and surges and the faster the clouds and snow go.

   Built to stay smooth: one canvas, sprites made once per tone (and shared by every sky on the
   page), each layer of streaks in a single path, the pixel ratio capped, nothing drawn while the
   tab is hidden, and a still picture for readers who ask their system for reduced motion.

   `contained` puts the sky inside its parent instead of behind the whole window (the home page's
   city cards): sized to the card, with clouds, drops and flakes scaled to it, drawn at about 30
   frames a second, and paused while the card is off screen. */
import React, { useEffect, useMemo, useRef, useState } from 'react';

const SKIES = {
  clear:    { day: ['#1C66C9', '#79BBF0'], dawn: ['#3B5994', '#F2A67C'], dusk: ['#2B3A70', '#EE8A5B'], night: ['#050B1E', '#1A2C55'] },
  partly:   { day: ['#2C68B2', '#91BADF'], dawn: ['#455C8B', '#E5A784'], dusk: ['#34426D', '#DB916F'], night: ['#0A1327', '#24334E'] },
  cloudy:   { day: ['#5B6F84', '#A0AFBF'], dawn: ['#5A6780', '#BFA599'], dusk: ['#48536A', '#B28E82'], night: ['#141B26', '#2D3745'] },
  rain:     { day: ['#435468', '#7C8C9C'], dawn: ['#445064', '#8B8490'], dusk: ['#3B4457', '#827880'], night: ['#0F151E', '#252F3E'] },
  torrent:  { day: ['#2C3846', '#56636F'], dawn: ['#2F3644', '#615B63'], dusk: ['#29303D', '#58525B'], night: ['#090D14', '#1B222C'] },
  freezing: { day: ['#4C6884', '#AFC4D8'], dawn: ['#52607F', '#C4B4B6'], dusk: ['#465374', '#B5A1A4'], night: ['#101A28', '#2E3C52'] },
  storm:    { day: ['#26303D', '#535D69'], dawn: ['#282E3B', '#5B545E'], dusk: ['#222834', '#534E58'], night: ['#080B11', '#1C222B'] },
  snow:     { day: ['#788BA0', '#CAD4DF'], dawn: ['#77839E', '#D5C1BB'], dusk: ['#68738E', '#C2A9A6'], night: ['#1D2632', '#445063'] },
  blizzard: { day: ['#8E9BAB', '#E3E8EE'], dawn: ['#8C94A7', '#DCCEC9'], dusk: ['#7C8498', '#CBB7B3'], night: ['#29323F', '#59636F'] },
  fog:      { day: ['#8B97A4', '#C7CED6'], dawn: ['#8A91A0', '#CFBBB0'], dusk: ['#78808F', '#BCA59B'], night: ['#252B34', '#454D58'] },
  windy:    { day: ['#356FB6', '#A2C6E4'], dawn: ['#4A5D8D', '#E3AA8C'], dusk: ['#37457A', '#DA9171'], night: ['#0A1428', '#28395A'] },
  hot:      { day: ['#1258B8', '#EBC48C'], dawn: ['#4A5A90', '#F7A86E'], dusk: ['#3A3A72', '#F08A52'], night: ['#0B1330', '#3B2E48'] },
};

export function skyGroup(cond) {
  if (cond === 'thunder' || cond === 'thunderShowers') return 'storm';
  if (cond === 'blizzard') return 'blizzard';
  if (cond === 'torrentialRain') return 'torrent';
  if (cond === 'freezingRain') return 'freezing';
  if (cond === 'windy') return 'windy';
  if (cond === 'hot') return 'hot';
  if (['snow', 'heavySnow', 'snowShowers', 'sleet', 'hail'].includes(cond)) return 'snow';
  if (['rain', 'heavyRain', 'showers', 'heavyShowers', 'lightRain', 'drizzle'].includes(cond)) return 'rain';
  if (cond === 'fog' || cond === 'mist') return 'fog';
  if (cond === 'cloudy' || cond === 'overcast') return 'cloudy';
  if (cond === 'partly' || cond === 'mostlyClear' || cond === 'mostlyCloudy') return 'partly';
  return 'clear';
}
export function skyPhase(sun, morning) {
  if (sun < -6) return 'night';
  if (sun < 7) return morning ? 'dawn' : 'dusk';
  return 'day';
}
/** how dark the sky is, 0 bright … 1 black (the page tints its glass with it) */
export function skyDarkness(cond, sun) {
  const g = skyGroup(cond);
  const base = { clear: 0.15, partly: 0.2, cloudy: 0.35, rain: 0.45, torrent: 0.62, freezing: 0.38, storm: 0.65, snow: 0.25, blizzard: 0.22, fog: 0.3, windy: 0.2, hot: 0.12 }[g];
  return sun < -6 ? Math.max(base, 0.7) : sun < 7 ? Math.max(base, 0.45) : base;
}

/** a whitish sky, on which white words are lost without darker glass under them: fog, snow or low cloud by day */
export const paleSky = (cond, sun) => sun >= -6 && ['fog', 'snow', 'blizzard', 'cloudy', 'freezing'].includes(skyGroup(cond));

/* what the weather puts in the sky, before smoothing: amounts 0…1 (rain can go a little over 1
   for torrential), the wind 0…1 with its slant, cloud cover and shade */
const RAINY = { drizzle: 0.25, lightRain: 0.5, rain: 2, heavyRain: 6, showers: 1.5, heavyShowers: 6, torrentialRain: 22, freezingRain: 1.5, thunder: 6, thunderShowers: 4, sleet: 1, hail: 3 };
const SNOWY = { snowShowers: 0.4, snow: 0.6, sleet: 0.35, heavySnow: 0.9, blizzard: 1 };
const BRIGHT = new Set(['clear', 'partly', 'hot', 'windy']);
function targetsOf(p) {
  const rate = p.rate > 0.05 ? p.rate : RAINY[p.cond] ?? 0;
  const raining = p.cond in RAINY;
  const towards = Math.sin(((p.wdir ?? 240) + 180) * (Math.PI / 180)) >= 0 ? 1 : -1;
  let wind = Math.min(1, (p.wind ?? 0) / 50);
  if (p.cond === 'windy') wind = Math.max(wind, 0.75);
  if (p.cond === 'blizzard') wind = Math.max(wind, 0.8);
  const night = p.phase === 'night';
  const dry = !raining && !(p.cond in SNOWY);
  return {
    rain: raining ? Math.min(1.25, Math.max(0.08, Math.sqrt(rate / 16))) : 0,
    drizzle: p.cond === 'drizzle' ? 1 : 0,
    snow: SNOWY[p.cond] ?? 0,
    hail: p.cond === 'hail' ? 1 : 0,
    fog: p.group === 'fog' ? (p.cond === 'fog' ? 1 : 0.6) : 0,
    white: p.cond === 'blizzard' ? 1 : p.cond === 'heavySnow' ? 0.35 : 0,
    storm: p.group === 'storm' ? 1 : 0,
    torrent: p.cond === 'torrentialRain' ? 1 : 0,
    freeze: p.cond === 'freezingRain' ? 1 : 0,
    heat: p.cond === 'hot' && !night ? 1 : 0,
    wind,
    windMph: Math.max(p.wind ?? 0, wind * 50),
    slant: Math.min(0.95, wind * 1.1) * towards,
    towards,
    /* leaves on a windy day: autumn's brown ones through October and November (in its showers too),
       a few green ones the rest of the year */
    leaves: (dry || (p.autumn && p.group === 'rain' && rate < 2)) && !night ? Math.max(0, Math.min(1, (wind * 50 - 18) / 26)) * (p.autumn ? 1 : 0.45) : 0,
    /* the page's own reckonings (LocationForecast.jsx skyExtras): a rainbow when the sun is low and out
       with showers about, the aurora on a clear night when the Kp is high enough here, and shooting
       stars on a clear night near a meteor shower's peak */
    rainbow: !night ? Math.max(0, Math.min(1, p.rainbow || 0)) : 0,
    aurora: night ? Math.max(0, Math.min(1, p.aurora || 0)) : 0,
    meteors: night ? Math.max(0, Math.min(1, p.meteors || 0)) : 0,
    cloud: p.group === 'clear' || p.group === 'hot' ? Math.min(p.cloud, 8) : p.cloud,       // a clear sky keeps one or two small clouds
    heavy: ['rain', 'torrent', 'freezing', 'storm', 'snow', 'blizzard', 'fog'].includes(p.group) || p.cloud > 85 ? 1 : 0,
    stars: night && BRIGHT.has(p.group) ? 1 : 0,
    glow: !night && BRIGHT.has(p.group) ? 1 : 0,
    moon: night && BRIGHT.has(p.group) ? 1 : 0,
    warm: p.phase !== 'day' && BRIGHT.has(p.group) ? 1 : 0,
  };
}
/* how fast each eases to its target (seconds to get most of the way) */
const TAU = { rain: 1.6, drizzle: 1.6, snow: 2, hail: 1.4, fog: 3, white: 2.5, storm: 1.5, torrent: 1.8, freeze: 2, heat: 3, wind: 2.5, windMph: 2.5, slant: 2, leaves: 2.5, cloud: 3, heavy: 3, stars: 2.5, glow: 2.5, moon: 2.5, warm: 2.5, rainbow: 4, aurora: 4, meteors: 2 };
const toneOf = (p) => (p.phase === 'night' ? 'night' : p.phase !== 'day' && BRIGHT.has(p.group) ? 'warm'
  : p.group === 'storm' || p.group === 'torrent' ? 'storm' : ['rain', 'freezing'].includes(p.group) ? 'dayDark'
    : ['cloudy', 'snow', 'blizzard', 'fog'].includes(p.group) ? 'dayGrey' : 'day');

/* ── sprites ──────────────────────────────────────────────────────────────── */
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
/* A soft cumulus. A few big rounded masses build the body (each a soft-edged disc, so overlaps
   add density smoothly instead of leaving ridges), small puffs roughen the top edge, then the
   whole cloud is shaded light on top and darker underneath, and blurred. */
function cloudSprite(seed, tone) {
  const W = 560, H = 260;
  const base = document.createElement('canvas');
  base.width = W; base.height = H;
  const g = base.getContext('2d'), r = rng(seed);
  const [lr, lg, lb] = tone.light, [sr, sg, sb] = tone.shade;
  const disc = (x, y, rad, a) => {
    const gr = g.createRadialGradient(x, y, rad * 0.2, x, y, rad);
    gr.addColorStop(0, `rgba(255,255,255,${a})`);
    gr.addColorStop(0.7, `rgba(255,255,255,${a * 0.75})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  };
  const masses = 5 + Math.floor(r() * 3);
  const tops = [];
  for (let i = 0; i < masses; i++) {
    const t = (i + 0.5) / masses;
    const hump = Math.sin(t * Math.PI);
    const x = 70 + t * (W - 140) + (r() - 0.5) * 30;
    const y = H - 72 - hump * 60;
    const rad = Math.min(52 + hump * 62 * (0.75 + r() * 0.45), H - 8 - y);   // never cut off by the canvas edge
    disc(x, y, rad, 0.85);
    tops.push([x, y - rad * 0.7, rad]);
  }
  for (let k = 0; k < 18; k++) {
    const [x, y, rad] = tops[Math.floor(r() * tops.length)];
    disc(x + (r() - 0.5) * rad * 1.2, Math.max(30, y + r() * rad * 0.3), rad * (0.28 + r() * 0.22), 0.6);
  }
  g.save();                                                 // a broad, low base: a squashed disc
  g.translate(W / 2, H - 80);
  g.scale(1, 0.32);
  disc(0, 0, W * 0.38, 0.5);
  g.restore();
  /* shade it: light on top, the shade colour underneath (only where there is cloud) */
  g.globalCompositeOperation = 'source-atop';
  const sh = g.createLinearGradient(0, 30, 0, H - 20);
  sh.addColorStop(0, `rgb(${lr},${lg},${lb})`);
  sh.addColorStop(0.55, `rgb(${(lr * 2 + sr) / 3 | 0},${(lg * 2 + sg) / 3 | 0},${(lb * 2 + sb) / 3 | 0})`);
  sh.addColorStop(1, `rgb(${sr},${sg},${sb})`);
  g.fillStyle = sh;
  g.fillRect(0, 0, W, H);
  /* soften (where the browser can filter a canvas) */
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const o = c.getContext('2d');
  if ('filter' in o) o.filter = 'blur(6px)';
  o.drawImage(base, 0, 0);
  return c;
}
function fogSprite() {
  const W = 900, H = 160, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.setTransform(1, 0, 0, H / W, 0, 0);                  // a circle squashed into a long, low bank
  const gr = g.createRadialGradient(W / 2, W / 2, 10, W / 2, W / 2, W / 2);
  gr.addColorStop(0, 'rgba(235,240,245,0.55)');
  gr.addColorStop(1, 'rgba(235,240,245,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, W, W);
  return c;
}
const TONES = {
  day: { light: [255, 255, 255], shade: [196, 208, 222] },
  dayGrey: { light: [226, 232, 239], shade: [150, 162, 176] },
  dayDark: { light: [170, 180, 192], shade: [98, 108, 122] },
  storm: { light: [128, 136, 148], shade: [58, 64, 76] },
  warm: { light: [255, 226, 210], shade: [176, 150, 160] },
  night: { light: [86, 96, 114], shade: [32, 38, 50] },
};

/* one set of sprites for the page: a card row of skies would otherwise blur sixty cloud canvases */
const SPRITES = {};
const spritesFor = (toneKey) => (SPRITES[toneKey] ||= [1, 2, 3, 4].map((s) => cloudSprite(s * 7919, TONES[toneKey])));
let FOG = null;
const fogOnce = () => (FOG ||= fogSprite());

const LEAF_COLOURS = ['#8A6D3B', '#A0522D', '#6B7F3A', '#C08A3E', '#7A5230'];
const GREEN_LEAVES = ['#5E7F34', '#6F8F3C', '#4F6E2B'];
/* development only: ?skystill=1 draws the sky still, straight at its targets (as for reduced motion),
   so a screenshot shows a new effect without waiting for it to ease in */
const STILL = !!import.meta.env?.DEV && typeof window !== 'undefined' && /[?&]skystill=1\b/.test(window.location.search);
/* autumn's leaves: from mid September to early December */
const isAutumn = (d = new Date()) => { const m = d.getMonth(), day = d.getDate(); return (m === 8 && day >= 15) || m === 9 || m === 10 || (m === 11 && day <= 10); };

/* the rainbow, drawn once for a window size: the primary bow (violet inside, red outside), a fainter
   secondary bow outside it with its colours reversed and the dark band between them, fading toward the
   ground. Centred low and to the left, away from the sun's glow on the right. */
function rainbowSprite(W, H) {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(W)); cv.height = Math.max(1, Math.round(H));
  const ctx = cv.getContext('2d');
  const cx = W * 0.3, cy = H * 1.02, R = Math.min(H * 0.82, W * 0.62 + H * 0.2), bw = R * 0.075;
  const bow = (r0, r1, stops, alpha) => {
    const g = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
    stops.forEach(([o, c]) => g.addColorStop(o, c.replace('A', alpha)));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r1, Math.PI, 2 * Math.PI); ctx.arc(cx, cy, r0, 2 * Math.PI, Math.PI, true); ctx.closePath(); ctx.fill();
  };
  const SPECTRUM = [[0, 'rgba(140,90,255,0)'], [0.12, 'rgba(140,90,255,A)'], [0.3, 'rgba(70,140,255,A)'], [0.48, 'rgba(70,220,120,A)'], [0.64, 'rgba(255,235,80,A)'], [0.8, 'rgba(255,150,60,A)'], [0.92, 'rgba(255,70,70,A)'], [1, 'rgba(255,70,70,0)']];
  bow(R - bw, R, SPECTRUM, 0.85);
  bow(R * 1.2, R * 1.2 + bw * 1.3, SPECTRUM.map(([o, c]) => [1 - o, c]).reverse(), 0.3);
  /* the sky inside the bow is a little brighter than outside it */
  const g = ctx.createRadialGradient(cx, cy, R * 0.5, cx, cy, R - bw);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,0.07)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, R - bw, Math.PI, 2 * Math.PI); ctx.closePath(); ctx.fill();
  /* fading to nothing toward the ground */
  ctx.globalCompositeOperation = 'destination-in';
  const f = ctx.createLinearGradient(0, cy - R * 1.3, 0, cy);
  f.addColorStop(0, 'rgba(0,0,0,1)'); f.addColorStop(0.55, 'rgba(0,0,0,0.85)'); f.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = f;
  ctx.fillRect(0, 0, W, H);
  return cv;
}

export default function SkyBackdrop({ cond = 'cloudy', sun = 30, morning = true, wind = 8, wdir = 240, rate = 0, cloud = 60, contained = false, rainbow = 0, aurora = 0, meteors = 0 }) {
  const group = skyGroup(cond);
  const phase = skyPhase(sun, morning);
  const [top, bottom] = SKIES[group][phase];
  const bg = `linear-gradient(180deg, ${top} 0%, ${bottom} 100%)`;

  /* the gradient: the new one fades in over the old, so a change of sky is never a cut */
  const [layers, setLayers] = useState([{ k: 0, bg }]);
  useEffect(() => {
    setLayers((ls) => (ls[ls.length - 1].bg === bg ? ls : [...ls.slice(-1), { k: ls[ls.length - 1].k + 1, bg }]));
  }, [bg]);

  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const params = useMemo(() => ({ cond, group, phase, wind, wdir, rate, cloud, rainbow, aurora, meteors, autumn: isAutumn() }),
    [cond, group, phase, wind, wdir, rate, cloud, rainbow, aurora, meteors]);
  const paramsRef = useRef(params);
  useEffect(() => { paramsRef.current = params; }, [params]);
  const stillRef = useRef(null);                           // reduced motion: draws a card's still sky again

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return undefined;
    const ctx = cv.getContext('2d');
    const reduce = STILL || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let W = 0, H = 0, dpr = 1, raf = 0, last = performance.now(), clock = 0, onScreen = true;
    const k = contained ? 0.6 : 1;                         // drop, flake and bolt size on a card
    const sp = contained ? 0.45 : 1;                       // and their speed
    const fog = fogOnce();
    /* the smoothed state: starts at the first weather's values, then eases */
    const cur = { ...targetsOf(paramsRef.current) };
    let tone = { from: toneOf(paramsRef.current), to: toneOf(paramsRef.current), mix: 1 };
    let pools = null;
    let flash = { a: 0, next: 4, bolt: null };
    let bowImg = null;                                     // the rainbow, made when first wanted for this size
    let shooting = { next: 3, list: [] };                  // shooting stars in flight
    /* white words cannot be read on the moon: it stands beside the page's big temperature, where there are none, however far down
       that is (27 Dec 2026: at a height of its own it sat behind the Compare and Edit buttons of whoever has saved places). In the
       page, not in the window, so it stays put when the page is scrolled; looked up twice a second, and it glides to a new place */
    const heroY = () => {
      const el = wrapRef.current?.parentElement?.querySelector('.lw-hero-temp');
      let y = el ? el.offsetHeight / 2 : 0;
      for (let e = el; e && e !== document.body; e = e.offsetParent) y += e.offsetTop;
      return Math.min(y, H * 0.6);                         // 0: there is none
    };
    const moonAt = { y: 0, to: 0, asked: -1e9, drawn: 0, found: false };
    const moonHeight = (now) => {
      let jump = reduce || now - moonAt.drawn > 3000;
      if (reduce || now - moonAt.asked > 500) {
        const y = heroY();
        jump ||= !moonAt.found;
        Object.assign(moonAt, { asked: now, found: y > 0, to: y || H * 0.13 });
      }
      moonAt.y = jump ? moonAt.to : moonAt.to + (moonAt.y - moonAt.to) * Math.exp(-(now - moonAt.drawn) / 500);
      moonAt.drawn = now;
      return moonAt.y;
    };

    const resize = () => {
      if (contained) {
        /* the resize watcher can fire once more as the page closes (17 Nov 2026: switching app tabs did) */
        if (!wrapRef.current) return;
        const r = wrapRef.current.getBoundingClientRect();
        W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
        dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      } else {
        dpr = Math.min(window.devicePixelRatio || 1, W > 900 ? 1.5 : 1.25);
        W = window.innerWidth; H = window.innerHeight;
      }
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      cv.style.width = `${W}px`; cv.style.height = `${H}px`;
      pools = makePools();
      bowImg = null;
    };
    /* every particle the sky can ever need, made once for this size; the weather only decides how
       many of each are drawn, so more rain is more of the same drops and nothing reshuffles */
    const makePools = () => {
      const area = contained ? Math.max(0.03, (W * H) / (1440 * 900)) : Math.min(1.6, Math.max(0.35, (W * H) / (1440 * 900)));
      const r = rng(Math.round(W + H * 3));
      const n = (x) => Math.max(1, Math.round(x * area));
      return {
        area,
        stars: Array.from({ length: contained ? Math.max(12, Math.round(420 * area)) : n(150) }, () => ({ x: r() * W, y: r() * H * 0.62, s: (0.5 + r() * 1.3) * (contained ? 0.8 : 1), ph: r() * 6.3, sp: 0.6 + r() * 1.8 })),
        clouds: Array.from({ length: contained ? 10 : 18 }, (_, i) => {
          const far = i % 3 !== 0;
          const pad = contained ? W * 0.6 : 300;
          return {
            i, far, a: 0, sprite: i % 4,
            sc: (far ? 0.55 + r() * 0.35 : 0.95 + r() * 0.6) * (contained ? Math.max(0.24, Math.min(0.55, W / 640)) : Math.max(0.7, Math.min(1.4, W / 1100))),
            x: r() * (W + pad * 2) - pad, yf: far ? r() * 0.32 : 0.04 + r() * 0.5, v: (far ? 0.45 : 1) * (0.7 + r() * 0.6),
          };
        }),
        near: Array.from({ length: n(760) }, () => ({ x: r() * W, y: r() * H, l: 0.7 + r() * 0.6, v: 0.8 + r() * 0.5 })),
        far: Array.from({ length: n(2300) }, () => ({ x: r() * W, y: r() * H, l: 0.6 + r() * 0.8, v: 0.5 + r() * 0.25 })),
        flakes: Array.from({ length: n(760) }, () => ({ x: r() * W, y: r() * H, s: (0.8 + r() * 2.9) * (contained ? 0.75 : 1), v: 0.7 + r() * 0.5, ph: r() * 6.3 })),
        stones: Array.from({ length: n(150) }, () => ({ x: r() * W, y: r() * H, l: (5 + r() * 6) * k, v: 0.8 + r() * 0.5, w: 1.6 + r() * 1.6 })),
        fogs: Array.from({ length: 5 }, (_, i) => ({ x: r() * W, y: H * (0.35 + i * 0.13), sc: (1 + r() * 0.8) * (contained ? 0.35 : 1), v: (6 + r() * 8) * (contained ? 0.4 : 1) })),
        gusts: Array.from({ length: n(34) }, () => ({ x: r() * W, y: r() * H, l: (80 + r() * 160) * k, v: 0.7 + r() * 0.6, ph: r() * 6.3, a: 0.4 + r() * 0.6 })),
        leaves: Array.from({ length: n(26) }, () => {
          const palette = isAutumn() ? LEAF_COLOURS : GREEN_LEAVES;
          return { x: r() * W, y: r() * H, s: (2.4 + r() * 2.4) * k, rot: r() * 6.3, spin: (r() - 0.5) * 9, v: 0.6 + r() * 0.8, ph: r() * 6.3, c: palette[Math.floor(r() * palette.length)] };
        }),
        splashes: Array.from({ length: n(140) }, () => ({ x: r() * W, y: H * (0.8 + r() * 0.2), t: r(), v: 1.4 + r() * 1.6 })),
        sheets: Array.from({ length: 5 }, () => ({ x: r() * W, w: (W * (0.12 + r() * 0.2)), v: 0.5 + r() * 0.5 })),
      };
    };

    const frame = (now) => {
      if (!onScreen) { raf = 0; return; }
      if (contained && !reduce && now - last < 32) { raf = requestAnimationFrame(frame); return; }   // ~30 fps on a card
      const p = paramsRef.current;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      clock += dt;
      /* ease every quantity toward this weather's value; reduced motion goes straight there */
      const tgt = targetsOf(p);
      for (const key of Object.keys(TAU)) cur[key] = reduce ? tgt[key] : cur[key] + (tgt[key] - cur[key]) * (1 - Math.exp(-dt / TAU[key]));
      cur.towards = tgt.towards;
      const tTone = toneOf(p);
      if (tTone !== tone.to) tone = { from: tone.mix >= 0.5 ? tone.to : tone.from, to: tTone, mix: 0 };
      tone.mix = reduce ? 1 : Math.min(1, tone.mix + dt / 2.2);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const P = pools;

      /* stars, then the sun's glow or the moon */
      if (cur.stars > 0.01) {
        ctx.fillStyle = '#ffffff';
        for (const s of P.stars) {
          ctx.globalAlpha = cur.stars * (0.35 + 0.5 * (0.5 + 0.5 * Math.sin(clock * s.sp + s.ph)));
          ctx.fillRect(s.x, s.y, s.s, s.s);
        }
        ctx.globalAlpha = 1;
      }
      if (cur.glow > 0.01) {
        const day = p.phase === 'day' && cur.warm < 0.5;
        const gx = W * 0.82, gy = H * (day ? 0.1 : 0.42), gr = Math.max(W, H) * (0.55 + 0.15 * cur.heat);
        const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        const w = cur.warm, ht = cur.heat;
        g.addColorStop(0, `rgba(255,${Math.round(250 - 36 * w - 30 * ht)},${Math.round(225 - 55 * w - 70 * ht)},${(0.5 + 0.05 * w + 0.15 * ht) * cur.glow})`);
        g.addColorStop(0.25, `rgba(255,${Math.round(245 - 55 * w - 40 * ht)},${Math.round(210 - 70 * w - 70 * ht)},${(0.14 + 0.04 * w + 0.1 * ht) * cur.glow})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      if (cur.moon > 0.01 && !contained) {          // a card's symbol already carries the moon
        const mx = W < 700 ? W - 44 : W * 0.8, my = moonHeight(now), mr = Math.max(16, Math.min(30, W / 50));
        ctx.globalAlpha = cur.moon;
        const g = ctx.createRadialGradient(mx, my, mr * 0.6, mx, my, mr * 6);
        g.addColorStop(0, 'rgba(220,230,255,0.22)');
        g.addColorStop(1, 'rgba(220,230,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(mx - mr * 6, my - mr * 6, mr * 12, mr * 12);
        ctx.fillStyle = 'rgba(244,246,255,0.92)';
        ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
      }

      /* the aurora: green curtains with violet tops, rippling slowly along the top of the sky, the
         stronger the Kp is above what this latitude needs */
      if (cur.aurora > 0.01 && !contained) {
        const A = cur.aurora;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const base = H * 0.4;
        for (let b = 0; b < 4; b++) {
          const amp = H * (0.03 + b * 0.012), len = H * (0.16 + 0.05 * b), lift = b * H * 0.03;
          const ph = clock * (0.1 + b * 0.04) + b * 1.7;
          const edge = (x) => base - lift + Math.sin(x * 0.0042 + ph) * amp + Math.sin(x * 0.011 - ph * 1.3) * amp * 0.4;
          ctx.beginPath();
          for (let x = -24; x <= W + 24; x += 16) { const y = edge(x); if (x === -24) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
          for (let x = W + 24; x >= -24; x -= 16) ctx.lineTo(x, edge(x) - len);
          ctx.closePath();
          const g = ctx.createLinearGradient(0, base - lift - len - amp * 1.4, 0, base - lift + amp);
          g.addColorStop(0, 'rgba(170,90,255,0)');
          g.addColorStop(0.42, `rgba(150,95,255,${(0.09 * A).toFixed(3)})`);
          g.addColorStop(0.8, `rgba(80,255,165,${(0.27 * A * (1 - b * 0.15)).toFixed(3)})`);
          g.addColorStop(1, 'rgba(80,255,165,0)');
          ctx.fillStyle = g;
          ctx.fill();
        }
        /* the curtains' folds: faint upright rays that drift along */
        ctx.lineWidth = 2;
        for (let x = 0; x < W; x += 9) {
          const w = 0.5 + 0.5 * Math.sin(x * 0.037 + clock * 0.35) * Math.sin(x * 0.011 - clock * 0.2);
          if (w < 0.25) continue;
          const y0 = base + Math.sin(x * 0.0042 + clock * 0.1) * H * 0.03;
          ctx.strokeStyle = `rgba(120,255,190,${(0.075 * A * w).toFixed(3)})`;
          ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 - H * (0.12 + 0.1 * w)); ctx.stroke();
        }
        ctx.restore();
      }

      /* shooting stars on a clear night near a meteor shower's peak: one every few seconds at the
         biggest showers, the odd one otherwise */
      if (cur.meteors > 0.02 && cur.stars > 0.3 && !reduce && !contained) {
        shooting.next -= dt;
        if (shooting.next <= 0) {
          const dir = Math.random() < 0.65 ? 1 : -1;
          shooting.list.push({ x: W * (0.1 + Math.random() * 0.75), y: H * (0.04 + Math.random() * 0.3), vx: dir * (420 + Math.random() * 300), vy: 170 + Math.random() * 150, age: 0, life: 0.55 + Math.random() * 0.5 });
          shooting.next = (3 + 22 * (1 - cur.meteors)) * (0.5 + Math.random());
        }
        ctx.lineCap = 'round';
        for (const m of shooting.list) {
          m.age += dt; m.x += m.vx * dt; m.y += m.vy * dt;
          const a = Math.sin(Math.PI * Math.min(1, m.age / m.life)) * cur.stars;
          const tx = m.x - m.vx * 0.14, ty = m.y - m.vy * 0.14;
          const g = ctx.createLinearGradient(tx, ty, m.x, m.y);
          g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, `rgba(255,255,255,${(0.9 * a).toFixed(3)})`);
          ctx.strokeStyle = g; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(m.x, m.y); ctx.stroke();
        }
        shooting.list = shooting.list.filter((m) => m.age < m.life);
      }

      /* clouds: as many as the cover asks for fade in or out, drifting downwind faster the windier
         it is, and their shade cross-fades */
      const towards = cur.towards;
      const drift = (6 + Math.min(70, cur.windMph) * 1.25) * towards * (contained ? 0.45 : 1);
      const showN = cur.cloud <= 1 ? 0 : Math.max(1, (0.5 + (cur.cloud / 100) * 15.5) * Math.min(1.3, P.area + 0.2));
      const spritesFrom = spritesFor(tone.from), spritesTo = spritesFor(tone.to);
      for (const far of [true, false]) {
        for (const c of P.clouds) {
          if (c.far !== far) continue;
          const want = c.i < showN ? (c.i + 1 <= showN ? 1 : showN - c.i) : 0;
          c.a += ((want * (cur.heavy > 0.5 ? 0.85 : far ? 0.55 : 0.85)) - c.a) * (reduce ? 1 : 1 - Math.exp(-dt / 2));
          const sc = c.sc * (1 + 0.3 * cur.heavy);
          const img = spritesTo[c.sprite];
          const w = img.width * sc * 0.62, h = img.height * sc * 0.62;
          c.x += drift * c.v * dt;
          if (towards > 0 && c.x > W + 40) c.x = -w - 40;
          if (towards < 0 && c.x < -w - 40) c.x = W + 40;
          if (c.a < 0.01) continue;
          const y = c.yf * H * (0.75 + 0.15 * cur.heavy);
          if (tone.mix < 1) { ctx.globalAlpha = c.a * (1 - tone.mix); ctx.drawImage(spritesFrom[c.sprite], c.x, y, w, h); }
          ctx.globalAlpha = c.a * tone.mix;
          ctx.drawImage(img, c.x, y, w, h);
        }
      }
      ctx.globalAlpha = 1;

      /* a rainbow, opposite the sun, when it is low and out with showers about */
      if (cur.rainbow > 0.01 && !contained) {
        bowImg ||= rainbowSprite(W, H);
        ctx.globalAlpha = Math.min(1, cur.rainbow) * (0.45 + 0.1 * Math.sin(clock * 0.3));
        ctx.drawImage(bowImg, 0, 0, W, H);
        ctx.globalAlpha = 1;
      }

      /* fog banks */
      if (cur.fog > 0.01) {
        ctx.globalAlpha = cur.fog;
        for (const f of P.fogs) {
          f.x += f.v * dt * towards;
          const w = fog.width * f.sc, h = fog.height * f.sc;
          if (f.x > W + w) f.x = -w;
          if (f.x < -w * 1.5) f.x = W;
          ctx.drawImage(fog, f.x - w / 2, f.y - h / 2, w, h);
        }
        ctx.globalAlpha = 1;
      }

      /* gust streaks: long pale lines racing downwind once the wind is strong */
      const gustA = Math.max(0, (cur.wind - 0.35) / 0.65) * (1 + cur.white);
      if (gustA > 0.01) {
        ctx.lineCap = 'round';
        ctx.lineWidth = 1.2 * k;
        ctx.strokeStyle = `rgba(255,255,255,${Math.min(0.26, 0.1 * gustA)})`;
        ctx.beginPath();
        const vx = (700 + 700 * cur.wind) * sp * towards;
        for (const g of P.gusts) {
          g.x += vx * g.v * dt;
          if (towards > 0 && g.x - g.l > W) { g.x = -Math.random() * W * 0.5; g.y = Math.random() * H; }
          if (towards < 0 && g.x + g.l < 0) { g.x = W + Math.random() * W * 0.5; g.y = Math.random() * H; }
          const wob = Math.sin(clock * 1.7 + g.ph) * 6 * k;
          ctx.moveTo(g.x, g.y + wob);
          ctx.quadraticCurveTo(g.x - (g.l / 2) * towards, g.y + wob - 5 * k, g.x - g.l * towards, g.y + wob);
        }
        ctx.stroke();
      }

      /* rain: a far curtain of fine streaks behind nearer, longer, brighter drops. The amount, speed,
         length and slant all follow the smoothed rain and wind, and the wind comes in surges */
      if (cur.rain > 0.005) {
        const R = cur.rain, Rc = Math.min(R, 1.2);
        const surge = 1 + 0.28 * cur.wind * Math.sin(clock * 0.9) * Math.sin(clock * 0.37 + 1);
        const slant = cur.slant * surge;
        const dz = cur.drizzle;
        const speed = (900 + 520 * Rc) * sp * (1 - 0.4 * dz) * (0.9 + 0.1 * surge);
        const frz = cur.freeze;
        const nearN = Math.floor(P.near.length * Math.min(1, 0.1 + 0.75 * R));
        const farN = Math.floor(P.far.length * Math.min(1, Math.max(0, (R - 0.12) * 1.05)));
        ctx.lineCap = 'round';
        const layer = (list, count, lenBase, lenGain, alpha, lw) => {
          ctx.strokeStyle = `rgba(${Math.round(210 - 10 * frz)},${Math.round(225 + 15 * frz)},${Math.round(245 + 10 * frz)},${alpha})`;
          ctx.lineWidth = lw;
          ctx.beginPath();
          for (let i = 0; i < count; i++) {
            const d = list[i];
            d.y += speed * d.v * dt;
            d.x += speed * d.v * dt * slant;
            if (d.y > H + 20) { d.y = -20 - Math.random() * 60; d.x = Math.random() * (W + 200) - 100; }
            if (d.x > W + 50) d.x -= W + 100;
            if (d.x < -50) d.x += W + 100;
            const len = (lenBase + lenGain * Rc) * k * d.l * (1 - 0.45 * dz);
            ctx.moveTo(d.x, d.y);
            ctx.lineTo(d.x - len * slant, d.y - len);
          }
          ctx.stroke();
        };
        if (farN > 0) layer(P.far, farN, 5, 10, 0.09 + 0.13 * Math.min(R, 1), 0.8);
        layer(P.near, nearN, 9, 22, (0.26 + 0.2 * Math.min(R, 1)) * (cur.storm > 0.5 ? 1.08 : 1), (1.15 + 0.25 * Math.min(R, 1)) * (1 - 0.3 * dz));

        /* torrential: hanging sheets sweeping downwind, spray kicked up along the bottom */
        if (cur.torrent > 0.01) {
          for (const s of P.sheets) {
            s.x += (60 + 160 * cur.wind) * s.v * dt * towards;
            if (s.x > W + s.w) s.x = -s.w; if (s.x < -s.w * 2) s.x = W;
            const g = ctx.createLinearGradient(s.x, 0, s.x + s.w, 0);
            g.addColorStop(0, 'rgba(210,222,238,0)'); g.addColorStop(0.5, `rgba(210,222,238,${0.07 * cur.torrent})`); g.addColorStop(1, 'rgba(210,222,238,0)');
            ctx.fillStyle = g;
            ctx.save(); ctx.transform(1, 0, -slant, 1, H * slant * 0.5, 0); ctx.fillRect(s.x, 0, s.w, H); ctx.restore();
          }
          ctx.strokeStyle = `rgba(225,235,250,${0.45 * cur.torrent})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          const nS = Math.floor(P.splashes.length * cur.torrent);
          for (let i = 0; i < nS; i++) {
            const s = P.splashes[i];
            s.t += dt * s.v;
            if (s.t > 1) { s.t = 0; s.x = Math.random() * W; s.y = H * (0.8 + Math.random() * 0.2); }
            const u = s.t, hgt = 9 * k * Math.sin(Math.PI * u), wd = 7 * k * u;
            ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - wd, s.y - hgt);
            ctx.moveTo(s.x, s.y); ctx.lineTo(s.x + wd, s.y - hgt);
          }
          ctx.stroke();
        }
        /* a downpour hangs spray low in the sky */
        if (R > 0.45) {
          const h0 = H * 0.35, a = Math.min(0.26, 0.1 + 0.16 * (R - 0.45) + 0.06 * cur.torrent);
          const g = ctx.createLinearGradient(0, h0, 0, H);
          g.addColorStop(0, 'rgba(200,212,228,0)');
          g.addColorStop(1, `rgba(200,212,228,${a.toFixed(3)})`);
          ctx.fillStyle = g;
          ctx.fillRect(0, h0, W, H - h0);
        }
        /* freezing rain: the edges ice over */
        if (frz > 0.01) {
          const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
          g.addColorStop(0, 'rgba(220,240,255,0)');
          g.addColorStop(1, `rgba(220,240,255,${0.22 * frz})`);
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, W, H);
        }
      }

      /* snow: drifting and swaying, nearer flakes bigger, brighter, faster; driven sideways by the
         wind, and in a blizzard nearly level and drawn as streaks */
      if (cur.snow > 0.005) {
        const n = Math.floor(P.flakes.length * Math.min(1, cur.snow));
        const push = cur.wind * 360 * towards * sp;
        for (let i = 0; i < n; i++) {
          const f = P.flakes[i];
          const near = f.s / 3.7;
          f.y += (30 + 55 * near) * f.v * dt * (contained ? 0.6 : 1) * (1 + 0.6 * cur.snow);
          f.x += (Math.sin(clock * 0.9 + f.ph) * (8 + 16 * near) * (1 - cur.wind) + drift * (0.3 + 0.5 * near) + push * (0.4 + 0.8 * near)) * dt;
          if (f.y > H + 10) { f.y = -10; f.x = Math.random() * W; }
          if (f.x > W + 10) f.x = -10;
          if (f.x < -10) f.x = W + 10;
        }
        const streak = Math.abs(push) > 120;
        for (const [lo, hi, alpha, glow] of [[0, 1.7, 0.45, 0], [1.7, 2.7, 0.75, 0], [2.7, 9, 0.95, 5]]) {
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const f = P.flakes[i];
            if (f.s < lo || f.s >= hi) continue;
            if (streak) { ctx.moveTo(f.x, f.y); ctx.lineTo(f.x - push * 0.025 * (0.4 + f.s / 3), f.y - 3 * k); }
            else { ctx.moveTo(f.x + f.s, f.y); ctx.arc(f.x, f.y, f.s, 0, Math.PI * 2); }
          }
          if (streak) { ctx.strokeStyle = `rgba(255,255,255,${alpha})`; ctx.lineWidth = Math.max(1.2, (lo + hi) / 2 * 0.9); ctx.lineCap = 'round'; ctx.stroke(); }
          else {
            ctx.fillStyle = `rgba(255,255,255,${alpha})`;
            if (glow) { ctx.shadowColor = 'rgba(255,255,255,0.85)'; ctx.shadowBlur = glow; }
            ctx.fill();
            ctx.shadowBlur = 0;
          }
        }
      }
      /* a whiteout: the air itself goes white */
      if (cur.white > 0.01) {
        ctx.fillStyle = `rgba(236,241,246,${0.2 * cur.white})`;
        ctx.fillRect(0, 0, W, H);
      }

      /* hail: hard white pellets, much faster than snow, short bright streaks down the wind */
      if (cur.hail > 0.01) {
        const n = Math.floor(P.stones.length * cur.hail);
        const slant = Math.min(0.35, cur.wind * 0.6) * towards;
        for (let i = 0; i < n; i++) {
          const s2 = P.stones[i];
          s2.y += 760 * s2.v * dt * sp;
          s2.x += 760 * s2.v * dt * slant * sp;
          if (s2.y > H + 12) { s2.y = -12 - Math.random() * 40; s2.x = Math.random() * (W + 200) - 100; }
          if (s2.x > W + 30) s2.x -= W + 60;
          if (s2.x < -30) s2.x += W + 60;
        }
        ctx.strokeStyle = `rgba(238,246,255,${0.92 * Math.min(1, cur.hail)})`;
        ctx.lineCap = 'round';
        for (const [lo, hi, lw] of [[0, 2.4, 2], [2.4, 9, 3]]) {
          ctx.lineWidth = lw;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const s2 = P.stones[i];
            if (s2.w < lo || s2.w >= hi) continue;
            ctx.moveTo(s2.x, s2.y);
            ctx.lineTo(s2.x - s2.l * slant, s2.y - s2.l);
          }
          ctx.stroke();
        }
      }

      /* blown leaves on a dry, windy day */
      if (cur.leaves > 0.01) {
        const n = Math.floor(P.leaves.length * cur.leaves);
        const vx = (220 + 520 * cur.wind) * sp * towards;
        for (let i = 0; i < n; i++) {
          const l = P.leaves[i];
          l.x += vx * l.v * dt;
          l.y += (Math.sin(clock * 2 + l.ph) * 50 + 18) * dt * sp;
          l.rot += l.spin * dt;
          if (towards > 0 && l.x > W + 20) { l.x = -20; l.y = Math.random() * H; }
          if (towards < 0 && l.x < -20) { l.x = W + 20; l.y = Math.random() * H; }
          if (l.y > H + 20) l.y = -20;
          ctx.save();
          ctx.translate(l.x, l.y); ctx.rotate(l.rot); ctx.scale(1, Math.abs(Math.sin(l.rot * 0.7)) * 0.7 + 0.3);
          ctx.globalAlpha = 0.8 * Math.min(1, cur.leaves * 1.5);
          ctx.fillStyle = l.c;
          ctx.beginPath(); ctx.ellipse(0, 0, l.s * 1.6, l.s * 0.75, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      }

      /* heat shimmer low over a hot day */
      if (cur.heat > 0.01) {
        const g = ctx.createLinearGradient(0, H * 0.55, 0, H);
        g.addColorStop(0, 'rgba(255,170,90,0)');
        g.addColorStop(1, `rgba(255,170,90,${0.14 * cur.heat})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, H * 0.55, W, H * 0.45);
        ctx.strokeStyle = `rgba(255,236,210,${0.07 * cur.heat})`;
        ctx.lineWidth = 2 * k;
        for (let b = 0; b < 4; b++) {
          const y0 = H * (0.72 + b * 0.07);
          ctx.beginPath();
          for (let x = 0; x <= W; x += 18) {
            const y = y0 + Math.sin(x * 0.02 + clock * (1.4 + b * 0.3)) * 3 * k;
            if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }

      /* lightning: a double flicker every few seconds, sometimes with a visible bolt */
      if (cur.storm > 0.3 && !reduce) {
        flash.next -= dt;
        if (flash.next <= 0) {
          flash = { a: 0.55, next: 3 + Math.random() * 7, bolt: Math.random() < 0.55 ? makeBolt(W, H) : null, age: 0 };
        }
        if (flash.a > 0.01) {
          flash.age = (flash.age || 0) + dt;
          const flick = flash.age < 0.08 || (flash.age > 0.14 && flash.age < 0.22) ? 1 : 0.35;
          ctx.fillStyle = `rgba(225,232,255,${flash.a * flick * 0.6 * cur.storm})`;
          ctx.fillRect(0, 0, W, H);
          if (flash.bolt && flash.age < 0.25) {
            ctx.strokeStyle = 'rgba(255,255,255,0.9)';
            ctx.lineWidth = 2;
            ctx.shadowColor = 'rgba(190,210,255,0.9)';
            ctx.shadowBlur = 18;
            ctx.beginPath();
            flash.bolt.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
            ctx.stroke();
            ctx.shadowBlur = 0;
          }
          flash.a *= Math.exp(-dt * 5);
        }
      }
      if (!reduce) raf = requestAnimationFrame(frame);
    };
    const makeBolt = (w, h) => {
      let x = w * (0.2 + Math.random() * 0.6), y = 0;
      const pts = [[x, y]];
      while (y < h * (0.45 + Math.random() * 0.25)) { y += (18 + Math.random() * 30) * k; x += (Math.random() - 0.5) * 50 * k; pts.push([x, y]); }
      return pts;
    };

    resize();
    const start = () => { if (!reduce && !raf && onScreen && !document.hidden) { last = performance.now() - 40; raf = requestAnimationFrame(frame); } };
    const onResize = () => { resize(); if (reduce) frame(performance.now()); };
    let ro = null, io = null;
    if (contained) {
      stillRef.current = reduce ? () => frame(performance.now()) : null;
      ro = new ResizeObserver(onResize);
      ro.observe(wrapRef.current);
      /* a card off screen stops drawing until it is scrolled back */
      io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; if (reduce) frame(performance.now()); else start(); });
      io.observe(wrapRef.current);
    } else {
      window.addEventListener('resize', onResize);
      /* a still sky is drawn again when the page has moved the temperature its moon stands beside */
      if (reduce) {
        ro = new ResizeObserver(() => { const y = heroY(); if (y && cur.moon > 0.01 && Math.abs(y - moonAt.y) > 2) frame(performance.now()); });
        ro.observe(wrapRef.current.parentElement);
      }
    }
    const onVis = () => {
      if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else start();
    };
    document.addEventListener('visibilitychange', onVis);
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect(); io?.disconnect();
      stillRef.current = null;
      if (!contained) window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [contained]);

  /* a reduced-motion reader still gets the new sky when the weather changes. A card draws its own again: it does not listen to the
     window (28 Dec 2026: the home page's cities kept the cloud they have while loading, sunny Rome and a clear Tokyo as well) */
  useEffect(() => {
    if (contained) stillRef.current?.();
    else if (STILL || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) window.dispatchEvent(new Event('resize'));
  }, [params, contained]);

  return (
    <div ref={wrapRef} aria-hidden="true" style={{ position: contained ? 'absolute' : 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none', overflow: 'hidden' }}>
      {layers.map((l, i) => (
        <div key={l.k} className={i ? 'lw-sky-in' : undefined} style={{ position: 'absolute', inset: 0, background: l.bg }} />
      ))}
      <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0 }} />
      {/* depth: a little darker at the very top and bottom, the way a real sky reads behind glass */}
      <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(0,0,0,0.18) 0%, rgba(0,0,0,0) 22%, rgba(0,0,0,0) 70%, rgba(0,0,0,0.22) 100%)' }} />
    </div>
  );
}

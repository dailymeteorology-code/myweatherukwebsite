/* Sky preview (admins only): every sky the Location page can show, on the live page. Made anew on 30 Dec 2026 (the user: "fix ... the sky
   preview so it is more clear"): the sky stands alone behind it, bright and without the page's shade, and each kind of weather is a small
   picture of its own sky at the time of day chosen, so that one can be found by looking. With the page back, the rain, snow and frost on
   the cards can be seen as well. The panel has a small size, only the name and the arrows, which a phone starts with, and can be put away
   altogether: an arrow at the edge of the screen brings it back. */
import { useImmersive } from '@/components/app/immersive';
import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Palette, Pause, Play, X } from 'lucide-react';
import { condLabel } from '@/lib/ukvLocation';
import { stills } from './scene/shared';

const GROUPS = [
  ['Sun and cloud', ['clear', 'mostlyClear', 'partly', 'mostlyCloudy', 'cloudy', 'overcast', 'hot', 'windy']],
  ['Rain', ['drizzle', 'lightRain', 'rain', 'heavyRain', 'torrentialRain', 'showers', 'heavyShowers', 'freezingRain']],
  ['Snow', ['snow', 'heavySnow', 'snowShowers', 'blizzard', 'sleet', 'hail']],
  ['Thunder and fog', ['thunder', 'thunderShowers', 'mist', 'fog']],
];
const CONDS = GROUPS.flatMap(([, list]) => list);
/* [key, label, sun elevation (degrees), morning] */
const TIMES = [['day', 'Day', 40, true], ['sunrise', 'Sunrise', 2, true], ['sunset', 'Sunset', 2, false], ['night', 'Night', -20, false]];
const RATE = { drizzle: 0.3, lightRain: 0.6, rain: 2, heavyRain: 8, torrentialRain: 24, showers: 2, heavyShowers: 6, thunder: 6, thunderShowers: 4, freezingRain: 1.5, sleet: 1, snow: 1, heavySnow: 3, snowShowers: 1, blizzard: 2.5, hail: 3 };
const CLOUD = { clear: 5, mostlyClear: 25, partly: 48, mostlyCloudy: 78, cloudy: 95, overcast: 100, fog: 100, mist: 70, hot: 5, windy: 55 };
/* the types that are wind themselves start windy; any other can be made windy with the slider */
const WIND = { windy: 44, blizzard: 38 };
const COLD = { snow: -1, heavySnow: -1, snowShowers: 0, blizzard: -4, freezingRain: -1, sleet: 1 }, SNOW = { snow: 1, heavySnow: 3, snowShowers: 1, blizzard: 2.5, sleet: 0.5 };

export const PREVIEW_START = { cond: 'clear', time: 'day', wind: 12, extras: {} };
/* what shows only when the weather calls for it: [key, label, when it can show] */
export const EXTRAS = [['rainbow', 'Rainbow', 'by day'], ['aurora', 'Aurora', 'at night'], ['lying', 'Snow on the ground', ''], ['frost', 'Hard frost', '']];

/** the backdrop's settings for a preview choice */
export function previewSky(p) {
  const t = TIMES.find((x) => x[0] === p.time) || TIMES[0], x = p.extras || {}, snow = SNOW[p.cond] || 0;
  return {
    cond: p.cond, sun: t[2], morning: t[3], wind: p.wind, wdir: 240, rate: RATE[p.cond] ?? 0, cloud: CLOUD[p.cond] ?? 92, snow,
    temp: x.frost ? -7 : COLD[p.cond] ?? 9, lying: x.lying ? 6 : 0, rainbow: x.rainbow ? 1 : 0, aurora: x.aurora ? 1 : 0, meteors: 0,
  };
}
/* the next one: every time of day for a weather type, then the next type */
function onwards(p) {
  const ti = TIMES.findIndex((t) => t[0] === p.time);
  if (ti < TIMES.length - 1) return { ...p, time: TIMES[ti + 1][0] };
  return { ...p, time: TIMES[0][0], cond: CONDS[(CONDS.indexOf(p.cond) + 1) % CONDS.length] };
}

export default function SkyPreview({ value, onChange, onClose, hidePage, onHidePage }) {
  useImmersive(); // the phone's tab bar steps away meanwhile
  const [playing, setPlaying] = useState(false), [pictures, setPictures] = useState({});
  const [small, setSmall] = useState(() => window.innerWidth < 768), [away, setAway] = useState(false);
  useEffect(() => {
    if (!playing) return undefined;
    const t = setInterval(() => onChange((v) => onwards(v)), 4500);
    return () => clearInterval(t);
  }, [playing, onChange]);
  const { time } = value, frost = !!value.extras?.frost, lying = !!value.extras?.lying;
  const list = useMemo(() => CONDS.map((cond) => previewSky({ cond, time, wind: WIND[cond] ?? 12, extras: { frost, lying } })), [time, frost, lying]);
  /* drawn four at a time, so that the panel opens at once */
  useEffect(() => {
    if (small || away) return undefined;                            // drawn only when they are to be seen
    let i = 0, on = true;
    const some = async () => {
      if (!on || i >= CONDS.length) return;
      const at = i, got = await stills(list.slice(i, i + 4), Date.now());
      if (!on) return;
      setPictures((had) => ({ ...had, ...Object.fromEntries(got.map((src, q) => [CONDS[at + q], src])) }));
      i += 4; setTimeout(some, 30);
    };
    some();
    return () => { on = false; };
  }, [list, small, away]);
  const pick = (cond) => { setPlaying(false); onChange((v) => ({ ...v, cond, wind: WIND[cond] ?? (WIND[v.cond] ? 12 : v.wind) })); };
  const step = (by) => pick(CONDS[(CONDS.indexOf(value.cond) + by + CONDS.length) % CONDS.length]);
  const day = time !== 'night', name = condLabel(value.cond, day, value.wind >= 25), when = (TIMES.find((x) => x[0] === time) || TIMES[0])[1];

  if (away) return <button type="button" className="lx-pv-out" onClick={() => setAway(false)} aria-label="Bring back the sky preview" title="Sky preview"><ChevronLeft size={22} /></button>;
  return (
    <aside className={`lx-pv${small ? ' is-small' : ''}`} role="dialog" aria-label="Sky preview">
      <header>
        <span><Palette size={14} />Sky preview</span>
        <div>
          <button type="button" className="lw-icon-btn" onClick={() => setSmall((s) => !s)} aria-expanded={!small} aria-label={small ? 'Show all the skies' : 'Make it smaller'} title={small ? 'Show all the skies' : 'Make it smaller'}>{small ? <ChevronUp size={17} /> : <ChevronDown size={17} />}</button>
          <button type="button" className="lw-icon-btn" onClick={() => setAway(true)} aria-label="Hide to the edge" title="Hide to the edge"><ChevronRight size={17} /></button>
          <button type="button" className="lw-icon-btn" onClick={onClose} aria-label="Close the sky preview" title="Close"><X size={16} /></button>
        </div>
      </header>
      <div className="lx-pv-now">
        <button type="button" className="lw-icon-btn" onClick={() => step(-1)} aria-label="The weather before"><ChevronLeft size={18} /></button>
        <div><b>{name}</b><small>{`${when}, wind ${value.wind} mph`}</small></div>
        <button type="button" className="lw-icon-btn" onClick={() => step(1)} aria-label="The next weather"><ChevronRight size={18} /></button>
      </div>
      {!small && <><div className="lw-seg lx-pv-seg" role="group" aria-label="Time of day">
        {TIMES.map(([k, l]) => <button key={k} type="button" aria-pressed={time === k} onClick={() => { setPlaying(false); onChange((v) => ({ ...v, time: k })); }}>{l}</button>)}
      </div>
      <div className="lw-seg lx-pv-seg" role="group" aria-label="What to show">
        <button type="button" aria-pressed={hidePage} onClick={() => onHidePage(true)}>Sky only</button>
        <button type="button" aria-pressed={!hidePage} onClick={() => onHidePage(false)}>With the page</button>
      </div>
      <div className="lx-pv-list">
        {GROUPS.map(([title, conds]) => (
          <section key={title} aria-label={title}>
            <h3>{title}</h3>
            <div className="lx-pv-grid">
              {conds.map((c) => (
                <button key={c} type="button" aria-pressed={value.cond === c} onClick={() => pick(c)}>
                  {pictures[c] ? <img src={pictures[c]} alt="" /> : <i />}
                  <span>{condLabel(c, day)}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
        <section aria-label="Extras">
          <h3>Extras</h3>
          <label className="lw-preview-wind"><span>Wind</span><input type="range" min="0" max="60" step="2" value={value.wind} onChange={(e) => onChange((v) => ({ ...v, wind: Number(e.target.value) }))} /><b>{value.wind} mph</b></label>
          <div className="lx-pv-extras">
            {EXTRAS.map(([k, l, only]) => (
              <button key={k} type="button" className="lw-chip" aria-pressed={!!value.extras?.[k]} onClick={() => onChange((v) => ({ ...v, extras: { ...(v.extras || {}), [k]: !v.extras?.[k] } }))}>{l}{only ? <small>{only}</small> : null}</button>
            ))}
          </div>
        </section>
      </div>
      <button type="button" className="lw-chip lx-pv-play" aria-pressed={playing} onClick={() => setPlaying((p) => !p)}>{playing ? <Pause size={14} /> : <Play size={14} />}{playing ? 'Stop' : 'Play through all'}</button></>}
    </aside>
  );
}

/* The Ensemble view's graphs of a place (10 Dec 2026, the user: "add trends and ensemble graphs for lots of
   variables like fog density and snow depth"): for each field the ensemble publishes, every member through the run
   with the control, the average and the spread of the members as two bands, or (Chance) how many of the members
   are past a threshold at each time: the chance of a frost, of a wet day, of fog, of snow lying... One card a
   field, any number of them; "Chances through the run" puts their chances on one graph. Each card downloads as a
   picture, a GIF or a video. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Minus, Plus, X } from 'lucide-react';
import { ENS_FIELDS, ENS_INFO, chanceOf, chanceWords, loadPoint, spread, whoHas } from '@/lib/ensembleData';
import GraphCanvas from './GraphCanvas';
import { SaveButton, SaveRow, loadLogo } from './save';
import { dayWords, drawChance, drawExportFrame, drawPlume, drawReadout, fmtNum, palette, whenWords } from './draw';

const HOUR = 3600e3;
export const PLACES = [['London', 51.51, -0.13], ['Cardiff', 51.48, -3.18], ['Birmingham', 52.48, -1.9], ['Manchester', 53.48, -2.24], ['Belfast', 54.6, -5.93], ['Edinburgh', 55.95, -3.19], ['Aberdeen', 57.15, -2.1]];
export const SOURCE = { mwuk_ens: 'MyWeatherUK', short_ens: 'MyWeatherUK', ecmwf_ens: 'ECMWF open data', aifs_ens: 'ECMWF open data', gefs: 'NOAA open data on AWS', icon_eps: 'DWD open data' };
const TREND_COLOURS = ['#0A6FDB', '#E4572E', '#2BAE66', '#8E44AD', '#F2A81D', '#17A2B8', '#D6336C', '#6C757D'];
export const placeName = (pin) => (pin.name === 'The place pressed' ? `${Math.abs(pin.lat).toFixed(2)}°${pin.lat >= 0 ? 'N' : 'S'} ${Math.abs(pin.lon).toFixed(2)}°${pin.lon >= 0 ? 'E' : 'W'}` : pin.name);

/* every member's value at the place, for each field shown: loaded (and asked again while the run is coming in) */
function usePoints(E, run, fields, pin, on) {
  const [got, setGot] = useState({});
  const key = E && run ? `${E.id}|${run.run}|${pin.lat}|${pin.lon}` : '';
  const keyRef = useRef(key);
  useEffect(() => { if (keyRef.current !== key) { keyRef.current = key; setGot({}); } }, [key]);
  const want = fields.join(',');
  useEffect(() => {
    if (!key || !on) return undefined;
    const ac = new AbortController(), timers = [];
    fields.forEach((f, n) => {
      const load = () => loadPoint(E.id, run.run, f, pin.lat, pin.lon, ac.signal).then((j) => {
        setGot((o) => ({ ...o, [f]: j }));
        if (j.state !== 'complete') timers.push(setTimeout(load, j.members?.length ? 30000 : 6000));
      }).catch((e) => {
        if (e.name === 'AbortError') return;
        setGot((o) => ({ ...o, [f]: { error: e.message } }));
        timers.push(setTimeout(load, 20000));
      });
      timers.push(setTimeout(load, 300 + n * 250));            // a moment apart: the server reads one place at a time
    });
    return () => { ac.abort(); timers.forEach(clearTimeout); };
  }, [key, want, on]);   // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}

/* a point's members as a graph: the average of the control and every member, and their spread */
function plumeOf(j) {
  if (!j?.members?.length || !j.times?.length) return null;
  const n = j.times.length;
  const mean = j.times.map((_, i) => {
    const v = j.members.map((m) => m[i]).concat(j.control ? [j.control[i]] : []).filter((x) => x != null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  });
  return { times: j.times, steps: j.steps, members: j.members, control: j.control, mean, spread: spread(j.members.concat(j.control ? [j.control] : []), n) };
}

export default function Graphs({ t, phone, E, list, units, run, steps, nowMs, who, pin, setPin, shown, setShown, setts, setSetts, onTime, active }) {
  const P = palette(!!t.light, t.accent);
  const have = (E?.fields || []).filter((f) => ENS_FIELDS[f]);
  const fields = shown.filter((f) => have.includes(f));
  const points = usePoints(E, run, fields, pin, active);
  const [hover, setHover] = useState({});
  const [saving, setSaving] = useState(null);                  // the card whose downloads are open
  const unitOf = (f) => units?.[f]?.unit || '';
  const name = ENS_INFO[E.id]?.name || E.id;
  const runText = `run ${dayWords(Date.parse(run.run))} ${String(new Date(run.run).getUTCHours()).padStart(2, '0')}Z`;
  const setOf = (f) => ({ mode: 'members', dir: ENS_FIELDS[f].chance.dir, thr: ENS_FIELDS[f].chance.thr, ...setts[f] });
  const setSet = (f, ch) => setSetts((o) => ({ ...o, [f]: { ...setOf(f), ...o[f], ...ch } }));
  const plumes = useMemo(() => Object.fromEntries(fields.map((f) => [f, plumeOf(points[f])])), [points, fields.join(',')]);   // eslint-disable-line react-hooks/exhaustive-deps

  /* the time nearest the map's, when it is within the graph */
  const nearest = (times) => {
    if (!times?.length) return null;
    let b = 0;
    for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - nowMs) < Math.abs(times[b] - nowMs)) b = i;
    return Math.abs(times[b] - nowMs) < 4 * HOUR ? b : null;
  };
  const readout = (f, g, i, unit) => {
    const F = ENS_FIELDS[f], s = setOf(f);
    if (i == null) return 'Point at the graph, or drag along it, to read the members at a time.';
    if (s.mode === 'chance') {
      const pct = chanceOf(g.members, g.control, g.times.length, s.thr, s.dir)[i];
      const tot = g.members.filter((m) => m[i] != null).length + (g.control?.[i] != null ? 1 : 0);
      return `${whenWords(g.times[i])} · ${pct == null ? 'no member has it' : `${Math.round(pct)}% (${Math.round((pct / 100) * tot)} of ${tot})`}`;
    }
    const v = g.members.map((m) => m[i]).filter((x) => x != null).sort((a, b) => a - b);
    if (!v.length) return `${whenWords(g.times[i])}: no member has it here.`;
    const d = F.digits;
    return `${whenWords(g.times[i])} · average ${fmtNum(g.mean[i], unit, d)} · middle half ${fmtNum(g.spread.p25[i], '', d)} to ${fmtNum(g.spread.p75[i], unit, d)} · lowest ${fmtNum(v[0], unit, d)} · highest ${fmtNum(v[v.length - 1], unit, d)}${g.control ? ` · control ${fmtNum(g.control[i], unit, d)}` : ''}${typeof who === 'number' ? ` · member ${who} ${fmtNum(g.members[who - 1]?.[i], unit, d)}` : ''}`;
  };

  /* a card's download: the graph in the frame of a download, stepping through the times */
  const makeSave = (f) => async (job) => {
    const g = plumes[f];
    if (!g) return null;
    const logo = await loadLogo();
    const s = setOf(f), unit = unitOf(f), F = ENS_FIELDS[f];
    const chance = s.mode === 'chance' ? chanceOf(g.members, g.control, g.times.length, s.thr, s.dir) : null;
    const title = chance ? `${chanceWords(f, s.thr, s.dir, unit)} at ${placeName(pin)}` : `${F.name} at ${placeName(pin)}`;
    const sub = `${name} · ${runText} · ${chance ? `${g.members.length + (g.control ? 1 : 0)} members` : `every member${g.control ? ', the control run' : ''} and the average; shaded: the middle half and the middle 80% of the members`}`;
    const n = g.times.length;
    return {
      name: `MyWeatherUK_ensemble_${E.id}_${run.run.slice(0, 13).replace(/[-:T]/g, '')}Z_${f}${chance ? `_chance_${s.dir}${s.thr}` : ''}_${placeName(pin).replace(/[^A-Za-z0-9]+/g, '')}`,
      W: 1600, H: 1000, gifScale: 0.6, count: n, hold: n > 40 ? 160 : 260,
      still: null,
      render: (i, ctx, W, H) => {
        const anim = job !== 'png';
        drawExportFrame(ctx, W, H, { logo, title, sub, light: !!t.light, accent: t.accent, source: `Data: ${SOURCE[E.id] || 'open data'}`,
          when: anim ? whenWords(g.times[i]) : `${dayWords(g.times[0])} to ${dayWords(g.times[n - 1])}` }, (c, box, PP, u) => {
          const gbox = { x: box.x, y: box.y, w: box.w, h: box.h - 40 * u };
          if (chance) drawChance(c, gbox, { times: g.times, pct: chance }, PP, { s: 1.6 * u, upto: anim ? i : null, cursor: anim ? i : null });
          else drawPlume(c, gbox, { ...g, unit }, PP, { s: 1.6 * u, upto: anim ? i : null, cursor: anim ? i : null });
          if (anim) drawReadout(c, box, readout(f, g, i, unit).replace(/ · middle half/, ' · middle half'), PP, 1.5 * u);
          else drawReadout(c, box, chance ? 'The share of the members past the line at each time.' : 'Each thin line is one member; the bold line is their average; the dashed line the control run.', PP, 1.5 * u);
        });
      },
    };
  };

  const addable = have.filter((f) => !fields.includes(f));
  const lacking = Object.keys(ENS_FIELDS).filter((f) => !have.includes(f) && whoHas(list, f).length);
  const trendFields = fields.filter((f) => plumes[f]);

  return (
    <>
      <div className="ens-card">
        <div className="ensx-head"><h3>{`Graphs for ${placeName(pin)}`}</h3></div>
        <p>Every member of the ensemble through the run. Press the map to move the place, or pick one:</p>
        <div className="ens-places">
          {PLACES.map(([n, lat, lon]) => <button key={n} type="button" className={pin.name === n ? 'is-on' : ''} onClick={() => setPin({ name: n, lat, lon })}>{n}</button>)}
        </div>
        {addable.length > 0 && (
          <>
            <div className="ensx-sub">Add a graph</div>
            <div className="ens-places">
              {addable.map((f) => <button key={f} type="button" onClick={() => setShown((o) => [...o, f])}><Plus size={12} style={{ verticalAlign: '-2px', marginRight: 3 }} />{ENS_FIELDS[f].short || ENS_FIELDS[f].name}</button>)}
            </div>
          </>
        )}
        {lacking.length > 0 && (
          <p className="ensx-fine">{`Not in ${name}'s open data:`}{lacking.map((f, i) => <span key={f}>{' '}<span>{(ENS_FIELDS[f].short || ENS_FIELDS[f].name).toLowerCase()}</span>{` (${whoHas(list, f).join(', ')})${i < lacking.length - 1 ? ';' : '.'}`}</span>)}</p>
        )}
      </div>

      {fields.map((f) => {
        const F = ENS_FIELDS[f], s = setOf(f), unit = unitOf(f), j = points[f], g = plumes[f];
        const chance = g && s.mode === 'chance' ? chanceOf(g.members, g.control, g.times.length, s.thr, s.dir) : null;
        const hi = hover[f] ?? (g ? nearest(g.times) : null);
        return (
          <div key={f} className="ens-card">
            <div className="ensx-head">
              <span className="mdb-badge ensx-badge" aria-hidden="true"><img src={`/icons/wx/${F.icon}.svg`} alt="" draggable={false} /></span>
              <h3>{s.mode === 'chance' ? chanceWords(f, s.thr, s.dir, unit) : F.name}</h3>
              <SaveButton on={saving === f} onClick={() => setSaving((o) => (o === f ? null : f))} />
              <button type="button" className="ensx-icon" aria-label={`Remove the ${F.name.toLowerCase()} graph`} title="Remove this graph" onClick={() => setShown((o) => o.filter((x) => x !== f))}><X size={15} /></button>
            </div>
            <div className="ensx-seg" role="tablist" aria-label="What the graph shows">
              {[['members', 'Members'], ['chance', 'Chance']].map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={s.mode === k} className={s.mode === k ? 'is-on' : ''} onClick={() => setSet(f, { mode: k })}>{l}</button>
              ))}
            </div>
            {s.mode === 'chance' && (
              <div className="ensx-thr">
                <div className="ensx-seg is-small">
                  {[['above', '≥ at or above'], ['below', '≤ at or below']].map(([k, l]) => <button key={k} type="button" aria-pressed={s.dir === k} className={s.dir === k ? 'is-on' : ''} onClick={() => setSet(f, { dir: k })}>{phone ? l.slice(0, 1) : l}</button>)}
                </div>
                <div className="ensx-num">
                  <button type="button" aria-label="Lower" onClick={() => setSet(f, { thr: Math.round(Math.max(F.chance.min, s.thr - F.chance.step) * 100) / 100 })}><Minus size={13} /></button>
                  <b>{`${s.thr} ${unit}`}</b>
                  <button type="button" aria-label="Higher" onClick={() => setSet(f, { thr: Math.round(Math.min(F.chance.max, s.thr + F.chance.step) * 100) / 100 })}><Plus size={13} /></button>
                </div>
              </div>
            )}
            {saving === f && <SaveRow make={makeSave(f)} onClose={() => setSaving(null)} note="An animation draws the graph time by time; a picture, the whole run." />}
            {!j ? <p className="ensx-wait"><Loader2 size={13} className="animate-spin" />Reading every member here…</p>
              : j.error ? <p className="ensx-wait">{j.error}</p>
                : !g ? <p className="ensx-wait">{`The server is fetching this field's members: ${j.done || 0} of ${j.total || steps.length} times ready.`}</p>
                  : (
                    <>
                      <GraphCanvas height={phone ? 190 : 210} label={F.name}
                        deps={[g, chance, who, nowMs, hover[f], P.light, unit]}
                        draw={(ctx, box) => (chance ? drawChance(ctx, box, { times: g.times, pct: chance }, P, { cursor: hover[f], nowMs })
                          : drawPlume(ctx, box, { ...g, unit, floor: ['precip_6h', 'precip_24h', 'snow_24h', 'snow_depth', 'cape', 'tcc', 'lcc', 'vis', 'wind', 'gust', 'frzl', 'pw'].includes(f) ? 0 : null }, P, { who, cursor: hover[f], nowMs }))}
                        onHover={(i) => setHover((o) => ({ ...o, [f]: i }))} onPick={(i) => onTime(g.steps[i])} />
                      <div className="ens-read">{readout(f, g, hi, unit)}</div>
                      {s.mode === 'members' ? (
                        <div className="ens-legend">
                          <span><i className="ensx-key is-band" />Middle half · middle 80%</span>
                          <span><i className="ensx-key" style={{ background: P.accent, height: 3 }} />Average</span>
                          {g.control && <span><i className="ensx-key is-dash" />Control run</span>}
                          <span><i className="ensx-key" style={{ background: 'hsla(200,70%,55%,0.7)', height: 1 }} />Each member</span>
                        </div>
                      ) : <div className="ens-legend"><span>{`Out of ${g.members.length + (g.control ? 1 : 0)}: the members${g.control ? ' and the control run' : ''}.`}</span></div>}
                      {j.state !== 'complete' && <p className="ensx-fine">{`Still coming in: ${j.done || g.times.length} of ${j.total || steps.length} times so far.`}</p>}
                    </>
                  )}
          </div>
        );
      })}

      {trendFields.length > 0 && (() => {
        const lines = trendFields.map((f, k) => {
          const g = plumes[f], s = setOf(f);
          return { f, g, colour: TREND_COLOURS[k % TREND_COLOURS.length], pct: chanceOf(g.members, g.control, g.times.length, s.thr, s.dir), words: chanceWords(f, s.thr, s.dir, unitOf(f)) };
        });
        const times = lines.reduce((a, l) => (l.g.times.length > a.length ? l.g.times : a), []);
        const at = (l, i) => { const k = l.g.times.indexOf(times[i]); return k < 0 ? null : l.pct[k]; };
        const drawAll = (ctx, box, PP, o) => {
          const A = drawChance(ctx, box, { times, pct: times.map(() => null) }, PP, o);
          if (!A) return null;
          ctx.save(); ctx.lineWidth = 2.4 * (o.s || 1); ctx.lineJoin = 'round';
          for (const l of lines) {
            ctx.strokeStyle = l.colour; ctx.beginPath();
            let pen = false;
            times.forEach((ms, i) => {
              if (o.upto != null && i > o.upto) return;
              const v = at(l, i);
              if (v == null) { pen = false; return; }
              if (pen) ctx.lineTo(A.X(ms), A.Y(v)); else { ctx.moveTo(A.X(ms), A.Y(v)); pen = true; }
            });
            ctx.stroke();
          }
          ctx.restore();
          return A;
        };
        const hi = hover.__trend ?? nearest(times);
        const makeTrend = async (job) => {
          const logo = await loadLogo();
          const n = times.length;
          return {
            name: `MyWeatherUK_ensemble_${E.id}_${run.run.slice(0, 13).replace(/[-:T]/g, '')}Z_chances_${placeName(pin).replace(/[^A-Za-z0-9]+/g, '')}`,
            W: 1600, H: 1000, gifScale: 0.6, count: n, hold: n > 40 ? 160 : 260,
            render: (i, ctx, W, H) => {
              const anim = job !== 'png';
              drawExportFrame(ctx, W, H, { logo, title: `Chances through the run at ${placeName(pin)}`, sub: `${name} · ${runText} · the share of the members past each line`,
                light: !!t.light, accent: t.accent, source: `Data: ${SOURCE[E.id] || 'open data'}`, when: anim ? whenWords(times[i]) : `${dayWords(times[0])} to ${dayWords(times[n - 1])}` }, (c, box, PP, u) => {
                const kh = 30 * u * Math.ceil(lines.length / 2);
                drawAll(c, { x: box.x, y: box.y, w: box.w, h: box.h - kh - 10 * u }, PP, { s: 1.6 * u, upto: anim ? i : null, cursor: anim ? i : null });
                lines.forEach((l, k) => {
                  const x = box.x + (k % 2) * (box.w / 2), y = box.y + box.h - kh + Math.floor(k / 2) * 30 * u + 18 * u;
                  c.fillStyle = l.colour; c.fillRect(x, y - 10 * u, 22 * u, 5 * u);
                  const v = anim ? at(l, i) : null;
                  c.font = `620 ${16 * u}px Inter, sans-serif`; c.fillStyle = PP.ink; c.textAlign = 'left';
                  c.fillText(`${l.words}${anim ? `: ${v == null ? 'none' : `${Math.round(v)}%`}` : ''}`.slice(0, 80), x + 30 * u, y);
                });
              });
            },
          };
        };
        return (
          <div className="ens-card">
            <div className="ensx-head">
              <h3>Chances through the run</h3>
              <SaveButton on={saving === '__trend'} onClick={() => setSaving((o) => (o === '__trend' ? null : '__trend'))} />
            </div>
            <p>{`Each graph's chance on one: the share of the members past its line. Change a line in its card's Chance.`}</p>
            {saving === '__trend' && <SaveRow make={makeTrend} onClose={() => setSaving(null)} />}
            <GraphCanvas height={phone ? 180 : 200} label="Chances through the run" deps={[lines, hover.__trend, nowMs, P.light]}
              draw={(ctx, box) => drawAll(ctx, box, P, { cursor: hover.__trend, nowMs })}
              onHover={(i) => setHover((o) => ({ ...o, __trend: i }))} onPick={(i) => { const l = lines[0]; const k = l.g.times.indexOf(times[i]); if (k >= 0) onTime(l.g.steps[k]); }} />
            <div className="ens-read">{hi == null ? 'Point at the graph to read the chances at a time.' : `${whenWords(times[hi])}`}</div>
            <div className="ensx-trends">
              {lines.map((l) => {
                const v = hi == null ? null : at(l, hi);
                return <div key={l.f}><i style={{ background: l.colour }} /><span>{l.words}</span><b>{hi == null ? '' : v == null ? '–' : `${Math.round(v)}%`}</b></div>;
              })}
            </div>
          </div>
        );
      })()}
    </>
  );
}

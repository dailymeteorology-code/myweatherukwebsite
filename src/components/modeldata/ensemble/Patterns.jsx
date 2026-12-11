/* "Most likely patterns" (10 Dec 2026, at the user's request, from a picture of a pressure-regimes panel; built
   in the site's own look): every member of NOAA GEFS, ECMWF ENS and ECMWF AIFS ENS, every day, matched to one of
   seven weather patterns over the North Atlantic and Europe (tools/modeldata/mdata/regimes.py, from 30 years of
   reanalysis). Shown: the pattern most of the members have on the day picked, with their average map; and a bar a
   day of how the members split between the patterns (press a day to pick it). The 'i' says what each pattern is
   and what it means for the UK's weather. */
import React, { useEffect, useMemo, useState } from 'react';
import { Info, Loader2, X } from 'lucide-react';
import { ENS_INFO, MIXED_LOOK, REGIME_LOOK, loadRegimes } from '@/lib/ensembleData';
import GraphCanvas from './GraphCanvas';
import { SaveButton, SaveRow, loadLogo } from './save';
import { ANOMALY_KEY, drawExportFrame, drawPatternMap, drawShare, palette } from './draw';
import { dateWords } from '@/lib/dateFmt';

const SOURCES = [['all', 'All together'], ['ecmwf_ens', 'ECMWF ENS'], ['aifs_ens', 'AIFS ENS'], ['gefs', 'GEFS']];
const FALLBACK = ['#2f6fe0', '#16a3a3', '#e0a21b', '#7a4fd0', '#d64545', '#3aa655', '#e06aa8'];
const dayName = (date) => dateWords(Date.parse(`${date}T12:00:00Z`), 'en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const dayShort = (date) => dateWords(Date.parse(`${date}T12:00:00Z`), 'en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
const runShort = (iso) => `${String(new Date(iso).getUTCHours()).padStart(2, '0')}Z ${dateWords(Date.parse(iso), 'en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')}`;

/** Each pattern's colour, name and words, in the order of the data's list (the last: Mixed). */
export function looks(names) {
  const out = (names || []).map((n, i) => ({ key: n.key, name: n.name, colour: REGIME_LOOK[n.key]?.colour || FALLBACK[i % FALLBACK.length], ...REGIME_LOOK[n.key] , nameShort: n.name }));
  out.push({ key: 'mixed', ...MIXED_LOOK, nameShort: MIXED_LOOK.name });
  return out;
}

export default function Patterns({ t, phone, list, lines, nowMs, onDay, active }) {
  const P = palette(!!t.light, t.accent);
  const [src, setSrc] = useState('all');
  const [data, setData] = useState(null);
  const [sel, setSel] = useState(null);                       // the day picked (its date), null: the map's
  const [pick, setPick] = useState(null);                     // a pattern picked in the key, null: the most likely
  const [info, setInfo] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!active) return undefined;
    const ac = new AbortController();
    let timer = 0;
    const load = () => loadRegimes(src, null, ac.signal).then((j) => {
      setData({ ...j, src });
      if (j.state !== 'ready') timer = setTimeout(load, j.days?.length ? 60000 : 15000);
    }).catch((e) => { if (e.name !== 'AbortError') { setData({ error: e.message, src }); timer = setTimeout(load, 30000); } });
    load();
    return () => { ac.abort(); clearTimeout(timer); };
  }, [src, active]);
  const d = data && data.src === src ? data : null;
  const L = useMemo(() => looks(d?.names), [d?.names]);
  const days = d?.days || [];
  const mapDate = new Date(nowMs).toISOString().slice(0, 10);
  const di = Math.max(0, days.findIndex((x) => x.date === (sel || mapDate)));
  const day = days[di];
  const order = day ? day.counts.map((c, i) => [c, i]).filter(([c]) => c > 0).sort((a, b) => b[0] - a[0]) : [];
  const shownI = pick != null && day?.z?.[pick] ? pick : day?.top;
  const pct = (i) => (day ? Math.round((100 * day.counts[i]) / day.n) : 0);
  const parts = d?.parts || [];
  const total = parts.reduce((n, p) => n + (p.members || 0), 0);
  const srcLabel = (k, l) => {
    if (k === 'all') return total && src === 'all' ? `${l} · ${total}` : l;
    const p = parts.find((x) => x.ens === k);
    return p?.members && src === k ? `${l} · ${p.members}` : l;
  };
  const mapOf = (dd, i) => ({ grid: d.grid, z: dd.z[i] || dd.z.all, normal: dd.normal, p: dd.p ? dd.p[i] || dd.p.all : null, lines, key: `${src}|${dd.date}|${i}|${d.parts?.map((p) => p.run).join(',')}` });

  /* the whole panel as a download: the map and its pattern on the left, the bars on the right; an animation a day at a time */
  const makeSave = async (job) => {
    if (!days.length) return null;
    const logo = await loadLogo();
    const who = parts.filter((p) => p.members).map((p) => `${ENS_INFO[p.ens]?.name} ${runShort(p.run)} (${p.members})`).join(', ');
    return {
      name: `MyWeatherUK_ensemble_patterns_${src}_${days[0].date}`,
      W: 1600, H: 1000, gifScale: 0.6, count: days.length, hold: 900, still: di,
      render: (i, ctx, W, H) => {
        const dd = days[i], top = dd.top;
        drawExportFrame(ctx, W, H, { logo, title: 'Most likely weather patterns', sub: `${who} · ${dd.n} members`, light: !!t.light, accent: t.accent,
          source: 'Patterns: MyWeatherUK, from NCEP/NCAR Reanalysis 1991-2020 · Data: NOAA and ECMWF open data', when: dayName(dd.date) }, (c, box, PP, u) => {
          const lw = box.w * 0.46, gap = 34 * u;
          c.textAlign = 'left'; c.textBaseline = 'alphabetic';
          c.fillStyle = L[top].colour; c.beginPath(); c.arc(box.x + 11 * u, box.y + 18 * u, 10 * u, 0, 6.2832); c.fill();
          c.font = `780 ${32 * u}px Inter, sans-serif`; c.fillStyle = PP.ink; c.fillText(L[top].name, box.x + 30 * u, box.y + 30 * u);
          c.font = `620 ${21 * u}px Inter, sans-serif`; c.fillStyle = PP.ink2;
          c.fillText(`${Math.round((100 * dd.counts[top]) / dd.n)}% of the members · ${dd.counts[top]} of ${dd.n}`, box.x, box.y + 64 * u);
          const mb = { x: box.x, y: box.y + 82 * u, w: lw, h: box.h - 82 * u - 40 * u };
          const res = drawPatternMap(c, mb, mapOf(dd, top), PP, { s: 1.6 * u });
          c.font = `560 ${15 * u}px Inter, sans-serif`; c.fillStyle = PP.ink2;
          c.fillText(`Colours: 500 hPa height above (red) or below (blue) normal · lines: ${res?.lines === 'pressure' ? 'sea-level pressure (hPa)' : '500 hPa height (dam)'}`.slice(0, 96), box.x, box.y + box.h - 12 * u);
          const rb = { x: box.x + lw + gap, y: box.y, w: box.w - lw - gap, h: box.h - 130 * u };
          c.font = `720 ${20 * u}px Inter, sans-serif`; c.fillStyle = PP.ink; c.fillText('Share of the members, day by day', rb.x, rb.y + 22 * u);
          drawShare(c, { x: rb.x, y: rb.y + 36 * u, w: rb.w, h: rb.h - 36 * u }, { days: days.map((x) => ({ ms: Date.parse(`${x.date}T12:00:00Z`), n: x.n, counts: x.counts })), colours: L.map((x) => x.colour), sel: i }, PP,
            { s: 1.5 * u, upto: job === 'png' ? null : i });
          /* the key: each pattern and its share on the day shown */
          L.forEach((x, k) => {
            const col = k % 2, row = Math.floor(k / 2);
            const kx = rb.x + col * (rb.w / 2), ky = rb.y + rb.h + 26 * u + row * 25 * u;
            c.fillStyle = x.colour; c.fillRect(kx, ky - 12 * u, 14 * u, 14 * u);
            c.font = `600 ${15 * u}px Inter, sans-serif`; c.fillStyle = PP.ink;
            c.fillText(`${x.nameShort}: ${Math.round((100 * dd.counts[k]) / dd.n)}%`, kx + 22 * u, ky);
          });
        });
      },
    };
  };

  return (
    <>
      <div className="ens-card">
        <div className="ensx-head">
          <h3>Most likely weather patterns</h3>
          <button type="button" className={`ensx-icon${info ? ' is-on' : ''}`} aria-pressed={info} aria-label="What the weather patterns are" title="What the weather patterns are" onClick={() => setInfo((o) => !o)}><Info size={15} /></button>
          <SaveButton on={saving} onClick={() => setSaving((o) => !o)} />
        </div>
        <div className="ensx-seg" role="tablist" aria-label="Which ensembles">
          {SOURCES.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={src === k} className={src === k ? 'is-on' : ''} onClick={() => { setSrc(k); setPick(null); }}>{srcLabel(k, l)}</button>)}
        </div>
        {saving && <SaveRow make={makeSave} onClose={() => setSaving(false)} note="An animation goes a day at a time; a picture shows the day picked." />}
        {!d ? <p className="ensx-wait"><Loader2 size={13} className="animate-spin" />Loading the patterns…</p>
          : d.error ? <p className="ensx-wait">{d.error}</p>
            : !days.length ? (
              <p className="ensx-wait">{d.state === 'unavailable' ? 'The patterns are not ready for these ensembles yet.' : 'Working out the patterns: the members’ 500 hPa height is being fetched. The first time for a run takes a few minutes.'}
                {parts.filter((p) => p.state === 'making').map((p) => ` ${ENS_INFO[p.ens]?.name}: ${p.done} of ${p.total} times.`).join('')}</p>
            ) : (
              <>
                <div className="ensx-top">
                  <i style={{ background: L[shownI]?.colour }} />
                  <div>
                    <small>{pick != null && pick !== day.top ? `Picked in the key · ${dayName(day.date)}` : `Most likely · ${dayName(day.date)}`}</small>
                    <b>{L[shownI]?.name}</b>
                    <span>{`${pct(shownI)}% of the members · ${day.counts[shownI]} of ${day.n}`}</span>
                  </div>
                </div>
                <GraphCanvas height={phone ? 210 : 230} label={`The members' average map: ${L[shownI]?.name}`} deps={[d, day, shownI, P.light, lines]}
                  draw={(ctx, box) => { drawPatternMap(ctx, box, mapOf(day, shownI), P, {}); return null; }} />
                <div className="ensx-anom">
                  <span>Lower than normal</span>
                  <i style={{ background: `linear-gradient(90deg, ${ANOMALY_KEY.map(([, c]) => `rgb(${c.join(',')})`).join(', ')})` }} />
                  <span>Higher</span>
                </div>
                <p className="ensx-fine">{`The average of the ${day.counts[shownI]} members with this pattern: colours, how far the 500 hPa height (about 5.5 km up) is from normal for the time of year; lines, ${day.p ? 'their sea-level pressure (hPa)' : 'the 500 hPa height (dam)'}.`}</p>
                {order.length > 1 && (
                  <p className="ensx-also">{`Also: ${order.filter(([, i]) => i !== shownI).slice(0, 3).map(([c, i]) => `${L[i].name} ${Math.round((100 * c) / day.n)}%`).join(' · ')}`}</p>
                )}
              </>
            )}
      </div>
      {info && (
        <div className="ens-card ens-info">
          <div className="ensx-head"><h3>What the weather patterns are</h3><button type="button" className="ensx-icon" aria-label="Close" onClick={() => setInfo(false)}><X size={15} /></button></div>
          <h4>What it is</h4>
          <p>The flow of air over the North Atlantic and Europe tends to settle into one of a handful of shapes for days or weeks at a time. Each member of the ensembles, each day, is matched to the nearest of seven such patterns, worked out from 30 years of past weather (NCEP/NCAR Reanalysis, 1991 to 2020). A day like none of them is “Mixed or unclear”.</p>
          <h4>How to read it</h4>
          <p>The bars show, day by day, how many of the members have each pattern: one colour filling a bar means they agree; many colours mean the pattern is still open. Press a day to see the pattern most members have then, and the average map of those members. Press a pattern in the key to see its map instead.</p>
          <h4>Why it matters for the UK</h4>
          <p>The pattern sets the type of weather for days at a time: whether Atlantic storms come straight at us, or high pressure sits nearby and blocks them, and whether our air comes from the mild ocean or the cold continent. It can be seen in the ensembles a week or two ahead, long before the details of rain or snow can.</p>
          {L.map((x) => (
            <div key={x.key} className="ensx-reg">
              <h4><i style={{ background: x.colour }} />{x.name}</h4>
              {x.looks && <p>{x.looks}</p>}
              {x.uk && <p><b>For the UK: </b>{x.uk}</p>}
            </div>
          ))}
          <h4>Where it comes from</h4>
          <p>{`NOAA GEFS (31 members with its control), ECMWF ENS (50) and ECMWF AIFS ENS (50), their newest long runs: each member's 500 hPa height at 00 and 12 UTC, averaged over the day. DWD ICON-EU-EPS is left out: it covers Europe only, not Greenland and the western Atlantic where half of these patterns sit. The Met Office's ensemble is not open data.${d?.mixed != null ? ` In the 30 years the patterns were made from, ${Math.round(d.mixed * 100)}% of days were “Mixed or unclear”.` : ''}`}</p>
        </div>
      )}
      {days.length > 0 && (
        <div className="ens-card">
          <div className="ensx-head"><h3>Share of the members, day by day</h3></div>
          <p>{`Press a day to pick it. ${parts.filter((p) => p.members).map((p) => `${ENS_INFO[p.ens]?.name} ${runShort(p.run)}`).join(' · ')}`}</p>
          {parts.some((p) => p.state === 'older' || p.state === 'growing' || p.state === 'making') && (
            <p className="ensx-fine">{parts.filter((p) => p.state !== 'ready').map((p) => (p.state === 'older' ? `${ENS_INFO[p.ens]?.name}: its run before, while the ${runShort(p.newer)} is worked out` : p.state === 'growing' ? `${ENS_INFO[p.ens]?.name}: still coming in` : p.state === 'making' ? `${ENS_INFO[p.ens]?.name}: being worked out` : `${ENS_INFO[p.ens]?.name}: not available`)).join(' · ')}</p>
          )}
          <GraphCanvas height={phone ? 170 : 190} label="The share of the members with each pattern, day by day" deps={[d, di, P.light]}
            draw={(ctx, box) => drawShare(ctx, box, { days: days.map((x) => ({ ms: Date.parse(`${x.date}T12:00:00Z`), n: x.n, counts: x.counts })), colours: L.map((x) => x.colour), sel: di }, P, {})}
            onPick={(i) => { setSel(days[i].date); setPick(null); onDay?.(days[i].date); }} />
          <div className="ensx-keys">
            {L.map((x, k) => (
              <button key={x.key} type="button" aria-pressed={shownI === k} className={shownI === k ? 'is-on' : ''} disabled={!day?.z?.[k]}
                title={day?.z?.[k] ? `See the map of the members with ${x.name.toLowerCase()}` : 'Too few members have it this day for a map'}
                onClick={() => setPick((o) => (o === k ? null : k))}>
                <i style={{ background: x.colour }} />{x.nameShort}<b>{day ? `${pct(k)}%` : ''}</b>
              </button>
            ))}
          </div>
          <p className="ensx-fine">{`Showing ${dayShort(day.date)}. Days after the shortest of the runs are left out when they are put together.`}</p>
        </div>
      )}
    </>
  );
}

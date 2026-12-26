/* TCM V3's lightning check (26 December 2026): the strikes of the day on the map over that day's risk areas, and how many of them fell
   where there was a risk. Both are the page's own: the strikes of both networks from the site's archive (strikeOverlay.jsx), and the
   areas as the map above paints them. Until then the check listened to one network by itself and drew other, smaller areas: it had 89
   strikes on a day when the map above had 193. When lightning should reach a place is for the Lightning page's warnings to say. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Flame, Image as ImageIcon, Map as MapIcon, X, Zap } from 'lucide-react';
import TCMLeafletBase, { MapNote } from '@/components/tcm/TCMLeafletBase';
import { Act } from '@/components/tcm/stormFrame';
import { StrikeMarks, useStormStrikes } from '@/components/tcm/strikeOverlay';
import { levelOfScore } from '@/components/tcm/v3View';
import { dayLong } from '@/components/frost/frostModel';
import { LINE, paint, ready } from '@/lib/outlookPaint';
import { V3_LOOK } from '@/lib/stormLooks';
import { projectorTransform, SHADES, strikeWords } from '@/lib/stormStrikes';

/* a canvas as large as the map, sharp on a fine screen; `draw` gets its context, its size and how fine it is */
function Sheet({ projector, draw, on }) {
  const ref = useRef(null), { x: w, y: h } = projector.size, k = Math.min(2, window.devicePixelRatio || 1), W = Math.round(w * k), H = Math.round(h * k);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    if (on) draw(ctx, projectorTransform(projector.project), W, H, k);
  }, [projector, draw, on, W, H, k]);
  return <canvas ref={ref} width={W} height={H} style={{ position: 'absolute', inset: 0, width: w, height: h }} aria-hidden="true" />;
}

/* where most strikes fell: each a soft spot, and together brighter */
const SPOT = 15;
function heat(ctx, S, T, W, H, k) {
  const r = Math.round(SPOT * k), dot = document.createElement('canvas'), d = dot.getContext('2d'), g = d.createRadialGradient(r, r, 0, r, r, r);
  dot.width = dot.height = 2 * r;
  g.addColorStop(0, 'rgba(255,220,0,0.28)'); g.addColorStop(0.5, 'rgba(255,100,0,0.12)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  d.fillStyle = g; d.fillRect(0, 0, 2 * r, 2 * r);
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < S.t.length; i += 1) {
    const x = (S.x[i] * T.ax + T.bx) * k, y = (S.y[i] * T.ay + T.by) * k;
    if (x > -r && x < W + r && y > -r && y < H + r) ctx.drawImage(dot, x - r, y - r);
  }
  ctx.restore();
}

/** How many of the strikes fell in each level of a day's risk: { n, inside, rows: [{ word, colour, n }], none, away }; `away` fell beyond the model's map. */
export function tally(S, v3, day, hazard) {
  const by = new Map();
  let none = 0, away = 0;
  for (let i = 0; i < S.t.length; i += 1) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * S.y[i]))) * 180) / Math.PI, v = v3.at(lat, S.x[i] * 360 - 180, day, hazard);
    if (!Number.isFinite(v)) { away += 1; continue; }
    const l = levelOfScore(v);
    if (!l) none += 1;
    else if (by.has(l.word)) by.get(l.word).n += 1;
    else by.set(l.word, { word: l.word, colour: l.colour, at: v, n: 1 });
  }
  const rows = [...by.values()].sort((a, b) => b.at - a.at), inside = rows.reduce((s, r) => s + r.n, 0);
  return { n: inside + none, inside, rows, none, away };
}
const share = (n, of) => { const p = (100 * n) / of; return p > 0 && p < 1 ? 'under 1%' : p < 100 && p > 99 ? 'over 99%' : `${Math.round(p)}%`; };

/* for the owner: a picture of their own laid over the map, kept in this browser */
function useOwnPicture(region) {
  const name = `tcm_admin_overlay_${region}`;
  const [own, setOwn] = useState(() => { try { return JSON.parse(localStorage.getItem(name) || 'null'); } catch { return null; } });
  const keep = (next) => { setOwn(next); try { if (next) localStorage.setItem(name, JSON.stringify(next)); else localStorage.removeItem(name); } catch { /* too large to keep: it stays until the page is left */ } };
  const read = (file) => {
    if (!file?.type.startsWith('image/')) return;
    const r = new FileReader();
    r.onload = () => keep({ dataUrl: r.result });
    r.readAsDataURL(file);
  };
  return { own, read, off: () => keep(null) };
}

export default function LightningCheck({ v3, day, hazard, region, bbox, dark, onRuns, isAdmin = false }) {
  const { own, read, off } = useOwnPicture(region === 'uk' ? 'uk' : 'fr');
  const [areas, setAreas] = useState(true), [marks, setMarks] = useState(true), [most, setMost] = useState(false);
  /* strikes say nothing of hail or a tornado: those are looked at as thunderstorms */
  const kind = hazard === 'lightning' ? 'lightning' : 'thunderstorm', date = v3?.days[day]?.date;
  const S = useStormStrikes({ on: !!date, span: 'map', map: date ? { day: date } : null, region }), words = strikeWords(S, 'map');
  const got = useMemo(() => (S && !S.future && !S.error && S.t.length && v3 ? tally(S, v3, day, kind) : null), [S, v3, day, kind]);
  const field = useMemo(() => (v3 ? ready(v3.field(day, kind), v3.grid, V3_LOOK, { style: 'outlook' }) : null), [v3, day, kind]);
  const drawAreas = useMemo(() => (ctx, T, W, H, k) => { if (field) ctx.drawImage(paint(field, { scale: T.ax * k, x0: -T.bx / T.ax, y0: -T.by / T.ay }, W, H, { line: LINE * k }), 0, 0); }, [field]);
  const drawMost = useMemo(() => (ctx, T, W, H, k) => { if (S?.t.length) heat(ctx, S, T, W, H, k); }, [S]);
  if (!v3) return null;
  const height = Math.max(380, Math.min(620, window.innerHeight * 0.6));

  return (
    <>
      <h2>Lightning check</h2>
      <p>{kind === 'lightning' ? `The strikes of ${dayLong(date)} over its lightning risk areas.` : `The strikes of ${dayLong(date)} over its thunderstorm risk areas.`} <span>For an earlier day, open its run.</span> <button type="button" className="sf-link" onClick={onRuns}>Past runs</button></p>
      <div className="sf-oldbar">
        <Act icon={MapIcon} on={areas} onClick={() => setAreas((o) => !o)}>Risk areas</Act>
        <Act icon={Zap} on={marks} onClick={() => setMarks((o) => !o)}>Strikes</Act>
        <Act icon={Flame} on={most} onClick={() => setMost((o) => !o)}>Where most fell</Act>
        {isAdmin && (own?.dataUrl ? <Act icon={X} onClick={off}>Take the picture off</Act>
          : <label className="sf-act"><ImageIcon aria-hidden="true" /><span>Lay a picture over the map</span><input type="file" accept="image/*" hidden onChange={(e) => read(e.target.files?.[0])} /></label>)}
      </div>
      <div className="sf-oldmap">
        <TCMLeafletBase bbox={bbox} height={height} lightMode={!dark}>
          {({ projector }) => projector && (
            <>
              <Sheet projector={projector} draw={drawAreas} on={areas} />
              <Sheet projector={projector} draw={drawMost} on={most} />
              <svg width={projector.size.x} height={projector.size.y} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} aria-hidden="true">
                {isAdmin && own?.dataUrl && (() => { const [x0, y0] = projector.project(bbox.latMax, bbox.lonMin), [x1, y1] = projector.project(bbox.latMin, bbox.lonMax); return <image href={own.dataUrl} x={x0} y={y0} width={x1 - x0} height={y1 - y0} preserveAspectRatio="none" opacity={0.55} />; })()}
                {marks && <StrikeMarks projector={projector} S={S} />}
              </svg>
              {S?.future && <MapNote>This day is still to come: no strikes yet</MapNote>}
              {S?.error && <MapNote>The strikes could not be read</MapNote>}
            </>
          )}
        </TCMLeafletBase>
      </div>
      {!S?.future && (
        <div className="sf-row sf-checkrow">
          <span role="status"><b>{words.count}</b> <span>{words.when}</span></span>
          {S?.t.length > 1 && <span className="sf-shades"><span>earliest</span>{SHADES.map((c) => <i key={c} style={{ background: c }} />)}<span>latest</span></span>}
        </div>
      )}
      {got?.n > 0 && (
        <>
          <p>{`${got.inside.toLocaleString('en-GB')} of ${got.n.toLocaleString('en-GB')} strikes (${share(got.inside, got.n)}) fell where the run had a risk.`}</p>
          <table className="sf-table sf-check">
            <thead><tr><th>Risk where they fell</th><th>Strikes</th><th>Percentage</th></tr></thead>
            <tbody>
              {got.rows.map((r) => <tr key={r.word}><td className="is-main"><i style={{ background: r.colour }} aria-hidden="true" /><span>{r.word}</span></td><td>{r.n.toLocaleString('en-GB')}</td><td>{share(r.n, got.n)}</td></tr>)}
              {got.none > 0 && <tr><td className="is-main"><i aria-hidden="true" /><span>No risk</span></td><td>{got.none.toLocaleString('en-GB')}</td><td>{share(got.none, got.n)}</td></tr>}
            </tbody>
          </table>
          {got.away > 0 && <p className="is-small">{`${got.away.toLocaleString('en-GB')} more fell outside the area this model covers.`}</p>}
        </>
      )}
      <p className="sf-checkmore"><Link className="sf-link" to="/Lightning">See when lightning should reach a place, on the Lightning page</Link></p>
    </>
  );
}

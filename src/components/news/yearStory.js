/* The story of 2026's pictures, once the Met Office's December is out (2 Jan 2027, the user: "auto update the article when the official figures
   come out"). The pictures stored with it were drawn on 2 January, December from our own record. Its words follow by themselves on the server
   (server/climate/story2026.js); these five pictures are drawn again in the reader's browser, by the Climate page's own drawing, as soon as
   December's own record has given way to the Met Office's. Until then, and where anything is missing, the stored ones stand. */
import { loadImage } from '@/lib/canvasGraphic';
import { drawClimate } from '@/components/climate/climateGraphDraw';
import { climateSentence, monthBars } from '@/components/climate/climateGraph';
import { drawClimateMap, drawYearMaps, loadClimateMap, loadGridLand } from '@/components/climate/climateMap';

const json = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.json(); };
const map = (v, from, n) => async (ctx, logo) => drawClimateMap(ctx, { map: await loadClimateMap(v, 2026, from, n), geo: await loadGridLand(), show: 'anomaly', look: 'light', logo });
async function months(ctx, logo) {
  const [whole, geo, ...maps] = await Promise.all([loadClimateMap('Tmean', 2026, 0, 12), loadGridLand(), ...Array.from({ length: 12 }, (_, i) => loadClimateMap('Tmean', 2026, i, 1))]);
  drawYearMaps(ctx, { maps, whole, year: 2026, geo, show: 'anomaly', look: 'light', logo });
}
async function graph(ctx, logo) {
  const [s, f] = await Promise.all([json('/api/climate/months?area=UK'), json('/api/climate/map/figures?from=2026-01&months=12')]);
  const o = { kind: 'months', bars: monthBars(2026, { days: [], series: s.years, usual: s.usual }), show: { temp: true, rain: true }, title: '2026', place: 'United Kingdom, month by month', name: '2026' };
  if (s.years[2026].tmax[11] == null || s.years[2026].rain[11] == null) throw new Error('no December yet');
  drawClimate(ctx, { ...o, look: 'light', safe: false, logo, given: { temp: { value: f.Tmean.UK.value, off: f.Tmean.UK.anom }, rain: { value: f.Rainfall.UK.value, share: f.Rainfall.UK.anom } }, sentence: climateSentence({ ...o, brief: true }), source: 'Met Office monthly figures for the United Kingdom' });
}
/* each picture: the figures it is made of, and how it is drawn */
const DRAW = {
  '/uploads/year-2026-temperature.jpg': [['Tmean'], map('Tmean', 0, 12)], '/uploads/year-2026-december.jpg': [['Tmean'], map('Tmean', 11, 1)], '/uploads/year-2026-months.jpg': [['Tmean'], months],
  '/uploads/year-2026-rain.jpg': [['Rainfall'], map('Rainfall', 0, 12)], '/uploads/year-2026-graph.jpg': [['Tmean', 'Tmax', 'Tmin', 'Rainfall'], graph],
};
let about = null, line = Promise.resolve();
/** The picture drawn from the official figures as a Blob, or null where they are not out. One at a time. */
export function redraw(src) {
  const [needs, draw] = DRAW[src];
  const job = line.then(async () => {
    const a = await (about ||= json('/api/climate/map/about'));
    if (!needs.every((v) => a[v]?.official >= '2026-12')) return null;
    const c = document.createElement('canvas'), logo = await loadImage('/icons/logo-320.webp');
    await document.fonts?.ready;
    c.width = 1080; c.height = 1920;
    await draw(c.getContext('2d'), logo);
    const blob = await new Promise((ok) => { c.toBlob(ok, 'image/jpeg', 0.92); });
    c.width = 0;
    return blob;
  }).catch(() => null);
  line = job;
  return job;
}

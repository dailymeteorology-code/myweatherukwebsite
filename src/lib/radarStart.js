/* The rain of MWUK (26 Dec 2026) and MWUK SHORT (27 Dec) begins from the radar (tools/modeldata/mdata/ahead.py, server/modelData.js radarStart): the hours that have the
   radar in them are made again as newer images come in, and with them everything added up from the rain. A browser keeps a map frame for
   good, so those frames' addresses carry the image's time (lib/modelViewer frameUrl). The catalogue gives it for each run,
   `radar: { at, to, vars }`; whoever reads the catalogue hands it to noteRadar first. */
const tagOf = (iso) => `${iso.replace(/[-:]/g, '').slice(0, 13)}Z`;
const runs = new Map();                                    // model/run -> { at, to, vars, stamp }

export function noteRadar(cat) {
  for (const m of cat?.models || []) {
    for (const r of m.runs || []) if (r.radar?.at) runs.set(`${m.id}/${tagOf(r.run)}`, { ...r.radar, stamp: tagOf(r.radar.at).replace(/\D/g, '').slice(2) });
  }
  return cat;
}

/** The radar image in a run's layer, or null: { at, to: the last step it changed, vars, stamp }. */
export const radarIn = (model, tag, v) => { const r = runs.get(`${model}/${tag}`); return r?.vars?.includes(v) ? r : null; };

/** Which of a layer's steps a newer image changes: the hours with the radar in them, and all of a sum's, which goes on from them. */
export const radarSteps = (radar, v, steps) => (/^(precip_rate|rain_rate|snow_rate|rain_chance|ptype|wx|ice_risk)$/.test(v) ? steps.filter((s) => s <= radar.to) : steps);

/**
 * What has just come in, for the live stream (31 Dec 2026, the user: "make it so the data and everything auto updates as soon as new data is in").
 * While a window of the stream is open the site's own answers are looked at every few seconds, here and only once however many windows there are; when one
 * changes, the windows are told and ask for it at once instead of waiting for their next turn.
 */
export const SOURCES = {
  radar: ['/api/location/radar', 5e3, (j) => [j.past?.at(-1), j.pastTyped?.at?.(-1) ?? j.pastTyped, j.between?.length, j.between?.at(-1)?.t, j.forecast?.run, j.told && Object.values(j.told).join()]],
  storm: ['/api/storm-tracker', 5e3, (j) => [j.updated, j.frames?.length, j.frames?.at(-1)]],
  tracks: ['/api/storm-tracker/models', 20e3, (j) => j.updated],
  frost: ['/api/frost/runs', 20e3, (j) => [j.runs?.[0]?.tag, j.runs?.[0]?.created]],
  watch: ['/api/snow-watch', 45e3, (j) => [j.fine?.stamp, j.outlook?.updated]],
  snow: ['/api/modeldata/catalog', 30e3, (j) => ['icon', 'mix'].flatMap((id) => ((Array.isArray(j.models) ? j.models.find((x) => x.id === id) : j.models?.[id])?.runs || []).slice(0, 2).map((r) => [id, r.run, r.complete, r.steps?.length]))],
};

/** read(url) gives the answer, tell([names]) says what is new, open() whether anyone is there to hear it. */
export function createNews({ read, tell, open, sources = SOURCES, now = Date.now }) {
  const last = {}, due = {}, busy = new Set();
  async function look(name) {
    const [url, every, of] = sources[name];
    if (busy.has(name)) return false;
    busy.add(name); due[name] = now() + every;
    try {
      const mark = JSON.stringify(of(await read(url)) ?? null), fresh = name in last && last[name] !== mark;
      last[name] = mark;
      if (fresh) tell([name]);
      return fresh;
    } catch { return false; } finally { busy.delete(name); }              // no answer now: at the next turn
  }
  const tick = () => { if (!open()) return Promise.resolve([]); return Promise.all(Object.keys(sources).filter((n) => !(due[n] > now())).map(look)); };
  return { tick, look };
}

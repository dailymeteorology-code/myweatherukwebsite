/* What the live stream is made of (30 Dec 2026): the layouts, what can stand in them, the overlays and what each one asks for, the themes and the transitions,
   and the show a new stream starts with. Plain lists: the stream draws them and the control panel makes its forms from them. */
export const W = 1920, H = 1080;

/* ── layouts: where each picture stands, in hundredths of the frame [x, y, width, height]; a gap is taken off every side that has a neighbour ── */
const L = (id, name, slots, more) => ({ id, name, slots, ...more });
export const LAYOUTS = [
  L('full', 'Full screen', [[0, 0, 100, 100]]),
  L('side', 'Side by side', [[0, 0, 50, 100], [50, 0, 50, 100]]),
  L('wideleft', 'Wide left', [[0, 0, 66, 100], [66, 0, 34, 100]]),
  L('wideright', 'Wide right', [[0, 0, 34, 100], [34, 0, 66, 100]]),
  L('phoneright', 'Tall phone right', [[0, 0, 68.4, 100], [68.4, 0, 31.6, 100]]),
  L('phoneleft', 'Tall phone left', [[0, 0, 31.6, 100], [31.6, 0, 68.4, 100]]),
  L('stack', 'Top and bottom', [[0, 0, 100, 50], [0, 50, 100, 50]]),
  L('pipbr', 'Small, bottom right', [[0, 0, 100, 100], [70, 66, 28, 28]], { over: true }),
  L('pipbl', 'Small, bottom left', [[0, 0, 100, 100], [2, 66, 28, 28]], { over: true }),
  L('piptr', 'Small, top right', [[0, 0, 100, 100], [70, 4, 28, 28]], { over: true }),
  L('piptl', 'Small, top left', [[0, 0, 100, 100], [2, 4, 28, 28]], { over: true }),
  L('circle', 'Round window', [[0, 0, 100, 100], [79, 60, 19, 33.8]], { over: true, round: [1] }),
  L('tallpip', 'Tall phone over', [[0, 0, 100, 100], [79, 18, 18.5, 58.5]], { over: true }),
  L('maintwo', 'Main and two', [[0, 0, 66, 100], [66, 0, 34, 50], [66, 50, 34, 50]]),
  L('mainthree', 'Main and three', [[0, 0, 72, 100], [72, 0, 28, 33.33], [72, 33.33, 28, 33.34], [72, 66.67, 28, 33.33]]),
  L('strip', 'Main and a strip', [[0, 0, 100, 70], [0, 70, 33.33, 30], [33.33, 70, 33.34, 30], [66.67, 70, 33.33, 30]]),
  L('three', 'Three columns', [[0, 0, 33.33, 100], [33.33, 0, 33.34, 100], [66.67, 0, 33.33, 100]]),
  L('phones', 'Main and two phones', [[21, 0, 58, 100], [0, 0, 21, 100], [79, 0, 21, 100]]),
  L('quad', 'Four', [[0, 0, 50, 50], [50, 0, 50, 50], [0, 50, 50, 50], [50, 50, 50, 50]]),
  L('five', 'Main and four', [[0, 0, 50, 100], [50, 0, 25, 50], [75, 0, 25, 50], [50, 50, 25, 50], [75, 50, 25, 50]]),
  L('six', 'Six', [[0, 0, 33.33, 50], [33.33, 0, 33.34, 50], [66.67, 0, 33.33, 50], [0, 50, 33.33, 50], [33.33, 50, 33.34, 50], [66.67, 50, 33.33, 50]]),
  L('slant', 'Slanted split', [[0, 0, 100, 100], [0, 0, 100, 100]], { clip: ['polygon(0 0,56% 0,44% 100%,0 100%)', 'polygon(56.6% 0,100% 0,100% 100%,44.6% 100%)'], over: true }),
];
export const layoutOf = (id) => LAYOUTS.find((l) => l.id === id) || LAYOUTS[0];

/* ── what can stand in a slot ── */
export const SOURCES = [
  { id: 'camera', name: 'iPhone or iPad', icon: 'camera' },
  { id: 'page', name: 'Website page', icon: 'page' },
  { id: 'radar', name: 'Live radar map', icon: 'radar' },
  { id: 'screen', name: "This computer's screen", icon: 'screen' },
  { id: 'webcam', name: "This computer's camera", icon: 'webcam' },
  { id: 'picture', name: 'Picture', icon: 'picture' },
  { id: 'title', name: 'Title card', icon: 'title' },
  { id: 'countdown', name: 'Countdown', icon: 'countdown' },
  { id: 'warnings', name: 'Warnings list', icon: 'warning' },
  { id: 'none', name: 'Empty', icon: 'none' },
];
export const PAGES = [
  ['Snow Watch', '/SnowWatch'], ['Location Weather', '/LocationWeather'], ['Radar', '/Radar'], ['Warnings', '/Warnings'], ['Lightning', '/Lightning'], ['Model Data', '/ModelData'],
  ['TCM NOVA', '/TCM'], ['TCM FROST', '/TCMFrost'], ['Weather Patterns', '/WeatherPatterns'], ['Weather Scenarios', '/WeatherScenarios'], ['Hub', '/Hub'], ['Status', '/Status'],
];
/** An address of this site as a path of it, or null where it is somewhere else (another site cannot be shown inside this one). */
export function sitePath(text, here = 'https://myweatheruk.com') {
  const t = String(text || '').trim();
  if (!t) return null;
  try {
    const u = new URL(/^https?:/i.test(t) ? t : /^(www\.)?myweatheruk\.com/i.test(t) ? `https://${t}` : `/${t.replace(/^\/+/, '')}`, here);
    if (!/^https?:$/.test(u.protocol) || (u.origin !== new URL(here).origin && !/^(www\.)?myweatheruk\.com$/i.test(u.hostname))) return null;
    return /^\/livestream/i.test(u.pathname) ? null : u.pathname + u.search + u.hash;
  } catch { return null; }
}

/* ── overlays. f: what the panel asks for [key, name, kind, options or hint]; at: where it stands first, the point of the frame and of itself it hangs by ── */
const TEXT = 'text', LONG = 'long', PLACE = 'place', PICK = 'pick', TIME = 'time', PIC = 'picture', YES = 'yes';
/* the chance of snow: the whole of it, or the Midlands, the south and Wales together */
export const AREAS = ['The whole UK', 'Midlands, south and Wales'], PART = [[50.05, -5.5], [53.35, 1.8]], inPart = (la, lo) => la >= PART[0][0] && la <= PART[1][0] && lo >= PART[0][1] && lo <= PART[1][1];
/** A town (of 20,000 people or more) of the UK, not of the Republic of Ireland, whose towns are on the same list. */
export const ofUk = (t) => t.n >= 20000 && (t.lon > -5.35 || t.lat > 55.4 || (t.lat > 54.05 && t.lon > -8.18 && !(t.lon < -7.5 && t.lat > 54.65)));
export const OVERLAYS = [
  { id: 'headline', name: 'Headline', group: 'Words', at: [4, 88, 'bl'], d: { title: 'Live weather', text: 'Live coverage through the day' }, f: [['title', 'Headline', TEXT], ['text', 'Line below', TEXT]] },
  { id: 'nametag', name: 'Name tag', group: 'Words', at: [4, 88, 'bl'], d: { title: 'MyWeatherUK', text: 'Live from the studio' }, f: [['title', 'Name', TEXT], ['text', 'Line below', TEXT]] },
  { id: 'breaking', name: 'Breaking news', group: 'Words', at: [50, 97, 'bc'], d: { tag: 'Breaking', title: '' }, f: [['tag', 'Label', TEXT], ['title', 'The news', LONG]] },
  { id: 'ticker', name: 'Moving ticker', group: 'Words', at: [0, 100, 'bl'], d: { tag: 'Latest', auto: true, text: '' }, f: [['tag', 'Label', TEXT], ['auto', 'Warnings and lightning, by itself', YES], ['text', 'Your own lines, one under the other', LONG]], fixed: true },
  { id: 'location', name: 'Where the camera is', group: 'Words', at: [4, 6, 'tl'], d: { title: 'Dunstable', text: 'Live camera' }, f: [['title', 'Place', TEXT], ['text', 'Line below', TEXT]] },
  { id: 'points', name: 'Key points', group: 'Words', at: [96, 50, 'cr'], d: { title: 'What to expect', text: 'First point\nSecond point\nThird point' }, f: [['title', 'Heading', TEXT], ['text', 'One point on each line', LONG]] },
  { id: 'upnext', name: 'Coming up', group: 'Words', at: [96, 50, 'cr'], d: { title: 'Coming up', text: 'The latest radar\nThe weather warnings\nYour questions' }, f: [['title', 'Heading', TEXT], ['text', 'One on each line', LONG]] },
  { id: 'comment', name: 'Viewer comment', group: 'Words', at: [4, 84, 'bl'], d: { title: 'Viewer', text: 'Heavy snow here now!', from: 'YouTube' }, f: [['title', 'Who', TEXT], ['text', 'What they said', LONG], ['from', 'From', PICK, ['YouTube', 'TikTok', 'X', 'Facebook', 'Instagram']]] },
  { id: 'words', name: 'Plain words', group: 'Words', at: [50, 50, 'cc'], d: { title: 'Your words' }, f: [['title', 'Words', LONG]] },

  { id: 'cam', name: 'Camera over the map', group: 'Stream', at: [4, 85, 'bl'], d: { device: null, title: 'Live outside', shape: 'Wide' }, f: [['device', 'Camera', 'cam'], ['title', 'Words under it', TEXT], ['shape', 'Shape', PICK, ['Wide', 'Tall', 'Square']]] },
  { id: 'live', name: 'Live badge', group: 'Stream', at: [96, 6, 'tr'], d: { title: 'Live' }, f: [['title', 'Words', TEXT]] },
  { id: 'logo', name: 'Logo', group: 'Stream', at: [4, 6, 'tl'], d: {}, f: [] },
  { id: 'clock', name: 'Clock', group: 'Stream', at: [96, 6, 'tr'], d: { secs: true, day: true }, f: [['secs', 'Show the seconds', YES], ['day', 'Show the day', YES]] },
  { id: 'countdown', name: 'Countdown', group: 'Stream', at: [50, 12, 'tc'], d: { title: 'Until midnight', to: '' }, f: [['title', 'Words', TEXT], ['to', 'Counts down to', TIME]] },
  { id: 'social', name: 'Follow us', group: 'Stream', at: [96, 94, 'br'], d: { text: 'YouTube: @myweatheruk\nTikTok: @myweatheruk\nX: @myweatheruk' }, f: [['text', 'One on each line', LONG]] },
  { id: 'qr', name: 'QR code', group: 'Stream', at: [96, 92, 'br'], d: { title: 'See it yourself', link: 'https://myweatheruk.com' }, f: [['title', 'Words', TEXT], ['link', 'Opens', TEXT]] },
  { id: 'picture', name: 'Picture', group: 'Stream', at: [50, 50, 'cc'], d: { url: '' }, f: [['url', 'Picture', PIC]] },
  { id: 'frame', name: 'Frame', group: 'Stream', at: [0, 0, 'tl'], d: { colour: '#0f2f57' }, f: [['colour', 'Colour', 'colour']], fixed: true },

  { id: 'warncount', name: 'Warnings in force', group: 'Weather', at: [4, 16, 'tl'], d: {}, f: [] },
  { id: 'warncard', name: 'Warning card', group: 'Weather', at: [96, 50, 'cr'], d: { which: 'Take turns' }, f: [['which', 'Shows', PICK, ['Take turns', 'Most serious']]] },
  { id: 'strikes', name: 'Lightning counter', group: 'Weather', at: [4, 28, 'tl'], d: {}, f: [] },
  { id: 'place', name: 'Weather at a place', group: 'Weather', at: [96, 30, 'tr'], d: { place: { name: 'Dunstable', lat: 51.886, lon: -0.521 } }, f: [['place', 'Place', PLACE]] },
  { id: 'cities', name: 'City temperatures', group: 'Weather', at: [50, 94, 'bc'], d: { shows: 'Temperature' }, f: [['shows', 'Shows', PICK, ['Temperature', 'Wind gusts']]] },
  { id: 'gust', name: 'Wind dial', group: 'Weather', at: [96, 60, 'cr'], d: { place: { name: 'Dunstable', lat: 51.886, lon: -0.521 } }, f: [['place', 'Place', PLACE]] },
  { id: 'windiest', name: 'Windiest places', group: 'Weather', at: [96, 50, 'cr'], d: {}, f: [] },
  { id: 'coldest', name: 'Coldest places', group: 'Weather', at: [96, 50, 'cr'], d: {}, f: [] },
  { id: 'sun', name: 'Sunrise and sunset', group: 'Weather', at: [4, 88, 'bl'], d: { place: { name: 'Dunstable', lat: 51.886, lon: -0.521 } }, f: [['place', 'Place', PLACE]] },
  { id: 'key', name: 'Radar colours', group: 'Weather', at: [4, 94, 'bl'], d: {}, f: [] },
  { id: 'snow', name: 'Snow on the ground', group: 'Weather', at: [96, 50, 'cr'], d: { area: AREAS[0] }, f: [['area', 'Shows', PICK, AREAS]] },
  { id: 'odds', name: 'Most likely to see snow', group: 'Weather', at: [96, 50, 'cr'], d: { area: AREAS[0] }, f: [['area', 'Shows', PICK, AREAS]] },
  { id: 'towns', name: 'Towns in your area', group: 'Weather', at: [4, 50, 'cl'], d: { title: 'In this area' }, f: [['title', 'Heading', TEXT]] },
];
export const overlayOf = (id) => OVERLAYS.find((o) => o.id === id);
export const ENTRANCES = [['frost', 'Frost'], ['gust', 'Blown by the wind'], ['strike', 'Lightning'], ['drift', 'Snowfall'], ['slide', 'Slide'], ['pop', 'Pop'], ['fade', 'Fade']];

/* ── themes: one festive, one of the weather, both at once if wanted ── */
export const FESTIVE = [['none', 'None'], ['newyear', 'New Year'], ['christmas', 'Christmas'], ['easter', 'Easter']];
export const WEATHER = [['none', 'None'], ['snow', 'Snow'], ['snowstorm', 'Snowstorm'], ['thunder', 'Thunderstorm'], ['wind', 'Severe winds']];

/* ── transitions ── */
export const TRANSITIONS = [
  { id: 'strike', name: 'Lightning strike', group: 'Thunderstorm', n: 0, secs: 2.6 }, { id: 'supercell', name: 'Supercell', group: 'Thunderstorm', n: 1, secs: 3.2 },
  { id: 'flakes', name: 'Snowfall', group: 'Snow', n: 2, secs: 3 }, { id: 'frost', name: 'Frost', group: 'Snow', n: 3, secs: 3 },
  { id: 'whiteout', name: 'Whiteout', group: 'Snowstorm', n: 4, secs: 2.8 }, { id: 'avalanche', name: 'Avalanche', group: 'Snowstorm', n: 5, secs: 2.8 },
  { id: 'gust', name: 'Violent gust', group: 'Severe winds', n: 6, secs: 2.3 }, { id: 'tornado', name: 'Tornado', group: 'Severe winds', n: 7, secs: 3.4 },
];
export const PLAIN = [['turns', 'All in turn'], ['fade', 'Soft fade'], ['cut', 'Straight cut']];

/* ── the show ── */
export const MAP_VIEWS = [['UK', 54.9, -4.2, 5.9], ['Scotland', 57.0, -4.3, 7], ['N. Ireland', 54.6, -6.7, 8.2], ['North', 54.3, -2.2, 7.8], ['Wales', 52.35, -3.8, 8], ['Midlands', 52.6, -1.6, 8.2], ['East', 52.4, 0.6, 8.2], ['South West', 50.9, -3.9, 8], ['South East', 51.3, -0.2, 8.4], ['Atlantic', 55, -18, 4.8]];
export const START = {
  v: 1, live: 'radar', order: ['house', 'radar', 'website', 'split', 'break'],
  trans: { pick: 'strike', speed: 1 },
  scenes: {
    house: { name: 'House camera', layout: 'full', slots: { 0: { type: 'camera' } } },
    radar: { name: 'Radar', layout: 'full', slots: { 0: { type: 'radar' } } },
    website: { name: 'Website', layout: 'full', slots: { 0: { type: 'page', path: '/SnowWatch' } } },
    split: { name: 'Radar and camera', layout: 'pipbr', slots: { 0: { type: 'radar' }, 1: { type: 'camera' } } },
    break: { name: 'Back soon', layout: 'full', slots: { 0: { type: 'title', title: 'Back soon', text: 'Stay with us' } } },
  },
  over: { logo: { type: 'logo', on: true, x: 4, y: 6, hang: 'tl', s: 1, in: 'all' }, live: { type: 'live', on: true, x: 96, y: 6, hang: 'tr', s: 1, in: 'all', title: 'Live' }, clock: { type: 'clock', on: false, x: 88, y: 6, hang: 'tr', s: 1, in: 'all', secs: true, day: true } },
  theme: { festive: 'none', weather: 'none', edge: 'wide', look: 'light' },
  entrance: 'frost',
  map: { base: 'dark', layers: { radar: true, lightning: true, warnings: true, names: true, roads: false, snow: false }, time: { mode: 'live', from: -180, to: 0, speed: 1 }, view: { radar: [54.9, -4.2, 5.9] } },
  draw: {}, cams: {},
};
/* The map of a followed storm is gone from the site (2 Jan 2027, the user: "remove the Storm Eric tracker"), and a show that was kept before then may still ask for
   it: a scene that had only that map goes, in the others the radar stands in its place, and its cards, its layers and its pages are left out. */
const GONE = { cards: ['storm', 'stormeta', 'models'], layers: ['storm', 'models', 'isobars'], parts: ['now', 'ahead', 'models', 'near'], pages: ['storm', 'ahead', 'models'] };
/** A kept show without the storm's map; the very same one where there is nothing of it. */
export function withoutStorm(show) {
  if (!show || typeof show !== 'object') return show;
  const out = { ...show }, put = (k, v) => { if (v !== show[k]) out[k] = v; }, less = (o, no) => (o && Object.entries(o).some(([k, v]) => no(k, v)) ? Object.fromEntries(Object.entries(o).filter(([k, v]) => !no(k, v))) : o);
  const storm = (x) => x?.type === 'storm', has = (c) => Object.values(c?.slots || {}).some(storm), seen = (c) => layoutOf(c?.layout).slots.map((_, i) => c?.slots?.[i]), only = (c) => seen(c).some(storm) && seen(c).every((x) => storm(x) || (x?.type || 'none') === 'none');
  if (Object.values(show.scenes || {}).some(has)) {
    const order = (show.order || []).filter((id) => show.scenes[id] && !only(show.scenes[id])), drop = order.length > 0;      // (were it the only scene it stays, with the radar)
    out.scenes = Object.fromEntries(Object.entries(show.scenes).filter(([, c]) => !drop || !only(c)).map(([id, c]) => [id, has(c) ? { ...c, slots: Object.fromEntries(Object.entries(c.slots).map(([k, x]) => [k, storm(x) ? { type: 'radar' } : x])) } : c]));
    if (drop) { out.order = order; if (!out.scenes[show.live]) out.live = order.find((id) => seen(out.scenes[id]).some((x) => x?.type === 'radar')) || order[0]; }
  }
  put('over', less(show.over, (k, o) => GONE.cards.includes(o?.type)));
  const m = show.map, layers = less(m?.layers, (k) => GONE.layers.includes(k)), view = less(m?.view, (k) => k === 'storm'); if (layers !== m?.layers || view !== m?.view) out.map = { ...m, layers, view };
  const a = show.away, skip = less(a?.skip, (k) => GONE.parts.includes(k)), was = GONE.parts.includes(a?.part) || GONE.parts.includes(a?.now?.part); if (skip !== a?.skip || was) out.away = { ...a, skip, ...(was ? { part: null, now: null } : {}) };
  if (GONE.pages.includes(show.two?.shows)) out.two = { ...show.two, shows: 'follow' };
  return Object.keys(out).every((k) => out[k] === show[k]) ? show : out;
}
let count = 0;
export const newId = (p) => `${p}${Date.now().toString(36)}${(count += 1).toString(36)}`;
/** A new overlay of a kind, where such a one first stands. */
export function newOverlay(type) { const o = overlayOf(type), [x, y, hang] = o.at; return { type, on: true, x, y, hang, s: 1, in: 'all', ...structuredClone(o.d) }; }
/** Which overlays are on show in a scene. */
export const showsIn = (o, scene) => !!o?.on && (o.in === 'all' || !o.in || o.in === scene);

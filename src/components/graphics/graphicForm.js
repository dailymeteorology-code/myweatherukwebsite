/* The forecast graphics, as plain data (31 Dec 2026): what the add / edit sheet offers, what it writes, and which graphics are in force.
   Shared by the sheet (GraphicSheet.jsx), the home page's section and the Active Graphics page. No React in here, so the tests read it. */
import { fromUkInput, toUkInput } from '../../lib/ukZone.js';

/* each condition's kinds, so a forecast can be more exact */
export const CONDITION_SUBTYPES = {
  Snow: [
    'Light Snow', 'Heavy Snow', 'Snow Showers', 'Sleet',
    'Blizzard', 'Drifting Snow', 'Snow & Ice Mix',
  ],
  Ice: [
    'Ice on Untreated Surfaces', 'Black Ice', 'Freezing Rain',
    'Hard Frost', 'Icy Patches', 'Glaze Ice',
  ],
  Thunderstorms: [
    'Thundery Shower', 'Isolated Thunderstorm', 'Scattered Thunderstorms',
    'Severe Thunderstorm', 'Embedded Thunderstorms', 'Frequent Lightning',
  ],
  Rain: [
    'Light Rain', 'Heavy Rain', 'Persistent Rain', 'Showers',
    'Heavy Showers', 'Localised Flooding', 'Thundery Rain',
  ],
  Wind: [
    'Gusty Winds', 'Gale', 'Severe Gale', 'Storm Force',
    'Coastal Gusts', 'Hill Gusts', 'Damaging Gusts',
  ],
  Heat: [
    'Warm Spell', 'Hot Day', 'Heatwave', 'Extreme Heat',
    'Tropical Night', 'Elevated UV',
  ],
  'Daily Risks': [
    'Fog', 'Dense Fog', 'Mist', 'Hail', 'Lightning Risk',
    'Low Visibility', 'Surface Water', 'Travel Disruption',
  ],
};

/* figures per condition, as labelled text boxes */
export const CONDITION_RANGES = {
  Snow:          [{ key: 'snow_accumulation_cm', label: 'Accumulation', unit: 'cm', placeholder: 'e.g. 2–5' }],
  Ice:           [{ key: 'ice_temp_c',           label: 'Temp Range',   unit: '°C', placeholder: 'e.g. -3 to 1' }],
  Thunderstorms: [{ key: 'storm_rain_mm_hr',     label: 'Rain Rate',    unit: 'mm/hr', placeholder: 'e.g. 20–40' }],
  Rain:          [{ key: 'rain_total_mm',        label: 'Rain Total',   unit: 'mm', placeholder: 'e.g. 15–30' }],
  Wind:          [{ key: 'wind_gust_mph',        label: 'Gusts',        unit: 'mph', placeholder: 'e.g. 45–60' }],
  Heat:          [{ key: 'temp_range_c',         label: 'Temp Range',   unit: '°C', placeholder: 'e.g. 30–34' }],
  'Daily Risks': [{ key: 'visibility_m',         label: 'Visibility',   unit: 'm',  placeholder: 'e.g. <100' }],
};

/* ── the form ── */
const EMPTY_GRAPHIC = {
  title: '', image_url: '', description: '', auto_colour: true,
  weather_condition: '', weather_conditions: [],
  condition_subtypes: [], condition_ranges: {},
  expires_at: '', in_force_from: '',
  impact_level: '', impact_levels: [],
  locations_impacted: [], impact_drawing: '', thunderstorm_data: {},
};
const NEW_FORM = { ...EMPTY_GRAPHIC, update_reason: '', update_label: '', is_initial_forecast: false, is_continuation: false, parent_graphic_id: null };
export const NEW_FORM_JSON = JSON.stringify(NEW_FORM);
export const newForm = () => JSON.parse(NEW_FORM_JSON);

export const placeName = (l) => (typeof l === 'string' ? l : l?.name || '');
export const asPlace = (l) => (typeof l === 'string' ? { name: l, overall_risk: null, highest_risk: null, lowest_risk: null } : l);

/* a graphic as the sheet edits it. levelOf turns an older graphic's short label ("SLGT") into the level it is */
export function formOf(g, levelOf = (l) => l) {
  const levels = Array.isArray(g.impact_levels) && g.impact_levels.length ? g.impact_levels : g.impact_level ? [g.impact_level] : [];
  return {
    ...newForm(),
    title: g.title || '',
    image_url: g.image_url || '',
    description: g.description || '',
    auto_colour: g.auto_colour !== false,
    weather_condition: g.weather_condition || '',
    weather_conditions: g.weather_conditions?.length ? g.weather_conditions : g.weather_condition ? [g.weather_condition] : [],
    condition_subtypes: g.condition_subtypes || [],
    condition_ranges: g.condition_ranges || {},
    expires_at: g.expires_at ? g.expires_at.slice(0, 16) : '',
    in_force_from: g.in_force_from ? g.in_force_from.slice(0, 16) : '',
    impact_level: g.impact_level || '',
    impact_levels: [...new Set(levels.map((l) => levelOf(l) || l))],
    locations_impacted: (Array.isArray(g.locations_impacted) ? g.locations_impacted : []).map(asPlace),
    impact_drawing: g.impact_drawing || '',
    thunderstorm_data: g.thunderstorm_data || {},
    is_initial_forecast: g.is_initial_forecast ?? false,
  };
}

/* The details of an earlier graphic, for a new one: its weather, risk, places and words. Not its picture, nor what it was an update of,
   nor its times, which are over (`times`: those too, for the next of several added in one go). A title already written stays. */
export function detailsFrom(g, form, levelOf, { times = false } = {}) {
  const f = formOf(g, levelOf);
  return {
    ...f, image_url: form.image_url, ...(times ? {} : { in_force_from: form.in_force_from, expires_at: form.expires_at }), title: form.title.trim() ? form.title : f.title,
    impact_drawing: '', is_initial_forecast: form.is_initial_forecast, is_continuation: form.is_continuation, parent_graphic_id: form.parent_graphic_id,
  };
}

/* What is saved. `clear` writes null where something was emptied (a graphic being corrected: a field left out would keep its old value);
   a new graphic simply leaves those out. */
export function recordOf(form, { clear = false } = {}) {
  const none = clear ? null : undefined;
  const list = (a) => (a?.length ? a : none);
  const some = (o) => (Object.keys(o || {}).length ? o : none);
  return {
    title: form.title.trim() || 'Forecast',
    image_url: form.image_url,
    description: form.description,
    auto_colour: form.auto_colour !== false,
    weather_condition: form.weather_conditions[0] ?? none,
    weather_conditions: list(form.weather_conditions),
    condition_subtypes: list(form.condition_subtypes),
    condition_ranges: some(form.condition_ranges),
    expires_at: form.expires_at || none,
    in_force_from: form.in_force_from || none,
    impact_level: form.impact_levels.at(-1) ?? none,
    impact_levels: list(form.impact_levels),
    locations_impacted: list(form.locations_impacted),
    impact_drawing: form.impact_drawing || none,
    thunderstorm_data: form.weather_conditions.includes('Thunderstorms') ? some(form.thunderstorm_data) : none,
  };
}

/* ── which graphics are in force ── */

/* A graphic's times are kept as the UK's clock ("2026-10-21T18:00"), or as a moment with its zone. As ms; null where there is none. */
export function momentOf(v) {
  if (!v) return null;
  const t = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(v) || !/T/.test(v) ? v : fromUkInput(String(v).slice(0, 16)) || '');
  return Number.isFinite(t) ? t : null;
}

/* a time some hours on, as the sheet keeps it */
export const ukInputAt = (ms) => toUkInput(new Date(ms));

/** The graphics in force or still to come, newest first, each once: an update takes the place of the one it updates, which is kept
    with it (`earlier`, newest first). `soon` is true for one whose time has not started. */
export function activeGraphics(rows, now = Date.now()) {
  const on = (rows || []).filter((g) => {
    const end = momentOf(g.expires_at);
    return !g.is_archived && g.published !== false && !g.graphic_tool_state && (end == null || end > now);
  });
  const byId = new Map(on.map((g) => [g.id, g]));
  /* by an update that has ended or been archived as well: the forecast it took the place of must not come back when it goes */
  const replaced = new Set((rows || []).filter((g) => g.published !== false).map((g) => g.parent_forecast_id).filter(Boolean));
  const born = (g) => Date.parse(g.created_date || '') || 0;
  return on.filter((g) => !replaced.has(g.id)).sort((a, b) => born(b) - born(a)).map((g) => {
    const earlier = [], seen = new Set([g.id]);
    for (let p = byId.get(g.parent_forecast_id); p && !seen.has(p.id); p = byId.get(p.parent_forecast_id)) { earlier.push(p); seen.add(p.id); }
    return { graphic: g, earlier, soon: (momentOf(g.in_force_from) ?? 0) > now };
  });
}

/** How far through its time a graphic is, 0 to 1; null where it has no end. */
export function progressOf(g, now = Date.now()) {
  const from = momentOf(g.in_force_from) ?? (Date.parse(g.created_date || '') || null), to = momentOf(g.expires_at);
  if (from == null || to == null || to <= from) return null;
  return Math.min(1, Math.max(0, (now - from) / (to - from)));
}

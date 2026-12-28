/* The weather symbol for a place on the eclipse graphic: the site's own forecast for the place (the one its Location page shows), at
   the hour nearest to the eclipse's peak there. */
import { atClock } from './ukvLocation.js';

/* the forecast's kinds of weather, by the names of the symbol library (components/WeatherIcons.jsx) */
const ICON = {
  thunder: 'Thunderstorms', thunderShowers: 'Thundery Shower', blizzard: 'Blizzard', hail: 'Hail', heavySnow: 'Heavy Snow', snow: 'Snow', snowShowers: 'Flurry',
  freezingRain: 'Sleet', sleet: 'Sleet', mix: 'Light Sleet', torrentialRain: 'Torrential Rain', heavyRain: 'Heavy Rain', heavyShowers: 'Heavy Showers',
  rain: 'Moderate Rain', showers: 'Rain Shower', lightRain: 'Light Rain', drizzle: 'Drizzle', fog: 'Fog', mist: 'Mist', windy: 'Windy',
  overcast: 'Overcast', cloudy: 'Cloudy', mostlyCloudy: 'Cloudy', partly: 'Partly Cloudy', mostlyClear: 'Sunny Intervals', hot: 'Sunny', clear: 'Sunny',
};
export const iconFor = (hour) => ICON[hour?.cond] || 'Cloudy';

/** The forecast's hour nearest to `hhmm` on `day` by the place's clock, from a place's model (lib/ukvLocation.js shape). Null when the
    forecast does not reach it: another hour's weather would be no forecast for that moment. */
export function hourNearest(model, day, hhmm) {
  const clock = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '') || !model?.full?.length) return null;
  const at = atClock(day, clock ? Number(clock[1]) : 12, clock ? Number(clock[2]) : 0);
  const best = model.full.reduce((a, h) => (h.cond && (!a || Math.abs(h.t - at) < Math.abs(a.t - at)) ? h : a), null);
  return best && Math.abs(best.t - at) <= (best.span || 1) * 36e5 ? best : null;
}

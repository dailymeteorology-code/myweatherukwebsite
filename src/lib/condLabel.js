/* The words for a kind of weather, for the forecasts and for the icons (components/location/WxIcon.jsx), which are read out by them. */
const LABEL = {
  thunder: 'Thunderstorms', thunderShowers: 'Thundery showers', blizzard: 'Blizzard', hail: 'Hail', heavySnow: 'Heavy snow', snow: 'Snow',
  snowShowers: 'Snow showers', sleet: 'Sleet', mix: 'Rain and snow', freezingRain: 'Freezing rain', torrentialRain: 'Torrential rain',
  heavyRain: 'Heavy rain', heavyShowers: 'Heavy showers', rain: 'Rain', showers: 'Showers', lightRain: 'Light rain', drizzle: 'Drizzle',
  fog: 'Fog', fogPatches: 'Fog patches', mist: 'Mist', windy: 'Windy', overcast: 'Overcast', cloudy: 'Cloudy', mostlyCloudy: 'Mostly cloudy', partly: 'Partly cloudy', hot: 'Hot and sunny',
  sunrise: 'Sunrise', sunset: 'Sunset',
};

/** The words for a weather type; `windy` adds the wind where the type does not already say it. */
export function condLabel(key, day, windy = false) {
  const base = key === 'clear' ? (day ? 'Sunny' : 'Clear') : key === 'mostlyClear' ? (day ? 'Mostly sunny' : 'Mostly clear')
    : key === 'hot' && !day ? 'Warm night' : LABEL[key] || 'Cloudy';
  return windy && !['windy', 'blizzard', 'sunrise', 'sunset'].includes(key) ? `${base} and windy` : base;
}

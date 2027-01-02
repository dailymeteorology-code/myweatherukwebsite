/* Help for people new to Model Data (15 Nov 2026, at the user's request: "Simple mode", an "i" on
   every model, and questions to start with). Plain words: who makes each model, how fine and how far
   ahead it sees, and what it is good for; the layers that answer everyday questions; and the few
   layers Simple mode lists. */

/* what each model is, in a sentence or two. Its name stands before it wherever this is shown, so none of them begins with it */
export const MODEL_ABOUT = {
  ukv: 'The Met Office’s own model for the UK and Ireland, in 2 km squares. New runs come through the day and reach two to five days ahead. Its fine detail suits showers, hills, coasts and fog.',
  mo_global: 'The Met Office’s model for the whole world, in 10 km squares, reaching about a week ahead (three days with the runs made in between): the Met Office’s view beyond the UKV’s range.',
  ifs: 'ECMWF’s main model (often called the “European”), run for the whole world four times a day. Two of the runs reach fifteen days ahead, the two in between six. Shown here at 0.25° from ECMWF’s open data.',
  ifs9: 'The same ECMWF model in its own 9 km squares, and about two hours sooner: a new run fills in hour by hour while ECMWF is still working it out. It shows the weather near the ground, hourly for almost four days. For the maps higher up in the air, pick ECMWF IFS. Its 06Z and 18Z runs come without a snow depth, so we work it out from the depth before the run and the snow that falls in it.',
  aifs: 'ECMWF’s AI model, trained on decades of past weather. It runs for the whole world and reaches about two weeks ahead. Often good on the big pattern, smoother on small details such as showers.',
  gfs: 'The Global Forecast System from NOAA in the USA. It covers the whole world at 0.25°, four times a day, hourly for five days and then every three hours to 16 days.',
  gefs_mean: 'The average of NOAA’s ensemble (GEFS): the same model run 31 times from slightly different starts. Smoother than any one run, it shows the most likely pattern to 16 days.',
  gefs_aer: 'NOAA’s GEFS with dust, smoke and other particles in the air: where Saharan dust or wildfire smoke is heading.',
  frost: 'MyWeatherUK’s own snow model: the chance of snow and how much could settle, on the UKV’s 2 km map.',
  icon: 'DWD’s ICON-EU from Germany, in 6.5 km squares, shown on the UK’s 2 km map. Hourly to three days, then every three hours to five.',
  icon_europe: 'The same DWD ICON-EU over the whole of Europe, North Africa and the eastern Atlantic.',
  mix: 'MyWeatherUK’s short-range model. A new run every three hours reaches almost five days ahead, and one every hour covers the next twelve hours. A blend of the Met Office UKV and DWD ICON-EU, leaning on the UKV at first. In the first hours its rain begins from the newest radar picture, moved along the way the rain is going, and the two models take over from there. Newer pictures are taken in as they come. Its rain covers about as much ground as the Met Office radar shows, and it makes the radar’s forecast.',
  aigfs: 'NOAA’s AI version of the GFS. It covers the whole world at 0.25°, every six hours to 16 days.',
  gdps: 'Environment and Climate Change Canada’s global model (GDPS), in 15 km squares to ten days.',
  meps: 'MET Norway’s HARMONIE-AROME (MEPS), in 2.5 km squares over Scandinavia, the Baltic, the North Sea and the east of Britain, hourly to 66 hours.',
  arpege: 'Météo-France’s global model ARPEGE, shown here at 0.1° over Europe, North Africa and the eastern Atlantic, hourly to about four days.',
  arome: 'Météo-France’s AROME, in 2.5 km squares over France, the Low Countries, southern Britain and Ireland, hourly to 51 hours. Built for showers and thunderstorms.',
  ecmwf_ensm: 'The average of ECMWF’s ensemble: its model run 50 times from slightly different starts. It shows the most likely outcome, and its spread shows how sure the forecast is.',
  aifs_ensm: 'The average of ECMWF’s AI ensemble (AIFS ENS), 50 runs to about two weeks.',
  mwuk_ens: 'MWUK’s own ensemble: ten forecasts to fifteen days. Each follows one real run of a weather centre, and another carries it on where that one ends. They are set around MWUK’s own forecast, as far from it as that forecast has been wrong at that range during 2026.',
  short_ens: 'MWUK SHORT’s own ensemble: ten forecasts to almost five days, each following one real run of a detailed model: the newest and the ones before it. Runs that disagree show what is still open.',
  icon_epsm: 'The average of the German weather service’s ensemble for Europe (ICON-EU-EPS): 40 runs at about 20 km, to five days. It covers Europe and the nearby Atlantic only.',
  consensus_eu: 'The whole of Europe, on a 10 km map. It is the same forecast as MWUK, so a place in the UK or Ireland reads the same on both. Further out it joins the models that reach there. For temperature, dew point, wind, gusts and pressure, how much each one counts was measured against weather stations, and its rain covers about as much ground as Europe’s weather radars show. On the Location page, places in Europe have this forecast.',
  mix_eu: 'The whole of Europe, on a 10 km map, almost five days ahead. Over the UK and Ireland it is MWUK SHORT itself. Around them it brings together three detailed models: DWD ICON-EU, Météo-France ARPEGE and the Met Office Global.',
  consensus: 'Nine models joined into one forecast on a 2 km map (the Met Office UKV and Global, ECMWF and its AI model, GFS and its AI model, ICON-EU, Canada’s GDPS and France’s ARPEGE). For temperature, dew point, wind, gusts and pressure, how much each model counts was measured against weather stations across the UK and Ireland through 2026, and it changes with how far ahead you look: the UKV and ICON-EU count most in the first day, ECMWF’s AI model and the other world models more after that. Each model’s usual error is taken off, and the UKV’s own detail of hills, valleys and coasts is kept. Its rain is made another way, because every model spreads light rain too widely: each is first corrected against the Met Office radar, and together they cover about as much ground as the radar shows. In the first hours the rain begins from the newest radar picture, moved along the way the rain is going, and the nine models take over from there. Newer pictures are taken in as they come. The chance of rain comes from how many of the nine have rain near a place. After the first two days it also counts how many of ECMWF’s 30 to 50 forecasts bring rain. How far you can see, and how likely fog is, come from how damp five of the models have the air, set against what weather stations reported through 2026: on their own the models hardly ever give fog where it comes. Most other layers are the middle of the nine, which takes neither extreme. There is a new run every three hours, each made from the models’ newest runs (a slow model joins with its last one), with a map for every hour of the first two days, every three hours to five days and every six hours after that. Models showing rain and the temperature and pressure spreads show how far they agree. Its precipitation type is its own rate in the kind the models give there: the middle of their rain, sleet and snow, or ice where at least two, and half of those with something falling, show ice.',
};

/* questions to start with: each picks a model, a layer and the hour now (the first model in the list
   that has the layer) */
export const QUESTIONS = [
  { key: 'rain', label: 'Will it rain?', models: ['mix', 'ukv', 'icon', 'gfs'], v: 'precip_rate' },
  { key: 'snow', label: 'Snow?', models: ['mix', 'ukv', 'icon'], v: 'snow_cond' },
  { key: 'cold', label: 'How cold?', models: ['mix', 'ukv', 'gfs'], v: 't2' },
  { key: 'wind', label: 'Wind?', models: ['mix', 'ukv', 'gfs'], v: 'gust10' },
  { key: 'storms', label: 'Storms?', models: ['ukv', 'gfs'], v: 'lightning', alt: 'cape_mu' },
  { key: 'sun', label: 'Cloud or sun?', models: ['mix', 'ukv', 'gfs'], v: 'tcc' },
];

/* Simple mode's layers: the ones that answer everyday questions (those the model has) */
export const ESSENTIALS = ['precip_rate', 'ptype', 'precip_total', 'snow_cond', 'snow_risk', 'snow_acc', 't2', 'feels', 'gust10', 'wind10', 'tcc',
  'lightning', 'fog_vis', 'mslp', 'uv_index'];

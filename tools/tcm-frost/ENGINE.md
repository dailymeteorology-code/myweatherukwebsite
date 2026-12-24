# MWUK FROST 2: the method

MyWeatherUK's own snow model: the chance of snow, how much settles, what lies on the ground, the risk, and the air behind it, ten days
ahead, every six hours. Two maps, the UK and Ireland at 2 km and Europe at 5 km, plus the air over Europe at 10 km.

    python -m frost.run --region uk|eu --cycle 2026122412       one map
    python -m frost.air --cycle 2026122412                      the air
    python -m frost.nest --cycle 2026122412 --out DIR           the UK's run laid into Europe's
    python -m frost.route                                       what is due (GitHub Actions, .github/workflows/frost.yml)

## The forecasts

All public open data: ECMWF's copy on Google Cloud (else AWS), NOAA and the Met Office on AWS, the German weather service's server.
Never Open-Meteo.

| Model | Forecasts | Resolution | Reach used | Its own word on rain or snow |
|---|---|---|---|---|
| Met Office UKV, its last four runs | 4 | 2 km | 54 h (03 and 15 UTC: 120 h) | snowfall rate |
| DWD ICON-D2 | 1 | 2.2 km | 48 h | snowfall |
| DWD ICON-EU | 1 | 6.5 km | 120 h | snowfall |
| Met Office Global | 1 | 10 km | 168 h | snowfall rate |
| ECMWF IFS | 1 | 0.25° | 240 h | snowfall |
| ECMWF AIFS | 1 | 0.25° | 240 h | snowfall |
| NOAA GFS | 1 | 0.25° | 240 h | frozen share |
| ECMWF IFS ensemble | 50 | 0.25° | 240 h | snowfall |
| ECMWF AIFS ensemble | 50 | 0.25° | 240 h | snowfall |
| DWD ICON-EU-EPS | 40 | 20 km | 120 h | snowfall |
| NOAA GEFS | 30 | 0.5° | 240 h | yes or no |

A run that stops short (the IFS, its ensemble and the Met Office Global at 06 and 18 UTC) is carried on by the same model's last long
run, member by member, so that snow lying at the seam goes on lying. The German ensemble's 06 and 18 UTC runs give snow every six hours
and rain every three: the three hours take their share of the six hours' snow. A run older than the cycle counts for less (three
quarters for every six hours).

## From a model to the ground (`frost/physics.py`)

Every forecast goes through the same steps on every land cell, whose height comes from the 250 m Copernicus terrain model.

1. **To the real height.** Temperature and dew point move from the model's smooth ground to the real one by the model's own fall of
   temperature between the ground and 850 hPa. Hills it smoothed away get a little more rain or snow, valleys a little less.
2. **Rain, sleet or snow.** Two logistic equations fitted to what 1,100 European airports reported (`fit/rain_or_snow.py`), from what
   the model itself says, the wet bulb at the real ground, the air at 850 hPa, how hard it falls, how dry the air is, how near the sea
   is, and whether the place is in the British Isles. There is a rule each for ECMWF (used for the German models and the Met Office
   Global too), GFS, its ensemble, and the UKV.
3. **Voices.** One run cannot say how sure it is near freezing. Each run is reckoned as several voices (five for the UK, three for
   Europe) that differ in three things: how readily they turn from rain to snow, how light their snow is, and how warm the ground is
   where they stand. An ensemble's members share the same differences out between them.
4. **Falling and settling.** Falling snow has the depth La Chapelle (1961) gives it: 0.7 cm a millimetre of water at 0 °C, 1 cm at
   -5.5 °C. What a millimetre leaves
   on the ground was fitted to station depths: 0.4 cm at a wet bulb of 0 °C, 0.6 at -1 °C, 1.0 at -3 °C, 1.15 at -5 °C and below, 0.2 to
   0.3 in a thaw. Gauges catch only part of the snow in wind (beside GFS they hold 87 % on mild days and 74 % between -5 and 2 °C,
   `fit/gauges.py`), so a model's millimetre counts as 0.84 of a gauge's.
5. **Settling and melting.** The pack sinks under its own weight, and melts with the warmth of the air, the height of the sun, rain,
   and the warmth of the soil, which follows the air of about three days. Fitted together with step 4 (`fit/lying_snow.py`).
6. **Freezing rain.** A chance from the frost at the ground, the warm air above it and the model's own share of rain.

What lies at the start is the ground of ICON and the IFS.

## The blend (`frost/blend.py`)

- **Weights** by lead time (`config.SOURCES`): a judgement from published scores, not fitted. The UKV and ICON-D2 lead the first two
  days, the ensembles later. A model that covers only part of the map counts less and less towards its edge, so no line shows.
- **The chance of snow** is the weighted share of the forecasts with at least 0.2 cm falling. A single fine model is not taken at its
  word for where a shower is: its chance is that of the surroundings.
- **The amount** keeps the pattern of the average and has the amounts of a typical forecast there: each voice's amounts within about
  150 km are put in order, and their averages, rank by rank, take the places of the mean's own. Beyond three days the plain mean
  gradually takes over.
- **The risk** comes from the chances of what settles in 24 hours: Low at 25 % of 0.2 cm; Moderate at 30 % of 1 cm or 15 % of 2 cm;
  High at 30 % of 5 cm or 65 % of 2 cm; Severe at 30 % of 10 cm or 70 % of 5 cm.
- **What lies** is the middle voice's. **Drifting** is the chance that the wind lifts snow of that age and cold (Li and Pomeroy 1997)
  times the chance that a centimetre lies.
- **The UK in Europe's map**: the 2 km run is laid into Europe's, so a place there reads the same on both.

## The air (`frost/air.py`)

ICON-EU, IFS, AIFS, Met Office Global and GFS, taken apart one by one on TCM NOVA's 10 km map: how moist the low air and the layer where
flakes grow are, winds coming together, the turning of a low, warm air riding up, a trough aloft, hills, the freezing level, warm air
aloft, and showers off a warm sea (its temperature against the air at 850 hPa, and how long the wind has crossed it).

**What snow needs** marks cold, moisture, lift and frozen ground. Its thresholds are the values beyond which airports report snow at
least 1.2 times as often as in the cold in general (`fit/needs.py`, 205,966 reports). In the cold, snow was reported 51.7 % of the time
with both moisture and lift, 39 % with moisture alone, 9.1 % with lift alone and 5.3 % with neither.

**Usual for the time of year**: how often snow falls at a place by date and height, from every fourth day of April 2021 to December
2025. Days a year at the middle place of each country: Iceland 151, Norway 132, Finland 115, Sweden 92, Latvia 74, Switzerland 52, Poland
39, Germany 24, UK 9, Ireland 6, France 6, Spain 2. Too many in Italy (2.3 times) and too few in Iberia (0.6).

## How well it does

All on days or winters left out of the fit; the figures are the mean square error of the chance, lower is better, against FROST 1's
fixed limits.

**Rain or snow, "near 0 °C" meaning a wet bulb of -1.5 to 2.5 °C**

| Rule | Reports | All | Near 0 °C | British Isles near 0 °C |
|---|---|---|---|---|
| ECMWF | 135,537 | .0324 → .0246 | .1149 → .0942 | .0957 → .0646 |
| GFS | 121,192 | .0831 → .0482 | .1715 → .1256 | .1498 → .0916 |
| GEFS | 121,192 | .0999 → .0485 | .2368 → .1264 | .2792 → .0887 |
| UKV | 8,450 | .0615 → .0407 | .1550 → .1028 | the same |

ECMWF's chances come true as said: 9 % → 8 %, 22 → 24, 40 → 40, 60 → 63, 78 → 78, 91 → 90, 99 → 99. In the British Isles near 0 °C the
American ensemble said snow 54 % of the time where 22 % came, and the UKV 10 % where 27 % came; both are put right. Freezing rain: ranking
.86, skill .22.

**Snow on the ground**, 110,580 station days; 58,620 of them wet and cold on bare ground. What came where the forecast said so much:

| It said (cm) | FROST 2: came | The 10:1 rule: came |
|---|---|---|
| 0.2 to 0.5 | 0.23 | 0.03 |
| 0.5 to 1 | 0.59 | 0.13 |
| 1 to 2 | 1.21 | 0.33 |
| 2 to 4 | 2.45 | 0.95 |
| 4 to 7 | 4.72 | 2.25 |
| 7 to 12 | 8.22 | 4.28 |
| 12 and more | 11.49 | 7.94 |

So the rule of thumb gives two to four times what lies there a day later. The chances of an amount, scored on two winters left out of the
fit (log score, lower is better), against the first version of these numbers: 1 cm .219 → .178 and .301 → .235; 2 cm .160 → .130 and
.206 → .158; 5 cm .072 → .057 and .074 → .061; 10 cm .035 → .029 and .032 → .029. A chance of 29 % of 1 cm came true 27 % of the time,
one of 14 % 17 %, one of 69 % 50 %. A wider spread of the snow's lightness (.8 to .95 instead of .65) scores a little better still at
the stations; part of that is the gauges' own error, and the forecasts already differ in how much falls.

**The whole chain on this winter's snow.** A smaller run (UKV, Met Office Global, IFS, AIFS, GFS and three members of three ensembles; the
German models keep no old runs) for 16 and 27 November and 9 December 2026, 00 UTC, the next 48 hours, against the reports of 895
European airports, none of them used in a fit: 39,267 station periods of three hours, 2,715 with snow or sleet. The chance stands for
0.2 cm, about what falls when a third or more of an airport's reports have snow:

| It said | Periods | Snow or sleet in a third or more of the reports | In any report |
|---|---|---|---|
| under 1 % | 33,470 | 1 % | 2 % |
| 1 to 5 % | 2,143 | 7 % | 12 % |
| 9 % | 1,186 | 13 % | 24 % |
| 22 % | 865 | 20 % | 37 % |
| 39 % | 589 | 45 % | 68 % |
| 60 % | 450 | 62 % | 81 % |
| 79 % | 386 | 76 % | 86 % |
| 96 % | 178 | 82 % | 89 % |

Mean square error .0268, against .0424 for always saying the average; within -1.5 to 2.5 °C .0457 against .0758. Where it called what fell
rain, 3 % of the wet reports had snow or sleet; sleet, 73 %; snow, 93 %. The snow it gave under 1 % was nearly all light flurries from low
cloud. In the British Isles only 42 of 5,461 periods had any snow, too few to say much: .0060 against .0076.

Depths at 141 stations on the same days (NOAA's GHCN-Daily, which has few stations so soon): where snow lay already, 1.4 cm expected
came as 1.5 cm, 2.8 as 2.3, 0.7 as 0.2, 0.3 as none. **What lies at the start** decides much of the rest. ECMWF's open field has nothing at most
stations with 1 to 5 cm; the German analysis, which every live run uses, is close: on 24 December 2026 it held 12.6 cm on average at
154 Finnish stations that measured 12.6 (correlation .97), and 11.5 cm against 8.0 at 102 in the Austrian Alps (.77).

## Outputs

One byte a cell, as Model Data's frames, a file for every map and time; `_place.bin` with every land cell's whole forecast; `manifest.json`
(every source's run, members, periods and problems) and `log.txt`. Release files `frost-…` (UK), `frost-eu-…` and `frost-air-…`, mirrored
by `server/tcmFrost.js`. A run published before `config.REBUILD_BEFORE` is made again while it is still kept.

## Limits

- The blend as a whole has been checked on three days of one early winter only.
- The weights are a judgement.
- A chance of 1 cm above half is still too sure of itself on the ground: 69 % came true 50 % of the time.
- How much snow the gauges miss is an average: more on open, windy ground, less in woods and valleys.
- The amounts leave out drifting, and nothing on the map is finer than 2 km (UK) or 5 km (Europe).
- What is usual is that of 2021 to 2025, not a thirty-year average.

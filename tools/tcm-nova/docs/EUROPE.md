# TCM NOVA for Europe, the Atlantic and North Africa

Thunderstorms from the middle of the Atlantic to the Urals and from Svalbard to the Sahel, four times a day, four days ahead (engine
`nova-europe-2.1`, `nova/europe/`, 24 and 26 December 2026). It has its own index, its own ground and its own seasons: the UK run's equations were
fitted to the UK alone and are not used outside it. Over the UK and Ireland the map shows the UK run's own forecast, so a place reads the
same on both. Every hour a forecast for each half hour and hour ahead is made from its newest run ([HOUR_BY_HOUR.md](HOUR_BY_HOUR.md)).

| | |
|---|---|
| Runs | 03:00, 09:00, 15:00 and 21:00 Europe/London, 33 maps, every 3 hours to 96 h |
| Map | 10 km squares of equal area (EPSG:3035), 1172 x 756, `storm10km`: 46 W to 62 E and 13 to 75 N, and 100 km more all round. From 24 to 26 December 2026 it was 680 x 670 of these (`wide10km`), before that 510 x 420, which ended at the African coast |
| Air from | ICON-EU, ECMWF IFS, Met Office Global, GFS, ECMWF AIFS |
| Members' rain from | ECMWF ensemble (50), AIFS ensemble (50), ICON-EU ensemble (40), GEFS (30) |

The user, 23 December 2026: "the outlook should be going out as far as the current Europe Lightning does, so it covers the whole of Europe and
the Atlantic, Also add Northern Africa to the options, with its lightning as well. [...] make the model even more accurate as it is still missing
out on quite a few lightning strikes and areas. [...] you need it to have seasonal impacts, where it is, and so so much more".

And on 26 December 2026: "fix the model so it works over the central Atlantic as it shows lightning there, but no risk areas". The map of the 24th was
a square on this projection, whose west side runs aslant over the ocean: at 28 N it ended at 28 W, while the site shows lightning as far as 46 W. The map
now holds the whole of that box (`areas.BOX`, the lightning archive's region `storm`). The box is no square here, so the corners beyond it stay empty, a
third of the cells; the models' air is read for 400 km beyond it (`areas.AIR_KM`), since a place's chance also rests on what lies round about. The index had
learned from the lightning between 45 W and 60 E all along (`fit3/wide_data/`), so nothing in it had to change, and the old map's cells keep the values they
had. Runs and rows of the old map are still read: by the nightly check (`nightly/days.py`), and by the pages, which take a map's size from the run.

## How a map is made

1. **Each model's air is taken apart** (`ingredients.py`): 40 measures of every column. Buoyant energy lifted from the ground, from the
   mixed layer and from the most unstable level, and the part of it that lies between -10 and -30 °C, where cloud becomes charged;
   what holds the air down; height and temperature of the cloud base and of the storm tops; how fast it cools with height; moisture
   at every level; wind shear and turning; the pull of dry air; the ground's and the sea's warmth against the air above.
2. **Where they meet** (`fields.py`): 12 measures from the maps themselves. Winds coming together near the ground and at 1.5 km,
   air spreading out at 9 km, moisture gathering, fronts, warm and cold air arriving, lift ahead of a trough, spin, and the wind
   being lifted by the ground it meets, dry and moist.
3. **The place and the season**: 13. Height, roughness, land or sea, distance to the coast, height against the country around it, latitude, the
   usual lightning of that week of the year there; how high the sun stands now and at noon, the day of the year, the local hour.
4. **What lies round about** (`storm.surroundings`): 6. The rain and the buoyant energy of the next hundreds of kilometres. A single column of a
   global model misplaces its shower by some tens of kilometres; the country round it says that there are showers.
5. **The index** (`index.py`, `trees.py`, `storm_index.npz`): 320 decision trees, each correcting those before it, and two small neural
   networks turn those 71 numbers into the chance of lightning. Trees and networks err in different ways: the mean is better than either.
6. **The members** (`storm.py`): each model says how unstable the air is, but not surely where the showers will be. So the same air is met by the
   rain of each of 170 ensemble members, with what that member has round about. The share this has in the chance grows from a fifth at first to three
   fifths after four days.
7. **ICON-EU's own lightning** (its lightning potential, from the ice and water that charge a cloud) moves the chance up or down, most on the first day.
   ICON-EU covers 29.5 to 70.5 N and 23.5 W to 62.5 E: over the last 300 km its share fades out, so that no edge shows.
8. **Set against what happened** (`europe_index.json`): the chance of lightning within 40 km (25 miles) in the three hours around the time, and on
   a whole-day map at any time of that day (UK time), as often as it says. Hours ahead, the season and the place each have their say, see below. It
   is the UK run's yardstick (`nova/chance.py`), and the levels of risk drawn from it are the UK's too (`src/lib/stormRisk.js`).
9. **The strikes already seen** (`nova/seen.py`): those of the three hours before the run, carried on with the wind, speak in its first two maps.
10. **What a storm would bring there** (`nova/dangers.py`): the chance of a storm, times the share of storms that bring large hail,
    damaging gusts, rotation or a tornado in such air.

`ingredients` on the map says which of the four things a storm needs are there at a place: moisture, unstable air, lift, wind shear. How much
moisture and cold-cloud energy count as "there" changes with the height of the sun, because a winter storm over a warm sea gets by on far less than
one in July. On the learning days 12 % of all places had moist and unstable air, and 19 % of those were struck, against 1.6 % of the others; with
lift as well 24 %, without 12 %.

## Its areas

The run is one map; the page shows it as Europe (north of 34 N) or as North Africa (south of 37.6 N, 26 W to 40 E). A day or a time is named by
the area on show: a storm over Chad does not make a day High for Europe. `areas.py` notes the highest value of every map in each area
(`areas` beside `stats` in the manifest), `src/lib/novaAreas.js` and `server/novaRisk.js` do the rest. The automatic outlook and the drawing
tools look only at the first map's part of it (`EUROPE_PART`).

## The UK and Ireland inside it

The user (23 December 2026): "when I switch to the EU view it shows completely different data for the UK". Two forecasts had been made for the
same ground, from different models, on different maps, and some layers of one name were worked out in two ways.

* `europe/uk_run.py` fetches the newest UK run of the same cycle (or one at most 12 hours older, and says which). Europe's run waits for it.
* `nest.py` lays every layer the UK run has into Europe's map: in each 10 km square the mean of the UK's 2 km squares. Beyond the edge of the UK's
  map the difference between the two is carried outwards and fades over 200 km, so that no line shows where one ends.
* What only Europe's run has (its own ingredients, for one) stays Europe's everywhere.
* The manifest's `uk` names the run that was laid in and the layers. An hour of the hourly run gets the UK's own hour the same way, and is named
  with it (`hourly.highest_three`).

## What it learned from

434 days of GFS (every fourth day, April 2021 to December 2025, four times a day) against that day's lightning in half-degree cells from 5 to
75 N and 45 W to 60 E: the WGLC record of Kaplan and Lau, from the WWLLN network (CC BY 4.0). 835,000 cells and days, 305,000 of them struck.

**Tested on 2023, a year left out.** Ranking: how often a struck place is ranked above one that was not (.5 is a coin, 1 is perfect). Skill:
how much better than always saying the average (log score).

| Area | Skill | | Season | Skill |
|---|---|---|---|---|
| All (ranking .974) | .558 | | December to February | .605 |
| Europe | .563 | | March to May | .574 |
| its land | .555 | | June to August | .515 |
| Britain and Ireland | .435 | | September to November | .523 |
| Atlantic | .461 | | North Africa's land | .566 |
| | | | Sahara and Sahel | .507 |

## Set against forecasts

258 to 516 times of GFS forecasts from 19 October to 24 December 2026, 6 to 96 hours ahead, against 1.7 million strikes recorded by Blitzortung and
the Met Office within 40 km. Every number below is from days left out of the fit.

**Against the engine before it** (1.3), the same forecasts and strikes, on the first map's area:

| Skill, three-hour maps | All | Land | Britain, Ireland | North Sea, Norway | Mediterranean | N Atlantic | North Africa's coast | East of 35 E |
|---|---|---|---|---|---|---|---|---|
| Engine 1.3 | .428 | .414 | .244 | .324 | .390 | .187 | .395 | .389 |
| **Engine 2.0** | **.457** | **.434** | **.297** | **.350** | **.404** | **.275** | **.430** | **.458** |

| | Engine 1.3 | Engine 2.0 |
|---|---|---|
| Ranking | .960 | .969 |
| Struck places inside "3 % or more" (share of the map that is) | 80.7 % (5.0 %) | 85.4 % (5.5 %) |
| the same over Britain and Ireland | 44.8 % (2.1 %) | 58.8 % (3.9 %) |
| Struck places inside "10 % or more" | 62.1 % (2.2 %) | 66.4 % (2.3 %) |

**The whole of the new map**, by hours ahead:

| Skill, three-hour maps | to 12 h | to 30 h | to 54 h | to 96 h |
|---|---|---|---|---|
| All | .444 | .417 | .417 | .356 |
| Europe's land | .501 | .461 | .477 | .405 |
| Britain and Ireland | .426 | .214 | .402 | .230 |

| It said, three hours | 1.7 % | 4.2 % | 7.7 % | 14 % | 24 % | 36 % | 51 % | 66 % |
|---|---|---|---|---|---|---|---|---|
| Lightning came | 1.3 % | 3.7 % | 7.3 % | 14 % | 25 % | 37 % | 54 % | 71 % |

| It said, the whole day | 4 % | 8 % | 14 % | 25 % | 37 % | 52 % | 69 % | 90 % |
|---|---|---|---|---|---|---|---|---|
| Lightning came that day | 3.4 % | 6.1 % | 12 % | 22 % | 33 % | 47 % | 65 % | 87 % |

The whole day: 95 days, skill .403 (day 2 .428, day 3 .409, day 4 .372). It is worked out with the UK's two numbers, which hold here too.

**The place.** With one line for all places the skill was .362, with a step for each .398. The strikes we have come from a volunteer network that hears
well over Europe (north of 36 N, 12 W to 32 E) and less well over the far Atlantic, Africa and the lands east of the Black Sea. There a place that
seems to get fewer strikes than the index says may only be heard less, so a step down counts half; a step up counts whole everywhere.

**The seasons.** Those weeks are autumn and early winter, so the rest of the year rests on airports: 1.35 million three-hour spells at about 1,000
airports on the learning days, thunder reported in 14,900 of them. The index means somewhat more thunder under a high sun than under a low one
(`season`, .3 per unit of the noon sun's sine). With that and the places in, spring, summer and autumn each come within a tenth of what was reported.
In winter airports report a third less than the index says, while the strikes recorded in those weeks agree with it: the strikes are followed.

**ICON-EU's lightning** could be tried on the runs of two days only (the German weather service keeps no more), so it moves the chance carefully: skill
.421 to .458 for the first six hours, .496 to .507 to 15 h, .530 to .540 to 27 h.

## What a storm brings

No open record of large hail or damaging gusts covers Europe, so those shares are **not fitted to reports**. They are set by hand to
follow what these studies found:

- Large hail and severe gusts go with strong instability and strong deep shear together: Púčik, Groenemeijer, Rýva and Kolář (2015),
  *Proximity soundings of severe and nonsevere thunderstorms in central Europe*, Monthly Weather Review; Taszarek, Allen, Púčik,
  Hoogewind and Brooks (2020), *Severe convective storms across Europe and the United States, Part II*, Journal of Climate 33.
- The chance of a danger is the chance of a storm times the chance that a storm brings it: Rädler, Groenemeijer, Faust and Sausen
  (2018), *Detecting severe weather trends using an additive regressive convective hazard model (AR-CHaMo)*, Journal of Applied
  Meteorology and Climatology 57; Battaglioli, Groenemeijer, Púčik, Taszarek, Ulbrich and Rust (2023), *Modeled multidecadal trends of
  lightning and (very) large hail in Europe and North America (1950-2021)*, in the same journal.

One rule rests on physics alone, not on a study's numbers: air that freezes a few hundred metres up holds too little water to grow large
stones, so below a freezing level of 2,200 m the share of storms with 2 cm hail falls away, to a tenth of it at 800 m (`dangers.POLAR`, 25
December 2026). Before it, very unstable polar air off Scotland (466 J/kg, freezing at 940 m) had been given such hail in one storm of five.

Typical shares of storms that bring hail of 2 cm, of 5 cm, and damaging gusts: December showers .2 %, 0, 2.6 %; a cold front's line in
a gale 0, 0, 22 %; a hot, sheared day in the Po valley 76 %, 18 %, and gusts likely. Hail of any size is fitted to airport reports.

## What it cannot do

- It has been checked as a forecast in autumn and early winter only. Summer rests on the learning days and the airports.
- South of 25 N it is little better than the season's average so far (skill .04): few of the strikes there are heard, and the storms of the Sahel run
  along lines that a global model does not have.
- Over the Atlantic it says a fifth to a quarter too much, as far as the strikes heard there can tell.
- The replay used one model. What five models and four ensembles say together should be surer; the numbers will be set again on the model's own runs.
- 10 km squares show where storms are likely, not the single storm.
- When a model is late or missing the others carry on; the run says which were used.

## How it keeps learning

Every night its maps are checked against the lightning that came, and six numbers learn how far to raise, lower or sharpen its chances, also for
North Africa, the Mediterranean and the north on their own: `docs/NIGHTLY.md`.

## Making it again

In `fit3/`: `wide_data/` (what it learns from: GFS from NOAA's open archive, the lightning record, the ground, this autumn's forecasts), `wide_learn.py` (trees and networks, into
`storm_index.npz`), `wide_fit.py` (what their answer means: `table`, `places`, `shares`, `air`, `season`, `cal`, `day`, `needs`, `notes`, into
`europe_index.json`; after `cal` always run `notes`, which holds the words the page says of it), `europe_fit.py` (the shares of hail, from airports). Tests:
`tests/test_europe.py`, `tests/test_nest.py`, `tests/test_chance.py`.

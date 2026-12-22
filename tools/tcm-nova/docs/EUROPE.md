# TCM NOVA Europe

Thunderstorms for the whole of Europe, four times a day, four days ahead (engine `nova-europe-1.0`, `nova/europe/`, 22 December 2026).
It has its own index, its own ground and its own seasons: nothing in it is copied from the UK run, whose equations were fitted to
the UK alone.

| | |
|---|---|
| Runs | 03:00, 09:00, 15:00 and 21:00 Europe/London, 33 maps, every 3 hours to 96 h |
| Map | 10 km squares of equal area (EPSG:3035), 510 x 420: Iceland and Portugal to western Russia and Turkey, the North Cape to the coast of Africa |
| Air from | ICON-EU, ECMWF IFS, Met Office Global, GFS, ECMWF AIFS |
| Members' rain from | ECMWF ensemble (50), AIFS ensemble (50), ICON-EU ensemble (40), GEFS (30) |

## How a map is made

1. **Each model's air is taken apart** (`ingredients.py`): 40 measures of every column. Buoyant energy lifted from the ground, from the
   mixed layer and from the most unstable level, and the part of it that lies between -10 and -30 °C, where cloud becomes charged;
   what holds the air down; height and temperature of the cloud base and of the storm tops; how fast it cools with height; moisture
   at every level; wind shear and turning; the pull of dry air; the ground's and the sea's warmth against the air above.
2. **Where they meet** (`fields.py`): 12 measures from the maps themselves. Winds coming together near the ground and at 1.5 km,
   air spreading out at 9 km, moisture gathering, fronts, warm and cold air arriving, lift ahead of a trough, spin, and the wind
   being lifted by the ground it meets, dry and moist.
3. **The place and the season**: height, roughness, land or sea, distance to the coast, height against the country around it,
   latitude, the usual lightning of that week of the year; how high the sun stands now and at noon, the day of the year, the local hour.
4. **The index** (`index.py`): three small neural networks turn those 65 numbers into the chance of lightning.
5. **The members** (`storm.py`): each model says how unstable the air is, but not surely where the showers will be. So the same air is
   met by the rain of each of 170 ensemble members. That chance is worth 60 % of the whole at first and all of it after four days.
6. **Set against what happened**: the result means thunder within 25 km in the three hours around the time, as often as it says.
7. **What a storm would bring there** (`nova/dangers.py`): the chance of a storm, times the share of storms that bring large hail,
   damaging gusts, rotation or a tornado in such air.

`ingredients` on the map says which of the four things a storm needs are there at a place: moisture, unstable air, lift, wind shear.
How much moisture and cold-cloud energy count as "there" changes with the height of the sun, because a winter storm over a warm sea
gets by on far less than one in July.

## What it learned from

434 days of GFS (every fourth day, April 2021 to December 2025, four times a day) against that day's lightning in half-degree cells: the
WGLC record of Kaplan and Lau, from the WWLLN network (CC BY 4.0).

**Tested a year at a time, on the year left out.** Ranking: how often a struck place is ranked above one that was not (.5 is a coin,
1 is perfect). Skill: how much better than always saying the average (log score).

| | Ranking | Skill |
|---|---|---|
| The usual lightning of the week and the place | .848 | .081 |
| Buoyant energy and rain | .923 | .269 |
| All 40 measures of the column | .965 | .397 |
| and where they meet | .967 | .407 |
| **and the ground and the season (what is used)** | **.971** | **.435** |

| Season | Ranking | Skill | | Season | Ranking | Skill |
|---|---|---|---|---|---|---|
| December to February | .981 | .420 | | June to August | .955 | .438 |
| March to May | .970 | .400 | | September to November | .975 | .436 |

| Region | Ranking | Skill | | Region | Ranking | Skill |
|---|---|---|---|---|---|---|
| Britain and Ireland | .959 | .178 | | Western Mediterranean | .944 | .407 |
| Nordic countries | .977 | .375 | | Italy and the Adriatic | .942 | .464 |
| France, Low Countries | .956 | .380 | | Balkans and Greece | .959 | .510 |
| Germany, Poland, Czechia | .951 | .376 | | Turkey and Cyprus | .957 | .490 |
| Alps and north Italy | .949 | .467 | | Ukraine, west Russia | .965 | .441 |
| Iberia | .951 | .395 | | Iceland | .943 | .042 |

## Set against forecasts

GFS forecasts from 7 November to 21 December 2026, made up to four days before, against the strikes recorded within 25 km (Blitzortung
and the Met Office):

| | Day 1 | Day 2 | Day 3 | Day 4 |
|---|---|---|---|---|
| Skill, one model | .167 | .127 | .112 | .081 |
| Ranking, one model | .974 | .966 | .964 | .946 |

| It said | 1.4 % | 3 % | 7 % | 14 % | 24 % | 38 % |
|---|---|---|---|---|---|---|
| Thunder came, one model | 1.5 % | 3.6 % | 8.1 % | 14 % | 23 % | 32 % |
| Thunder came, with the ensemble | 1.8 % | 3.8 % | 7.5 % | 14 % | 19 % | 34 % |

**The seasons.** Those weeks are winter, so the rest of the year rests on airports: 1.24 million three-hour spells at about 1,000
airports on 361 of the learning days, thunder reported in 14,023 of them. The same index means somewhat more thunder under a high sun
than under a low one; with that put in, it says between 0.93 and 1.16 times what was reported in every month of the year (without
it, 1.57 times in January and 0.87 in June).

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

Typical shares of storms that bring hail of 2 cm, of 5 cm, and damaging gusts: December showers .2 %, 0, 2.6 %; a cold front's line in
a gale 0, 0, 22 %; a hot, sheared day in the Po valley 76 %, 18 %, and gusts likely. Hail of any size is fitted to airport reports.

## What it cannot do

- In the weeks it was checked it said too little for the coasts of Norway (a third of what came), and for the coasts of the North Sea and
  the sea off Brittany (about half); and three to four times too much over the Atlantic west of Ireland. Six weeks are too few to correct
  single regions by.
- It has been checked as a forecast in early winter only. Summer rests on the learning days and the airports.
- Iceland has so little lightning that the index is hardly better there than its average.
- 10 km squares show where storms are likely, not the single storm.
- When a model is late or missing the others carry on; the run says which were used.

## Making it again

`fit3/europe_fit.py`, a part at a time: `nets`, `cal_table`, `cal`, `air`, `seasons`, `rest`, `notes`. Its head says what each needs. After
`seasons` always run `cal` and `rest` again; `notes` holds the words the page says of it. Tests: `tests/test_europe.py`.

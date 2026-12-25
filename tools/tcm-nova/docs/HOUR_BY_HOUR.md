# TCM NOVA hour by hour

A new forecast every full hour: every half hour of the first twelve hours, then every hour to the end of the run it is made from
(engine `nova-hourly-1.2`, `nova/hourly.py`, 24 December 2026). Two products: `mainh` for the UK and Ireland on the Main Run's 2 km
grid, `europeh` for Europe, the Atlantic and North Africa on their 10 km grid.

The Main Run and Europe's take every model apart level by level and need some forty machines between them. They stay as they are, four
times a day in steps of three hours. What changes from one hour to the next is much less than that, and most of what it brings can be
had at once: the newest UKV run and the lightning of the last hours.

## How a run is made

1. **The run it starts from** is the newest one that is out. At the Main Run's own hours (03, 09, 15, 21 UK time) it waits up to 25
   minutes for that one; when a newer run comes out later in the hour, the hour is made again from it (`route_ci.py`). The manifest names it (`base`).
2. **The UK's equation is worked out again** at each of the run's three-hourly times, with the lightning of the newest UKV runs: the five
   newest three-hourly ones, which reach 54 hours, and the three newest of the hourly ones between them, which reach twelve. A run is out some three
   hours and a quarter after its time. The air of the other models stays as the run found it. Europe's has no such step: there the first two maps
   of its run are taken as they were before the strikes had their say (`p_model`).
3. **Between two of those times** the chance goes in a straight line on the scale of its odds.
4. **Three hours become one.** The run's chance is that of lightning within 40 km (25 miles) in three hours. The hour's is
   for the half hour before or after the time: `logit p1 = -0.519 + 1.116 logit p3`, and above -1.0 it climbs at 0.55 of that, because on the
   stormiest days the line was too sure of itself.
5. **The lightning just seen**, of the last three hours and both networks, is carried on with the steering wind and counted for the
   next ten hours, less and less (`nova/seen.py`; `hour.seen` in `nova/nova3_combine.json` has the numbers by the hours ahead). At the run's own time only the half hour
   still to come counts.
6. **What a storm could bring** is its share of the storms, as in the full runs (`nova/dangers.py`), between the same two times. Heavy rain (10 mm in three hours) keeps the
   full run's three hours: no hour's share of that means anything.
7. **Whole days** are put together from the hours as from the three-hourly maps (`chance.whole_day`), after each hour has been turned back into three.
8. **Over the UK and Ireland** Europe's map is the UK's own of the same hour, and the level that names an hour counts it (since 1.1).
   Where the UK's models end its chances are 0, which is no forecast: the run keeps a map of how far they reach (`reach.bin`, since 1.2).
   Before that Europe's chances fell to nothing for up to 200 km round the UK's map.

A run takes two to four minutes on one machine and holds only what changes: 6 to 12 MB. Every other map of the page (CAPE, shear, rain, clouds) is the full
run's, between its times (`server/novaHours.js`).

## The levels of risk

An hour's chance is a smaller number than three hours' for the same threat. The levels, Low to High, are told by the three-hour chance on
every map (`src/lib/stormRisk.js`), so on an hour's map they are read from the three-hour chance that goes with it: the line above, the other way round (`chance.three` in
the manifest; `server/novaRisk.js`, `src/lib/novaChance.js`). A level means the same on the map of an hour as on any other.

## What the archive said

93 Main Runs from 19 October to 21 December 2026, every hour of them to four days, against the strikes of the Met Office and Blitzortung.
Every score is for weeks the numbers had not seen (`fit3/hourly.py`). Log skill is the share of the way from the usual chance to a perfect forecast.

**One hour from three.** Said against came, in per cent: 0.1 and 0.1, 1.0 and 1.0, 3.1 and 3.2, 7.0 and 6.9, 12 and 11, 17 and 18, 25 and 27, 34 and 36; above 40 there
are too few hours to say. It ranks places at 0.89 (1 is perfect, 0.5 is chance).

| Hours ahead | log skill | ranking |
|---|---|---|
| up to 6 | 0.300 | 0.900 |
| 6 to 12 | 0.375 | 0.935 |
| 12 to 24 | 0.317 | 0.918 |
| 24 to 54 | 0.298 | 0.904 |
| 54 to 96 | 0.173 | 0.848 |

**The UKV's own hour adds nothing.** The UKV gives its lightning hour by hour. Where it has lightning about, whether it has more or less of it
in that very hour made no difference to how often it came: 0.327 without it, 0.316 with it. So beyond the first hours the timing within
three hours is a guess in the UKV too, and the hours of this forecast change smoothly for that reason. It is no sharper about the hour than the models are.

**Newer UKV runs help a little:** from 0.353 to 0.360 over the first twelve hours, and most where the full run is six or more hours old (0.357 to 0.368).

**The lightning just seen helps most:**

| Hours ahead | without it | with it |
|---|---|---|
| the next half hour | 0.379 | 0.523 |
| half an hour | 0.368 | 0.484 |
| 1 | 0.367 | 0.450 |
| 2 | 0.371 | 0.420 |
| 3 | 0.372 | 0.401 |
| 4 | 0.370 | 0.388 |
| 5 | 0.369 | 0.383 |
| 6 | 0.367 | 0.379 |
| 8 | 0.363 | 0.368 |
| 10 | 0.353 | 0.348 |

By ten hours it no longer helps and says nothing any more. How many strikes there were added little beyond where they fell (and in summer there are far more of them than in the weeks the
numbers come from), so only whether there was any lightning about, and over how much ground, is counted.

## Limits

* The weeks are of one autumn and early winter, over and around the British Isles. The line from three hours to one and the numbers of the strikes are used for Europe and for summer as they
  are. `fit3/hourly.py` is there to repeat it on more.
* Between about 20 and 50 % the first two hours were somewhat too sure: 25 % came true 15 to 19 % of the time, 45 % about 38 %.
* When a network is silent, quiet skies are no sign of quiet: the chance is then never lowered on their account.

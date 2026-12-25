# TCM NOVA 3 (22 December 2026)

The user: "re work the TCM NOVA model, as I have seen it does pretty bad in low end set ups and bad in low CAPE season
like now in winter ... rebuild everything from the ground up if you want to."

## What was wrong

NOVA ran TCM V5's engines, whose thresholds describe summer storms. Triggering expects daytime heating and 5 to 11 g/kg
of moisture, organisation 250 to 1,500 J/kg of CAPE, lightning a storm 3 to 8 km deep. British winter thunder is none
of that: cold air crosses a warmer sea, MUCAPE is 50 to 300 J/kg, the cloud is 4 to 6 km deep, and night is as good as
day. Checked against the Met Office lightning network:

* On 12 to 22 December the engine ranked places barely better than a coin toss (0.56 for the first day; 0.5 is chance)
  and forecast 5.6 times too much. The correction added on 9 December (2.3) brought the amount down, not the ranking.
* Nothing read the lightning the UKV forecasts itself, apart from one map of a single hour in every three.
* The Hyper-Short of then had no correction for its UKV half (4.9 times too much in December), and counted half of all
  radar rain of 25 mm/h or more as thunder. In stable winter air none of it is.

## What NOVA 3 does

The V5 chain still runs for every model (organisation, hail, wind, the environment fields). The thunder chance is new:

1. **The low-CAPE index** (`nova/lowcape.py`, `nova/nova3.py`, `nova/nova3_index.json`), for every model with a profile.
   What decides whether a shower flashes is whether its updraught carries water through the charging zone, about -10 to
   -30 C. So it works out, for the most unstable of the 2 m, 925 and 850 hPa air: CAPE, the part of it in that zone, the
   temperature and depth of the shower's top, how buoyant it is at 500 hPa and at its best, the cloud base temperature;
   and the lapse rates, the sea or ground against 850 and 500 hPa, humidity low, middle and high, shear, wind and rain
   rate. Four small networks (22 inputs, 48 units) turn those into the chance of lightning. Each model's index is pooled
   with the run's own model weights. Trained on GFS forecasts against WWLLN lightning (WGLC, Kaplan & Lau 2021, CC BY
   4.0): 1,640 days, April 2021 to December 2025.
2. **The UKV's own lightning** (`nova/ukv_flash.py`) from its last five three-hourly runs, every hour round the frame,
   as a small lagged ensemble: the share of ground struck nearby, spread over 20 and 80 km. Its scheme makes too few flashes
   in shallow cold showers, so it counts in full only where it is -25 C or warmer at 500 hPa, fades to nothing at -40 C, and
   the index counts for more as it does.
3. **One equation** (`nova/nova3_combine.json`) joins the two with V5's probability and the lead time. Its weights start
   from a fit on every day of 2025 and are adjusted on 93 Main Runs of autumn 2026 against the Met Office network. Its
   answer is already a checked probability, so no calibration curve follows it.

`p_thunder` is the chance of lightning **within 40 km (25 miles)** in the three hours round a map's time, `p_lightning` the chance
**within 10 km** (since engine 3.2; see "25 miles, both networks" below. To 3.1, `p_thunder` meant 10 km + 0.35 km an hour ahead).
Only what is still to come when the run is made counts (engine 3.3).
V5's hazards keep their "given a storm" part and are nested under the new chance.
V5's own probability is kept as `p_thunder_uncal`.

Two more layers for the cold season: `p_hail_any`, the chance of hail of any size at a place, from the UKV's own hail and checked
against airport reports (October to April only; V5's `p_hail` is 2 cm or more), and `sherb`, the severity a storm could reach where
CAPE is small and the wind strong (Sherburn & Parker 2014; not checked here).

**What a storm brings** (engine 3.1, later on 22 December 2026): large hail, damaging gusts, rotation and tornadoes are the chance of a
storm times the share of storms that bring them in such air, from `nova/dangers.py`, the same for the UK, Hyper-Short and Europe.
V5 gave hail of 2 cm to a third and more of the showers of a cold December day; now it is one in five hundred.

**Hyper-Short** gets the same for its UKV half from the latest UKV run alone (the index on the UKV's own profile, that
run's lightning). What it makes of it, with the radar and the strikes, is in `docs/HYPER_SHORT.md`.

## 25 miles, both networks (engine 3.2, 23 December 2026)

The user: "fix the UK model as it showing little to no risk ever tho there is a lot of lightning strikes." They were right: of the 525
strikes in the forecast area on 14 stormy days of December, 2 % fell inside any risk area. Three things were wrong.

* **The meaning.** A map spoke of 10 km round a place three hours ahead and of 44 km four days ahead, and a day's map showed only its
  likeliest three hours. The risk levels (2, 5, 15, 30, 45 and 60 %) were made for lightning within 25 miles at any time of the day.
* **The strikes.** The equation was fitted to the Met Office network alone, which misses more than a quarter of the ground the two
  networks find together.
* **A "no" that was none.** The UKV made no lightning at all in the cold showers of 22 and 23 December, and the equation believed it.

Now (`nova/chance.py`, `nova/seen.py`, fitted by `fit3/within40.py`):

1. **One yardstick at every hour ahead**: within 40 km in three hours, and from it the chance within 10 km.
2. **A day is a day**: the chance at any time of it, from its hours: 1 - exp(-exp(a) rate^b), rate the sum of -log(1 - p).
3. **Both networks** in the fit, the nightly learning and the verification; and the CAPE beside the index.
4. **The strikes already seen**: those of the three hours before a run, carried on with the wind, speak in its first two maps (as they do
   since engine 3.3: next section).

Each week judged by numbers that have not seen it (93 runs, 19 October to 21 December 2026):

| | said/came | AUC | log skill | the equation before |
|---|---|---|---|---|
| within 40 km in three hours | 1.04 | .877 | .258 | .152 |
| within 10 km in three hours | 1.00 | .928 | .292 | |
| within 40 km in the day (221 days of runs) | .98 | .846 | .235 | .180, its likeliest three hours |

| It said, three hours | 3.1 % | 6.9 % | 12 % | 17 % | 24 % | 34 % | 44 % | 55 % | 66 % |
|---|---|---|---|---|---|---|---|---|---|
| Lightning came | 3.0 % | 7.6 % | 13 % | 18 % | 25 % | 38 % | 49 % | 53 % | 66 % |

The highest chance the last run before each day would have shown: 94 % on 22 October, 98 % on 17 and 18 November, 49 % on 15 December,
74 % on 19 December. On the weakest days it is still low: 5 % on 14 December, 2 to 4 % on 3 to 5 December. On quiet days the
middle one is 3.5 %.

**Runs made before this keep the numbers they were published with.** A manifest with a `chance` block has the new meaning; the
site's pages say so of a run without one.

**Hyper-Short** means the same by its chance of a storm since its engine 4 (later the same day): within 40 km, in the three hours round the time.

## The levels of risk, and lightning already over (engine 3.3, the same evening)

The user: "the TCM NOVA is most clearly over exaggerating risk and there are like weird like large blobs of high risk area." There were
two reasons.

**The levels.** "High" was a 60 % chance of *any* lightning within 25 miles. Over a warm sea in winter, and over a third of Europe on a
summer's day, that is ordinary: on 434 days of 2021 to 2025 Europe's map had it on every summer day, on average over 2.5 million km2.
Now the upper levels are for severe storms (hail of 2 cm, damaging gusts, a tornado), as in the outlooks of the weather services, and
lightning alone reaches Slight at most. The one table is `src/lib/stormRisk.js`:

| | Lightning within 25 miles | or a severe storm | How much of Europe's map, winter / spring / summer / autumn |
|---|---|---|---|
| General thunderstorms ("Low") | 3 % | 2 % | 16 / 34 / 48 / 27 % |
| Marginal | 40 % | 5 % | 4 / 10 / 19 / 7 % |
| Slight | 80 % | 15 % | 1.6 / 3.7 / 8.2 / 3.1 % |
| Enhanced | | 30 % | somewhere on 22 days a year |
| Moderate | | 45 % | 5 days a year |
| High | | 60 % | 1 day a year |

It starts at 3 % because the strikes that were missed lay in weak risk. On the UK's archived runs, each week unseen, a day's "Low" or
higher held 97 % of the strikes on a sixth of the map (day two 96 %, day three 95 %), and three hours' 91 % on 3.5 % of it.

**That flatters it**: a few big days have most of the strikes. What came where the map had said less than 3 % (`fit3/within40.py misses`,
25 December):

| Missed | Day one | Day two | Day three | Three hours, to 24 h | to 48 h | to 99 h |
|---|---|---|---|---|---|---|
| of all strikes | 3 % | 4 % | 5 % | 9 % | 10 % | 21 % |
| of a map's strikes, every map the same (five strikes or more) | 28 % | 37 % | 27 % | 40 % | 46 % | 57 % |
| of the places with lightning within 25 miles | 24 % | 28 % | 30 % | 36 % | 40 % | 52 % |

The middle line is the one to quote. Its percentages are off by about 2 points on the whole-day maps (where they say 3 % or more) and by
under 1 on those of three hours. Three days ahead a day's chances of 40 % or more came true about half as often as they said; but that is a
handful of storm spells, the largest (17 to 19 November) went the other way, and a line that knows how many days ahead it is did worse on weeks
it had not seen (log skill .145 to .133), so there is none.

**Lightning already over.** The three hours round a run's own time began an hour and a half before it, and a strike in that hour and a half
stood on the first map as a near-certain disc 80 km across, and so on its whole day. Now only what is still to come counts, and the
strikes seen are what they are: a sign of more. How good a sign, over the first twelve hours of 90 archived runs, each week unseen:

| | Log skill, forecast alone | With the strikes | AUC | Said / came |
|---|---|---|---|---|
| The next hour and a half (1,050 times) | .348 | **.460** | .923 to .949 | 1.01 |
| The three hours after that (1,059 times) | .356 | **.394** | .920 to .928 | .96 |

Close to a strike of the last hour, where the forecast alone had said under 1 %, 1 to 3, 3 to 10, 10 to 30 and more than 30 %, lightning
came again within 40 km in 18, 19, 33, 59 and 84 % of cases; the equation says 17, 22, 29, 53 and 76 %.

**Today, whole.** A run looks ahead from the time it was made, so the last run of a day has only three hours of it, and laid under the
strikes since midnight its map seemed to have missed most of them. On the pages the map of the day a run began in is therefore the
whole day: each hour as the newest run before it forecast it, put together by the rules a run makes its own days by. Nothing is
changed with hindsight, and the page says from which hour on the run itself speaks. The verification, the outlook graphics and the
archive read the run's own part of the day (`server/novaDay.js`; without `?whole=` the day's address gives that too).

## The tests

(Of the index, and of the equation as it was on 22 December; the equation of today is in the section above.)

**The index**, each season scored by networks that never saw it (1.26 million cell-days, 15,322 with lightning). AUC is
how well it ranks places (1 is perfect, 0.5 is chance); log skill is the share of the uncertainty it removes.

| | AUC, CAPE alone | AUC, index | log skill | forecast / observed |
|---|---|---|---|---|
| all | 0.842 | **0.953** | 0.402 | 1.03 |
| November to March | 0.879 | **0.947** | 0.361 | 1.03 |
| November to March, CAPE under 100 J/kg | 0.757 | **0.942** | 0.304 | 1.26 |
| April to October | 0.825 | **0.955** | 0.420 | 1.03 |

**On models it was not trained on**, through the live code, 15 past moments (267,000 places, 0.67% with lightning): AUC 0.938
on GFS, 0.933 ECMWF, 0.952 Met Office Global, 0.920 UKV, with no model reading more than 0.27 (in logits) away from GFS.
Pooled, the four score 0.949 and a log skill of 0.340 against 0.287 for GFS alone.

With the UKV's lightning added, all of 2025 (each two months unseen): log skill 0.409 to 0.435. It adds most from June to
August (0.375 to 0.433) and, taken as it comes, takes away from November to March (0.372 to 0.366). Fading it out in cold
air gives 0.441 over the year and 0.379 from November to March, better in every season (98% likely to be a real gain, by
resampling five-day blocks). Letting it count for more in warm air as well did better on 2025 and worse on autumn 2026, so
it was not done.

**The whole thunder chance**, on NOVA's own runs against the Met Office network. The December days were looked at once before the
cold-air weighting was added, which changed little there: it was not cold enough aloft (-20 C on the 15th).

| | 2.3: AUC | log skill | fc/obs | NOVA 3: AUC | log skill | fc/obs |
|---|---|---|---|---|---|---|
| 19 Oct to 11 Dec, each week unseen | 0.863 | 0.149 | 0.82 | **0.899** | **0.242** | 0.95 |
| first day | 0.899 | 0.186 | 1.53 | **0.949** | **0.352** | 1.08 |
| 24 to 54 h | 0.826 | 0.112 | 0.97 | **0.887** | **0.239** | 0.81 |
| 54 to 99 h | 0.820 | 0.099 | 0.59 | 0.818 | **0.165** | 0.94 |
| 12 to 22 Dec, not in the fit: first day | 0.786 | 0.004 | 1.81 | **0.932** | **0.201** | 0.89 |
| 12 to 22 Dec: 24 to 54 h | 0.731 | 0.015 | 1.03 | **0.812** | **0.103** | 0.69 |
| 12 to 22 Dec: 54 to 99 h | 0.504 | -0.086 | 0.94 | 0.590 | -0.053 | 1.60 |

**The whole-day map** (229 run-days): where it peaks at 2.4, 6.4, 16.6 or 41% there was lightning within 10 km that day on
2.5, 6.8, 20.8 and 39.9% of occasions. Areas of 15% or more saw lightning in 29% of their area (2.3: 9%).

**The UKV half of Hyper-Short**, first 30 h: 12 to 22 December AUC 0.554 to 0.931, forecast/observed 4.9 to 0.85.

**Radar rain of 25 mm/h or more** with lightning within 8 km and 20 minutes: 0% where the index is under 0.05%, 6% at
0.35%, 8% at 1%, 15% at 3%, 26% at 8%, 46% at 17%.

## What it cannot do

* Two to four days ahead in December neither version had real skill. The map there is a guide to the airmass.
* The equation was fitted with the index from GFS alone (the other models' past profiles were too big to fetch for every
  run); live it is pooled over up to seven models, which the check above says is better, not worse. The nightly refit
  settles any difference as live days build up.
* Its record of the two networks is one autumn and early winter. Spring and summer rest on the 2025 fit (WWLLN).
* A storm the models do not see stays unseen until it strikes: some 300 strikes came round midnight on 23 December where the run of the
  evening before said 2 %.
* Large hail, wind and tornado shares follow published studies and are not checked against reports: none are open. The any-size hail chance is
  checked for November to March (AUC 0.919, 234 reports at 43 airports) and has no summer version: 32 reports were too few,
  and showed no skill.

## How it keeps learning

Every night `learn.py` stores a sample of the day's cells, what the equation read there and whether lightning came
(`nova/nova3_learn.py`, `main-<day>.n5.npz`, 100 days kept; lightning within 40 km, both networks; a day on which one of them was
silent for long is left out), and refits the equation on the last 90 days, pulled towards the shipped numbers. The new numbers are
used only if they do better on the newest third of the days.

**A fault found on 23 December 2026.** `calibrate.observed_events` had forgotten that the map's corner lies 230 km west of the British
grid's origin, so since October the nightly job had looked for every strike 230 km too far west: London's on the Welsh border. The scores
on the Learning tab were wrong by that, and from mid-January the refit would have started to pull the equation towards nonsense (it
waits for 21 days of its own samples; none had been used). The samples kept so far are dropped (`n5` starts afresh), strikes just beyond
the map's edge now count for the places near it, and lightning that was over when a run was made is neither a hit nor a miss.
`tests/test_hyper.py` holds the positions to the map. The fits themselves (`fit3/`) never went through this function.

Hyper-Short has no curve of its own any more: it works out its chance of a storm by this equation, so what is learned reaches both.

## Changing it

Bump `MAIN_ENGINE` in `route_ci.py` (and `UKV_ENV_ENGINE` for Hyper-Short's half): the current cycle is then made again
under the same run id, so it shows as the latest run, not the next one. If the chance's meaning changes, change `nova/chance.py`:
it is written into every manifest (`chance`), and the server and the pages read it from there (`server/tcmOutlook.js`,
`server/novaPoint.js`, `src/lib/novaChance.js`). The learning files need a new `TAG` then (`nova3_learn.py`). The scripts that made
the training data and the fits are kept in `fit3/`.

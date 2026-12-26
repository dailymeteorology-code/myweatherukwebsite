# TCM NOVA: the lightning calibration (9 Dec 2026)

**Since 22 December 2026 the Main Run's thunder chance is made by NOVA 3 and needs no curve after it: see `NOVA3.md`.
This page is the record of the engine before it, and of how its curves were fitted.**

The user: "improve the TCM NOVA model much much better as it is predicting values way too high and it is off in some instances".

## What was wrong (131 archived Main Runs, 18 Oct to 9 Dec 2026)

Checked against the Met Office lightning network: a strike within the forecast's own neighbourhood (10 km + 0.35 km per
hour ahead) within 90 minutes, every 4th cell of every 3-hourly frame.

| | thunderstorm probability as issued | raw V5 probability |
|---|---|---|
| all leads | 2.7 times too high | 1.4 times |
| 24 to 48 h | 5.8 times | 1.9 times |
| 48 to 72 h | 3.5 times | 1.1 times |
| December | 28 times | 10.7 times |
| Ireland | 4.6 times | 2.2 times |

Causes:

1. The 'v5' calibration was fitted once (28 Oct) on 8 to 9 October days, counting radar cores of 25 mm/h or more as
   thunder. Its 24 to 72 h curve multiplied probabilities by 3 to 4 and lifted 0.5% to 2.4% (the TSTM level); it
   stopped dead at T+72, so the map jumped there. The Hyper-Short's frozen 6 to 24 h curve multiplied by about 4.
2. The nightly learning job that should have corrected it failed every night from 28 Oct (it held every NOVA-AI row
   and every pair in memory, re-joined for each left-out day, after downloading a 1 GB pairs archive).
3. The raw V5 probability is too high where the instability is weak: with MUCAPE under 100 J/kg, 11.6 times too high
   in the first day and 4.2 times on the second. Where MUCAPE is 300 J/kg or more it is, if anything, too low.

## The fix

* `nova/calibrate.py`, era `v5-lightning` (`config.CAL_ERA`): the event is lightning only; one isotonic curve per lead
  bucket (0-12, 12-24, 24-48, 48-72, 72+ h) for the weak-instability cells (MUCAPE under 100 J/kg); everything else is
  left as V5 makes it; curves pinned at (0, 0), flat beyond the last well-sampled bin, blended linearly in lead (no
  jump anywhere). Old-era calibration files are ignored automatically.
* Shipped as `nova/calibration_lightning.json`, fitted by `calfit.py` on the archive. The Main Run passes MUCAPE to it
  (`v5_run.py`), and the manifest says `calibration_era`. Engine `nova-v5-2.3` (route_ci.py), so the current cycle is
  re-run with it.
* The Hyper-Short had no lightning curve then, so it showed its raw probability (the x4 curve was gone). Since 23 December 2026 its chance of
  a storm is TCM NOVA's own with the strikes seen, and the others have fitted equations: `docs/HYPER_SHORT.md`.
* Nightly job (`learn.py`, replaced on 26 December 2026 by `docs/NIGHTLY.md`): stored small lightning-only pairs (`<product>-<day>.l1.npz`, with MUCAPE); `calibrate.fit`
  works from per-day histograms, refits the curves, and replaces the shipped ones only when its fit beats them on the
  newest third of the days (no longer run); NOVA-AI is trained on at most 1.5 million rows. `cloud.publish_state` keeps only the last
  70 days of lightning-only pairs.

Other forms were tried (curves for every MUCAPE class, by lead alone, Platt scaling, half strength). Fitted on the
older days, they all learned October's relationships and came out worse than the raw probability on the later days.
Only the weak-instability correction beat raw in both tests: the held-out late-November/December spell, and leaving
out each week in turn (Brier 0.002954 against 0.002973 raw).

## Held-out test (fit on days before 16 Nov, scored on 16 Nov to 9 Dec: 20 days, 13 with lightning)

| | mean forecast / observed | Brier skill |
|---|---|---|
| as issued | 2.57 times | +0.011 |
| raw V5 | 1.04 times | +0.042 |
| **new** | **0.73 times** | **+0.043** |

By lead (as issued -> new): 0-24 h 2.67 -> 1.06; 24-48 h 5.55 -> 0.75; 48-72 h 3.60 -> 0.69; 72-97 h 0.63 -> 0.67.
December 34 -> 6.8 times. Ireland 7.2 -> 1.6. Scotland 102 -> 18. MUCAPE under 100 J/kg: 8.6 -> 1.7 times.

Whole-day risk words (TSTM 2%, MRGL 5%...) on the held-out days: on the 57 run-days with no lightning anywhere,
the map at TSTM or above fell from 41% of the area to 0.1%, and the average peak from 7.6% to 1.7%. On lightning
days, a TSTM area now verifies 8.8% of the time (was 0.4%), MRGL 16% (was 5.7%).

What the record cannot prove: 46 valid days in autumn and early winter, no summer. The 72 h+ lead and strong
instability are still under-forecast and are left alone rather than guessed. The nightly job will refit as summer
data arrives.

## The 3-day Thunderstorm Outlook (server/tcmOutlook.js)

**The rule since 24 December 2026.** The outlook's areas are the storm map's own risk levels for the whole day, TSTM to HIGH
(`src/lib/stormRisk.js`), drawn broad and rounded (`server/outlook/shapes.js`) in the hand-made graphic. A day gets a graphic when the chance of
lightning within 40 km (25 miles) at some time in it is 8 % or more over at least 500 km2 of land, or the risk over land is Marginal or higher.
Judged on the archived runs of 19 October to 21 December 2026 by equations fitted without the week in question, against both networks'
strikes within 25 miles of at least 400 km2 of land ("larger": of 8,000 km2 or more):

| | days | graphics | with lightning on land | lightning days caught | of the larger ones |
|---|---|---|---|---|---|
| the same day | 43 | 16 | 13 | 13 of 24 | 10 of 10 |
| the day before | 42 | 17 | 14 | 14 of 25 | 8 of 8 |
| two days before | 41 | 20 | 15 | 15 of 23 | 9 of 9 |
| 15 % over 2,000 km2, the same day | 43 | 11 | 10 | 10 of 24 | 8 of 10 |

From 3 % over 500 km2 (the edge of Low) the same day would have 25 graphics, 17 of them right, and 17 of the 24 days: too many false ones.

**The rule of 23 December 2026.** The outlook read the Main Run's own whole-day map: the chance of lightning within 40 km (25 miles) at
some time in the day (`NOVA3.md`, "25 miles, both networks"). Its areas were Low from 15 %, Medium from 35 % and High from 60 %, and a day got a
graphic when the Low area or higher covered at least 2,000 km2 of land. A run made before that day, whose manifest has no `chance` block, is
not used for a new outlook (still so).

Judged on the archived runs of 19 October to 21 December 2026, by equations fitted without the week in question, against the strikes on
land of both networks (22 of the 47 days had some, 9 of them over 1,000 km2 or more):

| | outlooks | with lightning on land | lightning days caught | of the 9 larger ones |
|---|---|---|---|---|
| the same day | 13 | 12 | 12 of 22 | 7 |
| the day before | 13 | 12 | 12 of 21 | 8 of 10 |
| two days before | 11 | 10 | 10 of 21 | 5 |
| the rule before, the same day | 10 | 9 | 9 of 22 | 6 |

Lightning came within 40 km over 36 % of the Low ground, 53 % of the Medium and 76 % of the High on the same day, 34, 57 and 66 % the day
before, and 31, 25 and 30 % two days before, when Medium and High are rare and no surer than Low.

**The rule before** (9 to 23 December): a day curve turned the smoothed whole-day peak into the chance of lightning within 10 km that day,
fitted on 341 run-days; areas from 5, 10 and 20 %. The record never had a well-sampled day above about 15 %, so the curve was flat beyond it.

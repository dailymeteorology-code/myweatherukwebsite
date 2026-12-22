# TCM Hyper-Short 3

The next hours, from what is seen now and the Met Office's UKV. Observations and the UKV only: no other model enters it
(`tests/test_nova.py` holds it to that). Rebuilt on 22 December 2026 (engine `nova-hyper-3.0.0`, `nova/hyper/`); versions 1
and 2 are in the repository's history.

| | |
|---|---|
| Runs | every quarter of an hour, as soon as a new radar picture is out (5-6 minutes after its time) |
| Grid | 1.5 km, British National Grid, 467 x 834 |
| Frames | 49: every 15 min to 6 h, every 30 min to 12 h, every hour to 24 h |
| Seen | Met Office 1 km radar (the last 90 min, every 15 min), Met Office lightning (the last hour) |
| UKV | the rain of its last four hourly runs, its own lightning and snow; the newest run through TCM V5 and NOVA 3 for the state of the air |

## How the rain is made (`engine3.py`)

1. **Motion.** Every pair of the last hour's pictures is laid over the next with a coarse-to-fine least-squares fit: one smooth
   field that fits them all.
2. **Carrying.** The newest picture is carried along it in one step from now, turning with the flow. (Stepping it frame by frame
   blurs showers into smudges.)
3. **The UKV put in its place.** Each of its four runs is fitted to the radar's last hour the same way, and moved to where the
   radar shows its rain to be. The correction travels with the rain and wears off over two hours.
4. **Blending by size.** Everything is taken apart into seven pieces, from under 3 km to over 96 km. The radar knows a small
   shower's place for half an hour and a wide band's for three hours; the UKV knows the wide band later on. So each piece has its
   own weights for its size and lead (`hyper3_fit.json`), and gets back the contrast that averaging takes away.
5. **Amounts.** The result keeps its pattern but takes its rates, rank for rank, from the radar's and the UKV's own, so blending
   neither washes heavy rain out nor adds drizzle.

Where the radar cannot see, or could not have seen what is arriving, the UKV stands in.

## The chances (`chances.py`)

| Name | What it is the chance of |
|---|---|
| `p_rain` | 0.2 mm/h or more at the place at that time |
| `p_heavy_rain` | 8 mm/h or more within 10 km of it at that time |
| `p_thunder` | lightning within 15 km of it, within half an hour of that time |
| `p_lightning` | lightning within 10 km of it, within a quarter of an hour of that time |

Logistic equations on how much of the ground around the place has rain (or lightning) in the carried radar and in each UKV run, near
by (in discs, not squares) and further out; for lightning also the strikes of the last hour moved with their storms, the UKV's own
lightning and how unstable its air is. After two to four hours the chance of a storm passes to TCM NOVA 3's on the latest UKV. Hail,
wind and tornado are the chance of a storm times the share of storms that bring them in such air (`nova/dangers.py`).

`storms.py` follows each heavy shower: where it was over the last hour, and where it should be in the next. Close to the edge of what the
radar sees a shower can seem to race, because it is only coming into view; such motions count for less there.

## How well it does

Fitted and tested on past hours since January 2025, picked at random among hours with some rain, plus hours with lightning since
20 October 2026, when our archive of strikes begins: 130 in all. Every number below is on cases the weights had not seen.

**Rain in the right place**, the fractions skill score within 10 km on 12 cases (1 is perfect):

| 1 mm/h or more, minutes ahead | 15 | 30 | 45 | 60 | 90 | 120 | 180 | 240 | 300 | 360 |
|---|---|---|---|---|---|---|---|---|---|---|
| Hyper-Short 2 | .784 | .666 | .579 | .533 | .490 | .472 | .436 | .405 | .396 | .361 |
| **Hyper-Short 3** | **.881** | **.780** | **.698** | **.634** | **.536** | **.480** | .421 | .402 | .378 | .361 |
| The radar carried forward | .890 | .795 | .705 | .635 | .525 | .439 | .314 | .248 | .177 | .137 |
| The newest UKV | .416 | .410 | .400 | .403 | .417 | .414 | .402 | .394 | .386 | .358 |

Clearly better in the first two hours, and no better from about three hours on, where all it has is the UKV. For heavy rain (10 mm/h,
30 km): .699 against .646 at 15 min, .543 against .313 at 30, .357 against .138 at 45.

**How much rain.** Version 2 covered 1.13 to 1.39 times the radar's area at 0.2 mm/h, and 1.2 to 2.0 times at 10 mm/h; version 3
covers 0.98 to 1.05 and 0.85 to 1.39 times.

**The chances**, better than always saying the usual one by (1 is perfect, 0 no better):

| Minutes ahead | 0 | 15 | 30 | 45 | 60 | 90 | 120 | 180 | 240 | 360 | 480 | 720 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Rain (Brier score) | .90 | .73 | .64 | .56 | .51 | .44 | .40 | .35 | .32 | .26 | .23 | .22 |
| Heavy rain (Brier score) | .72 | .35 | .22 | .15 | .10 | .06 | .04 | .02 | .02 | .02 | | |
| Lightning within 15 km (log score) | .50 | .44 | .35 | .34 | .23 | .19 | .18 | .17 | .14 | | | |
| Lightning within 10 km (log score) | .67 | .47 | .30 | .29 | .26 | .17 | .15 | .15 | .12 | | | |

**What it cannot do.**

- Say where a single shower will be more than about an hour ahead. Heavy rain at a place is close to a guess after 90 minutes.
- The lightning equations rest on 64 situations since October. On cases left out they said 1.0 to 1.3 times as much as came in the
  first three hours. No summer storm has been seen yet: fit them again when there are some.
- Hail, wind and tornado have never been checked against reports.

## Fitting it again

`fit3/`, from that folder, with `HYPER3` naming the folder of cases (`D:/TCM-NOVA/hyper3`):

1. `hyper_cases.py random|blind|storm`: radar before and after, and every UKV run that was out by then
2. `hyper_moments.py`, `hyper_weights.py`: the blend's weights, `hyper3_fit.json`
3. `hyper_chances.py read`, then `fit`: the chances, `hyper3_chances.json`

## Files of a run

`manifest.json` (frames, checks, `storms`, `seen`, what went in); a folder a frame. `reel` is the moving picture the screens play
(rain, how much of it is snow, and where it is going: `reel.py`, read by `src/lib/hyperRun.js`); the state of the air is kept for the
frames named by `env_lead`. A run is about 160 MB.

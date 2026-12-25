# TCM Hyper-Short 4

The next hours, from what is seen now and the Met Office's UKV. Observations and the UKV only: no other model enters it
(`tests/test_nova.py` holds it to that). Rebuilt on 23 December 2026 (engine `nova-hyper-4.0.0`, `nova/hyper/`); versions 1
to 3 are in the repository's history.

| | |
|---|---|
| Runs | every quarter of an hour, as soon as a new radar picture is out (5-6 minutes after its time) |
| Grid | 1.5 km, British National Grid, 620 x 834, worked out over 96 km more on every side |
| Frames | 49: every 15 min to 6 h, every 30 min to 12 h, every hour to 24 h |
| Seen | Met Office 1 km radar (the last 90 min, every 15 min); the lightning of the last three hours, both networks (the site's own record) |
| UKV | the rain of its last four hourly runs, its own lightning and snow; the newest run through TCM V5 and NOVA 3 for the state of the air |

## Why version 3 was replaced

It took its sources apart by size, averaged the parts and sharpened the average again. By the numbers that did well. On the screen
it did not: bands tore into swirls after an hour, pale ghosts stood wherever radar and UKV disagreed, showers turned into blobs, an arc
of missing rain followed the end of the radar's sight, and rain was cut off or smeared along the edge of the map. Version 4 averages
nothing that is not plainly the same rain: a shower is the radar's until its time comes, then it is the UKV's.

## How the rain is made (`engine4.py`)

1. **Motion.** The pictures of the last hour and a half are laid over each other with a coarse-to-fine least-squares fit: one smooth
   field that suits them all. Where there is little rain to read it from it leans on the motion of the UKV's rain, and between one and
   three hours ahead it passes to that.
2. **Carrying.** The newest picture is carried along it in one step from now, turning with the flow, and keeps its rates.
   (Stepping it frame by frame blurs showers into smudges.)
3. **The UKV put in its place.** Its newest run is fitted to the radar's last hour the same way and moved to where the radar shows its
   rain to be. Where it makes the rain too wide or too narrow it is drawn in or let out. Both corrections travel with the rain and wear
   off over four hours. Its rates are brought to those the radar has as often (they are a sixth too high).
4. **Meeting.** Later on, where the carried radar and the UKV plainly show the same band a little apart, each is moved towards the
   other: the radar's place counts most at first, the UKV's later.
5. **Handing over.** Every shower has a time at which it passes from the one to the other, drawn by lot: some an hour ahead, the last
   after four hours. Rain narrower than 60 km passes as a whole, wider rain in pieces. Where both have rain the one turns into the other, so
   no gap opens. The lots are the same for a whole day, so a shower does not change its mind from run to run.
6. **Amounts.** The picture takes its rates, rank for rank, from those of the showers it is made of.
7. **The rim.** Near the limit of its sight the radar shows only part of the rain: 17 % of it in the last 10 km, 28 % at 10-20 km, half at
   40 km, all of it from some 90 km inside (32 past cases, against the UKV). There a dry radar does not rule out the UKV's rain,
   and beyond it the UKV stands alone.

## The chances (`chances.py`)

| Name | What it is the chance of |
|---|---|
| `p_rain` | 0.2 mm/h or more at the place at that time |
| `p_heavy_rain` | 8 mm/h or more within 10 km of it at that time |
| `p_thunder` | lightning within 40 km (25 miles) of it in the three hours round that time: the Main Run's meaning |
| `p_lightning` | lightning within 10 km of it, within a quarter of an hour of that time |

**Rain, heavy rain and lightning close by** come from logistic equations on how much of the ground around the place has rain (or
lightning) in the carried radar and in each UKV run, near by (in discs, not squares) and further out; for lightning also the strikes of
the last hour moved with their storms, the UKV's own lightning, how unstable its air is, and NOVA's chance of a storm.

**A storm** needs no equation of its own: it is TCM NOVA's chance on the latest UKV and, up to four and a half hours ahead, the strikes
already seen, carried on with the rain (`nova/seen.py`, the numbers the Main Run uses for its first two maps, laid between their times).
Before, it meant lightning within 15 km in one hour and had learned from the Met Office's network alone, which misses more than a
quarter of the lightning areas: on 22 and 23 December 2026 two to nine times as much lightning came as it had said.

Hail, wind and tornado are the chance of a storm times the share of storms that bring them in such air (`nova/dangers.py`): in the air
of the storms within 25 miles, as the chance is that of a storm within 25 miles (`ukv_env.near_storms`; until engine 4.0.1 it was the air of
each 1.5 km square, whose single highest one then made the headline).

`storms.py` follows each heavy shower: where it was over the last hour, and where it should be in the next. Close to the edge of what the
radar sees a shower can seem to race, because it is only coming into view; such motions count for less there.

## How well it does

**The picture**, on 96 past cases of rain (12 to 23 December 2026 and wet spells since October), version 3 against version 4. Fractions skill
within 15 km (1 is perfect; the rain need only be about right in place):

| Minutes ahead | 0 | 15 | 30 | 60 | 120 | 180 | 240 | 360 |
|---|---|---|---|---|---|---|---|---|
| 0.2 mm/h or more, 3 | 1.00 | .98 | .95 | .88 | .78 | .74 | .70 | .67 |
| 0.2 mm/h or more, **4** | .98 | .96 | .93 | .87 | .77 | .72 | .70 | .67 |
| 1 mm/h or more, 3 | 1.00 | .96 | .91 | .81 | .68 | .62 | .59 | .53 |
| 1 mm/h or more, **4** | .99 | .95 | .90 | .81 | .66 | .60 | .58 | .53 |
| 4 mm/h or more, 3 | 1.00 | .90 | .78 | .59 | .39 | .29 | .30 | .32 |
| 4 mm/h or more, **4** | .99 | .90 | .79 | .60 | .36 | .29 | .28 | .32 |
| 10 mm/h or more, 3 | .99 | .79 | .62 | .31 | .15 | .07 | .09 | .12 |
| 10 mm/h or more, **4** | .99 | .79 | .62 | .31 | .14 | .07 | .07 | .12 |

So version 4 is as accurate as version 3, within a hundredth or two, not more accurate. (At T+0 it no longer copies the radar exactly, because it
fills in what the radar misses at its rim.) What it gains is that the rain looks and moves like rain, that whole showers stay whole, and that heavy
rain keeps its extent: against the radar's own, the area over 4 mm/h is 0.91 to 1.04 of it at every hour (3: down to 0.81), over 10 mm/h 0.83 to
1.06 (3: down to 0.69).

**The chances**, on days left out of the fit. Log skill against the usual chance of the hour ahead (1 is perfect, 0 knows nothing), and in
brackets how well it ranks places (1 is perfect, 0.5 is chance):

| Minutes ahead | 0 | 15 | 30 | 60 | 120 | 180 | 240 | 360 | 600 |
|---|---|---|---|---|---|---|---|---|---|
| `p_rain` | .80 (.99) | .68 (.98) | .60 (.97) | .50 (.94) | .39 (.91) | .35 (.89) | .32 (.88) | .27 (.86) | .25 (.84) |
| `p_heavy_rain` | .77 (1.0) | .42 (.92) | .33 (.91) | .21 (.87) | .11 (.78) | .09 (.75) | .09 (.75) | .09 (.69) | .07 (.63) |
| `p_thunder` | .49 (.98) | .49 (.98) | .46 (.98) | .44 (.96) | .39 (.93) | .36 (.92) | .37 (.92) | .40 (.95) | |
| `p_lightning` | .53 | .38 | .38 | .22 | .27 | .25 | .24 | .33 | |

- Said and came agree for rain and heavy rain (ratio 1.00).
- `p_thunder` on 130 situations. TCM NOVA alone, without the strikes seen, has .32 to .34 (.92 to .95) for the first two hours; adding the heavy rain
  seen by the radar brought nothing more. It says a little less than came: two thirds to four fifths of it on these days, which were picked for their storms.
- `p_lightning` ranks well (.95 to .99) but in the first hour and a half it says one and a half to two times what came, on few lightning days.

**What it cannot do.**

- Say where a single shower will be more than about an hour ahead. Of the pattern of rain finer than 12 km the best possible forecast knows
  13 % after an hour and next to nothing after two (24 to 48 km: 62 % and 34 %). Heavy rain at a place is close to a guess after 90 minutes.
- The lightning equations rest on some 60 situations since October. No summer storm has been seen yet: fit them again when there are some.
- Hail, wind and tornado have never been checked against reports.

## Fitting it again

`fit3/`, from that folder, with `HYPER3` naming the folder of cases (`D:/TCM-NOVA/hyper3`), `HYPER4` that of what is made of them
(`D:/TCM-NOVA/hyper4`, with `strikes.json`) and `WITHIN40` the archived chances of the Main Runs (`within40.py`):

1. `hyper_cases.py random|blind|storm|air`: radar before and after, and every UKV run that was out by then
2. `hyper_chances.py read`, then `fit`: the chances, `hyper4_chances.json`; and how like the radar the forecast was (`engine4.LIKE`)
3. `hyper_chances.py storm`: how the chance of a storm does

## Files of a run

`manifest.json` (frames, checks, `storms`, `seen`, `chance`: what its chances mean, what went in); a folder a frame. `reel` is the moving
picture the screens play (rain, how much of it is snow, and where it is going: `reel.py`, read by `src/lib/hyperRun.js`); the state of the
air is kept for the frames named by `env_lead`. A run is about 160 MB.

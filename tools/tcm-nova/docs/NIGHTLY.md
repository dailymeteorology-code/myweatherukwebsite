# The nightly calibration

Since 26 December 2026. Every night the maps of the day that is over are put beside the lightning that came, and the model's own
numbers learn from it. It runs on the site's own server (`server/novaNightly.js` starts `python -m nova.nightly`), 95 minutes after
the UK's midnight, when the last map's hour and a half of lightning is in. A night takes about half a minute and 400 MB there.

The page that tells it in plain words: TCM & MWUK, **Nightly calibration** (`src/components/tcm/NightlyCalibration.jsx`,
`src/lib/novaNightly.js`); on phones in the menu "What to show", under More.

| Step | File | What it does |
|---|---|---|
| judge | `nova/nightly/days.py` | every map made for the day (UK, Europe, Hyper-Short) against both networks' lightning: within 40 km, in the three hours round its time. Hours in which a network was silent are left out |
| learn | `learn.py`, `shares.py` | the UK equation's 14 numbers; Europe's six and Hyper-Short's three; how much each weather model counts |
| test | `record.py` | what was learned up to the day before, on the day it had not seen, against the numbers TCM NOVA began with |
| tell | `tell.py` | one file a night: what was said and what came, each number before and after, its line in `numbers.json`, what it does to a chance |
| use | `force.py` | every run asks `/api/nova/nightly/numbers` before it starts and works with those; its manifest says which (`nightly`) |

On the server: `/srv/mwuk/data/tcm-nova/nightly/` with `numbers.json` (in force), `nights/<day>.json` (the reports, all kept), `rows/`
(what was learned from, 400 days) and `job.log`. Routes: `/api/nova/nightly`, `/api/nova/nightly/night/<day>`, `/api/nova/nightly/numbers`.
By hand: `python -m nova.nightly --day 2026-12-25 --again` with `NOVA_DATA` set; without a day it makes every night that is missing, up to six back.

## What is learned

**The UK and Ireland.** One equation, which the hour-by-hour forecast uses too. Its 14 numbers were fitted to the 93 runs of 19 October to 21
December 2026. What those runs knew of each number, and of any two together, is kept in one small table (`autumn.json`, made by `fit3/autumn.py`). A night looks for the numbers that fit all days since best, held to the shipped
ones as strongly as the autumn was sure of them. So a number the autumn knew well hardly moves, and one it knew little about moves when
the days speak clearly. Every day has the same say, however many maps showed it; one with fewer than 40 maps has less. After 180 days a
day counts half.

**Europe and Hyper-Short** have fits of their own with thousands of terms. For these a night learns how far to raise or lower the logit
of the chance (`level`), how that changes with the hours ahead (`later`) and how much to sharpen it (`sharp`); for Europe also how much more or
less over North Africa, the Mediterranean, and the north with the Atlantic. Each is held near nothing by what a day is worth.

**The weather models.** Each one's rain is compared with the radar's (fractions skill score), apart for the first 6 hours, 6 to 24, 24 to 72 and beyond.
A model's standing is its mean over the days, held to a common starting value by 20 days' worth of evidence, and sets its share of the blend.

## What keeps it safe

- One night moves no everyday chance (`tell.CASES`: a quiet day, a cold front, showers, a summer's day) by more than a tenth of itself.
- If the learned numbers have made over 1 % more error than the first ones over the last 30 days (five at least), the first ones come back.
- Hyper-Short's are on trial: they are worked out and shown, and used once they have done better for five days or more.
- Two other ways of learning, `recent` (a day counts half after ten) and `free` (held a tenth as firmly, with a quarter of the autumn's say), are worked out beside it and never
  used unless one has been over 1 % better for 45 days.
- When the site cannot be reached a run takes the copy in the release `nova-state`, else the shipped numbers. Numbers learned on another
  equation (`base`) are ignored.

## Does it help?

Tried before it was switched on: this autumn played back, each day with only what the days before it had taught.

**UK**, 38 days from 9 November (log skill / Brier skill / said ÷ came):

| | |
|---|---|
| the first numbers, kept | .2696 / .1119 / .90 |
| the autumn's table and the days as they are | .2740 / .1121 / .98 |
| the table, every day the same say, held (what runs) | .2753 / .1126 / .97 |
| the same, a day counting half after 180 days | .2753 / .1128 |
| ... after 60 days | .2751 / .1130 |

Error by week against the first numbers: 1.0, 0.5, −5.4, 0.9, 2.7, 0.8, −2.2 % less; 0.8 % in all, better in five weeks of seven. A map of
places, a term for land or the hour and a short memory all made days not yet seen worse.

**Europe and North Africa**, 10 November to 24 December, 516 times: log skill .3559 with the first numbers, whose chances were 1.34 times too
high; .3629 with level, later and sharp; .3672 with the three parts of the map as well (Brier skill .1466 against .1398, said ÷ came 1.00).
By week 1.4, 0.6, 3.9, 3.5, 0.8, 1.7, −1.0 % less error; 1.8 % in all, better in six of seven.

**Hyper-Short** could not be tried: its earlier runs were not kept.

The steps are small, and are meant to be. The large errors of a single day are mostly the weather models': no number of the equation can put a
storm where none of them had one.

## Changing it

A new equation (`nova3_index.json`) makes `autumn.json` useless: run `fit3/autumn.py`, else a night stops with a message that says so. Tests: `tests/test_nightly.py`,
`server/novaNightly.test.js`.

Before this, from 9 December, a job on GitHub (`nova.learn`) did it at midnight, often hours late. It waited for 21 days since the last
change of engine before it touched the equation, set the models' shares by a single day's rain, and taught Europe and Hyper-Short nothing.

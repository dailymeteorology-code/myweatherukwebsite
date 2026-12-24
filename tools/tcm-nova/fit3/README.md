# How TCM NOVA 3 was fitted

Working scripts, kept so the fit can be repeated or extended; NOVA itself never imports them. Run them from this folder with
the project's Python. Data goes to `D:/TCM-NOVA/winter` (`work/` for the joined tables). In order:

1. `wglc.py`, `wglc_get.py`: the UK part of the WGLC daily lightning record (WWLLN, 2010-2025), by byte range from Zenodo.
2. `gfs_get.py START END OUT`: GFS 0.5 deg round the UK, four short-lead times a day (NOAA on AWS).
3. `s1v2_data.py`, `s1v2_tune.py`, `ship2.py test|final|write`, `ship_eval.py`: the low-CAPE index: its table, the choice of size,
   the season-by-season test, the four networks that ship (`nova/nova3_index.json`). `stage1_fit.py` holds the small network class.
4. `ukv_flash_get.py`: the UKV's own lightning and hail on 8 km blocks. `build_b.py`, `fit_b4.py`: all of 2025, index + UKV lightning.
5. `pairs.py`: archived Main Runs against Met Office strikes. `gfs_live.py`, `combine.py`, `relow.py`, `build_c.py`: the same signals for them.
   `fit_c.py`, `fitlib.py`, `combo.py`, `final_c.py`, `last_test.py`: the choice of signals, the final equation and its one look at 12-22 December.
6. `within.py` (the 10 km factor), `relow_all.py`, `daypeak.py`, `daycurve.py` (the whole-day curve of the 3-day outlook), `core_check.py`
   (how much of heavy radar rain is thundery).
7. `ukv_2025_cold.py 0..4` (the UKV's lightning fading out in cold air, on 2025), `t500_rows.py`, `combine_autumn_cold.py` (the same on
   autumn 2026), `ship_combine.py`: writes the equation that ships (`nova/nova3_combine.json`).
8. `within40.py` (23 December 2026): the chance as it is now, lightning within 40 km in three hours by both networks: the equation, how sure it may
   be at the top, the 10 km chance, the whole day's, and the strikes seen before a run. Its head says what it reads; it prints the
   numbers of `nova/nova3_combine.json`. (`within.py`, `daypeak.py` and `daycurve.py` belong to the meaning before it.)
9. `any_hail_data.py`, `any_hail_fit.py`: the chance of hail of any size, from the UKV's hail against airport reports (METARs of 70
   British and Irish airports, Iowa State University's archive, one CSV each in `D:/TCM-NOVA/winter/metar`).
10. `hourly.py ukv | hours | seen | fit <folder>` (24 December 2026): the forecast hour by hour: one hour's chance from three, whether the UKV's own hour and its newest runs
   help, and what the lightning just seen says for each of the next hours. It goes on from `within40.py` and writes `hour` of `nova/nova3_combine.json`; `../docs/HOUR_BY_HOUR.md` has the results.

**Hyper-Short 4** (`HYPER3` names the folder of cases, `D:/TCM-NOVA/hyper3`, `HYPER4` that of what is made of them, `D:/TCM-NOVA/hyper4`):
`hyper_cases.py`, `hyper_chances.py`. What each does is in `../docs/HYPER_SHORT.md`.

**TCM NOVA for Europe, the Atlantic and North Africa** (engine 2.0, 24 December 2026; data in `D:/TCM-NOVA/wide`; the tests behind it are in `../docs/EUROPE.md`):

1. `wide_data/`: `wglc_wide.py` (the lightning record 2010-2025), `gfs_wide.py` (434 days of GFS), `geo_wide.py`, `make_ground.py` (heights, coasts, usual lightning;
   writes `nova/europe/ground.npz`), `ing_wide.py` (the ingredients), `feat_wide.py` and `feat_wide.py join` (the learning set); `fc_autumn.py`, `gefs_wide.py` (this
   autumn's forecasts and ensemble rain), `ours_wide.py` (the strikes the site recorded).
2. `wide_learn.py learn [YEAR] | ship`: trees and two networks, `nova/europe/storm_index.npz`; with a year, that year is left out and scored.
3. `wide_fit.py table | places | shares | air | season | cal | day | needs | notes`: what their answer means, by hours ahead, place and season
   (`nova/europe/europe_index.json`). After `cal` always run `notes`.

`europe_fit.py` fitted the engines before it (1.0 to 1.3; `EUROPE_FIT` and `EUROPE_BIG` name the folders). Its shares of hail, gusts and strikes (`flash`, `usual_scale`,
`hazards`) are still in use. The parts that ask the old index (`nets`, `cal_table`, `cal`, `air`, `seasons`, `rest`) need the engine as it was: `git checkout 1.12.017`.

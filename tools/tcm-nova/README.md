# TCM NOVA

MyWeatherUK's thunderstorm model. It has three separate products.

| | Main Run | Europe and North Africa | Hyper-Short |
|---|---|---|---|
| Where | UK and Ireland, 2 km | the middle of the Atlantic to the Urals, Svalbard to the Sahel, 10 km | UK and Ireland, 1.5 km |
| Runs | 03:00 / 09:00 / 15:00 / 21:00 Europe/London | the same | every 15 minutes |
| Range | 96 h, every 3 h | 96 h, every 3 h | 24 h, every 15 min at first |
| Inputs | eleven models: UKV, ICON-D2, ICON-EU, the Met Office's, ECMWF's and NOAA's global models and their ensembles | ICON-EU, the Met Office's, ECMWF's and NOAA's global models and four ensembles | radar, lightning, and the UKV only |
| Method | TCM V5 on the blend, then NOVA 3's thunder chance | 40 ingredients of each model's air, where they meet, the ground, the season and what lies round about, then trees and networks that learned from five years of lightning | the radar carried forward, handed over to the UKV |
| Code | `nova/main_run.py` | `nova/europe/` | `nova/hyper/` |

From the newest Main Run and the newest run for Europe a forecast **hour by hour** is made every full hour: every half hour of the first twelve hours, then every
hour, with the lightning of the newest UKV runs and of the last three hours (`nova/hourly.py`, products `mainh` and `europeh`).

## Docs

- `NOVA3.md`: how the UK's thunder chance is made since 22 December 2026 (engine nova-v5-3.3 since the 23rd): the low-CAPE index, the UKV's own
  lightning, the equation that joins them, and every test behind them. Start here. `fit3/` holds the scripts that fitted it
- `CALIBRATION.md`: how the engine before it was calibrated (9 December 2026)
- `docs/MODELS.md`: model research, weights and ensemble strategy
- `docs/VARIABLES.md`: every requested variable, classified, with its status
- `docs/TERRAIN.md`: terrain science, DEM choice, pipeline and features
- `docs/DOWNSCALING.md`: Main Run method, configuration and how to run it
- `docs/EUROPE.md`: how the storms of Europe, the Atlantic and North Africa are made, by place and season, and how well it does
- `docs/HYPER_SHORT.md`: how Hyper-Short works, and how well it does
- `docs/HOUR_BY_HOUR.md`: how the forecast for every half hour and hour is made from the newest run, and how well it does

## Data

Runs, terrain and caches live on `D:/TCM-NOVA` (override with `NOVA_DATA` / `NOVA_CACHE`).

GitHub Actions makes the runs (`route_ci.py`, `.github/workflows/nova.yml`); the website (`server/tcmNova.js`) mirrors them and serves `/api/nova/{main|europe|hyper}/…`.

## Tests

- Python: `PYTHONPATH=. ../../../ukv-platform/.venv/Scripts/python.exe -m pytest -q tests`
- Node: `node --test server/tcmNova.test.js` (run from the site root)

## Training and nightly learning

**Historical training:** `python -m nova.calibrate train 2026-07-01 2026-10-12 --every 10`

- Runs 4-day hindcasts from archived AWS forecasts into `hindcast/`, with every source's fields saved.
- Trains per-source skill (FSS against radar), which drives the dynamic model weights.
- Fits isotonic calibration curves per lead window, validated leave-one-day-out.

**Nightly learning:** `python -m nova.learn`. The server runs it at 00:00 Europe/London.

1. Verifies the day's Main Run and Hyper-Short frames against radar convective cores and LEELA lightning.
2. Diagnoses hits, misses and false alarms by environment and terrain, plus peak timing error.
3. Retrains skill, then refits calibration on the hindcasts plus the last 60 days of live pairs. A curve is only applied if the cross-validated Brier score improves.
4. Writes `learning/reports/<day>.json`, which the page shows on its Learning tab.

Claude writes the narrative analysis when `ANTHROPIC_API_KEY` is set. It never changes model settings; only the statistics do.

## NOVA-AI (the calibration network)

`nova/ai_cal.py` is TCM NOVA's own small neural network, written in numpy. No outside AI service is involved.

**What it does.** It learns the probability that a thunderstorm is observed, given:
- the raw forecast and its lead time
- the environment: CAPE, CIN, shear, orographic ascent and how much the models disagree
- the topography: height, slope, distance to the coast and landform
- the **region** (England, Wales, Scotland, Ireland or sea), so each nation's terrain and climate gets its own correction

**Training.** It's trained on hindcasts plus the nightly verification record, and validated on whole held-out days.

**When it's used.** Only when it beats both the raw forecast and the isotonic curves. It then takes priority in both the Main Run and Hyper-Short. Every report lists its Brier score per region.

**Grids.** These now cover all of Ireland (x0 = −230 km), with terrain version 1.1.0.

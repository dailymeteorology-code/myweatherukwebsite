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

## The neural networks in it

TCM NOVA is physics first: the weather models, blended, and from them the ingredients of a storm. Small networks then turn those ingredients
into the chance of lightning. Each is a plain feed-forward one with a single hidden layer (tanh), written in numpy; no outside AI service.

| | Networks | Inputs | Hidden units | What follows |
|---|---|---|---|---|
| UK and Ireland (`nova/nova3.py`, `nova3_index.json`) | 4, averaged | 22 | 48 each | a logistic regression with the UKV's own lightning, CAPE, cold air and the hours ahead |
| Europe and North Africa (`nova/europe/index.py`, `storm_index.npz`) | 2, and 320 boosted trees; half and half | 71 | 64 and 48 | corrections for season, place and hours ahead |

The hour-by-hour forecast and Hyper-Short's storms are made from the same chances. Hail, gusts and tornadoes come from published studies,
not from a network. Two of the weather models it takes in, ECMWF's AIFS and its ensemble, are AI models themselves.

`nova/ai_cal.py` ("NOVA-AI", 32 hidden units) corrected the chances until December 2026. It is no longer trained or applied; only the retired
`nova/main_run.py` used it.

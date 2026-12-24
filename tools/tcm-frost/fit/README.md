# Where MWUK FROST's numbers come from

The scripts here work out every fitted number the forecast uses. They are run by hand on a computer, never by a forecast. What they
print is what stands in `frost/physics.py` (`RULES`, `ICE`, `GROUND`, `LIGHT`, `WARMTH`, `GAUGE`), in `frost/air_needs.json` and in
`static/usual.npz`.

Three folders are named by environment variables: `FROST_FIT` (what is worked out on the way), `METAR` (Europe's airport reports, a
file a day) and `EUROPE_BIG` (434 days of GFS on a half-degree lattice, made for TCM NOVA: `tools/tcm-nova/fit3/README.md`).

| In this order | What it does | What it gives |
|---|---|---|
| `reports.py europe <days>`, `britain`, `pick` | airport reports (METARs) from Iowa State University's public archive | what fell, and the times worth asking a model about |
| `said.py ifs`, `ukv`, `rows`, `gfs_rows` | what the models had said at those times and places, 6 to 17 hours before | a row a report |
| `rain_or_snow.py ifs`, `gfs`, `ukv` | rain, sleet or snow, model by model; freezing rain | `RULES`, `ICE` |
| `lying_snow.py get <years>`, `days`, `fit`, `table` | daily snow depths of GHCN-Daily (NOAA) at stations in Germany, Norway, Sweden, Switzerland and Austria | `GROUND`, `LIGHT`, `WARMTH` |
| `gauges.py` | the gauges against GFS on cold and on mild days: the snow that blows past them | `GAUGE` |
| `needs.py rows`, `fit` | the air over the reports in the cold: how moist, how much lifted | `air_needs.json` |
| `usual_fit.py read`, `stations`, `write` | how often snow falls by date, place and height, April 2021 to December 2025 | `usual.npz` |

Every score printed is on days or winters left out of the fit. ENGINE.md has the results.

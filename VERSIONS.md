# MyWeatherUK versions

The site's version is **1.##.###**, numbers only:

- **1** is the main version: the site as launched to everyone on 6 December 2026.
- **##** goes up by one with each big-ish update: a new page, a new model, or a rebuild or redesign of a section.
  The last three digits go back to 000.
- **###** goes up by one with each smaller patch: a fix, a tweak, polish, speed or work behind the scenes.

The numbering began again at **1.00.000** on 9 December 2026 (it is the launched site, the same code as
5.80.000). Everything built before the launch was numbered 5.##.### and is listed in the second table.

Every version is a save of the site's code (a git commit, which also has a code of letters and numbers,
shown here as "Saved as"). Versions are tagged in git with their number, so `git checkout 1.00.000` opens
that version.

Each save bumps the number in the same commit: `node scripts/version.mjs minor "What changed"` for a big-ish
update, `node scripts/version.mjs patch "What changed"` for a patch, then after committing
`node scripts/version.mjs tag` and `git push origin main 1.##.###` (that tag only). The current version is in
`version.json`; the site shows it at the foot of More.

| Version | Date | Kind | Saved as | What changed | Chat |
|---|---|---|---|---|---|
| 1.99.000 | 2027-01-02 | Update | — | Every ensemble member on one graph, and ten members each for MWUK and MWUK SHORT | The list of 2 January (Jan) |
| 1.98.000 | 2027-01-02 | Update | 48a9cd2 | Your place in 2026, and a story that updates itself | The list of 2 January (Jan) |
| 1.97.003 | 2027-01-02 | Patch | e837ced | A moon in every night sky | The list of 2 January (Jan) |
| 1.97.002 | 2027-01-02 | Patch | 15ac7e1 | The home page no longer lags on computers | The list of 2 January (Jan) |
| 1.97.001 | 2027-01-02 | Patch | c1959ff | The phone's bar steps away while a menu is open | The list of 2 January (Jan) |
| 1.97.000 | 2027-01-02 | Update | 4da970c | Realistic skies, moon, rain and snow | The list of 2 January (Jan) |
| 1.96.000 | 2027-01-02 | Update | 6a764f6 | Better radar estimates, and the radar of Europe | The list of 2 January (Jan) |
| 1.95.000 | 2027-01-02 | Update | d95897f | Detailed temperature | The list of 2 January (Jan) |
| 1.94.000 | 2027-01-02 | Update | 5f1887c | Europe on TCM Verification | The list of 2 January (Jan) |
| 1.93.000 | 2027-01-02 | Update | b9e84dd | Model Data tidied, the storm tracker and Christmas taken out | The Christmas list (Dec) |
| 1.92.001 | 2027-01-02 | Patch | 5b720e4 | News: a cover for the story of 2026 | The Christmas list (Dec) |
| 1.92.000 | 2027-01-02 | Update | 063257b | News: the whole of 2026 | The Christmas list (Dec) |
| 1.91.001 | 2027-01-02 | Patch | 57118e1 | Climate maps: Shetland's rain | The Christmas list (Dec) |
| 1.91.000 | 2027-01-02 | Update | e3bc8b0 | Monthly and yearly climate maps on 2 km squares | The Christmas list (Dec) |
| 1.90.000 | 2027-01-02 | Update | 61f2d2d | News, made anew | The Christmas list (Dec) |
| 1.89.000 | 2027-01-02 | Update | d29bb53 | Chosen warnings all on one map | The Christmas list (Dec) |
| 1.88.000 | 2027-01-02 | Update | e3ede28 | Several warnings in one picture, and small keys on Model Data's graphics | The Christmas list (Dec) |
| 1.87.000 | 2027-01-01 | Update | 7660d56 | Snow Watch: the snow risk of Saturday and, above all, Sunday | The Christmas list (Dec) |
| 1.86.000 | 2027-01-01 | Update | 837c935 | The polar vortex from ECMWF, 46 days ahead; the month day by day, and what cold means | The Christmas list (Dec) |
| 1.85.005 | 2027-01-01 | Patch | 68ffcfb | Rain or snow under the radar by the snow line, and by what people see | The Christmas list (Dec) |
| 1.85.004 | 2027-01-01 | Patch | c3b0fb3 | The snow accumulation graphic shows each model's run | The Christmas list (Dec) |
| 1.85.003 | 2027-01-01 | Patch | d15b376 | The radar opens steady on phones | The Christmas list (Dec) |
| 1.85.002 | 2027-01-01 | Patch | eaef54a | Snow depth for ECMWF 9 km's 06Z and 18Z runs | The Christmas list (Dec) |
| 1.85.001 | 2026-12-31 | Patch | e8a84c4 | Snow Watch and the storm tracker no longer crash phones | The Christmas list (Dec) |
| 1.85.000 | 2026-12-31 | Update | b93b5ee | The live stream runs smoothly | The Christmas list (Dec) |
| 1.84.000 | 2026-12-31 | Update | 828cd7c | Live stream: two monitors, the map on one and the data on the other | The Christmas list (Dec) |
| 1.83.003 | 2026-12-31 | Patch | 1f37175 | Live stream: snow amounts from the newest ICON | The Christmas list (Dec) |
| 1.83.002 | 2026-12-31 | Patch | 969e039 | Storm tracker: a steady way through the measured hours | The Christmas list (Dec) |
| 1.83.001 | 2026-12-31 | Patch | 1d895e3 | Live stream: pressure lines without gaps | The Christmas list (Dec) |
| 1.83.000 | 2026-12-31 | Update | 456a382 | Live stream: a forecast that glides, fresh chances of snow, and the snow where the low brings it | The Christmas list (Dec) |
| 1.82.000 | 2026-12-31 | Update | 0545242 | Storm tracker: the centre is measured, the forecast is the newest ICON | The Christmas list (Dec) |
| 1.81.001 | 2026-12-31 | Patch | 20cd93a | Snow Accumulation graphic without a timeline; the graphics' video export works | iPhone app and Admin (Dec) |
| 1.81.000 | 2026-12-31 | Update | 5281b38 | Drag the bottom edge of an outlook graphic; a smaller storm tracker on phones | iPhone app and Admin (Dec) |
| 1.80.000 | 2026-12-31 | Update | 231bc2f | Graphic Studio: building areas from the models also fills in the timeline, on the snow and wind graphics | iPhone app and Admin (Dec) |
| 1.79.001 | 2026-12-31 | Patch | 83c7bbc | ECMWF 9 km: an hour that waits its turn on a busy line is no longer given up | iPhone app and Admin (Dec) |
| 1.79.000 | 2026-12-31 | Update | 2bd1d1f | Snow Accumulation graphic: several models combined (ICON, ECMWF, GFS or your own choice), main runs only or with their ensembles | iPhone app and Admin (Dec) |
| 1.78.002 | 2026-12-31 | Patch | a7514a9 | ECMWF 9 km: the hour on screen comes first, and the other models' maps are not held up | iPhone app and Admin (Dec) |
| 1.78.001 | 2026-12-31 | Patch | d5cb55b | ECMWF 9 km: its maps come in steadily, with fewer downloads at once | iPhone app and Admin (Dec) |
| 1.78.000 | 2026-12-31 | Update | e5d3107 | ECMWF at its own 9 km, hour by hour as the run comes out, about two hours before ECMWF's open files | iPhone app and Admin (Dec) |
| 1.77.000 | 2026-12-31 | Update | 97021e6 | Active Graphics page and a better upload tool | The Christmas list (Dec) |
| 1.76.001 | 2026-12-31 | Patch | 46d89cf | Outlook graphics: tidy outlines, outline colours, own titles | The Christmas list (Dec) |
| 1.76.000 | 2026-12-31 | Update | 9a7570a | Snow graphics: Winter Hazards, clearer colours, percentages | The Christmas list (Dec) |
| 1.75.000 | 2026-12-31 | Update | 5ce9053 | Live stream: the chance of snow, UK-wide and then the Midlands, south and Wales | The Christmas list (Dec) |
| 1.74.000 | 2026-12-31 | Update | 536a1f8 | Live stream: sharp radar, whole-screen satellite without flashes, your camera over the map | The Christmas list (Dec) |
| 1.73.000 | 2026-12-31 | Update | 3f895f2 | Model Data on phones: larger and easier to use | The Christmas list (Dec) |
| 1.72.001 | 2026-12-31 | Patch | c875f21 | Whole warnings and a clear clock on the live stream | The Christmas list (Dec) |
| 1.72.000 | 2026-12-31 | Update | c22cc0b | Smoother away mode and music on the live stream | The Christmas list (Dec) |
| 1.71.003 | 2026-12-31 | Patch | caf459d | Small lightning dots at every zoom on the live stream | The Christmas list (Dec) |
| 1.71.002 | 2026-12-31 | Patch | b442246 | Smaller lightning dots on the live stream | The Christmas list (Dec) |
| 1.71.001 | 2026-12-31 | Patch | 557c0d2 | ICON is ranked with the other models | The Christmas list (Dec) |
| 1.71.000 | 2026-12-31 | Update | 94fb6c1 | Save the storm map as a picture, framed any way | The Christmas list (Dec) |
| 1.70.000 | 2026-12-31 | Update | ec49516 | Live stream: control of time, warnings, snow, model tracks and an away mode | The Christmas list (Dec) |
| 1.69.000 | 2026-12-31 | Update | cc0eb47 | See which model has the storm right | The Christmas list (Dec) |
| 1.68.002 | 2026-12-31 | Patch | 6917451 | The storm tracker follows the storm again | The Christmas list (Dec) |
| 1.68.001 | 2026-12-30 | Patch | 11c109f | The stream's logo keeps off the website's own titles | The Christmas list (Dec) |
| 1.68.000 | 2026-12-30 | Update | bb20b19 | The live stream, made anew | The Christmas list (Dec) |
| 1.67.001 | 2026-12-30 | Patch | 606138b | Snow Watch at myweatheruk.com/SnowWatch | The Christmas list (Dec) |
| 1.67.000 | 2026-12-30 | Update | 18f8e2f | Storm tracker in Snow Watch, with full screen | The Christmas list (Dec) |
| 1.66.003 | 2026-12-30 | Patch | 91e97fc | GFS and GEFS are read faster | The Christmas list (Dec) |
| 1.66.002 | 2026-12-30 | Patch | bb8f9cf | Pictures are saved to Photos | The Christmas list (Dec) |
| 1.66.001 | 2026-12-30 | Patch | 09f5a3e | The storm tracker is ready sooner | The Christmas list (Dec) |
| 1.66.000 | 2026-12-30 | Update | c01ece8 | The live storm tracker | The Christmas list (Dec) |
| 1.65.003 | 2026-12-30 | Patch | c23e672 | The storm tracker's work on the server | The Christmas list (Dec) |
| 1.65.002 | 2026-12-30 | Patch | 985ff06 | New ECMWF runs are read faster | The Christmas list (Dec) |
| 1.65.001 | 2026-12-30 | Patch | 2a8136b | The satellite layer is live | The Christmas list (Dec) |
| 1.65.000 | 2026-12-30 | Update | 215634f | Warnings: a page of their own on phones, in short on the Location page | The Christmas list (Dec) |
| 1.64.000 | 2026-12-30 | Update | 039fb6a | Model Data: a new way to find and choose layers | The Christmas list (Dec) |
| 1.63.001 | 2026-12-30 | Patch | 458c5f2 | Lightning wherever the storm sky moves | The Christmas list (Dec) |
| 1.63.000 | 2026-12-30 | Update | — | Location Weather: lightning, snow in cm, one menu, a new radar card; updates without a restart | The Christmas list (Dec) |
| 1.62.000 | 2026-12-30 | Update | 8af0e16 | Location Weather: a new day card, and a range that follows the temperature | The Christmas list (Dec) |
| 1.61.000 | 2026-12-30 | Update | 8a6df60 | Location Weather: the sky across the whole screen, no gaps on computers, snow to play with | The Christmas list (Dec) |
| 1.60.001 | 2026-12-30 | Patch | 504e417 | Location Weather: warning times on the hourly forecast, snow and rain on the top card only | The Christmas list (Dec) |
| 1.60.000 | 2026-12-30 | Update | 09d9957 | Location Weather: rain and hours on the forecast, new skies, snow, rain and frost on the cards | The Christmas list (Dec) |
| 1.59.002 | 2026-12-30 | Patch | 8e1fae6 | Location Weather: a softer end to the sky | The Christmas list (Dec) |
| 1.59.001 | 2026-12-30 | Patch | 5eb78dc | Location Weather: Storm Éric's snow and gusts from Snow Watch | The Christmas list (Dec) |
| 1.59.000 | 2026-12-30 | Update | 008aa58 | Location Weather: the whole forecast on one screen, and a new sky | The Christmas list (Dec) |
| 1.58.000 | 2026-12-30 | Update | ec07e65 | Snow Watch: detailed maps of snow and wind gusts | The Christmas list (Dec) |
| 1.57.002 | 2026-12-30 | Patch | 37043e7 | Snow told from sleet and rain as it comes, on Location Weather and MWUK's maps | The Christmas list (Dec) |
| 1.57.001 | 2026-12-30 | Patch | 2c66d7e | The last 6 and 24 hours of snow made again for every model | The Christmas list (Dec) |
| 1.57.000 | 2026-12-30 | Update | 8dd1e5b | Snow depth in MWUK SHORT and MWUK, and snow totals that say what settles | The Christmas list (Dec) |
| 1.56.000 | 2026-12-30 | Update | c66d561 | Scenarios graphic like Snow Watch's, own forecasts and drawing tools | The Christmas list (Dec) |
| 1.55.002 | 2026-12-30 | Patch | 65eeb70 | Location Weather: slide through the thunderstorm and snow risks, and the possible high and low as dashed lines | The Christmas list (Dec) |
| 1.55.001 | 2026-12-30 | Patch | 7eb8305 | Location Weather: snow told from rain by every model, hour by hour | The Christmas list (Dec) |
| 1.55.000 | 2026-12-30 | Update | 28e4847 | Warnings: a new picture to save, tall or wide, light or dark, and the area on a map in Location Weather | The Christmas list (Dec) |
| 1.54.000 | 2026-12-30 | Update | a150643 | Model Data: find your place and its figures; Storm Éric in Snow Watch | The Christmas list (Dec) |
| 1.53.000 | 2026-12-30 | Update | f3cd0d6 | Snow Watch: the likely scenarios, side by side | The Christmas list (Dec) |
| 1.52.001 | 2026-12-29 | Patch | 29390c4 | Scenarios graphic: all models in about six minutes instead of eighteen, with less of the server's memory | iPhone app and Admin (Dec) |
| 1.52.000 | 2026-12-29 | Update | 8b29c0f | Snow Watch: an outlook for each day, and your own town | The Christmas list (Dec) |
| 1.51.004 | 2026-12-29 | Patch | 401e073 | New ICON runs fill in as they come out | The Christmas list (Dec) |
| 1.51.003 | 2026-12-29 | Patch | 9c8dd8c | Snow Watch in every language, and new runs seen sooner | The Christmas list (Dec) |
| 1.51.002 | 2026-12-29 | Patch | da13f72 | Scenarios graphic: all models together may take up to 40 minutes, and the page says how long the first time takes | iPhone app and Admin (Dec) |
| 1.51.001 | 2026-12-29 | Patch | a70a335 | Scenarios graphic: the support table has the cards' own names | iPhone app and Admin (Dec) |
| 1.51.000 | 2026-12-29 | Update | bccd1d6 | Graphic Studio: the new Scenarios graphic — the UK close up with each scenario's snow, rain or gusts, its likelihood, and whether it gains or loses support, from one ensemble or all | iPhone app and Admin (Dec) |
| 1.50.000 | 2026-12-29 | Update | 4bd201f | Snow Watch: one low in seven ensembles, more layers for ECMWF's AIFS, and the Met Office's runs sooner | The Christmas list (Dec) |
| 1.49.004 | 2026-12-29 | Patch | 585cd27 | Admin settings open with an ad blocker on | iPhone app and Admin (Dec) |
| 1.49.003 | 2026-12-29 | Patch | 1a0d95b | MWUK from the newest run of every model, and ECMWF's runs on the site sooner | The Christmas list (Dec) |
| 1.49.002 | 2026-12-29 | Patch | 6f15523 | Lighter Chances maps, and the M5 and the M6 back in the road forecast | The Christmas list (Dec) |
| 1.49.001 | 2026-12-29 | Patch | 4787949 | Explanations and run dates in every language | The Christmas list (Dec) |
| 1.49.000 | 2026-12-29 | Update | 3793906 | MWUK SHORT reaches almost five days ahead | The Christmas list (Dec) |
| 1.48.020 | 2026-12-29 | Patch | 6ddbc4d | The July story shows its picture when it is shared | The Christmas list (Dec) |
| 1.48.019 | 2026-12-29 | Patch | 9c45944 | The model runs on GitHub use the current versions of its steps | The Christmas list (Dec) |
| 1.48.018 | 2026-12-29 | Patch | edb2a7a | The outside parts the site is built from, brought up to date | The Christmas list (Dec) |
| 1.48.017 | 2026-12-29 | Patch | 81e1c7f | Whole maps, two weeks ahead, and a safer door | The Christmas list (Dec) |
| 1.48.016 | 2026-12-29 | Patch | 64de8d7 | One set of rules for warnings, and a tidy site | The Christmas list (Dec) |
| 1.48.015 | 2026-12-29 | Patch | 3e13964 | Met Office warnings on every place's page | The Christmas list (Dec) |
| 1.48.014 | 2026-12-28 | Patch | 3d0cf21 | Every forecast from its own data | The Christmas list (Dec) |
| 1.48.013 | 2026-12-28 | Patch | aebb4a5 | Steadier, quicker, and true to itself | The Christmas list (Dec) |
| 1.48.012 | 2026-12-28 | Patch | 08ddf08 | The site stands on its own: nothing left of Base44 | The Christmas list (Dec) |
| 1.48.011 | 2026-12-28 | Patch | 46e1a69 | The July 2026 article's maps are the site's own | The Christmas list (Dec) |
| 1.48.010 | 2026-12-28 | Patch | ba655c4 | The last two pictures from the old host are the site's own | The Christmas list (Dec) |
| 1.48.009 | 2026-12-28 | Patch | 4b558ed | Flood warnings near a place from one list for all of England | The Christmas list (Dec) |
| 1.48.008 | 2026-12-28 | Patch | cd74573 | The tide: the nearest gauge that reports, above Ordnance Datum | The Christmas list (Dec) |
| 1.48.007 | 2026-12-28 | Patch | 29dff52 | Flood warnings without the wait, and TCM V3 on a weak signal | The Christmas list (Dec) |
| 1.48.006 | 2026-12-28 | Patch | 04ac66c | The rest of the small faults: maps, keys, countdowns and places | The Christmas list (Dec) |
| 1.48.005 | 2026-12-28 | Patch | d0040ec | Location Weather's small faults, and a truer first hour of rain | The Christmas list (Dec) |
| 1.48.004 | 2026-12-28 | Patch | bed1191 | Lighter radar, and nothing written over anything | The Christmas list (Dec) |
| 1.48.003 | 2026-12-28 | Patch | bbe86e3 | Only the newest radar picture is now | The Christmas list (Dec) |
| 1.48.002 | 2026-12-28 | Patch | fab6b4f | New radar pictures show within a minute | The Christmas list (Dec) |
| 1.48.001 | 2026-12-28 | Patch | 5d37de7 | The radar's menu above its key | The Christmas list (Dec) |
| 1.48.000 | 2026-12-28 | Update | 15a5a57 | The radar every five minutes | The Christmas list (Dec) |
| 1.47.000 | 2026-12-28 | Update | 312614d | Live maps go on when the radar is down | The Christmas list (Dec) |
| 1.46.009 | 2026-12-28 | Patch | 11f1a0b | The world lightning feed is no longer cut in quiet spells | The Christmas list (Dec) |
| 1.46.008 | 2026-12-28 | Patch | 00c5e4b | The snow and storm maps no longer wait for one slow source | The Christmas list (Dec) |
| 1.46.007 | 2026-12-28 | Patch | 24ffd22 | Rain that arrives within the hour starts at the same time in every sentence | The Christmas list (Dec) |
| 1.46.006 | 2026-12-28 | Patch | 5892bca | Your places and your commute keep up with the page | The Christmas list (Dec) |
| 1.46.005 | 2026-12-28 | Patch | 1056c5d | A city's card has its own sky for readers who ask for less motion | The Christmas list (Dec) |
| 1.46.004 | 2026-12-28 | Patch | ee45e84 | The home page's cities show what their own pages show | The Christmas list (Dec) |
| 1.46.003 | 2026-12-28 | Patch | 44e169c | The menu says what the forecast is today | The Christmas list (Dec) |
| 1.46.002 | 2026-12-28 | Patch | 7f4d1a7 | MWUK's first hours follow every radar picture | The Christmas list (Dec) |
| 1.46.001 | 2026-12-28 | Patch | 5914267 | The hour you are in has the chance of what is left of it | The Christmas list (Dec) |
| 1.46.000 | 2026-12-28 | Update | 402941e | The chance of rain in the next hours follows the showers through the hour | The Christmas list (Dec) |
| 1.45.000 | 2026-12-28 | Update | 63f5b45 | Places in Europe have their forecast from MWUK, and an hour as likely wet as dry is shown wet | The Christmas list (Dec) |
| 1.44.001 | 2026-12-27 | Patch | 452871d | A half-day with an even chance is wet where a millimetre is to fall | The Christmas list (Dec) |
| 1.44.000 | 2026-12-27 | Update | 0ed456e | The chance of rain from day three on counts what each model lets fall | The Christmas list (Dec) |
| 1.43.002 | 2026-12-27 | Patch | 94ef7c9 | The word for the rain goes with its amount | The Christmas list (Dec) |
| 1.43.001 | 2026-12-27 | Patch | c122fe1 | Places abroad: rain at the airports counts for the next hours | The Christmas list (Dec) |
| 1.43.000 | 2026-12-27 | Update | 11fd389 | Rain amounts that match MWUK's map | The Christmas list (Dec) |
| 1.42.000 | 2026-12-27 | Update | 4bfb504 | Places abroad: right now comes from the airports there | The Christmas list (Dec) |
| 1.41.000 | 2026-12-27 | Update | dd9a9b2 | Places abroad: a second model beside the Met Office's | The Christmas list (Dec) |
| 1.40.002 | 2026-12-27 | Patch | bb63f6f | The last days' air pressure from twenty forecasts instead of four | The Christmas list (Dec) |
| 1.40.001 | 2026-12-27 | Patch | 3f2c4db | The last days' hours: the likeliest show the rain, and none says Dry under Showers | The Christmas list (Dec) |
| 1.40.000 | 2026-12-27 | Update | d9acdd3 | One chance of rain to day ten: a place's page says what MWUK's map says | The Christmas list (Dec) |
| 1.39.009 | 2026-12-27 | Patch | 14bbe19 | Comparing places shows the night's rain; the moon keeps clear of every button | The Christmas list (Dec) |
| 1.39.008 | 2026-12-27 | Patch | 6bb51c8 | The moon no longer stands behind the buttons of a place's page | The Christmas list (Dec) |
| 1.39.007 | 2026-12-27 | Patch | c4cbc49 | Notifications says what it is for when you are not signed in | The Christmas list (Dec) |
| 1.39.006 | 2026-12-27 | Patch | 2dc98ff | TCM Verification counts the model as it is now | The Christmas list (Dec) |
| 1.39.005 | 2026-12-27 | Patch | 119b310 | The ten days no longer lose a day while the next long run is awaited | The Christmas list (Dec) |
| 1.39.004 | 2026-12-27 | Patch | a2b9a79 | The month and three-month outlooks say the same from top to bottom | The Christmas list (Dec) |
| 1.39.003 | 2026-12-27 | Patch | d593173 | The Radar page's look ahead starts as soon as a radar picture is in | The Christmas list (Dec) |
| 1.39.002 | 2026-12-27 | Patch | 69faba9 | The day list says rain possible from the same chance on as the words | The Christmas list (Dec) |
| 1.39.001 | 2026-12-27 | Patch | b13074b | A place's page is readable under fog, snow and frost | The Christmas list (Dec) |
| 1.39.000 | 2026-12-27 | Update | bab65a6 | The chance of rain from day three counts ECMWF's forecasts too | The Christmas list (Dec) |
| 1.38.005 | 2026-12-27 | Patch | 01a71b5 | The forecast's words go with the chance beside them, and with every climate | The Christmas list (Dec) |
| 1.38.004 | 2026-12-27 | Patch | 1ac8ad7 | Storm watch speaks only where storms are forecast, and of hail that can be | The Christmas list (Dec) |
| 1.38.003 | 2026-12-27 | Patch | 2953020 | The commute leaves out a half-way point on the open sea | The Christmas list (Dec) |
| 1.38.002 | 2026-12-27 | Patch | b67c2f5 | The flood card no longer touches the card under it | The Christmas list (Dec) |
| 1.38.001 | 2026-12-27 | Patch | 8b56b0a | Comparing places fits a phone, and rain that comes again is said to | The Christmas list (Dec) |
| 1.38.000 | 2026-12-27 | Update | ec8758a | What's New since Christmas, shown until the next card | The Christmas list (Dec) |
| 1.37.000 | 2026-12-27 | Update | dfa977e | The radar's look ahead begins from the newest radar picture | The Christmas list (Dec) |
| 1.36.002 | 2026-12-27 | Patch | f4da435 | Fog is told alike on every line of a place's page | The Christmas list (Dec) |
| 1.36.001 | 2026-12-27 | Patch | 1ffd171 | The nightly calibration's headline says why the chances move | The Christmas list (Dec) |
| 1.36.000 | 2026-12-27 | Update | bf793bd | Fog and mist that match what is seen, and a map of the chance of fog | The Christmas list (Dec) |
| 1.35.002 | 2026-12-27 | Patch | c6d9267 | A log that cannot be written never stops the site | The Christmas list (Dec) |
| 1.35.001 | 2026-12-27 | Patch | 27f869e | False rain taken out of the radar | The Christmas list (Dec) |
| 1.35.000 | 2026-12-26 | Update | d6025b1 | Weekly maps: ECMWF's extended range in weeks 3 to 5 | The Christmas list (Dec) |
| 1.34.005 | 2026-12-26 | Patch | b1dbec0 | TCM V3's lightning check shows the main map's strikes and areas | The Christmas list (Dec) |
| 1.34.004 | 2026-12-26 | Patch | e08e94e | Misplaced lightning: a stricter test, and the Near East left alone | The Christmas list (Dec) |
| 1.34.003 | 2026-12-26 | Patch | 421b99f | Lightning in the wrong place is left out | The Christmas list (Dec) |
| 1.34.002 | 2026-12-26 | Patch | e50f0c0 | The live temperature at a passing front | The Christmas list (Dec) |
| 1.34.001 | 2026-12-26 | Patch | b1d7d36 | Fog that is there already is said to be there | The Christmas list (Dec) |
| 1.34.000 | 2026-12-26 | Update | afb4b53 | The month ahead made from more data: ECMWF's weeks 3 to 6, the seas near by, the warming | The Christmas list (Dec) |
| 1.33.002 | 2026-12-26 | Patch | f18a865 | The next hour in words knows of every shower in it | The Christmas list (Dec) |
| 1.33.001 | 2026-12-26 | Patch | 04fcc6e | A day's words say when rain is possible, and the chance of rain opens at the hour we are in | The Christmas list (Dec) |
| 1.33.000 | 2026-12-26 | Update | 4cf592f | MWUK's chance of rain: from all nine models and the radar, and the same number everywhere | The Christmas list (Dec) |
| 1.32.005 | 2026-12-26 | Patch | be82e71 | MWUK's rain type no longer stands still, and the place pages follow its newest run sooner | The Christmas list (Dec) |
| 1.32.004 | 2026-12-26 | Patch | 9018cf9 | Model Data opens at the present hour and keeps the hour from layer to layer | The Christmas list (Dec) |
| 1.32.003 | 2026-12-26 | Patch | a2e43ae | Run status and the saved Long Range charts tidied | The Christmas list (Dec) |
| 1.32.002 | 2026-12-26 | Patch | e52b63e | TCM NOVA: this hour's forecast is made again when its run was remade | The Christmas list (Dec) |
| 1.32.001 | 2026-12-26 | Patch | 34fe42e | Animations keep the colours of their areas | The Christmas list (Dec) |
| 1.32.000 | 2026-12-26 | Update | 742c4ae | Long Range: a much better 3-month outlook, and a new MJO forecast week by week | The Christmas list (Dec) |
| 1.31.000 | 2026-12-26 | Update | a0b35c6 | TCM NOVA: storm risk across the central Atlantic, as far as the lightning is shown | The Christmas list (Dec) |
| 1.30.002 | 2026-12-26 | Patch | cb2e3d4 | MWUK: small showers behind a front no longer vanish an hour or two after the radar image | The Christmas list (Dec) |
| 1.30.001 | 2026-12-26 | Patch | 8fdd26b | Run status: MWUK's finished runs no longer read as being made | The Christmas list (Dec) |
| 1.30.000 | 2026-12-26 | Update | 3bc3b9d | Run status: a countdown to the next run, and how long each model takes | The Christmas list (Dec) |
| 1.29.000 | 2026-12-26 | Update | 82e4f47 | Sea temperatures: now and six months ahead, sea by sea | The Christmas list (Dec) |
| 1.28.000 | 2026-12-26 | Update | 893c7c8 | MWUK: the first hours begin from the radar | The Christmas list (Dec) |
| 1.27.000 | 2026-12-26 | Update | a8db4b3 | El Niño: a forecast that starts from the sea as it is, eight months ahead | The Christmas list (Dec) |
| 1.26.002 | 2026-12-26 | Patch | 4055a7c | The three-month outlook no longer overstates its wind | The Christmas list (Dec) |
| 1.26.001 | 2026-12-26 | Patch | 5efda91 | Towns keep their weather when the radar is down | The Christmas list (Dec) |
| 1.26.000 | 2026-12-26 | Update | f761313 | The polar vortex, week by week | The Christmas list (Dec) |
| 1.25.000 | 2026-12-26 | Update | a911ff5 | Radar and live maps say when their data is down | The Christmas list (Dec) |
| 1.24.001 | 2026-12-26 | Patch | d0fb67a | Wording in five languages, and every day of the storm and snow strip in view | The Christmas list (Dec) |
| 1.24.000 | 2026-12-26 | Update | c986c0d | Location Weather: a UK place's hours and days both from MWUK, and better days 8 to 10 | The Christmas list (Dec) |
| 1.23.001 | 2026-12-26 | Patch | c4d67de | MWUK: rain totals that never jump back, and no snow risk in mild air | The Christmas list (Dec) |
| 1.23.000 | 2026-12-26 | Update | 40d8f8f | The NAO and AO forecast, made anew: week by week, with honest chances | The Christmas list (Dec) |
| 1.22.000 | 2026-12-26 | Update | c29bbb1 | MWUK: a map for every hour, a run every three hours, and rain read from a whole year | The Christmas list (Dec) |
| 1.21.000 | 2026-12-26 | Update | 41191ee | The 1-month outlook, made from its own days | The Christmas list (Dec) |
| 1.20.000 | 2026-12-26 | Update | c47f94b | TCM NOVA learns every night on the server, and shows what it changed | The Christmas list (Dec) |
| 1.19.000 | 2026-12-25 | Update | e17419c | Location Weather: search anywhere in the world | The Christmas list (Dec) |
| 1.18.000 | 2026-12-25 | Update | 906b4e2 | Long Range: the weekly forecasts made anew, with honest chances and their record | The Christmas list (Dec) |
| 1.17.000 | 2026-12-25 | Update | 9d0d748 | MWUK: better temperature, wind and pressure for the first days | The Christmas list (Dec) |
| 1.16.000 | 2026-12-25 | Update | a400d86 | Location Weather: ten days ahead | The Christmas list (Dec) |
| 1.15.000 | 2026-12-25 | Update | c8fa941 | TCM & MWUK: a new, clean look on computers and tablets | The Christmas list (Dec) |
| 1.14.003 | 2026-12-25 | Patch | 1217e8f | Location: the heading over a day's graph gives the same weather as the day's title | App: the Location page's icons and graph |
| 1.14.002 | 2026-12-25 | Patch | 3db465e | Long Range: the observed sea temperatures are back and the MJO forecast is up to date | The Christmas list (Dec) |
| 1.14.001 | 2026-12-25 | Patch | 05a92af | Location's graph: its weather symbols stay when the clocks go forward, and what it reads out all belongs to the same hour | App: the Location page's icons and graph |
| 1.14.000 | 2026-12-25 | Update | 8ba4c7b | All: every outlook area on one map, with the lightning | Europe and the big list (Dec) |
| 1.13.003 | 2026-12-25 | Patch | df2481f | Status page: an update of the site no longer shows as an outage of the AI Lightning Warnings | Europe and winter storms |
| 1.13.002 | 2026-12-25 | Patch | 55d7126 | What the storm model misses, counted fairly | Europe and winter storms |
| 1.13.001 | 2026-12-25 | Patch | 09601c8 | Outlooks in the archive are named by the day they were made on | Europe and winter storms |
| 1.13.000 | 2026-12-25 | Update | a4ff707 | What's New for Christmas: storms from the Atlantic to North Africa, hour by hour, snow outlooks and MWUK across Europe | Europe and winter storms |
| 1.12.024 | 2026-12-25 | Patch | b0a8ce4 | The storm and snow pages ride out a lost connection, and say nothing about the risk before a run is read | Europe and winter storms |
| 1.12.023 | 2026-12-25 | Patch | 4ba408e | The UK's storm map goes on past its edge, Europe's hourly one no longer empty round the UK, and small fixes | Europe and winter storms |
| 1.12.022 | 2026-12-25 | Patch | 9b6a65b | The storm models explained in plain words, and a fairer check of each model | Europe and winter storms |
| 1.12.021 | 2026-12-25 | Patch | 7ed5de9 | MWUK and MWUK SHORT across the whole of Europe | Europe and winter storms |
| 1.12.020 | 2026-12-25 | Patch | 78b9768 | MWUK's rain measured against the radar: as wide as it is, and the heavy rain kept | Europe and winter storms |
| 1.12.019 | 2026-12-25 | Patch | 7218147 | The snow model's maps of the air and the storm model's nightly learning are made again | Europe and winter storms |
| 1.12.018 | 2026-12-24 | Patch | 16d1b9a | TCM NOVA for all of Europe, the Atlantic and North Africa, with a new model | Europe and winter storms |
| 1.12.017 | 2026-12-24 | Patch | a9d4c3c | North Africa on the lightning page | Europe and winter storms |
| 1.12.016 | 2026-12-24 | Patch | 375bda9 | The thunderstorm risk hour by hour: a bar for every half hour of the next twelve hours and every hour after, on computers and phones | Europe and winter storms |
| 1.12.015 | 2026-12-24 | Patch | 178cf00 | TCM NOVA hour by hour: a forecast made every hour, for every half hour of the next twelve and every hour after | Europe and winter storms |
| 1.12.014 | 2026-12-24 | Patch | 9f14d3a | The snow model's own page now covers Europe, with every map it makes and what snow needs | Europe and winter storms |
| 1.12.013 | 2026-12-24 | Patch | 8f52ab0 | Automatic snow outlooks for the UK and Europe, with a page and an archive beside the thunderstorm ones | Europe and winter storms |
| 1.12.012 | 2026-12-24 | Patch | 9cc4822 | MWUK FROST 2: a new snow model for the UK and Europe, with what settles, melts and is usual fitted to measurements | Europe and winter storms |
| 1.12.011 | 2026-12-24 | Patch | 3f5731e | Snow and wind graphics for the part of Europe the event is in; map colours match the key | Europe and winter storms |
| 1.12.010 | 2026-12-24 | Patch | 896b51a | The hand-made thunderstorm graphic can show a part of Europe, fitted to the event | Europe and winter storms |
| 1.12.009 | 2026-12-24 | Patch | 1584573 | Automatic thunderstorm outlooks for Europe, framed on the part of it where the storms are | Europe and winter storms |
| 1.12.008 | 2026-12-24 | Patch | 7402bc6 | Automatic thunderstorm outlooks are drawn in the hand-made graphic, with the storm map's own risk levels in broad, rounded areas | Europe and winter storms |
| 1.12.007 | 2026-12-24 | Patch | 63a542c | Location Weather: the day's real high and low | Europe and winter storms |
| 1.12.006 | 2026-12-24 | Patch | 1d67068 | The storm map of today covers the whole day, with its earlier hours as they were forecast | Europe and winter storms |
| 1.12.005 | 2026-12-23 | Patch | 737220e | TCM NOVA's risk levels no longer exaggerate (Enhanced and higher need severe storms), smooth outlooks with a Broad style, simpler storm pages on phones, Hyper-Short 4, and the nightly learning puts strikes in their right place | Europe and winter storms |
| 1.12.004 | 2026-12-23 | Patch | 8b86b99 | Europe's storm map always carries the UK's own forecast over the UK, also when a run is made again | Europe and winter storms |
| 1.12.003 | 2026-12-23 | Patch | 3b123c5 | TCM NOVA shows the real thunder risk (lightning within 25 miles, at any time of the day), Europe's map shows the UK's own run over the UK and Ireland, and past runs can be picked | Europe and winter storms |
| 1.12.002 | 2026-12-23 | Patch | 94e8b28 | The radar runs on into MWUK SHORT, whose rain now covers what the radar's does | Europe and winter storms |
| 1.12.001 | 2026-12-22 | Patch | 603a37b | The day record gets the package it lacked on GitHub, and version tags no longer start old code there | Europe and winter storms |
| 1.12.000 | 2026-12-22 | Update | b770e11 | TCM NOVA for all of Europe, a new Hyper-Short, lightning on the storm maps, This month and This year | Europe and winter storms |
| 1.11.001 | 2026-12-22 | Patch | 240d633 | TCM NOVA runs keep all their hours when GitHub's package servers fail, and a run with gaps is made again by itself | TCM NOVA storm model upgrade |
| 1.11.000 | 2026-12-22 | Update | 3c058a5 | TCM NOVA rebuilt for weak and winter storms, MWUK FROST beside it on TCM & MWUK, a forecast confidence index, the Day Ahead and confidence graphics, better weather patterns | TCM NOVA storm model upgrade |
| 1.10.002 | 2026-12-12 | Patch | a06d55b | Storm chase: a more natural voice (best voice on the device, UK sat-nav wording in miles and yards, a voice picker), the navigation tucked into a menu behind an arrow with the trip bar sliding up, up to 3 routes to choose from, the route coloured by traffic, and a close-up tilted heading-up camera that changes by itself for motorways, junctions (with a junction card and lanes) and queues, with a Re-centre button | 12 Dec 2026 |
| 1.10.001 | 2026-12-11 | Patch | 8bc9ce7 | Part of the 1.10 update: Storm chase on the radar (directions with live TomTom traffic, spoken turns, storm and hail alerts on the route), press anywhere on the radar for the air above (2D chart and 3D), a rebuilt Ensembles page laid out like Forecast with 19 measures as member graphs and chances (fog, snow depth...), the most likely weather patterns day by day, more accurate long-range outlooks (blended and tested on 15 years of real forecasts) with clearer cards and a menu of weekly maps, NAO/AO, ENSO and sea temperatures, picture/GIF/video downloads, and the Location Weather radar colour choice in one small menu with a slimmer timeline | 10-11 Dec 2026 |
| 1.10.000 | 2026-12-10 | Update | 2f3622b | The first big update: everything open without an account, a new Ensembles page (every member, control and average, Lows and Highs with spaghetti tracks, ensemble-average models incl. ICON-EU), a sharper radar with a rain-rate / rain-sleet-snow choice, the dark line and the Turkey warnings map fixed, Location Weather rebuilt (day graph to slide along with observed hours dashed and yesterday, measure picker, four hourly views, this month against the average, truer feels-like, freezing level and snow-risk fixes), TCM NOVA checked against lightning (no longer far too high, smoother far days) with a 3-day Thunderstorm Outlook and its archive, warning notifications with their own signs (standard sound), the rain panel opening on the next 12 hours, menus that tuck the navigation bar away, and a What's New pop-up | 9-10 Dec 2026 |
| 1.00.000 | 2026-12-09 | Update | e55b0f3 | The numbering begins again at 1.00.000: the site as launched on 6 December 2026 (the same code as 5.80.000) | — |

## Before the launch (5.##.###, every save from 10 Oct 2026 to 4 Dec 2026)

| Version | Date | Kind | Saved as | What changed | Chat |
|---|---|---|---|---|---|
| 5.80.000 | 2026-12-04 | Update | 200a278 | Location Weather: a much smaller rain card whose key shows only what is forecast, tiles that open hour by hour, a day view with a menu and a swipe to the next day, Back buttons that work, radar full screen that closes, a small radar key | — |
| 5.79.004 | 2026-12-04 | Patch | e2d25a6 | Model Data: MWUK and MWUK SHORT are made ahead like the UKV, ECMWF and GFS | — |
| 5.79.003 | 2026-12-04 | Patch | 0b34692 | Status page: TCM V3 no longer shows a false Major Outage after the site restarts | — |
| 5.79.002 | 2026-12-04 | Patch | 505b1d7 | Every page in Spanish, Polish, Chinese, French and German: 2,200 more pieces of text translated | — |
| 5.79.001 | 2026-12-04 | Patch | 929fcd9 | ICON-EU and MWUK SHORT update again: DWD moved its open data on 3 Dec | — |
| 5.79.000 | 2026-12-04 | Update | ba07837 | New Status page (every model, live feed and service: Operational, Degraded Performance or Major Outage, with 30 days of record); MWUK FROST page rebuilt, app-style on phones; Lightning on phones: the map fills the screen and the top says Live or Not live; Graphic Studio now only in Admin; Location Weather: Tomorrow no longer overlaps the forecast; Model Data: ECMWF and GFS layers with missing hours are fetched again, and a new run is shown once its layers are ready | — |
| 5.78.000 | 2026-12-04 | Update | 632b400 | Location Weather: fog and mist now come from what the airports report, not the model alone (it read Overcast in thick fog) | — |
| 5.77.000 | 2026-12-04 | Update | 1b8527c | Launch screen: music and sound effects, with a Sound on/off button (on unless turned off) | — |
| 5.76.001 | 2026-12-04 | Patch | 470502d | Fix: forecast notifications reach iPhones (Apple refused the notification topic) | — |
| 5.76.000 | 2026-12-04 | Update | b3fa62b | Launch lock: until Sunday 6 December 7 pm the site shows a countdown, an energy core and a new teaser every three hours to everyone but the admin | — |
| 5.75.000 | 2026-12-04 | Update | fa9200a | Notifications on computers and phones: your forecast at the times you choose, rain/sleet/snow starting, stopping or coming back, lightning nearby with a map of your circle, Met Office warnings for your spot; quiet hours; admin test sender | — |
| 5.74.000 | 2026-12-04 | Update | 938900b | MWUK Mix is now MWUK SHORT (its pictures say so too); MWUK and MWUK SHORT have their main layers made ahead on the server so they open quickly; the Weather Patterns run works again on the server | — |
| 5.73.001 | 2026-12-03 | Patch | 7e5506f | A Google sign-in that fails now says so on the sign-in page, instead of quietly leaving you signed out | — |
| 5.73.000 | 2026-12-03 | Update | d3878cb | The site can send email: proper sign-up code and password-reset emails, and a server script that sets up the IONOS mailbox and sends a test first | — |
| 5.72.000 | 2026-12-03 | Update | a4c2514 | Free account needed for MWUK and TCM models (TCM V3 stays open), a few specialist Model Data models, TCM FROST, the TCM Archive and Verification pages, Weather Scenarios and the Graphic Studio | — |
| 5.71.000 | 2026-12-03 | Update | 106f971 | Sign in and create account rebuilt: one clear page, plain words, light and dark | — |
| 5.70.004 | 2026-12-03 | Patch | 38c1154 | Admin password script: the site is down only for the moment the change is written | — |
| 5.70.003 | 2026-12-03 | Patch | fde8a4d | Christmas top bar made simpler: a calm bar with light snow and one small hat on the name | — |
| 5.70.002 | 2026-12-03 | Patch | d89e265 | Model Data: layers made from other layers fill in step by step, the step on screen first (their inputs are made side by side), instead of after every step of every input | — |
| 5.70.001 | 2026-12-03 | Patch | 1f2c0b4 | Model Data graphics: myweatheruk.com in the site's own round lettering (drawn, not a font), with uk in the accent | — |
| 5.70.000 | 2026-12-03 | Update | fed9a48 | Location Weather: 24-hour hourly strip, day cards open an hour-by-hour day view with layers (symbols over a temperature curve, precipitation bars by type, fog layer), fog in a pop-up; radar: free-floating key and timeline, lightning-strike button, full screen. Model Data: fog areas in white and grey, visibility in new colours, 13 new layers, a simpler layer picker (one category at a time, Recent), new graphic labels (short date, 24-hour time, run and +hours as plain text, VIA myweatheruk.com). Only the popular UKV, ECMWF and GFS layers are pre-made; the rest load when opened. Newsletter and Subscription pages removed. | — |
| 5.69.002 | 2026-12-03 | Patch | a0270e1 | Oracle server: set up on Oracle Linux 9 (the image the server was made with) | — |
| 5.69.001 | 2026-12-03 | Patch | cb34442 | Model Data's catalogue is sent compressed (the check for a browser that takes gzip never matched) | — |
| 5.69.000 | 2026-12-03 | Update | e0852a6 | Computers: the home page first and the old menus back, a winter and Christmas top bar and site name. Model Data on computers and tablets: no capsules (flat bars, map edge to edge), a richer temperature scale, values at places, made layers marked and brought in ahead. Location Weather: a computer layout that fills the page, forecasts for a new place in a fraction of a second. The site in per-page scripts (first script 4.9 MB to 0.7 MB). Layers made UKV first. | — |
| 5.68.000 | 2026-11-30 | Update | cef5d89 | MWUK Long Range on Model Data: the chance of a cold, dry, calm or mild, wet, windy month and three months for the UK and Europe, from every member of five NMME seasonal models and a week of CFSv2 runs, as likelihood boxes, a quick view, maps and month by month | — |
| 5.67.002 | 2026-11-30 | Patch | 7b00171 | Location Weather: the 12-hour rain chances sit under the right hours (they were an hour late), with an hourly column for every hour; the days come straight after the hours, one clear row each; new runs no longer stall when a catalogue hangs | — |
| 5.67.001 | 2026-11-28 | Patch | a6d1be9 | Location Weather: removed Best time for from the hourly card | — |
| 5.67.000 | 2026-11-17 | Update | 208da80 | MWUK goes to 15 days (T+360) and has 69 layers: 28 more of its own (dew point, upper-air temperature, humidity and winds, cloud layers, visibility, sunshine, CAPE, rainfall and snowfall totals...) and the recipes they unlock (wet-bulb, humidex, cloud base, frost risk, K-index, Total Totals...) | — |
| 5.66.001 | 2026-11-17 | Patch | be89965 | The app's tabs switch without lag (a tab no longer redraws every tab kept behind it); Radar draws itself at most every 120 ms while its frames come in; Home asks for your location in the iPhone app, says how to turn it on if it is off, and looks again when you come back to the app | — |
| 5.66.000 | 2026-11-17 | Update | 0491c2e | Location Weather in the user's order: the rain, the hours, the forecast in words, 7 days, radar, detailed forecast, then thunderstorms, snow, the night sky and two weeks ahead on one swiped card, then the smaller cards; no hour slider, Out and about or Since the last run; plain credits; the tab bar steps away while the forecast plays | — |
| 5.65.000 | 2026-11-17 | Update | e810dda | Radar opens at once and paused on the newest scan; two-finger zoom on the Radar, TCM and warnings maps and no page zoom elsewhere; Home finds you in the iPhone app and opens at once; TCM and Location Weather load faster; Model Data's UK grid moves down past the dock; Lightning shows both networks | — |
| 5.64.003 | 2026-11-17 | Patch | c60a4e5 | Model Data can be tuned for the cloud server through its settings (workers, memory, how much is made in advance); nothing changes on the PC | — |
| 5.64.002 | 2026-11-17 | Patch | 9496bcc | The site's own server, ready to set up: everything it needs to run 24/7 on a free Oracle Cloud server, with automatic updates from GitHub and HTTPS for myweatheruk.com (deploy/oracle; not live yet) | — |
| 5.64.001 | 2026-11-17 | Patch | f373a1b | Model Data: a layer no longer waits for a new worker to start: a worker that has grown large keeps working until its replacement is ready | — |
| 5.64.000 | 2026-11-17 | Update | a20aebe | TCM on a phone: one map screen, TCM NOVA first, V3 a switch away, Download, styles (outlook with strokes or high resolution), a star on the highest risk, a sliding day strip and an hour slider, each model one small download; TCM NOVA open to everyone with no globe; TCM V3 runs started by NOVA's route job when GitHub drops them; a minimal radar dock | — |
| 5.63.001 | 2026-11-17 | Patch | 527f81c | Model Data and the whole site stop freezing: the server saves its database compactly (15 MB instead of 49 MB) and page views at most every 30 seconds, and Model Data's engine uses less memory, so the PC no longer pages to disk and the site no longer stands still for 5-20 seconds every couple of minutes | — |
| 5.63.000 | 2026-11-17 | Update | 5d6cb6e | Model Data on a phone: the map fills the screen to the edge of its data, no top bar, a slim key on a fade, a small time dock and the tools in a column, a new layer picker you pull down to close, a smaller timeline dot. Warnings: the title on the map with glass Filters and Archive buttons, In force and Upcoming in Filters, a glass week strip by the tab bar, full dates. Radar: a Layers button (rain radar, lightning, pressure lines, satellite), your location with a red dot, sharper 1 km radar, the newest UKV run. TCM FROST is MWUK FROST | — |
| 5.62.000 | 2026-11-17 | Update | 407e5ea | Model Data loads in seconds: a layer nobody has opened yet shows its first picture in a few seconds instead of about a minute (the model engine now stays running instead of starting afresh for every layer), the much-used and popular layers of every model's newest run are made before anyone asks, and opening a layer takes over from background work at once | — |
| 5.61.000 | 2026-11-17 | Update | 6ec788a | Warnings is the warning map: In force and Upcoming switches, the archive on the map, a slim week strip, a greyed-out map saying 'No warnings in force' (and which day has one), each warning's sheet with its impact matrix, a time line, what to expect, when it was issued and updated, and the areas; warnings checked every minute, updated ones marked. Radar fills the screen: live radar then the UKV, an easy time slider, a key. No cookie notice, no pull to refresh, the version number only in More | — |
| 5.60.000 | 2026-11-17 | Update | 9e6ada0 | The app's tabs: Radar takes Settings' place (Settings and the version number are in More now); each tab stays as you left it and opens instantly (the place on Home stays the same); the tab bar's glass lens moves like iOS's, and you can press and slide along it; no menu button at the foot of pages | — |
| 5.59.002 | 2026-11-17 | Patch | 9b597fe | TCM V3 runs on time: its GitHub job checks every 20 minutes and starts the due 03:00/15:00 run if it has not been published (GitHub ran today's 03:00 run eight hours late and skipped 15:00) | — |
| 5.59.001 | 2026-11-17 | Patch | 0b8f269 | Home: its automatic locate is quiet (no error, no outside-the-UK dialog, no flash of the empty search) and the home page opens offline | — |
| 5.59.000 | 2026-11-17 | Update | be8e854 | The app redesign begins: Home is the weather where you are, the old home page is the Hub (UK and Ireland), a Liquid Glass tab bar (Home, Model Data, TCM, Warnings, Settings, More), and new Warnings and More pages | — |
| 5.58.006 | 2026-11-16 | Patch | 266881f | iPhone app: a live preview on the computer (/iphone-preview.html), the real site in an iPhone frame in the app's mode | — |
| 5.58.005 | 2026-11-16 | Patch | 5ab8aa2 | Model Data: the MWUK model's watermark in the bottom right (and its credit line) reads MyWeatherUK Weather Model | — |
| 5.58.004 | 2026-11-16 | Patch | 9e38d04 | Model Data: MWUK Consensus is now called MWUK | — |
| 5.58.003 | 2026-11-16 | Patch | f4f0e69 | Model Data: a layer made from other layers waits for them to cover the whole run (AIFS 06Z precipitation type stopped at T+240) | — |
| 5.58.002 | 2026-11-16 | Patch | 291181a | Model Data: precipitation type on the MWUK Consensus: its own rain rate in the kind the models give there (the middle of their rain, sleet and snow, or ice where at least two, and half of those with something falling, show ice), to the end of the run while two models give a type; a model's layer made before its run had all come out is now finished first | — |
| 5.58.001 | 2026-11-16 | Patch | 5416664 | Model Data: every model to the end of its run (GFS to T+384; ECMWF IFS, AIFS and ENS to T+360; GEFS to T+384), and new steps appear without a reload | — |
| 5.58.000 | 2026-11-16 | Update | 3017553 | Sign in with Apple (in the iPhone app) and Google; in the app the site is an ordinary user's, with no admin controls | iPhone app and public address |
| 5.57.011 | 2026-11-16 | Patch | a7cf8f2 | Ready for a public address: limits on sign-in attempts, codes, sign-ups and reset links; server functions limited to the ones the pages use; visitor addresses trusted only from the tunnel | iPhone app and public address |
| 5.57.010 | 2026-11-16 | Patch | bba9271 | Model Data: the timeline bar fixed (crushed in Live, buttons shrinking) | — |
| 5.57.009 | 2026-11-16 | Patch | a8bb0a2 | Model Data: storm replays from the GFS archive | — |
| 5.57.008 | 2026-11-16 | Patch | b0346df | Location Weather: the best-time finder in the hourly forecast: pick washing, a BBQ, a dog walk or a run and every good hour gets green under it across the whole forecast, with each day's best spell between 07:00 and 22:00 listed (scored by Out and about's rules) | Location Weather overhaul (Nov) |
| 5.57.007 | 2026-11-16 | Patch | 3af30be | Location Weather: Out and about (washing, BBQ, dog walk, running, cycling headwind; garden frost, school snow day, heat and cold stress, solar and wind-farm output); Model Data: stargazing and aurora layers | Model Data STRATA redesign (Nov) |
| 5.57.006 | 2026-11-16 | Patch | 91e7307 | Model Data: the storms' ingredients (deep shear, supercell composite, energy-helicity index) and anomalies against 1991-2020 (850 hPa temperature, 500 hPa height, pressure) | Model Data STRATA redesign (Nov) |
| 5.57.005 | 2026-11-16 | Patch | 7d5ff8e | Model Data: a road's forecast: any road by its number, the layer along it through the run, your drive drawn through it and said in words | Model Data STRATA redesign (Nov) |
| 5.57.004 | 2026-11-16 | Patch | bee1640 | Model Data: every model at a pin, the members' plume, the air above (skew-T), cross-sections, where the air came from, and ensemble scenarios | Model Data STRATA redesign (Nov) |
| 5.57.003 | 2026-11-16 | Patch | fd3cee1 | Model Data: MWUK Consensus (the middle of nine models) with its agreement layers; compare as a difference map or with a swipe line | Model Data STRATA redesign (Nov) |
| 5.57.002 | 2026-11-16 | Patch | ce3388d | Location Weather: a rainbow when the sun comes out between showers, the aurora on clear nights when the Kp is high enough here, shooting stars around meteor showers, fog drifting over the cards, misted glass in saturated air, frost ferns at -5 C and below, autumn leaves in the gales; and the two weeks ahead (the GEFS ensemble average against the 1991-2020 normal). Admins can switch each effect on in the Sky preview | Location Weather overhaul (Nov) |
| 5.57.001 | 2026-11-16 | Patch | 796bec1 | Model Data: the address holds the view (model, run, layer, time, place, county, pin), and Share makes a short link whose preview is a picture of the map; admin drawing tools (pen, line, arrow, rectangle, circle and your own shape, as outlines in any colour, in the downloads too); Live: choose where the radar loop starts; next-run times learned only from real arrivals; server tools for the coming point, column, scenario and road features | Model Data STRATA redesign (Nov) |
| 5.57.000 | 2026-11-16 | Update | 30b159c | Location Weather: slide to any hour (the sky, the hero and the tiles follow), play the forecast as cards over the live sky, share it as a picture, add it to your home screen (opens on your place, shows the last forecast with no connection); flood warnings and UKHSA health alerts nearby, the air quality forecast, the tide on the coast, and today against yesterday and the 1991–2020 normal; no more 'sunny' for what is left of today after sunset | Location Weather overhaul (Nov) |
| 5.56.001 | 2026-11-16 | Patch | 6dad099 | Model Data: a much faster first load (frames arrive six at a time without gaps, the graphics card's program compiles in the background, the app's script is compressed and cached for a year, frames kept in memory and read without holding up the server, background jobs give way on the drive); the right-now temperatures publish their newest time first and follow the nearest airport (two passes) | Model Data first-load speed + right-now temperatures (Nov) |
| 5.56.000 | 2026-11-15 | Update | 1f0666c | Location Weather: storm watch (lightning within 60 km on a little map, heavy rain on its way and when it arrives, the AI lightning warning, the storm type and hail size), since the last run (the newest UKV run against the one before), and your places (keep places, Home and Work, compare up to four, your commute both ways) | Location Weather overhaul (Nov) |
| 5.55.001 | 2026-11-15 | Patch | 41053aa | Model Data: next-run countdowns, a newer-run badge, favourite layers, saved places and comparisons | Model Data STRATA redesign (Nov) |
| 5.55.000 | 2026-11-15 | Update | 18e7e04 | Location Weather: cards that appear when they matter: road ice and fog (hour by hour for 36 hours), will the snow settle (and how deep, and when it is good for sledging), the night sky (stargazing each night, the aurora from NOAA's Kp forecast, meteor shower peaks) and days to plan for (bank holidays, Bonfire Night, Christmas); nights too warm to sleep well | Location Weather overhaul (Nov) |
| 5.54.000 | 2026-11-15 | Update | 0fa9f96 | Location Weather: the forecast in words (today, tonight, tomorrow), what matters today as chips (and those cards come up the page on a phone), an hour sheet with everything for any hour, and links straight to an hour; the Humidity tile named right again; touches in the warning map and the hour sheet no longer pull-to-refresh the page | Location Weather overhaul (Nov) |
| 5.53.001 | 2026-11-15 | Patch | 7be780a | Model Data: Simple mode (off unless turned on in Map) with questions to start with (rain, snow, cold, wind, storms, cloud), the main layers only and the map described in words (screen readers always hear it); an i on every layer and on the model | Model Data STRATA redesign (Nov) |
| 5.53.000 | 2026-11-15 | Update | bb9aced | Model Data: a day back or on from the timeline, marks where the steps go 3- or 6-hourly, time left while loading, postcode search, an outlined county's (or your own drawn area's) highest, lowest and average now and over the run, several counties outlined together; ECMWF ENS temperature and pressure and every ARPEGE and AROME run readied in the background | Model Data STRATA redesign (Nov) |
| 5.52.011 | 2026-11-15 | Patch | 78b3f9d | Model Data: search for any town, village or county in Zoom to (and countries and regions as before): a place is zoomed to and pinned, a county zoomed to and outlined in green | Model Data STRATA redesign (Nov) |
| 5.52.010 | 2026-11-15 | Patch | 44cff9b | The site's line, "Alert. Aware. Safe" and "For A Brighter Future", beside Account in the top bar; on phones and tablets it stands under the MyWeatherUK name on the home page in place of the description | Location Weather overhaul (Nov) |
| 5.52.009 | 2026-11-15 | Patch | 203ad9a | Warning map on phones: the warning's details take under half the screen (was three-quarters), so its area stays in view, and they drag down to close | Location Weather overhaul (Nov) |
| 5.52.008 | 2026-11-15 | Patch | 22cc244 | Home: pressing a warning card opens the warning map on that warning, on its day, framed on its area, with its full details open beside it | Location Weather overhaul (Nov) |
| 5.52.007 | 2026-11-15 | Patch | 605df71 | Model Data: point at any line of the polar vortex chart (or press on it on a phone or tablet) to pick out that GEFS member, GFS, the mean, the observed or the normal, and see what it says that day, its lowest and highest, and whether it reverses the winds; the timeline lands only on steps that have loaded (a drag, a tap, the arrow keys, back and next) and no longer jitters under a drag | Model Data STRATA redesign (Nov) |
| 5.52.006 | 2026-11-15 | Patch | 5f6fca0 | Model Data: a Long range view: the stratospheric polar vortex (the westerly wind round the Arctic at 10 hPa, observed, GFS and all 30 GEFS members to 35 days against the 1991-2020 normal) and the MJO's phase over the past 40 days; the vortex's 10 hPa winds on the map; an i beside each chart says what it is, how to read it and why it matters for the UK | Model Data STRATA redesign (Nov) |
| 5.52.005 | 2026-11-15 | Patch | 26c1369 | Model Data: GDPS fixed (its rain rate was a thousand times too high at most steps, painting rain over the whole map; its precipitation type, freezing rain and ice pellets remade, the lifted index's no-parcel filler and CAPE's gaps cleared, its 6-hour highs and lows named as such), and the stratosphere at 10 and 50 hPa (the polar vortex) for GFS and GDPS | Model Data STRATA redesign (Nov) |
| 5.52.004 | 2026-11-15 | Patch | 19ccf3d | Model Data: ECMWF ENS and AIFS ENS in Forecast mode, as the mean of their 50 members, with the spread between them, the strongest gust and the wettest member | Model Data STRATA redesign (Nov) |
| 5.52.003 | 2026-11-15 | Patch | 73ab61b | Model Data: Météo-France's ARPEGE (0.1° over Europe, 79 layers with its own precipitation type and upper air) and AROME (2.5 km on the UK map, south of 55.4°N, 42 layers) | Model Data STRATA redesign (Nov) |
| 5.52.002 | 2026-11-15 | Patch | d904f9c | Model Data: three new models (NOAA's AI GFS, Canada's GDPS, MET Norway's HARMONIE at 2.5 km) and 25 layers worked out from other layers (wet-bulb, humidex, frost and icy-surface risk, Beaufort force, lapse rates, pressure and temperature changes and more) | Model Data STRATA redesign (Nov) |
| 5.52.001 | 2026-11-15 | Patch | 7c7a694 | Location Weather: rain splashing on the top card again (the warnings card when there is one), snow that settles along it, round its corners and now and then off its ends, and frost on the glass below freezing | Location Weather overhaul (Nov) |
| 5.52.000 | 2026-11-15 | Update | 21c6708 | Model Data: the wide map grown to Alaska, Canada, Greenland, all of Scandinavia and North Africa; a region picker (the UK and Ireland, Europe, North Africa and North America, down to countries and regions); no descriptions under layer names; the radar's rain, sleet, snow and ice steered by what the airports report | Model Data STRATA redesign (Nov) |
| 5.51.000 | 2026-11-15 | Update | 77627aa | Location Weather: the freezing level read at the ground, the hours and detailed forecast to the last day (Saturday), the radar beside the days and the detailed forecast moved up | Location Weather overhaul (Nov) |
| 5.50.006 | 2026-11-15 | Patch | 8d3fa4e | Version tool: tags only the save that carries the version (a failed commit cannot pass its number to the one before) | Location Weather overhaul (Nov) |
| 5.50.005 | 2026-11-15 | Patch | f17be9c | Version tool: push only the new version's tag (the cloud runs' release tags stay put) | Location Weather overhaul (Nov) |
| 5.50.004 | 2026-11-15 | Patch | cb861e2 | Site version numbers: 5.##.### in the corner of every page, every save of the site numbered (VERSIONS.md) | Location Weather overhaul (Nov) |
| 5.50.003 | 2026-11-15 | Patch | 5a070f7 | Model Data: coded layers drawn in their own class; the timeline's arrow keys take one step | Model Data STRATA redesign (Nov) |
| 5.50.002 | 2026-11-15 | Patch | 190807b | Location Weather cubes: read again a frame caught half-written; the Mix waits for its UKV run's amounts | Location Weather overhaul (Nov) |
| 5.50.001 | 2026-11-15 | Patch | 7dc0e35 | Model Data: load count, satellite detail, more places, cm/h and in/h, a roomy phone layout | Model Data STRATA redesign (Nov) |
| 5.50.000 | 2026-11-15 | Update | 643bea2 | Location Weather: a 7-day Day and Night forecast, snow chance each hour, 15-minute steps, five kinds of precipitation, and much faster loading | Location Weather overhaul (Nov) |
| 5.49.000 | 2026-11-15 | Update | a3b2f51 | Model Data: snow risk conditions index, and the MWUK Mix (UKV + ICON-EU) | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.48.001 | 2026-11-15 | Patch | 9d86ffc | Model Data: named-class keys show every name; the timeline never squeezes labels | Model Data STRATA redesign (Nov) |
| 5.48.000 | 2026-11-15 | Update | 8f2bb78 | Model Data: the STRATA redesign, with the simplest navigation yet | Model Data STRATA redesign (Nov) |
| 5.47.000 | 2026-11-15 | Update | 26b0a29 | Model Data: DWD ICON-EU, with every field it publishes (98 layers) | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.46.004 | 2026-11-15 | Patch | a302a7e | Model Data: the layer someone is waiting for comes first again | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.46.003 | 2026-11-14 | Patch | e77b0d2 | Model Data exports: much smoother transitions, and GIFs and videos time themselves | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.46.002 | 2026-11-14 | Patch | b463c03 | TCM FROST: start each next cloud run itself, as TCM NOVA does | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.46.001 | 2026-11-13 | Patch | b487287 | Model Data: AIFS precipitation no longer 1000x too high; 14 more AIFS layers, 28 more GEFS mean layers, 8 more GEFS chances | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.46.000 | 2026-11-13 | Update | 4b689af | TCM FROST page in the Forecast menu; the Snow overlay's options fit the Layers panel | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.45.001 | 2026-11-13 | Patch | 8c63f41 | TCM FROST: the UKV's long runs read three-hourly past T+54, and a step without precipitation is integrated across | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.45.000 | 2026-11-13 | Update | 2f36160 | TCM FROST on the site: a model on Model Data, a snow overlay for everyone, a snow card on Location Weather | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.44.002 | 2026-11-13 | Patch | 0b514b2 | TCM FROST 1.1.0: Met Office Global read in the cloud, longer runs carry short ones on, whole totals only, run log | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.44.001 | 2026-11-13 | Patch | 11fffa4 | TCM FROST: call the expected snow layer snow_expected (snow_acc is Model Data's 10:1 accumulation) | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.44.000 | 2026-11-13 | Update | 85f3bb9 | TCM FROST: a snow model for the UK and Ireland (2 km, 10 days, every 6 h) | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.43.003 | 2026-11-13 | Patch | 18df3d0 | Smooth precipitation type, radar typed at once, faster AWS fetching | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.43.002 | 2026-11-13 | Patch | 16c3f92 | Model Data: pick any run from the last 24 hours | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.43.001 | 2026-11-12 | Patch | 353f93a | Live analysis: fill older times' precipitation type cheaply | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.43.000 | 2026-11-12 | Update | c51769d | Precipitation type as rain, snow, sleet and ice; pale colours; site stalls | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.42.002 | 2026-11-08 | Patch | 41bdb62 | Top bar: Remembrance poppy for November, Polish mourning ribbon to 11 Nov | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.42.001 | 2026-11-07 | Patch | 5488c88 | Model Data: draw layers from their values at screen resolution | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.42.000 | 2026-11-07 | Update | 7db683a | Model Data: warnings overlay, two-window compare, video, smooth motion, layer stack | Model Data, TCM FROST and the MWUK Mix (Nov) |
| 5.41.001 | 2026-10-26 | Patch | b09e033 | Model Data: much less lag with extra layers on | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.41.000 | 2026-10-26 | Update | 95a8948 | Model Data: Europe-wide global models, MSLP overlay, more layers; Weather Patterns by named week pattern | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.40.003 | 2026-10-26 | Patch | 8860315 | Keepalive: catch a start that hangs, give a booting server time | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.40.002 | 2026-10-24 | Patch | 55e05cc | Warnings: MyWeatherUK's own symbol for every warning type except wind | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.40.001 | 2026-10-24 | Patch | 037bc7a | Ready for the clocks going back (BST to GMT, 01:00 UTC on 25 Oct) | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.40.000 | 2026-10-24 | Update | 13a2b00 | Forecast Verification: import saved studio outlooks and score them; any strike colour | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.39.005 | 2026-10-23 | Patch | 371806b | Location Weather: the hourly strip starts at the hour we are in | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.39.004 | 2026-10-23 | Patch | df38a1b | Wind Gusts graphic: UKV periods, Smooth/Broad gust layer, mph key, no Conditional | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.39.003 | 2026-10-23 | Patch | f21f501 | Graphic Studio: delete saved graphics, closeable Saved window, lightning accuracy score | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.39.002 | 2026-10-23 | Patch | 1e57448 | Studio saves in reach; NOVA import from any recent run; Model Data risk overlay and strike styles | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.39.001 | 2026-10-23 | Patch | b0782ab | Warning map: only warnings in force or upcoming; days right across the clock change | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.39.000 | 2026-10-23 | Update | d4ce3cc | Settings rebuilt; preferences that stick; the site in five more languages | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.38.000 | 2026-10-22 | Update | 1f157bc | News and Newsletter pages rebuilt in liquid glass; the newsletter popup is gone | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.37.001 | 2026-10-22 | Patch | 1e8a513 | TCM Verification and the TCM Archive open to everyone | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.37.000 | 2026-10-22 | Update | 0560025 | Verification section rebuilt: graphic lightning overlay, TCM NOVA verification and archive | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.36.001 | 2026-10-22 | Patch | b46b924 | Lock down the entity API: per-entity read and write rules | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.36.000 | 2026-10-22 | Update | 5dfb5e7 | Public Graphic Studio: the outlook tools for everyone, in liquid glass | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.35.003 | 2026-10-22 | Patch | 8255329 | Remove the Graphics page and the menu's graphics shortcuts | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.35.002 | 2026-10-22 | Patch | 1857d51 | Graphic posts: key words coloured automatically by what they mean | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.35.001 | 2026-10-22 | Patch | 056b918 | Location Weather: hourly summary covers the next 12 hours and says when | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.35.000 | 2026-10-22 | Update | 50e2748 | Location Weather: TCM NOVA thunderstorm risk each hour, truer cloud and forecasts | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.34.001 | 2026-10-22 | Patch | 277e0d0 | Outlook graphics: no footer band, clearer tinted liquid glass, glass in the JPG | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.34.000 | 2026-10-22 | Update | c6b2827 | Graphic Studio: AWS temperature map at ~250 m, timed risk areas, timeline fixes | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.33.001 | 2026-10-22 | Patch | 3a57b46 | Graphic Studio: undo/redo, Select tool, smoother imports, glass for every tool | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.33.000 | 2026-10-22 | Update | 075c9c5 | Graphic Studio: county map views, dated timeline, TCM NOVA, glass controls | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.32.003 | 2026-10-22 | Patch | 9f31873 | Max gust so far on Model Data; draw anywhere in the studio; compact Hazards | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.32.002 | 2026-10-22 | Patch | 376a1ef | Location Weather: right cloud now, Mostly cloudy, charts readable to the minute | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.32.001 | 2026-10-22 | Patch | 74d0f70 | Warning map: save the selected warning as a JPG | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.32.000 | 2026-10-22 | Update | 7e1db2e | Location Weather: warning cards, warning bars on the hourly strip, day details | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.31.004 | 2026-10-22 | Patch | 10a4c5d | Right-now cloud from the satellite and airport reports, not the UKV forecast | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.31.003 | 2026-10-21 | Patch | 228cb73 | Menu: rewrite page descriptions, fix the blank MyWeatherUK Graphics link | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.31.002 | 2026-10-21 | Patch | e192410 | Home page: bigger title, warnings status fix, server lightning counts, cleanup | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.31.001 | 2026-10-21 | Patch | f6d3c91 | Lightning page: full screen could not be left | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.31.000 | 2026-10-21 | Update | 366f821 | AI lightning warnings: GFS atmosphere from AWS, training on the archive, cloud gap-filling | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.30.001 | 2026-10-21 | Patch | cc07528 | Lightning capture on GitHub Actions, so strikes are recorded while the PC is off | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.30.000 | 2026-10-21 | Update | f4534e5 | Lightning page: 24/7 server-side strike archive and a liquid-glass rebuild | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.29.001 | 2026-10-21 | Patch | 894dace | Weather Patterns: fix card glitches and tidy the layout | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.29.000 | 2026-10-21 | Update | 9d1770b | Weather Patterns: new daily ECMWF + GFS blended weekly scenarios | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.28.001 | 2026-10-21 | Patch | a8a96a4 | Card rain: drops out of focus behind the glass, so the numbers stay readable | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.28.000 | 2026-10-21 | Update | 0ae56f2 | Location Weather: new weather types and symbols, smooth skies, rain on the cards' glass | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.27.003 | 2026-10-21 | Patch | ce57e6b | Further info panel: liquid glass, light and dark, the graphic's risk ladder | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.27.002 | 2026-10-21 | Patch | 4b952a9 | Graphic descriptions keep the colours picked in the editor | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.27.001 | 2026-10-21 | Patch | 2e63aa2 | README: drop the RelayStatusPanel note (the panel was removed with the TCM admin section) | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.27.000 | 2026-10-21 | Update | 447c66f | Admin Settings rebuilt in liquid glass, light and dark; TCM and Source Files removed | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.26.003 | 2026-10-21 | Patch | 39e7c82 | Graphic Studio: lightning from the Met Office, like the rest of the site | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.26.002 | 2026-10-21 | Patch | 98d58cd | Graphics: no more one-tap archiving; put an archived graphic back on the home page | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.26.001 | 2026-10-21 | Patch | 025c4d2 | Graphics: archive scroll fix, risks as the Thunderstorm graphic draws them, new glass upload sheet | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.26.000 | 2026-10-21 | Update | 0e06bcf | Location Weather: minute-by-minute radar nowcast, denser downpours, rain on the cards | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.25.001 | 2026-10-21 | Patch | ab65875 | Keep the radar, "right now" and forecast fresh after the PC has slept | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.25.000 | 2026-10-20 | Update | aa88448 | Around the world: the new live skies and symbols, and Met Office data everywhere | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.24.001 | 2026-10-20 | Patch | 9f68a9f | Warning map: the UK map shows sharp and centred, and never waits on a CDN | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.24.000 | 2026-10-20 | Update | b5b0cef | Warnings: liquid-glass warning map and a rebuilt warnings archive | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.23.003 | 2026-10-20 | Patch | 842756f | LiveStream: Met Office radar instead of RainViewer | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.23.002 | 2026-10-20 | Patch | 716ff77 | TCM NOVA: log every model's HTTP attempts and decoder-lock use per frame; ask a stalled byte range again | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.23.001 | 2026-10-20 | Patch | eb4aacd | Fix the radar jumping to India on a theme switch; site-wide bug and dead-code sweep | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.23.000 | 2026-10-20 | Update | b8adca0 | Graphics archive in liquid glass; Met Office radar on the home page | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.22.003 | 2026-10-20 | Patch | c5265fc | Home: MyWeatherUK Graphics in liquid glass, moved to the top while one is in force | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.22.002 | 2026-10-20 | Patch | a4650e0 | Location Weather: a real place search, glass suggestions, tidy city cards | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.22.001 | 2026-10-20 | Patch | 5767179 | Location Weather: one glass top bar, chart choices visible on phones | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.22.000 | 2026-10-20 | Update | ecaeef6 | Location Weather: rebuilt on Met Office UKV from AWS, in liquid glass | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.21.006 | 2026-10-20 | Patch | 58f3e23 | Keep-alive task: start PowerShell through conhost --headless | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.21.005 | 2026-10-20 | Patch | 2f0e05b | TCM NOVA: combine hours across days into one map | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.21.004 | 2026-10-20 | Patch | 4bca209 | TCM NOVA Main Run: Met Office Global profiles over one kept-alive connection; skip the fallback publish when every chunk succeeded | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.21.003 | 2026-10-20 | Patch | 5e61e09 | Model Data: phone and tablet layouts reworked | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.21.002 | 2026-10-20 | Patch | e9eaf5e | TCM NOVA Main Run: ECMWF cycles complete on the Google copy, publish from the one-lead chunk, faster job start | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.21.001 | 2026-10-20 | Patch | 63520f0 | Model Data polish: one Layers panel, model picker, point timeline, fixes | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.21.000 | 2026-10-20 | Update | 4e760a1 | Model Data: observed days, current conditions, roads, value grid, wind arrows, weather symbols, more AWS models; studio radar = Met Office | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.20.002 | 2026-10-20 | Patch | cdd0a5f | TCM NOVA Main Run: keep UKV and Met Office Global past T+48; log fetch time per model | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.20.001 | 2026-10-20 | Patch | c7a9381 | TCM NOVA: fix the site mirror stalling on Hyper-Short, and shrink stored runs | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.20.000 | 2026-10-20 | Update | 9a76f36 | Model Data: Live mode (satellite, Met Office radar, lightning), motion-graphics radar palette, new graphic layout, fresher runs | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.19.001 | 2026-10-19 | Patch | 8d6ee67 | Model Data probability: type the exact threshold, step it, bigger slider | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.19.000 | 2026-10-19 | Update | 48dd91b | Model Data: probability mode from ECMWF ENS (50 members) and GEFS (31 members) | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.18.002 | 2026-10-19 | Patch | 95fe255 | Model Data: glass UI follows the map theme (readable on the light map), lighter prefetch | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.18.001 | 2026-10-19 | Patch | 2ce136c | Model Data: smooth coarse models, far faster loading, time kept on switch, max star | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.18.000 | 2026-10-19 | Update | 1045833 | Model Data: Liquid Glass UI, framed preview = export, light/satellite/real-time maps | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.17.000 | 2026-10-19 | Update | d4650f0 | Model Data rebuilt: every AWS model on the UKV 2 km grid, GIF/PNG export | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.16.001 | 2026-10-19 | Patch | 5a0758e | Forecast Scenarios: story cards, ECMWF loading fix, day ranges | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.16.000 | 2026-10-19 | Update | e035d1f | TCM NOVA: Hyper-Short 2, faster Main Run, calibration era | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.010 | 2026-10-19 | Patch | 5bc3e75 | TCM NOVA: a Main Run made by an older engine version is redone for the current cycle (engine recorded in latest.json); the newest run is always re-uploaded | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.009 | 2026-10-19 | Patch | d1faa05 | TCM NOVA workflow: a push of the workflow starts the heartbeat chain; training only when TRAIN_REQUEST changes | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.008 | 2026-10-19 | Patch | c20c333 | TCM NOVA workflow: self-sustaining 9-minute heartbeat (workflow_dispatch chain, one at a time) so runs no longer depend on GitHub's irregular cron | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.007 | 2026-10-19 | Patch | b6b3683 | TCM NOVA V5 engine: faster kernels (pointer environment walk, shared fixed-pressure interpolation tables, tabulated saturation, compiled transfers/compositions, dew point, wet bulb) -- still PASS against V5 exactly in verification mode; uncertainty and initiation layers on the page | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.006 | 2026-10-19 | Patch | 05636f4 | TCM NOVA: Met Office Global joins the V5 chain (7 models): its 870 MB-a-step global 3-D files are read as just the UK window's HDF5 chunks (~3 MB), in parallel processes | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.005 | 2026-10-19 | Patch | 159bbfe | TCM NOVA rebuilt on the TCM V5 engine, fast enough to run every cycle | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.004 | 2026-10-19 | Patch | 553a357 | Warnings: Met Office-style detail panel on the warning map (headline, what to expect, further detail, why this colour + official impact matrix, issued, regions and local authorities); official impact matrix in the warning card info; jump-to-day button when the selected day has no warnings; toggleable warning name tags; place names only inside warning areas | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.003 | 2026-10-19 | Patch | 3a673ee | Radar: leaving fullscreen puts the home-page map back where it was before fullscreen (zoom and position), whatever was explored full-size | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.002 | 2026-10-19 | Patch | e45580a | Radar: much faster zooming — decoded-tile cache (no re-download or re-decode when revisiting a zoom level), hidden loop frames detach during a zoom and reload one at a time behind the visible frame, allocation-free pixel decode | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.001 | 2026-10-19 | Patch | 3a7bff2 | Keep-alive watchdog: restarts the site within ~90 s if it stops answering; starts hidden at logon via a scheduled task | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.15.000 | 2026-10-19 | Update | addafb7 | TCM NOVA Main Run on the TCM V5 engine: every AWS/DWD model downscaled to the 2 km V5 grid, reworked NOVA-V5 weighting (continuous lead baseline, resolution credit, cycle freshness, skill, family caps, per-cell consensus), V5 Stages 3-8 on the blend; whole-day risk view by default with an optional 3-hourly view; GitHub runs the Main Run as 4 parallel chunks | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.14.002 | 2026-10-19 | Patch | bf66fa9 | Warnings: Met Office further details, what-to-expect impacts and impact matrix in the warning info; zoom-dependent place names (toggle) on the warning maps; NOVA sync no longer blocks the server | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.14.001 | 2026-10-19 | Patch | 8699fcf | Warnings: draw the official Met Office NSWWS polygon on every warning map (was read as 'polygons' but delivered as 'geometry', so maps fell back to council blocks or nothing) | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.14.000 | 2026-10-18 | Update | da5ccde | Graphic Studio: Snow Accumulation, Snow Risk and new Wind graphic share the Snow Chance/Thunderstorm studio; map moved up off the footer; photo credit removed | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.13.003 | 2026-10-18 | Patch | ff34ef7 | Site mirrors: one cached GitHub /releases call for every mirrored release (stays inside the 60/h anonymous API limit) | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.13.002 | 2026-10-18 | Patch | ce608e7 | TCM V3: install locally built runs through the running server (keeps the in-memory DB authoritative) | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.13.001 | 2026-10-18 | Patch | 81e064f | NOVA workflow: build static data once before parallel training; tolerate release/upload races | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.13.000 | 2026-10-18 | Update | 7d50e4a | TCM V3 from AWS on GitHub at 03:00/15:00 UK (V3's own engine, synced into the site DB), NOVA admin-only with public coming-soon lock, V3 lightning from the Met Office full-day feed like NOVA, netCDF decode lock (fixes UKV/MO fields mixing across threads), training trigger | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.12.001 | 2026-10-18 | Patch | 56af56b | NOVA workflow: system ecCodes via apt | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.12.000 | 2026-10-18 | Update | faf3608 | TCM NOVA on GitHub Actions (hourly Hyper-Short, 4x daily Main Run, nightly learning, lightning archive, parallel training) published as releases and mirrored locally; lightning-today overlay; fix UKV RH (fraction, over ice) drying every UKV profile; keep undefined CIN undefined; NOVA bar docks under site nav | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.11.001 | 2026-10-18 | Patch | 20cda86 | TCM NOVA globe: ~16x cheaper per frame (110m coastlines, merged region geometry, cached gradients), 20 fps idle cap, stops spinning after 15 s, pauses when hidden/off-screen, frame-throttled hover | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.11.000 | 2026-10-18 | Update | 643ea92 | TCM NOVA: NOVA-AI region/terrain-aware calibration network, England/Wales/Scotland/Ireland region map and per-region verification, grids extended over all of Ireland, 3D globe region picker, Day 1-4 menu, smoother probability colours, UKV long-run selection | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.10.000 | 2026-10-18 | Update | 25e63b0 | TCM NOVA: 4-day Main Run, historical training (hindcasts -> skill weights + calibration), nightly 00:00 learning job with verification, diagnosis and recalibration, Learning tab; CIN undefined without LFC | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.09.000 | 2026-10-18 | Update | cd3b6fb | TCM NOVA: ICON-EU + ICON-EU-EPS from DWD open data, microphysics (GFS hydrometeors, ICON columns, derived contents/radii/charging), Hyper-Short blends latest UKV, isotonic calibration from hindcasts, 8x faster column physics | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.08.000 | 2026-10-18 | Update | e457cdb | TCM NOVA replaces TCM V5: 2 km Main Run (8 AWS models, dynamic weights, terrain, column diagnostics) + 1.5 km Hyper-Short (radar/lightning), scheduler, API, page, tests | Self-hosted site back up: TCM NOVA, Model Data, Location Weather (Oct) |
| 5.07.003 | 2026-10-17 | Patch | 8e9d497 | MWUK animation rendered through the real graphic: frames in the tool's map space, captured from the tool, composed to MP4 | Moving the site off Base44 (Sep–Oct) |
| 5.07.002 | 2026-10-17 | Patch | 1042917 | Storm outlook: region views clip at the footer band instead of shrinking the map box (keeps land and risk areas registered) | Moving the site off Base44 (Sep–Oct) |
| 5.07.001 | 2026-10-17 | Patch | f7957ea | MWUK at ~2 km: bilinear regridding, configurable grid, scale-aware blend (all-model pattern + UKV/HARMONIE detail); video gets outlines above the rain, no arrows, MWUK end card | Moving the site off Base44 (Sep–Oct) |
| 5.07.000 | 2026-10-17 | Update | d1a8cb0 | MWUK: MyWeatherUK's own blended model (5 AWS models -> hourly rain + lightning density) and an MP4 animation of it over the thunderstorm outlook | Moving the site off Base44 (Sep–Oct) |
| 5.06.001 | 2026-10-17 | Patch | cf9cc0e | Storm outlook builder: tidy the TSTM band (drop stray blobs over France, bridge nearby blobs onto the main area) and add storm-motion arrows from the GFS 700 hPa steering wind | Moving the site off Base44 (Sep–Oct) |
| 5.06.000 | 2026-10-17 | Update | 14d22f5 | Thunderstorm outlook from a 5-model AWS blend; South England view cut to real counties with greyed northern France | Moving the site off Base44 (Sep–Oct) |
| 5.05.000 | 2026-10-11 | Update | a70ca6c | Past & Future graphics on real data, no Open-Meteo | Moving the site off Base44 (Sep–Oct) |
| 5.04.002 | 2026-10-11 | Patch | ab9155d | Lightning ingest: de-duplicate strikes across second boundaries | Moving the site off Base44 (Sep–Oct) |
| 5.04.001 | 2026-10-11 | Patch | d419603 | Snow graphics: polished look (glass header/cards, shaded land, band lines, sparkle, flakes), smoothed drawn areas, hatched possible-extent areas | Moving the site off Base44 (Sep–Oct) |
| 5.04.000 | 2026-10-10 | Update | 8cef10f | Snow graphics: rename to Snow Chance, photo backgrounds (3 to choose), new Snow Accumulation and Snow Risk graphics with drawing and possible-extent line | Moving the site off Base44 (Sep–Oct) |
| 5.03.000 | 2026-10-10 | Update | 3eb2cbd | Graphic Studio: Snow Outlook graphic (thunderstorm tool for snow, auto areas from ECMWF/GFS/UKMO/UKV snowfall) | Moving the site off Base44 (Sep–Oct) |
| 5.02.003 | 2026-10-10 | Patch | 5d4fa96 | Auto-login: recover from a revoked or expired saved session | Moving the site off Base44 (Sep–Oct) |
| 5.02.002 | 2026-10-10 | Patch | 25f459c | Auto-login only for the site owner | Moving the site off Base44 (Sep–Oct) |
| 5.02.001 | 2026-10-10 | Patch | a2f1112 | Netlify: logo, social links and content load without the server | Moving the site off Base44 (Sep–Oct) |
| 5.02.000 | 2026-10-10 | Update | 0553dc1 | Live week-ahead scenarios from ECMWF, GFS and UKMO, built daily at 06:00 | Moving the site off Base44 (Sep–Oct) |
| 5.01.000 | 2026-10-10 | Update | cf59542 | Weather Scenarios: a full UK weather scenario library | Moving the site off Base44 (Sep–Oct) |
| 5.00.002 | 2026-10-10 | Patch | e0b532d | Lightning: draw all strikes on one canvas, save strike cache in idle time | Moving the site off Base44 (Sep–Oct) |
| 5.00.001 | 2026-10-10 | Patch | a411421 | Reduce lag: static background glow, cheaper strike flashes | Moving the site off Base44 (Sep–Oct) |
| 5.00.000 | 2026-10-10 | Start of the record | 506f40b | Initial commit: MyWeatherUK self-hosted website | Moving the site off Base44 (Sep–Oct) |

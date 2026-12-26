"""TCM NOVA's nightly calibration (26 December 2026), on the site's own server.

    python -m nova.nightly [--day 2026-12-25] [--again]        server/novaNightly.js starts it every night, as soon as the day's last lightning is in

When a day is over and the last of its lightning is in, this

  1  judges  every map made for that day, the UK's, Europe's and Hyper-Short's, against the lightning both networks recorded (days.py):
             how often it came where 3, 10, 40 % had been said, as everybody saw the maps;
  2  learns  (learn.py) the 14 numbers of the UK's equation from every day since October, the autumn's 93 runs in the form of one small
             table (autumn.json) and each day since in full; for Europe and Hyper-Short, whose chances have their own fits, how much to
             raise, lower or sharpen them; and how much each weather model counts, from how well its rain has matched the radar (shares.py);
  3  tests   what it learned on days it had not seen, against the numbers TCM NOVA began with. While that record is worse, the first numbers
             stay; and no chance may move by more than a tenth in one night;
  4  tells   in one file a night what it changed, from what to what, in which line of which file, what that does to a chance on the map, and
             what was tried and not used (tell.py). The page words it: src/components/tcm/NightlyCalibration.jsx.

The numbers are served to everybody at /api/nova/nightly/numbers. Every run that starts asks for them there (force.py), so what is learned
at a quarter to two is in the forecast of two o'clock.

BEFORE. From 9 December to Christmas 2026 this was a job on GitHub (nova.learn), often hours late. It would not change the equation until it
had 21 days since the last change of engine, so on most nights nothing happened; how much each model counts was set anew every night by that
one day's rain; and Europe and Hyper-Short learned nothing. Three quarters of what it reported was in the language of its tables.

DOES IT HELP? Played back on 38 days of this autumn, every run judged by numbers learned only from the days before it: the log skill of the UK's
chances went from 0.270, with the numbers left alone, to 0.275, better in five weeks of seven; Europe's from 0.356 to 0.367, better in six of seven. Small steps:
a single day says little, and what is learned from few days (a map of places, a term for land or the hour, the last weeks counting most) made days
not yet seen worse, not better. Hyper-Short could not be tried on the autumn: what it learns is used once it has done better for five days running or more
(record.ON_TRIAL). docs/NIGHTLY.md has all of it.
"""

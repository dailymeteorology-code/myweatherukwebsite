"""MWUK FROST: MyWeatherUK's own snow model, for the UK and Ireland at 2 km and for Europe at 5 km.

Every six hours eleven public models and ensembles, some 180 forecasts, each brought to the real ground, read as rain, sleet or snow by
rules fitted to airport reports, laid on the ground as station depths say it lies, and blended into the chance of snow, the risk, what
settles and what lies, ten days ahead; and the air over Europe as snow sees it.

    python -m frost.run --region uk|eu --cycle 2026122412     one map
    python -m frost.air --cycle 2026122412                    the air
    python -m frost.nest --cycle 2026122412 --out DIR         the UK's run laid into Europe's
    python -m frost.route                                     which parts are due (GitHub Actions)

ENGINE.md beside this package has the method and how well it does; fit/README.md where its numbers come from.
"""

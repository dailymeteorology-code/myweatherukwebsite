"""El Nino and La Nina, month by month (26 Dec 2026, "make each Long Range forecast and model much much better").

Until now the page's forecast was the plain average of the NMME models. They do not all start from the sea as it is
(on 20 December 2026 their December ran from +3.1 to +3.9 C with +3.6 measured), and they keep El Nino and La Nina too
strong for too long. Here the forecast for each of the next eight months is put together from three things:

    M_k   the models' average k months after the month they start in, each model one vote
    A     the newest week measured (NOAA CPC's weekly Nino 3.4, out every Monday)
    s A   what is usually left of such a week k months on, by the time of year (weekly measurements since 1981)

    v_k = M_k + a (A - M_1) + b M_k + c (s A - M_k)

a, b, c and s are fitted on NMME's 172 forecasts of 2011-2025 and CFSv2's 336 re-forecasts of 1982-2009, for five ages of
the newest week, and tested with whole years (and the years beside them) left out: the errors are 26 % smaller than the
models' average over the first four months, 18 % over all eight. How far off a forecast may be goes by how far ahead it is
and the month it is for, and grows when the sea is outside anything it was fitted on. The numbers are in lr_enso.json,
written by D:/MWUK-longrange/enso/code/fit_enso.py. All values are deg C against 1991-2020.
"""
from __future__ import annotations

import json
import re
from datetime import date
from math import erf, sqrt
from pathlib import Path

import numpy as np

FIT = Path(__file__).with_name('lr_enso.json')
WEEKLY = 'https://www.cpc.ncep.noaa.gov/data/indices/wksst9120.for'
EDGE = 0.5                                                  # warmer than +0.5 is El Nino, colder than -0.5 La Nina
MON = {m: i + 1 for i, m in enumerate('JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split())}


def weekly(txt: str) -> list:
    """CPC's weekly file -> [(day, Nino 3.4 against 1991-2020)]; a week is named after its Wednesday."""
    out = []
    for ln in txt.splitlines():
        m = re.match(r'\s*(\d\d)([A-Z]{3})(\d{4})\s+(.+)', ln)
        n = re.findall(r'-?\d+\.\d', m.group(4)) if m else []
        if len(n) == 8:
            out.append((date(int(m.group(3)), MON[m.group(2)], int(m.group(1))), float(n[5])))
    return sorted(out)


def _at(tab, offs, off):
    """A table for each age of the newest week -> the one for this age."""
    off = min(max(off, offs[0]), offs[-1])
    i = max(j for j, o in enumerate(offs) if o <= off)
    f = 0 if i == len(offs) - 1 else (off - offs[i]) / (offs[i + 1] - offs[i])
    a = np.asarray(tab[i], float)
    return a if f == 0 else a + f * (np.asarray(tab[i + 1], float) - a)


def _ph(z):
    return 0.5 * (1 + erf(z / sqrt(2)))


def forecast(init: str, months: list, mean: list, week, fit: dict) -> list:
    """The months after the models' start month, as many as there are numbers for: [{ym, v, sd, nino, nina, strong}]."""
    first = date(int(init[:4]), int(init[4:6]), 1)
    day, a = week
    off = (day - first).days
    share, coef, cov, sd = (_at(fit[k], fit['offs'], off) for k in ('share', 'coef', 'cov', 'sd'))
    lead = {ym: (int(ym[:4]) - first.year) * 12 + int(ym[4:]) - first.month for ym in months}
    m = {lead[ym]: v for ym, v in zip(months, mean) if v is not None}
    out = []
    if 1 not in m:
        return out
    for ym in months:
        k = lead[ym]
        if not 1 <= k <= len(coef) or k not in m:
            continue
        x = np.array([a - m[1], m[k], share[first.month - 1][k - 1] * a - m[k]])
        v = m[k] + float(x @ coef[k - 1])
        s = sqrt(sd[k - 1][int(ym[4:]) - 1] ** 2 + max(0.0, float(x @ cov[k - 1] @ x)))
        up, down = 1 - _ph((EDGE - v) / s), _ph((-EDGE - v) / s)
        out.append({'ym': ym, 'v': round(v, 2), 'sd': round(s, 3), 'nino': round(100 * up, 1), 'nina': round(100 * down, 1),
                    'strong': round(100 * (1 - _ph((1.5 - v) / s) if v >= 0 else _ph((-1.5 - v) / s)), 1)})
    return out


def events(weeks: list, warm: bool, n=4) -> list:
    """The strongest El Ninos (or La Ninas) of the weekly record: the highest (lowest) week of each, one event once."""
    top = []
    for d, v in sorted(weeks, key=lambda w: (-w[1] if warm else w[1], w[0])):
        if len(top) == n or (v < EDGE if warm else v > -EDGE):
            break
        if all(abs((d - t).days) > 300 for t, _ in top):
            top.append((d, v))
    return [{'years': f'{y}/{(y + 1) % 100:02d}', 'day': f'{d:%Y-%m-%d}', 'v': v} for d, v in top for y in [d.year - (d.month < 7)]]


def outlook(e: dict, weeks: list, fit: dict | None = None) -> dict | None:
    """What the page shows, from the models' plume (lr_drivers.enso) and the weekly measurements; None when either is missing."""
    fit = fit or json.loads(FIT.read_text(encoding='utf-8'))
    if not weeks or not e.get('mean') or not e.get('init'):
        return None
    ms = forecast(e['init'], e['months'], e['mean'], weeks[-1], fit)
    ms = [m for m in ms if m['ym'] >= f'{weeks[-1][0]:%Y%m}']               # not a month that is over
    if not ms:
        return None
    day, a = weeks[-1]
    done = {ym for ym, _ in e.get('observed') or []}
    now = [v for d, v in weeks[-6:] if (d.year, d.month) == (day.year, day.month)]
    return {'week': [f'{day:%Y-%m-%d}', a], 'weeks': [[f'{d:%Y-%m-%d}', v] for d, v in weeks[-62:]],
            'so_far': None if f'{day:%Y%m}' in done else {'ym': f'{day:%Y%m}', 'v': round(float(np.mean(now)), 1), 'weeks': len(now)},
            'months': ms, 'record': fit['record'], 'uk': fit.get('uk'),
            'top': events(weeks, a >= 0) if abs(a) >= EDGE else None, 'since': weeks[0][0].year}

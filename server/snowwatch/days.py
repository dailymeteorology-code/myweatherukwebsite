"""Snow Watch over chosen days (1 Jan 2027, the user: "make the full Snow Watch page focused on the snow risk for Tomorrow and especially Sunday").

The other kind of watch beside engine.py's storm: no low is followed, and each day stands for itself, with its own new snow and its own chances. The
forecasts are fetched by engine.py's own functions.

    python days.py part <folder> <ensemble> <run>      one run of one ensemble   -> parts/<ensemble>.npz and .json (engine.py make_part), and for each day
                                                       that this run still saw whole a copy of its own: parts/<ensemble>-<date>.npz
    python days.py join <folder>                       the newest of each, together:
        latest.json    which forecasts there are, and the places        days.json   the chances of each day for the outlook (outlook.js)
        cells-*.bin    every forecast at every place, for the search (index.js, placeOf), and cells.json, how it is laid out

A day counts in the newest run that began no later than the day did: on Saturday the newest runs speak of Sunday, and Saturday keeps the last one that had all of it."""
import json
import os
import shutil
import sys
import warnings
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine as E                                                 # noqa: E402

J = 1                                                              # raised when the parts are put together another way: index.js does it again then
DATES = E.EVENT.get('dates', [])
N = 24 // 6
START = [E.at(f'{d}T00:00Z') for d in DATES]
FROM = [int((t - E.T0) / E.H) // 6 for t in START]                 # which of SIX each day begins at
warnings.filterwarnings('ignore', message='(Mean of empty|All-NaN)')


def part(folder, ens, run):
    E.make_part(folder, ens, run)
    d = Path(folder) / 'parts'
    for date, t in zip(DATES, START):
        if run <= t:                                               # all of that day is in it
            for x in ('npz', 'json'):
                E.replace(d / f'{ens}-{date}.{x}', lambda f, x=x: shutil.copyfile(d / f'{ens}.{x}', f))


def of_day(folder, ens, i):
    """What the newest run of an ensemble that has all of day i gives for it: (its json, {field: the hours of the day}), or None."""
    d = Path(folder) / 'parts'
    for name in (ens, f'{ens}-{DATES[i]}'):
        try:
            meta = json.loads((d / f'{name}.json').read_text(encoding='utf-8'))
            if meta['v'] != E.V or meta['event'] != E.EVENT['id'] or E.at(meta['run']) > START[i]:
                continue
            a = FROM[i]
            with np.load(d / f'{name}.npz') as q:
                z = {k: q[k][:, a:a + N] if k == 'gust' else q[k][:, a:a + N + 1][:, :, E.SHORE[0], E.SHORE[1]] for k in E.FIELDS}
        except (OSError, ValueError, KeyError):
            continue
        z['t2'][:, 0] = np.where(np.isfinite(z['t2'][:, 0]), z['t2'][:, 0], z['t2'][:, 1])        # a run that begins with the day: six hours on
        return meta, z
    return None


def chances(D, fall, t2, gust, date, t0):
    """A day as the outlook wants it (engine.py days_of): in per cent of the forecasts, on the cells of the British Isles."""
    isles = lambda a: a.ravel()[E.ISLES]                                                                         # noqa: E731
    got = np.isfinite(D).all(axis=(1, 2, 3)) & np.isfinite(fall).all(axis=(1, 2, 3))
    D, fall, t2, gust = D[got], fall[got], t2[got], gust[got]
    pct = lambda a: [round(float(v), 1) for v in isles(a.mean(0)) * 100] if len(a) else [0.0] * len(E.ISLES)       # noqa: E731
    new, has = E.rise(D), None
    has = new >= .95
    deep = np.where(has.sum(0) >= 5, np.nan_to_num(np.nanmedian(np.where(has | (has.sum(0) == 0), new, np.nan), 0)), 0)
    drift = E.blown(D, t2, gust)
    more = np.maximum(np.diff(D, axis=1), 0)
    return dict(date=date, n=int(got.sum()), fall=pct(fall.max(1) >= .2), p0=pct(new >= .19), p1=pct(new >= .95), p5=pct(new >= 4.75), p10=pct(new >= 9.5),
                drift=pct(drift[np.isfinite(drift).all(axis=(1, 2))]), cm=[round(float(v), 2) for v in isles(new.mean(0))], deep=[round(float(v), 1) for v in isles(deep)],
                six=[dict(at=f'{t0 + 6 * k * E.H:%Y-%m-%dT%H:%MZ}', fall=pct(fall[:, k] >= .2), cm=[round(float(v), 2) for v in isles(more[:, k].mean(0))]) for k in range(N)])


def join(folder):
    d, now = Path(folder), f'{datetime.now(timezone.utc):%Y-%m-%dT%H:%M:%SZ}'
    ids, have = list(E.ENSEMBLES), []
    for i in range(len(DATES)):
        have.append({ens: q for ens in ids if (q := of_day(folder, ens, i))})
    src = [ens for ens in ids if any(ens in h and np.isfinite(E.lying(ens, h[ens][1])).any() for h in have)]
    if not src:
        raise SystemExit('no ensemble has been made yet')
    who = [(s, m) for s, ens in enumerate(src) for m in range(E.ENSEMBLES[ens][1])]
    shape = (len(who), N + 1, len(E.LB), len(E.NB))
    out, of = [], {k: [] for k in ('snow', 'rain', 'ice', 'gust', 'deep', 'fall', 'rain6', 'ice6', 'gust6', 't2')}
    for i, date in enumerate(DATES):
        F = {k: np.full(shape if k != 'gust' else (len(who), N, *shape[2:]), np.nan, 'f4') for k in ('snow', *E.FIELDS)}
        for s, ens in enumerate(src):
            if ens not in have[i]:
                continue
            z, a = have[i][ens][1], who.index((s, 0))
            b = a + E.ENSEMBLES[ens][1]
            F['snow'][a:b] = E.lying(ens, z)
            for k in E.FIELDS:
                F[k][a:b] = z[k]
        fall, fell = np.maximum(np.diff(F['flakes'], axis=1), 0), np.maximum(np.diff(F['fell'], axis=1), 0)
        rain, D = np.maximum(fell - fall, 0), F['snow']
        # ice: as engine.py has it, from the hours of the day itself
        wet = np.stack([F['fell'][:, k] - F['fell'][:, max(0, k - 2)] >= E.WET for k in range(1, N + 1)], 1)
        ice = np.where(np.isfinite(F['fell'][:, 1:]) & np.isfinite(F['t2'][:, 1:]), wet & (F['t2'][:, 1:] <= 0), np.nan).astype('f4')
        out.append(chances(D, fall, F['t2'], F['gust'], date, START[i]))
        new = (D - np.minimum.accumulate(D, axis=1))[:, 1:]
        for k, a in dict(snow=E.rise(D)[:, None], rain=rain.sum(1)[:, None], ice=ice.max(1)[:, None], gust=F['gust'].max(1)[:, None], deep=new, fall=fall, rain6=rain, ice6=ice, gust6=F['gust'], t2=F['t2'][:, :N]).items():
            of[k].append(a)
    of = {k: np.concatenate(v, 1) for k, v in of.items()}          # day after day
    one = dict(snow=.01, rain=.1, ice=1, gust=.1, deep=.1, fall=.1, rain6=.1, ice6=1, gust6=.1, t2=.1)
    laid = [(k, a.shape[1], one[k]) for k, a in of.items()]
    stamp = now.replace('-', '').replace(':', '')
    a = np.concatenate([np.where(np.isfinite(of[k]), np.round(of[k] / u), -32768).reshape(len(who), many, -1)[:, :, E.AREA] for k, many, u in laid], 1)
    a.transpose(2, 0, 1).astype('<i2').tofile(d / f'cells-{stamp}.tmp')
    os.replace(d / f'cells-{stamp}.tmp', d / f'cells-{stamp}.bin')

    sources = [dict(id=ens, name=E.ENSEMBLES[ens][0], members=E.ENSEMBLES[ens][1], run=max(h[ens][0]['run'] for h in have if ens in h),
                    runs=[h[ens][0]['run'] if ens in h else None for h in have]) for ens in src]
    past = []
    try:
        past = [x for x in json.loads((d / 'history.json').read_text(encoding='utf-8')) if x.get('event') == E.EVENT['id'] and x.get('j') == J]
    except (OSError, ValueError):
        pass
    S, runs = of['snow'], {s['id']: s['run'] for s in sources}
    share = lambda v: [int(round(float(x) * 100)) for x in (v[np.isfinite(v).any(axis=(1, 2))] >= .95).mean(0).ravel()[E.AREA]]   # noqa: E731
    row = dict(j=J, event=E.EVENT['id'], at=now, n=len(who), runs=runs, cells=[share(S[:, i]) for i in range(len(DATES))])
    if past and past[-1]['runs'] == runs:                          # the same runs again: the last row made anew
        past[-1] = {**row, 'at': past[-1]['at']}
        now = past[-1]['at']
    else:
        past.append(row)
    past = past[-60:]
    grid = dict(lat0=float(E.LB[0]), lon0=float(E.NB[0]), d=.25, ny=len(E.LB), nx=len(E.NB))
    put = lambda name, j: E.replace(d / name, lambda f: f.write_text(json.dumps(j, ensure_ascii=False, separators=(',', ':')), encoding='utf-8'))      # noqa: E731
    put('history.json', past)
    put('days.json', dict(event=E.EVENT['id'], updated=now, newest=max(s['run'] for s in sources), models=len(src), grid=grid, cells=E.ISLES.tolist(), n=max(x['n'] for x in out), days=out))
    put('cells.json', dict(event=E.EVENT['id'], updated=now, file=f'cells-{stamp}.bin', forecasts=len(who), grid=grid, cells=E.AREA.tolist(), of=[list(q) for q in laid], dates=DATES,
                           hours=[f'{t + 6 * k * E.H:%Y-%m-%dT%H:%MZ}' for t in START for k in range(N)],
                           history=[dict(at=x['at'], cells=x['cells']) for x in past if x['n'] >= .9 * len(who)][-40:]))
    put('latest.json', dict(v=E.V, j=J, kind='days', event={k: E.EVENT[k] for k in ('id', 'name', 'about', 'days', 'dates', 'main', 'runs', 'ends')}, updated=now, forecasts=len(who), sources=sources,
                            lines=[dict(s=s, m=m) for s, m in who], places=[dict(name=q[0], lat=q[1], lon=q[2]) for q in E.EVENT['places']]))
    for f in sorted(d.glob('cells-*.bin'), key=lambda f: f.stat().st_mtime)[:-2]:
        f.unlink(missing_ok=True)
    print(f'{len(who)} forecasts of {len(src)} ensembles: ' + ', '.join(f"{x['date']} 1 cm or more at the most likely place {max(x['p1']):.0f} %" for x in out), flush=True)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    if sys.argv[1] == 'part':
        try:
            part(sys.argv[2], sys.argv[3], E.at(sys.argv[4]))
        except E.Gone as e:
            print(f'not there yet: {e}', file=sys.stderr)
            sys.exit(3)
    else:
        join(sys.argv[2])

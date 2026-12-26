"""A day's maps beside the lightning that came: how well they did as they were published, and what the learning keeps of them.

For every map whose time lies in the UK's day: its chance of lightning within 40 km in the three hours round its time, on a lattice of
about 8 km (40 for Europe), and whether either network recorded any there and then. Two things are made of it:

  JUDGED  the published chance against what came, counted in steps of the chance and by how far ahead the map was;
  ROWS    for the learning: all the places with lightning and three in a hundred of the others, weighted to stand for the rest, with what the
          UK's equation read there (or, for Europe and Hyper-Short, their chance without its trim). One file a day and product, about 1 MB.

Hours in which not one strike reached the site from anywhere on Europe's map are hours the network was down, never quiet ones: the maps
round them are left out."""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone

import numpy as np
from pyproj import Transformer

from .. import chance as CH
from .. import store
from ..calibrate import observed_events
from ..config import DATA, EUROPE_GRID
from ..grid import Grid
from ..io_aws import log
from . import force

HOME = DATA.parent / 'nightly'                            # rows/, nights/, numbers.json, record.json
ROWS = HOME / 'rows'
KEEP = 0.03                                               # the share of the places without lightning that is kept
STEPS = (0, .005, .03, .1, .2, .4, .6, .8, 1.0001)        # the chance in steps, for "it said, it came": 3, 40 and 80 % begin the risk levels
AHEAD = ((0, 6), (6, 24), (24, 48), (48, 97))             # hours
# product: its grid, every n-th cell of it, the strikes it is set against, the hours ahead that are looked at (None: all), the engines that count
MAPS = {'main': ('gb2km', 4, 'uk', None, 'nova-v5-3.3'),
        'europe': (EUROPE_GRID, 4, 'storm', None, 'nova-europe-2'),
        'hyper': ('gb1p5km', 5, 'uk', (1, 2, 3, 4, 6, 9, 12, 18, 24), 'nova-hyper-4')}
WAS = {'europe': 'wide10km'}                              # the map a product had before (Europe's until 26 December 2026): every n-th cell of it is one of those of its map now
# what the UK's equation reads, by the names of its maps
READS = {'low': 'p_lowcape', 'v5': 'p_thunder_uncal', 'cape': 'mu_cape', 't500': 't500', 'near': 'ukv_flash_share', 'wide': 'ukv_flash_wide'}


def bounds(day):
    """The UK's day, in UTC."""
    a = datetime(day.year, day.month, day.day, tzinfo=CH.LONDON)
    b = datetime(*(a + timedelta(days=1)).timetuple()[:3], tzinfo=CH.LONDON)
    return a.astimezone(timezone.utc), b.astimezone(timezone.utc)


def recorded(day):
    """The lightning of the day and two hours either side: {'uk': both networks, 'storm': all of Europe's map; (n, 3) of time s, lat, lon},
    and the hours (since 1970) without a single strike anywhere."""
    from ..seen import site_strikes
    a, b = bounds(day)
    a, b = a - timedelta(hours=2), min(b + timedelta(hours=2), datetime.now(timezone.utc))
    s = {k: site_strikes(a, b, k) for k in ('uk', 'storm')}
    hours = np.arange(int(a.timestamp() // 3600), int(b.timestamp() // 3600))
    n = np.bincount(np.clip((s['storm'][:, 0] // 3600).astype(int) - hours[0], 0, len(hours)), minlength=len(hours) + 1)[:len(hours)]
    return s, set(hours[n == 0].tolist())


def of_the_day(strikes, day):
    """How many of them fell within the UK's day itself, as the Lightning page counts them."""
    a, b = (x.timestamp() for x in bounds(day))
    return int(((strikes[:, 0] >= a) & (strikes[:, 0] < b)).sum())


def runs(product, day):
    """The runs with maps of that day: (folder, manifest, when it began, [(frame, its time)])."""
    a, b = bounds(day)
    engine, leads = MAPS[product][4], MAPS[product][3]
    for d in sorted((DATA / product).glob(f'{product}-20*')):
        try:
            m = json.loads((d / 'manifest.json').read_text())
        except (OSError, ValueError):
            continue
        init = datetime.fromisoformat(m['init_utc'])
        if not str(m.get('engine_version', '')).startswith(engine) or map_of(product, m) is None or init >= b:
            continue
        if product == 'hyper' and init.minute:            # a run every quarter of an hour: those of the full hours say it all
            continue
        out = [(f, datetime.fromisoformat(f['valid'])) for f in m['frames'] if f.get('valid') and (leads is None or f['lead_min'] / 60 in leads)]
        out = [(f, t) for f, t in out if a <= t < b]
        if out:
            yield d, m, init, out


def map_of(product, m):
    """The map a run is on: the product's own or the one it had before, or None where it is neither."""
    g = m.get('grid') or {}
    return next((x for x in (Grid.get(n) for n in (MAPS[product][0], WAS.get(product)) if n) if (g.get('nx'), g.get('ny'), g.get('x0')) == (x.nx, x.ny, x.x0)), None)


def moved(product, grid):
    """Where the lattice of a map the product had before begins on that of its map now: rows, columns."""
    now, step = Grid.get(MAPS[product][0]), MAPS[product][1]
    return round((grid.y0 - now.y0) / now.dx / step), round((grid.x0 - now.x0) / now.dx / step)


def places(product):
    """Latitude and longitude of the lattice's cells."""
    name, step = MAPS[product][:2]
    lon, lat = (np.asarray(x)[::step, ::step].ravel() for x in Grid.get(name).lonlat)
    return lat, lon


def outside_uk(grid, step):
    """Where Europe's map is its own: over the UK and Ireland it shows the UK's."""
    lon, lat = (np.asarray(x)[::step, ::step].ravel() for x in grid.lonlat)
    g = Grid.get('gb2km')
    x, y = Transformer.from_crs('EPSG:4326', g.crs, always_xy=True).transform(lon, lat)
    return ~((x > g.x0) & (x < g.x0 + g.nx * g.dx) & (y > g.y0) & (y < g.y0 + g.ny * g.dx))


def table():
    """An empty count: by hours ahead and step of the chance, how many places, the sum of what was said, how many were struck."""
    return np.zeros((len(AHEAD), len(STEPS) - 1, 3))


def counted(T, w, p, o):
    k = np.digitize(p, STEPS) - 1
    for j, x in enumerate((np.ones(len(p)), p, o)):
        T[w, :, j] += np.bincount(k, x, minlength=len(STEPS) - 1)


def look(product, day, strikes, dark):
    """-> (the count of the published maps, the rows for the learning, how many runs and maps)."""
    name, step, region, _, _ = MAPS[product]
    grid, s = Grid.get(name), strikes[region]
    use = outside_uk(grid, step) if product == 'europe' else None
    T, rows, events, seed = table(), [], {}, np.random.default_rng(int(f'{day:%Y%m%d}'))
    n_runs = n_maps = 0
    for d, m, init, frames in runs(product, day):
        trim, some, own = (m.get('nightly') or {}).get('trim'), False, map_of(product, m)
        for f, vt in frames:
            if vt + timedelta(minutes=CH.MINUTES) <= init or any(h in dark for h in range(int((vt.timestamp() - 5400) // 3600), int((vt.timestamp() + 5399) // 3600) + 1)):
                continue
            read = lambda k: frame(product, d.name, f['lead_min'], k, own, step)                           # noqa: E731
            p = read('p_thunder')
            if p is None:
                continue
            before = read('p_model') if product == 'europe' else None        # its chance before the strikes just seen had their say, in the first maps
            lead = f['lead_min'] / 60
            whole = lead * 60 >= CH.MINUTES                # all of its three hours lie ahead of the run: the same event for every run
            if not whole or vt not in events:
                e = observed_events(grid, vt, CH.KM * 1000 / grid.dx, s, radar=False, window_min=CH.MINUTES, since=init)[::step, ::step].ravel()
                if whole:
                    events[vt] = e
            else:
                e = events[vt]
            ok = np.isfinite(p) if use is None else np.isfinite(p) & use
            counted(T, next(i for i, (a, b) in enumerate(AHEAD) if a <= lead < b), p[ok], e[ok])
            n_maps, some = n_maps + 1, True
            if whole:
                rows.append(sampled(product, read, p if before is None else before, e, ok, lead, vt, trim, seed))
        n_runs += some
    rows = [r for r in rows if r]
    return T, {k: np.concatenate([r[k] for r in rows]) for k in rows[0]} if rows else None, {'runs': n_runs, 'maps': n_maps}


def frame(product, rid, lead_min, field, grid, step):
    """A stored map on the coarse lattice, or None where this run or time has none (the UKV's lightning ends after 54 hours). One on the map
    the product had before is put in its place on the one it has now, with nothing round it."""
    try:
        a = store.read_frame(product, rid, lead_min, field, grid.shape)[::step, ::step].astype(np.float32)
    except (OSError, ValueError):
        return None
    now = Grid.get(MAPS[product][0])
    if grid.name != now.name:
        (j, i), small = moved(product, grid), a
        a = np.full((-(-now.ny // step), -(-now.nx // step)), np.nan, np.float32)
        a[j:j + small.shape[0], i:i + small.shape[1]] = small
    return a.ravel()


def sampled(product, read, p, e, ok, lead, vt, trim, seed):
    """The rows of one map."""
    if product == 'main':
        a = {k: read(f) for k, f in READS.items()}
        if a['low'] is None or a['v5'] is None:
            return None
        ok = ok & np.isfinite(a['low']) & np.isfinite(a['v5'])
    else:
        ok = ok & (p > 0)
    i = np.flatnonzero(ok & (e | (seed.random(e.size) < KEEP)))
    if not i.size:
        return None
    n = np.full(i.size, np.nan, np.float32)
    out = {'o': e[i], 'cell': i.astype(np.int32), 'lead': np.full(i.size, lead, np.float32), 'hour': np.full(i.size, int(vt.timestamp() // 3600), np.int32)}
    if product == 'main':
        out.update({k: (v[i] if v is not None else n) for k, v in a.items()})
        out['cape'] = np.nan_to_num(out['cape'])
    else:
        out['p'] = force.untrimmed(product, p[i], trim, lead, force.parts(*(x[i] for x in places(product))) if force.PARTS[product] else None).astype(np.float32)
    return out


def keep(product, day, rows):
    """A day's rows -> its file, put in place whole."""
    ROWS.mkdir(parents=True, exist_ok=True)
    f = ROWS / f'{product}-{day}.npz'
    tmp = f.with_suffix('.part')
    with open(tmp, 'wb') as h:
        np.savez_compressed(h, map=MAPS[product][0], **{k: v.astype(np.float16) if k in ('cape', 't500') else v for k, v in rows.items()})
    os.replace(tmp, f)
    log(f'nightly {product} {day}: {len(rows["o"])} places kept, {int(rows["o"].sum())} with lightning, {f.stat().st_size / 1e6:.1f} MB')
    return f


def kept(product):
    """{day: file} of the rows kept, oldest first."""
    return {f.stem.split('-', 1)[1]: f for f in sorted(ROWS.glob(f'{product}-20??-??-??.npz'))}


def load(f):
    """A file of rows. One from before the product's map was made larger says so by not naming it: its cells are given their numbers now."""
    with np.load(f) as z:
        r = {k: z[k] for k in z.files}
    product, on = f.stem.split('-', 1)[0], str(r.pop('map', ''))
    if product in WAS and on != MAPS[product][0]:
        old, now, step = Grid.get(WAS[product]), Grid.get(MAPS[product][0]), MAPS[product][1]
        (dj, di), (j, i) = moved(product, old), np.divmod(r['cell'], -(-old.nx // step))
        r['cell'] = ((j + dj) * -(-now.nx // step) + i + di).astype(np.int32)
    r['w'] = np.where(r['o'], 1.0, 1.0 / KEEP)
    return r

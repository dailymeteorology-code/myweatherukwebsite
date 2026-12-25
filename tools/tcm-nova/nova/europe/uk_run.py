"""The UK and Ireland on Europe's map: the UK run's own forecast, laid in (23 December 2026).

Both maps show the same towns. The UK's is made from more and finer models, with the UKV's own lightning, and over the UK it is the better
of the two (on the archived runs its log skill was 0.37, that of Europe's index 0.28). So wherever it reaches, Europe's map now carries
the UK run of the same start: in each 10 km square the mean of the UK's 2 km ones (nest.py), for every map the two have in common, each
time and each whole day. Around it the difference between the two fades out over 200 km. What only Europe's run has (the four
ingredients, the season, the place) stays its own.

If the UK run of the same start is missing, the newest one before it is used, at most 12 hours older, for the times it covers; its whole
days are not, since they began earlier. A run from before 23 December 2026 spoke of another distance (chance.py) and is left out.
"""
from __future__ import annotations

import json
import tarfile
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from .. import chance as CH
from .. import store
from ..grid import Grid
from ..io_aws import log
from ..nest import FADE_KM, Nest

OLDEST = timedelta(hours=12)
RENAMED = {'freezing_height': 'freezing_level', 'el_height': 'mu_el_z'}                  # Europe's name: the UK's
# Europe's own even where the UK has one of that name or kind: what only it works out, and the cloud base, which the two take from different parcels
OWN = ('p_usual', 'x_usual', 'p_air', 'p_ens', 'p_training', 'ingredients', 'cloud_base_height')
WMAX = ('ml_cape', 'shear_0_6km')                         # what WMAXSHEAR is made of: the UK run does not keep it
FALLING = ('precip', 'precip_accum', 'flash_density', 'hail_size_max_cm')                # none beyond the edge where Europe's models have none
AMOUNTS = FALLING + ('mu_cape', 'ml_cape', 'sb_cape', 'cape_cold', 'dcape', 'gust_max', 'scp', 'stp', 'lpi', 'uncertainty', 'wmaxshear',
                     'qc_path', 'qi_path', 'qr_path', 'qg_path', 'slw_max_gm3', 'charging_index')


def kind(name):
    return 'chance' if name.startswith('p_') else 'amount' if name in AMOUNTS else 'plain'


def read(p, shape):
    if not p.exists():
        return None
    raw = zlib.decompress(p.read_bytes())
    return np.frombuffer(raw, np.int8 if len(raw) == shape[0] * shape[1] else np.float16).reshape(shape).astype(np.float32)


class UkRun:
    """A published UK run in the folder `d`, for a run of Europe's that starts at `init`."""

    def __init__(s, d: Path, wide: Grid, init):
        s.dir, s.man = d, json.loads((d / 'manifest.json').read_text())
        g = s.man['grid']
        s.fine = Grid(g['name'], g['crs'], g['x0'], g['y0'], g['dx_m'], g['nx'], g['ny'])
        s.id, s.init = s.man['run_id'], datetime.fromisoformat(s.man['init_utc'])
        s.whole_days = s.init == init
        s.times = {datetime.fromisoformat(f['valid']): f['lead_min'] for f in s.man['frames']}
        # where its models end its chances are 0, which is no forecast: a run made every hour keeps a map of how far they reach (hourly.py), a
        # Main Run's pressure has nothing beyond
        reach = read(d / 'reach.bin', s.fine.shape)
        s.nest = Nest(s.fine, wide, np.isfinite(read(d / 'frames' / str(min(s.times.values())) / 'mslp.bin', s.fine.shape)) if reach is None else reach > 0)

    def _mean(s, d, name):
        if name in OWN:
            return None
        if name == 'wmaxshear':
            a, b = (read(d / f'{k}.bin', s.fine.shape) for k in WMAX)
            return None if a is None or b is None else s.nest.mean(np.sqrt(2 * np.clip(a, 0, None)) * b)
        a = read(d / f'{RENAMED.get(name, name)}.bin', s.fine.shape)
        return None if a is None else s.nest.mean(a)

    def lay(s, own, name, vt=None, day=None):
        """`own`, Europe's map of a time or of a whole day, with the UK's in it. None where the UK run has no such map."""
        d = s.dir / 'days' / day if day else s.dir / 'frames' / str(s.times.get(vt))
        if (day and not s.whole_days) or (vt and vt not in s.times):
            return None
        a = s._mean(d, name)
        if a is None:
            return None
        out = s.nest.lay(own, a, kind(name))
        if name in FALLING:
            out = np.where(s.nest.inside | (np.nan_to_num(own) > 0), out, own)
        return np.clip(out, 0, 1) if name.startswith('p_') or name == 'confidence' else out

    def note(s, maps):
        return {'run_id': s.id, 'init_utc': s.man['init_utc'], 'engine_version': s.man.get('engine_version'), 'maps': maps, 'whole_days': s.whole_days,
                'fade_km': FADE_KM, 'resolution_m': s.fine.dx}


def _start(rid):
    try:
        return datetime.strptime(rid.split('-')[1], '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc)
    except (IndexError, ValueError):
        return None


def _runs():
    """The names of the UK runs there are, on this disk and in the release: {name: its folder or None}."""
    here = {p.name: p for p in (store.DATA / 'main').glob('main-*Z') if (p / 'manifest.json').exists()}
    try:
        from ..cloud import assets
        out = {a['name'][:-7]: None for a in assets('nova-main') if a['name'].endswith('Z.tar.gz')}
    except Exception as e:                # noqa: BLE001  (no GitHub here)
        log(f'europe: the list of UK runs could not be had: {type(e).__name__}')
        out = {}
    return {**out, **here}


def _get(rid, names):
    """The maps wanted of a run in the release -> its folder."""
    from ..cloud import download
    to, want = store.DATA / '_uk', {f'{RENAMED.get(n, n)}.bin' for n in names} | {f'{n}.bin' for n in WMAX + ('mslp',)} | {'manifest.json'}
    if not download('nova-main', f'{rid}.tar.gz', to):
        return None
    f = to / f'{rid}.tar.gz'
    with tarfile.open(f) as t:
        t.extractall(to, members=(m for m in t if m.isfile() and Path(m.name).name in want), filter='data')
    f.unlink()
    return to / rid


def fetch(init, wide, names):
    """The UK run to lay in, with the maps `names` (Europe's names for them); None if there is none that can be used."""
    try:
        there = {r: d for r, d in _runs().items() if (t := _start(r)) and timedelta(0) <= init - t <= OLDEST}
        for rid in sorted(there, reverse=True)[:2]:
            d = there[rid] or _get(rid, names)
            if d is None:
                continue
            uk = UkRun(d, wide, init)
            if (uk.man.get('chance') or {}).get('km') != CH.KM:
                log(f'europe: {rid} speaks of another distance: not laid in')
                return None
            log(f'europe: the UK run laid in is {rid}, {len(uk.times)} times')
            return uk
        log('europe: no UK run to lay in')
    except Exception as e:                # noqa: BLE001  (Europe's own map is better than none)
        log(f'europe: the UK run could not be laid in: {type(e).__name__}: {e}')
    return None

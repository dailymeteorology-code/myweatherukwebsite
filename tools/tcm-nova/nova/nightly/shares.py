"""How much each weather model counts: how well its rain has matched the radar, day after day.

Every Main Run keeps each model's rain on a 10 km grid (<run>.sources.tar.gz in the release; the newest eight only, so the night keeps its own
copies until their last hours are over). For every map of the day the rain of each model is set against the radar's: the share of the wet area it
put within 30 km of the right place (calibrate.rain_scores). A day gives one mark a model and window of hours ahead.

A model's standing is the sum of its marks over the sum of all the models' marks on the same days, so that nobody gains from missing a dry day;
a day counts half after a month. weights.dynamic turns the standing into a share, the more days the more so. Before 26 December 2026 this was done anew every
night from that one day's rain, and a single odd day could halve or double a model's say.

shares_first.json: the marks of 21 to 27 October and 9 to 24 December 2026, from the reports of those nights. ICON-D2's are left out: until 25 December it was
marked down for the rain beyond the edge of its map."""
from __future__ import annotations

import io
import json
import tarfile
import zlib
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

from ..calibrate import rain_scores
from ..config import DATA
from ..grid import Grid, block_mean
from ..io_aws import get, log
from ..weights import blend_weights, window_index
from .days import HOME, bounds

SEED = Path(__file__).resolve().parent / 'shares_first.json'
KEPT = HOME / 'sources'
RELEASE = 'https://github.com/dailymeteorology-code/myweatherukwebsite/releases/download/nova-main'
HALF_LIFE = 30.0                                          # days
ENOUGH = 3                                                # marks a model needs in a window for the day to count
DRY = 0.1                                                 # where hardly any rain fell on a model's own part of the map, its mark there says little: 0.1 against 0.01 is no tenfold


def seed():
    return json.loads(SEED.read_text())


def collect():
    """The Main Runs' rain that is not here yet, from the release; what is older than the runs themselves goes."""
    KEPT.mkdir(parents=True, exist_ok=True)
    runs = {d.name for d in (DATA / 'main').glob('main-20*') if d.is_dir()}
    for f in KEPT.glob('*.tar.gz'):
        if runs and f.name.split('.')[0] < min(runs):
            f.unlink()
    for r in sorted(runs)[-8:]:
        f = KEPT / f'{r}.sources.tar.gz'
        if f.exists():
            continue
        try:
            raw = get(f'{RELEASE}/{f.name}', tries=2)
            with tarfile.open(fileobj=io.BytesIO(raw)) as t:
                t.getmembers()                            # whole?
            f.write_bytes(raw)
        except Exception as e:
            log(f'nightly: the rain of {r} could not be had ({type(e).__name__}: {e})')


def rain_of(run, day):
    """{time: (hours ahead, {model: rain}, {model: where its map reaches})} of a run's maps of the day."""
    a, b = bounds(day)
    try:
        m = json.loads((DATA / 'main' / run / 'manifest.json').read_text())
        when = {str(f['lead_min']): (datetime.fromisoformat(f['valid']), f['lead_h']) for f in m['frames'] if f.get('valid')}
        t = tarfile.open(KEPT / f'{run}.sources.tar.gz')
    except (OSError, ValueError, tarfile.TarError):
        return {}
    out, g = {}, Grid.get('gb2km')
    with t:
        for i in t:
            p = i.name.split('/')
            if not i.isfile() or len(p) < 4 or not p[-1].endswith('.bin') or p[-2] not in when or not a <= when[p[-2]][0] < b:
                continue
            x = np.frombuffer(zlib.decompress(t.extractfile(i).read()), np.float16).astype(np.float32)
            vt, lead = when[p[-2]]
            rain, own = out.setdefault(vt, (lead, {}, {}))[1:]
            name = p[-1][:-4]
            if name.endswith('.pthunder'):                # a model's own chance of a storm says where its map ends
                own[name[:-9]] = np.isfinite(x)
            else:
                rain[name] = x
    shape = (g.ny // 5, g.nx // 5)
    for vt, (lead, rain, own) in out.items():
        for k in rain:
            rain[k] = rain[k].reshape(shape)
            own[k] = own[k].reshape(shape) if k in own else np.ones(shape, bool)
    return out


def marks(day):
    """{window: {model: its mark}} of a day, and how many maps were set against the radar."""
    from ..verify import COARSE, radar_on
    grid, radar = Grid.get('gb2km'), {}
    full, part, n = {}, {}, 0
    for f in sorted(KEPT.glob('main-*.sources.tar.gz')):
        for vt, (lead, rain, own) in rain_of(f.name.split('.')[0], day).items():
            if vt not in radar:
                try:
                    radar[vt] = block_mean(np.nan_to_num(radar_on(grid, vt)), COARSE)
                except Exception as e:
                    log(f'nightly: no radar picture for {vt:%d %b %H:%M} ({type(e).__name__})')
                    radar[vt] = None
            if radar[vt] is None or not rain:
                continue
            w, n = str(window_index(lead)), n + 1
            a, b = rain_scores(rain, own, radar[vt])
            for k, v in a.items():
                full.setdefault(w, {}).setdefault(k, []).append(v)
            for k, v in b.items():
                part.setdefault(w, {}).setdefault(k, []).append(v)
    out = {w: {m: float(np.mean(v)) for m, v in d.items() if len(v) >= ENOUGH} for w, d in full.items()}
    for w, d in part.items():                             # as good, beside the others, as it was on its own part of the map
        level = np.mean(list(out[w].values())) if out.get(w) else 0
        for m, v in d.items():
            own, there = np.mean(v, 0)
            if len(v) >= ENOUGH and level > 0:
                out[w][m] = float(min(1, level * (own + DRY) / (there + DRY)))
    return {w: {m: round(v, 4) for m, v in d.items()} for w, d in out.items() if len(d) > 1}, n


def table(record, day):
    """{window: {model: {'n': days, 'fss': standing}}} from {day: {window: {model: mark}}}, as weights.dynamic reads it."""
    out = {}
    for w in sorted({w for d in record.values() for w in d}):
        num, den, n, level, all_days = {}, {}, {}, 0.0, 0.0
        for d, m in record.items():
            age = (day - datetime.strptime(d, '%Y-%m-%d').date()) / timedelta(days=1)
            if age < 0 or len(m.get(w, {})) < 2:
                continue
            f, mean = 0.5 ** (age / HALF_LIFE), float(np.mean(list(m[w].values())))
            level, all_days = level + f * mean, all_days + f
            for k, v in m[w].items():
                num[k], den[k], n[k] = num.get(k, 0) + f * v, den.get(k, 0) + f * mean, n.get(k, 0) + f
        if all_days:
            out[w] = {k: {'n': round(n[k], 2), 'fss': round(min(1.0, level / all_days * num[k] / max(den[k], 1e-9)), 4)} for k in num}
    return out


def counted(skill, leads=(12, 36, 72)):
    """What the standings come to: each model's share of a run (%), so many hours ahead, by the code of the runs themselves."""
    m = None
    for f in sorted((DATA / 'main').glob('main-20*/manifest.json'), reverse=True):
        try:
            m = json.loads(f.read_text())
            break
        except (OSError, ValueError):
            continue
    if not m:
        return {}
    out = {}
    for h in leads:
        near = min((f for f in m['frames'] if f.get('sources')), key=lambda f: abs(f['lead_h'] - h), default=None)
        used = list(near['sources']) if near else [k for k in m['sources']]
        w, _ = blend_weights(h, used, {}, skill=skill)
        out[str(h)] = {k: round(100 * v, 1) for k, v in sorted(w.items(), key=lambda i: -i[1])}
    return out

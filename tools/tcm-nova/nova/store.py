"""Run storage. Main Run and Hyper-Short live in separate namespaces:

    <DATA>/main/<run_id>/manifest.json
    <DATA>/main/<run_id>/frames/<lead_min>/<field>.bin   (zlib float16, row 0 = south)
    <DATA>/hyper/<run_id>/...
    <DATA>/<product>/latest.json   -> the newest PUBLISHED run id (atomic replace)
    <DATA>/<product>/status.json   -> live job state for monitoring

A run is written into `<run_id>.partial/` and renamed only after validation passes,
so an incomplete run can never be read as a published one, and run ids include the
init time so a new cycle cannot overwrite another.
"""
from __future__ import annotations

import json
import math
import os
import re
import shutil
import time
import zlib
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from .config import DATA

STATES = ['scheduled', 'collecting', 'analysing', 'running', 'validating', 'published', 'degraded', 'failed']


# Each float field is rounded to a step well below what the page shows or verification uses
# before it is stored. float16 otherwise keeps noise in its low bits (probabilities of 1e-5,
# heights to 0.5 m) that zlib cannot compress: a Hyper-Short frame was 23 MB and a run 1.1 GB,
# more than the site's mirror could fetch every hour. Rounded, a frame is ~9 MB.
QUANTA = [(re.compile(p), q) for p, q in (
    (r'^p_lowcape$', 0.0001),                              # NOVA 3's index: its low values matter to the nightly learning
    (r'^ukv_flash', 0.00005),                              # share of the ground nearby with UKV lightning
    (r'^p_|^confidence$|^uncertainty$', 0.0005),          # probability, 0-1
    (r'^sherb$', 0.01),
    (r'^(cape_cold)$', 1.0),                               # J/kg colder than -10 C
    (r'^(el_temp|t500)$', 0.2),                            # C
    (r'^dcape$', 5.0),                                     # J/kg
    (r'cape|cin$', 1.0),                                   # J/kg
    (r'^srh', 2.0),                                        # m2/s2
    (r'^precip_accum$', 0.05),                             # mm
    (r'^precip', 0.01),                                    # mm/h
    (r'^(u10|v10|motion)', 0.05),                          # m/s
    (r'^(gust|shear|steer_[uv]$)', 0.1),                   # m/s
    (r'^storm_gust$', 0.2),                                # m/s
    (r'^ground_height$', 5.0),                             # m
    (r'_z$|height|level$|^wbz$', 20.0),                    # m
    (r'^pw$', 0.2),                                        # mm
    (r'^lapse', 0.05),                                     # K/km
    (r'^(stp|scp)$', 0.01),                                # composite indices
    # Europe's own (europe/storm.py), whose map has 456,000 cells: with these a time is 11 MB and not 15 (24 Dec 2026)
    (r'^(lifted_index|front|mslp|charging_index)$', 0.1),
    (r'^(t850|sea_air|dthe|warm_adv|kindex)$', 0.2),
    (r'^(moisture|conv10|upslope|div300|lpi)$', 0.05),
    (r'^(moisture_conv|vort_adv)$', 0.1),
    (r'^wmaxshear$', 5.0),
    (r'^htop_con$', 50.0),
    (r'^rh_mid$', 2.0),
    (r'^(ground_rough|coast_km)$', 1.0),
    (r'^(flash_density)$', 0.0002),
    (r'^(hail_size_max_cm|x_usual)$', 0.05),
    (r'^(sun|q[cirg]_path|slw_max_gm3)$', 0.005),
    (r'^(droplet_re_um|ice_re_um)$', 0.5),
)]


def quantise(name, a):
    for pat, q in QUANTA:
        if pat.search(name):
            return np.round(np.asarray(a, np.float32) / q) * q
    return a


def run_id(product, init):
    return f'{product}-{init:%Y%m%dT%H%MZ}'


def _plain(o):
    """The same with null for the numbers JSON has no word for (NaN, infinity). Python writes those as they are, and neither
    the site nor a browser can then read any of the file: the learning's reports of 21 and 24 December 2026 never showed."""
    if isinstance(o, dict):
        return {k: _plain(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_plain(v) for v in o]
    return None if isinstance(o, float) and not math.isfinite(o) else o


def _write_json(path: Path, obj):
    tmp = path.with_suffix(path.suffix + f'.tmp{os.getpid()}')
    tmp.write_text(json.dumps(_plain(obj), indent=1, default=str))
    for i in range(6):                       # OneDrive can hold files open (EPERM): retry, then write in place
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            time.sleep(0.3 * (i + 1))
    path.write_text(tmp.read_text())
    tmp.unlink(missing_ok=True)


class RunWriter:
    def __init__(self, product, init, manifest):
        self.product = product
        self.id = run_id(product, init)
        self.root = DATA / product
        self.final = self.root / self.id
        self.dir = self.root / (self.id + '.partial')
        if self.final.exists():
            raise FileExistsError(f'{self.id} already exists — refusing to overwrite a stored run')
        if self.dir.exists():
            shutil.rmtree(self.dir)
        (self.dir / 'frames').mkdir(parents=True)
        self.manifest = dict(manifest, run_id=self.id, product=product, frames=[], fields={})

    areas = None                             # {area: which cells are in it}, for a map that is looked at by areas (europe/areas.py)

    def frame(self, lead_min, valid, fields: dict, meta: dict):
        d = self.dir / 'frames' / str(lead_min)
        d.mkdir(parents=True, exist_ok=True)
        stats, meta = {}, dict(meta)
        for name, a in fields.items():
            a = np.asarray(a)
            if a.dtype.kind in 'iub':
                buf, dt = a.astype(np.int8).tobytes(), 'int8'
            else:
                buf, dt = np.clip(quantise(name, a), -65000, 65000).astype(np.float16).tobytes(), 'float16'   # float16 range
            (d / f'{name}.bin').write_bytes(zlib.compress(buf, 6))
            fin = a[np.isfinite(a)] if a.dtype.kind == 'f' else a.ravel()
            stats[name] = {'min': float(fin.min()) if fin.size else None, 'max': float(fin.max()) if fin.size else None,
                           'nan_frac': float(1 - fin.size / a.size), 'dtype': dt}
            self.manifest['fields'].setdefault(name, dt)
            if self.areas:
                from .europe.areas import note
                note(meta, name, a, self.areas)
        self.manifest['frames'].append(dict(meta, lead_min=lead_min, lead_h=lead_min / 60, valid=valid, stats=stats))

    def packed(self, lead_min, name, buf, dtype):
        """A field that is bytes already (hyper/reel.py), beside a frame's others; `dtype` is the name of its form."""
        d = self.dir / 'frames' / str(lead_min)
        d.mkdir(parents=True, exist_ok=True)
        (d / f'{name}.bin').write_bytes(zlib.compress(buf, 9))
        self.manifest['fields'].setdefault(name, dtype)

    def publish(self, status):
        self.manifest['status'] = status
        self.manifest['published_utc'] = datetime.now(timezone.utc).isoformat()
        _write_json(self.dir / 'manifest.json', self.manifest)
        os.replace(self.dir, self.final)
        if status in ('published', 'degraded'):
            _write_json(self.root / 'latest.json', {'run_id': self.id, 'status': status, 'init': self.manifest['init_utc'], 'published': self.manifest['published_utc'],
                                                    'engine': self.manifest.get('engine_version'),
                                                    'frames': len(self.manifest.get('frames') or []),
                                                    'expected': self.manifest.get('frames_expected'),
                                                    # Europe's: the UK run laid into it (route_ci.py makes it again when that comes late)
                                                    **({'uk': (self.manifest['uk'] or {}).get('run_id')} if 'uk' in self.manifest else {}),
                                                    # hour by hour: the run it was made from
                                                    **({'base': self.manifest['base']['run_id']} if 'base' in self.manifest else {})})
        return self.final

    def abandon(self, reason):
        self.manifest['status'] = 'failed'
        self.manifest['failure'] = reason
        _write_json(self.dir / 'manifest.json', self.manifest)


def set_status(product, **kw):
    p = DATA / product / 'status.json'
    p.parent.mkdir(parents=True, exist_ok=True)
    try:
        cur = json.loads(p.read_text())
    except Exception:
        cur = {}
    cur.update(kw, updated_utc=datetime.now(timezone.utc).isoformat())
    hist = cur.setdefault('history', [])
    if 'state' in kw:
        hist.append({'state': kw['state'], 'at': cur['updated_utc'], 'run_id': kw.get('run_id', cur.get('run_id'))})
        cur['history'] = hist[-60:]
    _write_json(p, cur)


def read_frame(product, rid, lead_min, field, shape):
    raw = zlib.decompress((DATA / product / rid / 'frames' / str(lead_min) / f'{field}.bin').read_bytes())
    dt = np.int8 if len(raw) == shape[0] * shape[1] else np.float16
    return np.frombuffer(raw, dt).reshape(shape)


def prune(product, keep):
    runs = sorted(p for p in (DATA / product).glob(f'{product}-*') if p.is_dir() and not p.name.endswith('.partial'))
    for p in runs[:-keep]:
        shutil.rmtree(p, ignore_errors=True)
    for p in (DATA / product).glob('*.partial'):
        if time.time() - p.stat().st_mtime > 6 * 3600:
            shutil.rmtree(p, ignore_errors=True)

"""The UK and Ireland's own run (2 km) laid into Europe's maps (5 km) of the same cycle, so that a place there reads the same on both.

    python -m frost.nest --cycle 2026122212 --out DIR [--uk RUNDIR] [--wait 60]

Both jobs begin at the same time and the UK's is the quicker, so its run is in the release by the time Europe's is made; else this
waits for it. Without it Europe's maps stay their own. Only the cells of the British Isles change: there is sea all round them, so
no line shows where the one map ends and the other begins.
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import struct
import subprocess
import tarfile
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from .config import ASSET, ENC, REBUILD_BEFORE
from .grid import Cells
from .output import encode

NEAREST = ('kind', 'snow_risk')                    # a kind or a level: the cell's in the middle, not a mean


def read_frame(path):
    b = gzip.decompress(Path(path).read_bytes())
    n = struct.unpack('<I', b[:4])[0]
    h = json.loads(b[4:4 + n])
    return h, np.frombuffer(b, np.uint8, h['nx'] * h['ny'], 4 + n), b[:4 + n]


def table(enc):
    """What each byte stands for (NaN: no data)."""
    q = np.arange(255) / 254.0
    lo, hi = float(enc['lo']), float(enc['hi'])
    v = (np.sqrt(max(lo, 0)) + q * (np.sqrt(hi) - np.sqrt(max(lo, 0)))) ** 2 if enc.get('scale') == 'sqrt' else lo + q * (hi - lo)
    return np.append(v, np.nan).astype(np.float64)


class Places:
    """Which of the UK map's cells lie in each of Europe's cells of the British Isles."""

    def __init__(self):
        from pyproj import Transformer
        from .config import proj
        uk, eu = Cells('uk'), Cells('eu')
        g = eu.grid
        x, y = Transformer.from_crs('EPSG:4326', proj('eu'), always_xy=True).transform(uk.lon, uk.lat)
        fx, fy = (np.asarray(x) - g['x0']) / g['dx'], (g['y_top'] - np.asarray(y)) / g['dx']
        col, row = np.rint(fx).astype(np.int64), np.rint(fy).astype(np.int64)
        ok = (col >= 0) & (col < g['nx']) & (row >= 0) & (row < g['ny'])
        slot = np.full(g['nx'] * g['ny'], -1, np.int64)
        mine = eu.idx[eu.isles > 0]
        slot[mine] = np.arange(mine.size)
        at = np.where(ok, slot[np.where(ok, row * g['nx'] + col, 0)], -1)
        k = at >= 0
        self.to, self.src, self.n = at[k], uk.idx[k], mine.size                             # cell of `mine`, cell of the UK's map
        far = np.hypot(fx - col, fy - row)[k]
        o = np.lexsort((far, self.to))
        first = np.unique(self.to[o], return_index=True)[1]
        self.mid = np.full(self.n, -1, np.int64)
        self.mid[self.to[o][first]] = self.src[o][first]                                    # the one nearest its middle
        self.mine = mine

    def __call__(self, own, uk, enc, nearest):
        """Europe's bytes with the UK's in their place."""
        out = own.copy()
        if nearest:
            has = self.mid >= 0
            b = uk[self.mid[has]]
            out[self.mine[has]] = np.where(b == 255, own[self.mine[has]], b)
            return out
        v = table(enc)[uk[self.src]]
        good = np.isfinite(v)
        n = np.bincount(self.to[good], minlength=self.n)
        mean = np.bincount(self.to[good], v[good], minlength=self.n) / np.maximum(n, 1)
        out[self.mine] = np.where(n > 0, encode(mean, enc), own[self.mine])
        return out


def lay_in(eu_dir, uk_dir):
    """-> how many maps were laid in."""
    eu_dir, uk_dir = Path(eu_dir), Path(uk_dir)
    m, u = (json.loads((d / 'manifest.json').read_text(encoding='utf-8')) for d in (eu_dir, uk_dir))
    if u['run'] != m['run']:
        raise ValueError(f"the UK's run is of {u['run']}, Europe's of {m['run']}")
    where, n = Places(), 0
    for v, leads in m['fields'].items():
        for L in leads:
            f = uk_dir / v / f'{L}.bin'
            if not f.exists():
                continue
            h, own, head = read_frame(eu_dir / v / f'{L}.bin')
            _, theirs, _ = read_frame(f)
            (eu_dir / v / f'{L}.bin').write_bytes(gzip.compress(head + where(own, theirs, ENC[v], v in NEAREST).tobytes(), 6))
            n += 1
    m['laid_in'] = {'uk': {'run': u['run'], 'created': u['created'], 'engine': u['engine']}}
    (eu_dir / 'manifest.json').write_text(json.dumps(m, indent=1), encoding='utf-8')
    return n


def fetch(cycle, wait_min, into):
    """The UK's run of this cycle out of the release, once it is there and this engine made it. -> its folder, or None."""
    from .route import RELEASE, published
    name, until = f"{ASSET['uk']}{cycle}.tar.gz", time.time() + 60 * wait_min
    while True:
        made = published().get(name)
        if made and made >= REBUILD_BEFORE:
            break
        if time.time() > until:
            return None
        time.sleep(60)
    subprocess.run(['gh', 'release', 'download', RELEASE, '-p', name, '-D', str(into), '--clobber'], check=True)
    with tarfile.open(Path(into) / name) as t:
        t.extractall(into, filter='data')
    os.remove(Path(into) / name)
    return next(p for p in Path(into).iterdir() if (p / 'manifest.json').exists())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cycle', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--uk', default=None)
    ap.add_argument('--wait', type=float, default=60)
    a = ap.parse_args()
    t0 = time.time()
    run = Path(a.out) / 'eu' / f"{datetime.strptime(a.cycle, '%Y%m%d%H').replace(tzinfo=timezone.utc):%Y%m%dT%H%M}Z"
    with tempfile.TemporaryDirectory() as tmp:
        uk = Path(a.uk) if a.uk else fetch(a.cycle, a.wait, tmp)
        if uk is None:
            print(f"the UK's run of {a.cycle} is not out: Europe's maps stay their own there")
            return
        n = lay_in(run, uk)
    print(f'{n} maps with the UK and Ireland at 2 km laid in, {time.time() - t0:.0f} s')


if __name__ == '__main__':
    main()

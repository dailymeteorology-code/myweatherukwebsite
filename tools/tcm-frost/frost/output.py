"""What a run writes.

    <run>/<var>/<lead>.bin       one byte a cell over the whole map (gzip: [u32 length][JSON head][bytes]), as Model Data's frames
    <run>/<var>/status.json      which leads are there
    <run>/_place.bin             every land cell's whole forecast, for a place asked for: only its block of cells need be read
    <run>/manifest.json, log.txt what went into it

_place.bin: b'FRP2' [u32 length][JSON head][the cells' places on the map: u32 each, gzip][blocks of `block` cells, gzip each], the
offsets in the head. In a block the bytes of a variable lie together, then lead by lead, then cell by cell; the days follow in the
same way.
"""
from __future__ import annotations

import gzip
import json
import struct
import zlib

import numpy as np

from .config import ENC

BLOCK = 4096


def encode(a, enc):
    lo, hi = enc['lo'], enc['hi']
    f = (lambda v: np.sqrt(np.maximum(v, 0))) if enc.get('scale') == 'sqrt' else (lambda v: v)
    flo, fhi = f(np.float64(lo)), f(np.float64(hi))
    with np.errstate(invalid='ignore'):
        q = np.rint((f(np.clip(a, lo, hi)) - flo) / (fhi - flo) * 254.0)
    return np.where(np.isfinite(a), q, 255).astype(np.uint8)


def write_frame(path, a, enc, meta, grid):
    path.parent.mkdir(parents=True, exist_ok=True)
    ny, nx = a.shape
    head = json.dumps(dict(meta, grid=grid, nx=nx, ny=ny, lo=enc['lo'], hi=enc['hi'], scale=enc.get('scale', 'lin'))).encode()
    path.write_bytes(gzip.compress(struct.pack('<I', len(head)) + head + encode(a, enc).tobytes(), 6))


def write_status(d, run_iso, var, leads):
    (d / 'status.json').write_text(json.dumps({'model': 'frost', 'run': run_iso, 'var': var, 'steps': leads, 'done': leads,
                                               'missing': [], 'state': 'complete'}, separators=(',', ':')))


def write_place(path, idx, grid, leads, valid, names, series, day_names, day_vars, days):
    """series: (variables, leads, cells) bytes; days: (variables, days, cells) bytes; both as ENC encodes them (day_vars' amounts as
    snow_24h, chances in %, risk as it is)."""
    n = idx.size
    at = zlib.compress(idx.astype('<u4').tobytes(), 6)
    blocks = []
    for a in range(0, n, BLOCK):
        blocks.append(zlib.compress(series[:, :, a:a + BLOCK].tobytes() + days[:, :, a:a + BLOCK].tobytes(), 6))
    offs, o = [], 0
    for b in blocks:
        offs.append([o, len(b)])
        o += len(b)
    head = json.dumps({'cells': int(n), 'block': BLOCK, 'idx_bytes': len(at), 'blocks': offs, 'leads': leads, 'valid': valid,
                       'series': names, 'days': day_names, 'day_vars': day_vars, 'enc': ENC, 'grid': grid}, separators=(',', ':')).encode()
    with open(path, 'wb') as f:
        f.write(b'FRP2' + struct.pack('<I', len(head)) + head + at)
        for b in blocks:
            f.write(b)

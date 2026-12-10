"""An ensemble's control run, beside its members (9 Dec 2026, at the user's request for the Ensemble view:
"also have a control run and a average show").

The control is the ensemble's forecast from the unperturbed start: the one the members are nudged away from.
  NOAA GEFS      its control (gec00) has always been the first row of the members' frames: nothing to make.
  ECMWF ENS      ECMWF's open data carries the 50 perturbed members but not the control. Since 2023 the
                 control and the main IFS run are the same model at the same 9 km, from the same start, so the
                 IFS run of the same hour (oper at 00Z and 12Z, scda at 06Z and 18Z) stands for it.
  ECMWF AIFS ENS its control is published beside the members (the "-enfo-cf" file).
Each step is written as <step>.ctl in the members' frame folder, in the members' own format with one row
(so it is pruned with them, and nothing that reads the members' frames changes).

    python -m mdata.ensctl <ensemble> <run iso> <field>          (MDATA_GRID=eu)  -> one JSON line
"""
from __future__ import annotations

import concurrent.futures as cf
import gzip
import json
import struct
import sys
import time
from datetime import timedelta

import numpy as np

from . import models  # noqa: F401  (first: mdata.ens reads the models as it loads)
from .ens import AIFSEns, C, CNX, CNY, ECMWFEns, ENSEMBLES, FIELDS, GRID, encode_members, frame_dir
from .models import _utc


class _IFSControl(ECMWFEns):
    def base(self, run, h, host):
        stream = 'oper' if run.hour in (0, 12) else 'scda'
        return f'{host}/{run:%Y%m%d}/{run:%H}z/ifs/0p25/{stream}/{run:%Y%m%d%H}0000-{h}h-{stream}-fc'


class _AIFSControl(AIFSEns):
    def base(self, run, h, host):
        return f'{host}/{run:%Y%m%d}/{run:%H}z/aifs-ens/0p25/enfo/{run:%Y%m%d%H}0000-{h}h-enfo-cf'


SOURCES = {'ecmwf_ens': _IFSControl, 'aifs_ens': _AIFSControl}
IN_FRAME = {'gefs'}                                  # the control is the members' first row already


def path(model, run, f, h):
    return frame_dir(model, run, f) / f'{h}.ctl'


def read(p):
    """A control frame -> (ny, nx) float32 in the field's units, or None."""
    try:
        raw = gzip.decompress(p.read_bytes())
    except Exception:                                  # noqa: BLE001  (not made, or cut short)
        return None
    n = struct.unpack('<I', raw[:4])[0]
    head = json.loads(raw[4:4 + n])
    b = np.frombuffer(raw[4 + n:], np.uint8).reshape(head['ny'], head['nx'])
    lo, hi = float(head['lo']), float(head['hi'])
    q = b.astype(np.float32) / 254.0
    v = (np.sqrt(max(lo, 0)) + (np.sqrt(hi) - np.sqrt(max(lo, 0))) * q) ** 2 if head.get('scale') == 'sqrt' else lo + (hi - lo) * q
    return np.where(b == 255, np.nan, v).astype(np.float32)


def make(model, run, f, steps=None, workers=6):
    """Write the control's frames for the steps the members have (those not yet written). -> (made, missing)"""
    if model in IN_FRAME or model not in SOURCES or f not in ENSEMBLES[model].fields:
        return 0, 0
    d = frame_dir(model, run, f)
    if steps is None:
        try:
            steps = json.loads((d / 'status.json').read_text()).get('done', [])
        except Exception:                              # noqa: BLE001
            steps = []
    todo = [h for h in sorted(steps) if not path(model, run, f, h).exists() and not (d / f'{h}.noctl').exists()]
    if not todo:
        return 0, 0
    M = SOURCES[model]()
    enc = FIELDS[f]
    cache, pool = {}, cf.ThreadPoolExecutor(workers)

    def raw_at(h, p):
        k = (h, p if isinstance(p, str) else tuple(p))
        if k not in cache:
            cache[k] = pool.submit(M.raw, run, h, p)
        return cache[k].result()

    def one(h):
        try:
            a = np.asarray(M.field(run, h, f, raw_at), np.float32)[:1]
        except (KeyError, FileNotFoundError):
            # the main run has no such step or field (it is 3-hourly to T+144, then 6-hourly; a few fields are
            # the ensemble's alone): noted, so that it is not asked for again every time
            try:
                (d / f'{h}.noctl').write_bytes(b'')
            except OSError:
                pass
            return False
        except Exception:                              # noqa: BLE001  (the network: tried again next time)
            return False
        head = json.dumps({'model': model, 'run': run.isoformat(), 'field': f, 'step': h, 'valid': (run + timedelta(hours=h)).isoformat(),
                           'grid': GRID, 'nx': CNX, 'ny': CNY, 'k': C, 'members': 1, 'control': 1, 'lo': enc['lo'], 'hi': enc['hi'],
                           'scale': enc.get('scale', 'lin')}).encode()
        out = path(model, run, f, h)
        tmp = out.with_suffix('.ctmp')
        tmp.write_bytes(gzip.compress(struct.pack('<I', len(head)) + head + encode_members(a, enc).tobytes(), 5))
        tmp.replace(out)
        return True
    with cf.ThreadPoolExecutor(workers) as ex:
        got = list(ex.map(one, todo))
    pool.shutdown(wait=False)
    return sum(got), len(got) - sum(got)


if __name__ == '__main__':
    t0 = time.time()
    try:
        made, missing = make(sys.argv[1], _utc(sys.argv[2]), sys.argv[3])
        print(json.dumps({'ok': True, 'made': made, 'missing': missing, 'seconds': round(time.time() - t0, 1)}))
    except Exception as e:                              # noqa: BLE001  (the server reads the line)
        print(json.dumps({'error': str(e)[:300]}))
        sys.exit(1)

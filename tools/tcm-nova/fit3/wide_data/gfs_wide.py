"""GFS 0.5 deg over Europe, the Atlantic and North Africa for the storm study: python gfs_wide.py PART PARTS (NOAA AWS, byte ranges).
The 434 days of the Europe study (every fourth, April 2021 to December 2025), valid 00, 06, 12, 18, from short forecasts (6 or 12 h).
Window 75-5 N, 45 W-60 E."""
import sys, time, os, numpy as np, concurrent.futures as cf, threading, http.client as hc
from datetime import datetime, timedelta
from pathlib import Path
TL = threading.local()
LEV = [1000, 925, 850, 700, 600, 500, 400, 300, 250]
WANT = {}
for p in LEV: WANT[('TMP', f'{p} mb')] = f't{p}'; WANT[('RH', f'{p} mb')] = f'rh{p}'
for p in (700, 600, 500): WANT[('GRLE', f'{p} mb')] = f'gr{p}'
for p in (925, 850, 700, 500, 300): WANT[('UGRD', f'{p} mb')] = f'u{p}'; WANT[('VGRD', f'{p} mb')] = f'v{p}'
S = 'surface'; G = 'above ground'; A = 'entire atmosphere'; AS = 'entire atmosphere (considered as a single layer)'
WANT.update({('VVEL', '850 mb'): 'w850', ('VVEL', '700 mb'): 'w700', ('VVEL', '500 mb'): 'w500', ('ABSV', '500 mb'): 'av500', ('HGT', '500 mb'): 'z500',
  ('PRMSL', 'mean sea level'): 'mslp', ('PRES', S): 'ps', ('TMP', S): 'skt', ('TMP', f'2 m {G}'): 't2', ('DPT', f'2 m {G}'): 'd2', ('UGRD', f'10 m {G}'): 'u10', ('VGRD', f'10 m {G}'): 'v10',
  ('CAPE', S): 'cape_s', ('CAPE', f'180-0 mb {G}'): 'cape_mu', ('CIN', S): 'cin_s', ('CIN', f'180-0 mb {G}'): 'cin_mu', ('CPRAT', S): 'cpr', ('PRATE', S): 'pr', ('PWAT', AS): 'pw',
  ('HPBL', S): 'hpbl', ('SOILW', '0-0.1 m below ground'): 'soilw', ('HLCY', f'3000-0 m {G}'): 'srh3', ('REFC', A): 'refc', ('SNOD', S): 'snod', ('GUST', S): 'gust', ('ACPCP', S): 'acp', ('4LFTX', S): 'li4', ('UGRD', f'80 m {G}'): 'u80', ('VGRD', f'80 m {G}'): 'v80'})
NAMES = list(dict.fromkeys(WANT.values()))
H = 'noaa-gfs-bdp-pds.s3.amazonaws.com'
R0, R1, W, E = 30, 171, 90, 121                      # rows 75 N..5 N; the last 90 columns (45 W..0.5 W) and the first 121 (0..60 E)
def get(path, rng=None, tries=6):
    for t in range(tries):
        try:
            c = getattr(TL, 'c', None)
            if c is None: c = TL.c = hc.HTTPConnection(H, timeout=40)
            c.request('GET', path, headers={'Range': f'bytes={rng[0]}-{rng[1]}'} if rng else {}); r = c.getresponse(); b = r.read()
            if r.status == 404: return None
            if r.status in (200, 206): return b
            raise OSError(r.status)
        except Exception:
            TL.c = None; time.sleep(.5 + 2 * t)
    return None
def index(path):
    idx = get(path + '.idx')
    return None if not idx else [l.split(':') for l in idx.decode().strip().split('\n')]
def fetch(run, f, ex, want=WANT):
    u = f'/gfs.{run:%Y%m%d}/{run:%H}/atmos/gfs.t{run:%H}z.pgrb2.0p50.f{f:03d}'; L = index(u)
    if not L: return None
    off = [int(l[1]) for l in L]; best = {}
    for i, l in enumerate(L):
        n = want.get((l[3], l[4]))
        if not n: continue
        if n in best and 'ave' not in l[5]: continue          # the average over the step wins over the instant
        best[n] = i
    jobs = []
    for n, i in sorted(best.items(), key=lambda x: x[1]):
        if jobs and jobs[-1][-1][1] == i - 1: jobs[-1].append((n, i))
        else: jobs.append([(n, i)])
    def one(j):
        a, b = off[j[0][1]], (off[j[-1][1] + 1] - 1 if j[-1][1] + 1 < len(off) else off[-1] + 10**7); d = get(u, (a, b))
        return [] if d is None else [(n, d[off[i] - a:(off[i + 1] - a if i + 1 < len(off) else None)]) for n, i in j]
    return [x for r in ex.map(one, jobs) for x in r]
def decode(msgs, names=None):
    import eccodes as ec
    names = names or NAMES; out = np.full((len(names), R1 - R0, W + E), np.nan, np.float32)
    for n, b in msgs:
        try: h = ec.codes_new_from_message(b); ec.codes_set(h, 'missingValue', 1e20); v = ec.codes_get_values(h).reshape(361, 720); ec.codes_release(h)
        except Exception: continue
        r = v[R0:R1]; a = np.concatenate([r[:, -W:], r[:, :E]], 1).astype(np.float32); a[a > 9e19] = np.nan; out[names.index(n)] = a
    return out
def steps(d): return [(d - timedelta(hours=12), 12), (d, 6), (d, 12), (d + timedelta(hours=12), 6)]
def low():
    try:
        import ctypes; ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)
    except Exception: pass
def main():
    low(); part, parts, out = int(sys.argv[1]), int(sys.argv[2]), Path('D:/TCM-NOVA/wide/gfs'); out.mkdir(exist_ok=True, parents=True)
    days = [datetime.strptime(p.stem, '%Y%m%d') for p in sorted(Path('D:/TCM-NOVA/europe/gfs').glob('*.npz'))]
    np.random.default_rng(7).shuffle(days); days = [d for d in days[part::parts] if not (out / f'{d:%Y%m%d}.npz').exists()]
    print(len(days), 'days,', len(NAMES), 'fields', flush=True); t0 = time.time()
    with cf.ThreadPoolExecutor(20) as ex, cf.ThreadPoolExecutor(3) as dx:
        def day(d):
            m = [fetch(r, f, ex) for r, f in steps(d)]
            if any(x is None or len(x) < len(NAMES) - 8 for x in m): return d, False
            a = np.stack([decode(x) for x in m]); tmp = out / f'{d:%Y%m%d}.part.npz'
            np.savez_compressed(tmp, a=a, names=np.array(NAMES)); os.replace(tmp, out / f'{d:%Y%m%d}.npz'); return d, True
        for k, (d, ok) in enumerate(dx.map(day, days)):
            if not ok: print('missing', d, flush=True)
            if k % 10 == 0: print(k, d.date(), round(time.time() - t0), 's', flush=True)
    print('finished', flush=True)
if __name__ == '__main__': main()

"""The wider map's learning set: for each half-degree cell and day (2021-2025, every fourth day or so, 434 days) the ingredients at 00, 06, 12
and 18 UTC, what is round about, the lightning of the days before, and whether WGLC has lightning there that day. All struck cells, and a share
of the rest, inside the live grid's area. One file a day in feat/ (so it can go on where it stopped), then joined: python -u feat_wide.py [join]"""
import sys, os, glob, time, numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
from datetime import datetime, timedelta, date
from scipy import ndimage
from nova.europe import ingredients as I, fields as F
try:
    import ctypes; ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)
except Exception: pass
D = 'D:/TCM-NOVA/wide/'; KEEP = .06; HITS_SOUTH = .5
os.makedirs(D + 'feat', exist_ok=True)
w = np.load(D + 'wglc/daily.npz'); dens = w['density'][:, ::-1]                         # rows north to south, like GFS's
g = dict(np.load(D + 'geo_train.npz')); lat, lon = g['lat'], g['lon']
c4 = lambda a: .25 * (a[..., :-1, :-1] + a[..., 1:, :-1] + a[..., :-1, 1:] + a[..., 1:, 1:])
d0 = date(2010, 1, 1)


def climate(y0=0, y1=4018):                                                            # 2010-2020: the days learned from come after
    doy = np.array([(d0 + timedelta(int(i))).timetuple().tm_yday for i in range(y0, y1)]); a = dens[y0:y1]
    a = np.minimum(a, np.nanpercentile(a[a > 0], 99)); out = np.zeros((24,) + a.shape[1:], np.float32)
    for m in range(24):                                                                # 24 half months, a bell of 20 days either side
        c = 365.25 * (m + .5) / 24; q = np.exp(-.5 * (((doy - c + 182.6) % 365.25 - 182.6) / 20) ** 2)
        out[m] = ndimage.gaussian_filter((a * q[:, None, None]).sum(0) / q.sum(), 1.2)
    return out


f = D + 'clim_2010_2020.npy'
cl = np.load(f) if os.path.exists(f) else climate(); np.save(f, cl)


def usual(d):
    x = d.timetuple().tm_yday / 365.25 * 24 - .5; i = int(np.floor(x)); q = x - i
    return np.log10(cl[i % 24] * (1 - q) + cl[(i + 1) % 24] * q + 1e-6)


R = 6371e3; dy = np.radians(.5) * R; dx = (np.radians(.5) * R * np.cos(np.radians(lat[::-1, :1]))).astype(np.float64)
S = lambda a: a[..., ::-1, :]                                                          # rows south to north
cx, cy = c4(g['x']), c4(g['y'])
inside = (cx > 700e3) & (cx < 7500e3) & (cy > -900e3) & (cy < 5800e3)
south = c4(lat) < 20
NAMES = list(I.NAMES) + list(F.DYN) + list(F.GEO) + list(F.SEASON)
EXTRA = ['w700', 'w500', 'cpr', 'rain3', 'rain5', 'rainx', 'cape3', 'cold3', 'coldx', 'cape_mu', 'cin_mu', 'hpbl', 'soilw', 'pw', 'w850', 'gust', 'acp', 'refc', 'snod']
LAGS = ['p1', 'p1w', 'p1n', 'p2', 'p2w', 'p2n', 'p3', 'p3w', 'p3n', 'p4', 'p4w', 'p4n']     # the lightning of 1 to 4 days before: here, wide, how much of the ground struck
cosg, sing = np.cos(g['gamma']), np.sin(g['gamma'])
geo = np.stack([c4(g[k]) for k in F.GEO[:-1]])
mean = lambda a, s: ndimage.uniform_filter(a, (0, s, s), mode='nearest')
big = lambda a, s: ndimage.maximum_filter(a, (1, s, s), mode='nearest')
t0 = time.time(); fs = sorted(glob.glob(D + 'gfs/????????.npz')); made = 0
if 'join' not in sys.argv:
    for n, p in enumerate(fs):
        d = datetime.strptime(os.path.basename(p)[:8], '%Y%m%d'); o = f'{D}feat/{d:%Y%m%d}.npz'
        if os.path.exists(o): continue
        q = np.load(p); a = q['a']; N = [str(k) for k in q['names']]; G = lambda k: a[:, N.index(k)]
        ing = np.load(D + f'ing/{d:%Y%m%d}.npy'); k = (d.date() - d0).days; y = dens[k]
        ps = G('ps') / 100; r2 = F.mixing(G('t2'), 100 * np.exp(17.67 * ((G('d2') - 273.15) / (G('d2') - 29.65) - (G('t2') - 273.15) / (G('t2') - 29.65))), ps)
        M = {u: S(G(u)) for u in ('u10', 'v10', 'u850', 'v850', 'u500', 'v500', 'u300', 'v300', 't850', 't500')}
        M['r850'] = S(F.mixing(G('t850'), G('rh850'), 850.)); M['r2'] = S(r2); M['mslp'] = S(G('mslp')) / 100
        M['f'] = S(2 * 7.292e-5 * np.sin(np.radians(lat))); M['tan'] = S(np.tan(np.radians(lat))) / R
        gE = S(g['gx'] * cosg - g['gy'] * sing); gN = S(g['gx'] * sing + g['gy'] * cosg)
        dyn = S(F.dynamics(M, gE, gN, dx, dy))
        sun = np.stack([F.sun(c4(lat), c4(lon), d + timedelta(hours=6 * t)) for t in range(4)])
        cell = np.concatenate([c4(ing), c4(dyn).transpose(1, 0, 2, 3), np.broadcast_to(geo, (4,) + geo.shape), np.broadcast_to(usual(d), (4, 1) + y.shape), sun], 1)
        ic = lambda nm: np.nan_to_num(c4(ing[:, I.NAMES.index(nm)]))
        r, cp, co = ic('precip'), np.sqrt(np.clip(ic('mu_cape'), 0, None)), np.sqrt(np.clip(ic('cape_cold'), 0, None))
        round_ = {'rain3': mean(r, 3), 'rain5': mean(r, 5), 'rainx': big(r, 3), 'cape3': mean(cp, 3), 'cold3': mean(co, 5), 'coldx': big(co, 3)}
        ex = np.stack([round_[e] if e in round_ else np.nan_to_num(c4(np.nan_to_num(G(e)))) for e in EXTRA], 1)
        lg = []
        for b in (1, 2, 3, 4):
            z = np.minimum(dens[k - b], .2)
            lg += [np.log10(ndimage.uniform_filter(z, s, mode='nearest') + 1e-5) for s in (3, 9)] + [ndimage.uniform_filter((z > 0).astype('f4'), 5, mode='nearest')]
        rng = np.random.default_rng(k); hit = (y > 0) & inside; u = rng.random(hit.shape)
        take = (hit & ((~south) | (u < HITS_SOUTH))) | (inside & ~hit & (u < KEEP)); j = np.flatnonzero(take.ravel())
        weight = np.where(hit, np.where(south, 1 / HITS_SOUTH, 1.), 1 / KEEP).ravel()[j].astype('f4')
        np.savez(o + '.tmp.npz', X=np.concatenate([cell, ex], 1).reshape(4, cell.shape[1] + len(EXTRA), -1)[:, :, j].transpose(2, 0, 1).astype('f4'),
                 L=np.stack(lg).reshape(len(lg), -1)[:, j].T.astype('f4'), Y=y.ravel()[j].astype('f4'), C=j.astype('i4'), W=weight, D=np.int32(k))
        os.replace(o + '.tmp.npz', o); made += 1
        if made % 20 == 0: print(made, d.date(), round(time.time() - t0), 's, share struck', round(float(hit.sum() / inside.sum()), 4), 'rows', len(j), flush=True)
    print('days made', made, round(time.time() - t0), 's', flush=True)
fs = sorted(glob.glob(D + 'feat/????????.npz'))
if len(fs) == 434:
    n = 0; sizes = []
    for p in fs:
        sizes.append(len(np.load(p)['Y']))
    n = sum(sizes); F_ = len(NAMES) + len(EXTRA); print('rows', n, 'numbers', F_, flush=True)
    X = np.lib.format.open_memmap(D + 'wide_X.npy', 'w+', np.float32, (n, 4, F_)); a = 0; rest = {k: [] for k in 'LYCW'}; DD = []
    for p, m in zip(fs, sizes):
        z = np.load(p); X[a:a + m] = z['X']; a += m
        for k in 'LYCW': rest[k].append(z[k])
        DD.append(np.full(m, int(z['D']), 'i4'))
    X.flush(); np.savez(D + 'wide_y.npz', D=np.concatenate(DD), names=NAMES + EXTRA, lags=LAGS, **{k: np.concatenate(v) for k, v in rest.items()})
    print('finished', round(time.time() - t0), 's', flush=True)

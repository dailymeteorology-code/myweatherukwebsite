"""nova/europe/ground.npz: the ground of the wide map (10 km), and how often lightning usually comes there, by place and half month. As static.npz of the first
map; the usual share of days from WGLC, 2010 to 2025, on the half-degree cells 74.75N.., 44.75W.."""
import numpy as np, os
from datetime import date, timedelta
from scipy import ndimage
D = 'D:/TCM-NOVA/wide/'; OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'nova', 'europe', 'ground.npz')
g = np.load(D + 'geo_live.npz'); cl = np.load(D + 'clim_2010_2020.npy'); print(cl.shape, cl.min(), cl.max())
dens = np.load(D + 'wglc/daily.npz')['density'][:, ::-1]; d0 = date(2010, 1, 1); n = dens.shape[0]; print('days', n, d0 + timedelta(n - 1), dens.shape)
doy = np.array([(d0 + timedelta(int(i))).timetuple().tm_yday for i in range(n)]); yr = np.array([(d0 + timedelta(int(i))).year for i in range(n)])
hit = dens > 0; print('share of cell days with lightning, by year', {int(y): round(float(hit[yr == y].mean()), 4) for y in np.unique(yr)})
fr = np.zeros((24,) + hit.shape[1:], np.float32)
for m in range(24):
    c = 365.25 * (m + .5) / 24; w = np.exp(-.5 * (((doy - c + 182.6) % 365.25 - 182.6) / 20) ** 2)
    k = np.flatnonzero(w > 1e-4); fr[m] = ndimage.gaussian_filter(np.tensordot(w[k].astype('f4'), hit[k].astype('f4'), 1) / w.sum(), 1.2)
print('usual share of days', fr.min(), fr.mean((1, 2)).round(3).tolist(), fr.max())
np.savez_compressed(OUT, h=np.round(g['h']).astype(np.int16), rough=np.round(g['rough']).astype(np.int16), land=np.round(np.clip(g['land'], 0, 1) * 250).astype(np.uint8),
    coast=np.round(np.clip(g['coast'], -3000, 3000)).astype(np.int16), rel=np.round(g['rel']).astype(np.int16), gx=g['gx'].astype(np.float16), gy=g['gy'].astype(np.float16),
    clim=(cl * 1000).astype(np.float16), freq=fr.astype(np.float16), first=np.array([74.75, -44.75], np.float32))
print(os.path.getsize(OUT) / 1e6, 'MB')
z = np.load(OUT); print('largest differences', {k: float(np.abs(z[k].astype('f4') / (250 if k == 'land' else 1) - g[k]).max()) for k in ('h', 'rough', 'land', 'rel', 'gx')})

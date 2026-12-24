"""The ground for the wider map (Iceland to the Sahel, the Atlantic to the Caspian): heights and roughness, land and sea, distance from the
coast, slopes, on the live 10 km grid and at the training points. Heights: Terrain Tiles on AWS (zoom 7). Land: DWD ICON-EU's own share where
it reaches, Natural Earth's coastline (1:10m, public domain) beyond, where much land lies below the sea and heights would mislead."""
import sys, os, json, time, numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy import ndimage
E, D = 'D:/TCM-NOVA/europe/', 'D:/TCM-NOVA/wide/'
X0, Y0, DX = 200e3, -1400e3, 2500.
NX, NY = 3120, 3080                                             # a fine 2.5 km sheet round the live grid (700..7500, -900..5800 km)
t0 = time.time()
up = Transformer.from_crs('EPSG:3857', 'EPSG:3035', always_xy=True)
ll = Transformer.from_crs('EPSG:4326', 'EPSG:3035', always_xy=True)


def heights():
    f = D + 'fine_h.npy'
    if os.path.exists(f):
        return np.load(f)
    n = 256 * 2 ** 7
    H = 20037508.342789244
    px = 2 * H / n
    s, c = np.zeros(NX * NY), np.zeros(NX * NY)
    tiles = sorted(os.listdir(E + 'dem'))
    for m, q in enumerate(tiles):
        x, y = map(int, q[:-4].split('_'))
        mx, my = -H + (x * 256 + np.arange(0, 257, 32)) * px, H - (y * 256 + np.arange(0, 257, 32)) * px        # is any of it on the sheet?
        ex, ey = up.transform(*np.meshgrid(mx, my))
        if not (np.isfinite(ex) & (ex > X0 - 1e5) & (ex < X0 + NX * DX + 1e5) & (ey > Y0 - 1e5) & (ey < Y0 + NY * DX + 1e5)).any():
            continue
        a = np.asarray(Image.open(E + 'dem/' + q).convert('RGB')).astype(np.float64)
        h = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
        # the projection is smooth: worked out on every eighth point and straight between them (within a few metres)
        k = np.arange(0, 257, 8)
        cx, cy = up.transform(*np.meshgrid(-H + (x * 256 + k) * px, H - (y * 256 + k) * px))
        at = np.meshgrid((np.arange(256) + .5) / 8, (np.arange(256) + .5) / 8, indexing='ij')
        ex, ey = (ndimage.map_coordinates(v, at, order=1) for v in (cx, cy))
        i, j = np.floor((ex - X0) / DX), np.floor((ey - Y0) / DX)
        ok = np.isfinite(i) & np.isfinite(j) & (i >= 0) & (i < NX) & (j >= 0) & (j < NY)
        if ok.any():
            k = (j[ok] * NX + i[ok]).astype(int)
            s += np.bincount(k, h[ok], NX * NY)
            c += np.bincount(k, minlength=NX * NY)
        if m % 400 == 0:
            print(m, 'of', len(tiles), round(time.time() - t0), 's', flush=True)
    a = np.where(c > 0, s / np.maximum(c, 1), np.nan).reshape(NY, NX).astype(np.float32)
    print('fine cells without a height', round(float(np.isnan(a).mean()), 4), flush=True)
    np.save(f, a)
    return a


def outline():
    """Land by Natural Earth's coastline: the share of each fine cell."""
    f = D + 'fine_outline.npy'
    if os.path.exists(f):
        return np.load(f)
    t = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'node_modules', 'world-atlas', 'land-10m.json')))
    (sx, sy), (tx, ty) = t['transform']['scale'], t['transform']['translate']
    arcs = [np.cumsum(np.array(a, float), 0) * [sx, sy] + [tx, ty] for a in t['arcs']]
    K = 2                                                       # drawn at twice the detail
    im = Image.new('L', (NX * K, NY * K), 0)
    dr = ImageDraw.Draw(im)
    ring = lambda ids: np.concatenate([(arcs[i] if i >= 0 else arcs[~i][::-1])[0 if k == 0 else 1:] for k, i in enumerate(ids)])      # noqa: E731
    n = 0
    geo = t['objects']['land']
    for g in geo.get('geometries', [geo]):
        for poly in (g['arcs'] if g['type'] == 'MultiPolygon' else [g['arcs']]):
            for hole, ids in enumerate(poly):
                r = ring(ids)
                x, y = ll.transform(r[:, 0], r[:, 1])
                q = np.stack([(x - X0) / DX * K, (Y0 + NY * DX - y) / DX * K], 1)
                q = q[np.isfinite(q).all(1)]
                if len(q) < 3 or q[:, 0].max() < 0 or q[:, 0].min() > NX * K or q[:, 1].max() < 0 or q[:, 1].min() > NY * K:
                    continue
                dr.polygon([tuple(p) for p in q], fill=0 if hole else 255)
                n += 1
    a = np.asarray(im, np.float32)[::-1].reshape(NY, K, NX, K).mean((1, 3)) / 255
    print(n, 'outlines;', round(float((a > .5).mean()), 3), 'of the sheet is land', flush=True)
    np.save(f, a)
    return a


h = heights()
land = outline()
old = np.load(E + 'fine_land.npy')                              # ICON-EU's own land share on the first map's sheet (1900.., 800.. km, the same 2.5 km cells)
oy, ox = int((800e3 - Y0) / DX), int((1900e3 - X0) / DX)
part = land[oy:oy + old.shape[0], ox:ox + old.shape[1]]
o = old[:part.shape[0], :part.shape[1]]
k = np.isfinite(o)
print('where both know: they agree for', round(float(((part >= .5) == (o >= .5))[k].mean()), 4), flush=True)
part[k] = o[k]
hh = np.where(np.isnan(h), 0, h)
L = land >= .5
H = np.where(L, np.maximum(hh, -450), 0.0).astype(np.float32)
H[~L] = np.where(land[~L] > .05, np.clip(hh[~L], 0, None), 0)
g = lambda a, km: ndimage.gaussian_filter(a.astype(np.float32), km * 1000 / DX)          # noqa: E731
F = {'h': g(H, 8), 'rough': np.sqrt(np.maximum(g(H * H, 15) - g(H, 15) ** 2, 0)), 'land': g(land, 10),
     'coast': (ndimage.distance_transform_edt(L) - ndimage.distance_transform_edt(~L)).astype(np.float32) * DX / 1000}      # km: + inland, - at sea
F['rel'] = F['h'] - g(H, 60)
F['gy'], F['gx'] = np.gradient(g(H, 15), DX)
print('made', round(time.time() - t0), 's', flush=True)


def sample(lo, la):
    x, y = ll.transform(lo, la)
    q = [(y - Y0) / DX - .5, (x - X0) / DX - .5]
    return {k: ndimage.map_coordinates(v, q, order=1, mode='nearest').astype(np.float32) for k, v in F.items()}


from nova.grid import Grid                                      # noqa: E402
G = Grid('wide10km', 'EPSG:3035', 700e3, -900e3, 10000., 680, 670)
lo, la = G.lonlat
np.savez_compressed(D + 'geo_live.npz', lat=la.astype(np.float32), lon=lo.astype(np.float32), **sample(lo, la))
la2, lo2 = np.arange(75, 4.9, -.5), np.arange(-45, 60.1, .5)    # the points of the learning days' weather
LO, LA = np.meshgrid(lo2, la2)
tr = sample(LO, LA)
a, b = ll.transform(LO, LA), ll.transform(LO, LA + .01)
tr['gamma'] = np.arctan2(b[0] - a[0], b[1] - a[1]).astype(np.float32)
tr['x'], tr['y'] = (v.astype(np.float32) for v in a)
np.savez_compressed(D + 'geo_train.npz', lat=LA.astype(np.float32), lon=LO.astype(np.float32), **tr)
print('map corners (lat, lon):', [(round(float(la[i, j]), 1), round(float(lo[i, j]), 1)) for i in (0, -1) for j in (0, 340, -1)])
live = dict(np.load(D + 'geo_live.npz'))
for k in ('h', 'rough', 'land', 'coast', 'rel', 'gx', 'gy'):
    print(k, live[k].shape, np.percentile(live[k], [0, 5, 50, 95, 100]).round(3))
if os.path.exists(E + 'geo_live.npz'):                          # against the first map's, where they overlap
    was = dict(np.load(E + 'geo_live.npz'))
    for k in ('h', 'rough', 'land', 'coast', 'rel', 'gx', 'gy'):
        p = live[k][220:220 + 420, 170:170 + 510]
        print('the first map\'s', k, 'differs by', np.round(np.percentile(np.abs(p - was[k]), [50, 99, 100]), 4), 'correlation', round(float(np.corrcoef(p.ravel(), was[k].ravel())[0, 1]), 5))
import matplotlib                                               # noqa: E402
matplotlib.use('Agg')
import matplotlib.pyplot as plt                                 # noqa: E402
fig, ax = plt.subplots(2, 3, figsize=(16, 11))
for a, k in zip(ax.flat, ('h', 'rough', 'land', 'coast', 'rel', 'gx')):
    lim = {'h': (0, 2500), 'rough': (0, 700), 'land': (0, 1), 'coast': (-600, 600), 'rel': (-500, 500), 'gx': (-.02, .02)}[k]
    im = a.imshow(live[k], origin='lower', cmap='terrain' if k in ('h', 'rough') else 'RdBu_r', vmin=lim[0], vmax=lim[1])
    a.set_title(k)
    plt.colorbar(im, ax=a, shrink=.7)
plt.tight_layout()
plt.savefig(D + 'geo.png', dpi=60)
print('finished', round(time.time() - t0), 's')

"""nova/europe/ground.npz once more, for the map that holds every place whose lightning the site shows (storm10km, 26 December 2026): geo_wide.py's method on a
sheet round the larger map, and make_ground.py's usual lightning as it was (its cells already reach from 45 W to 60 E). Heights: Terrain Tiles on AWS (zoom 7).
Land: DWD ICON-EU's own share where it reaches, Natural Earth's coastline (1:10m, public domain) beyond."""
import json
import os
import sys
import time

import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..'))
from nova.grid import Grid                                      # noqa: E402

E, OUT = 'D:/TCM-NOVA/europe/', sys.argv[1]                      # where to write it
G, WAS = Grid.get('storm10km'), Grid.get('wide10km')
KEYS = ('h', 'rough', 'land', 'coast', 'rel', 'gx', 'gy')
DX, ROUND = 2500., 500e3                                         # the fine sheet's cells, and how far it reaches beyond the map
X0, Y0 = G.x0 - ROUND, G.y0 - ROUND
NX, NY = int((G.nx * G.dx + 2 * ROUND) / DX), int((G.ny * G.dx + 2 * ROUND) / DX)
t0 = time.time()
up = Transformer.from_crs('EPSG:3857', 'EPSG:3035', always_xy=True)
ll = Transformer.from_crs('EPSG:4326', 'EPSG:3035', always_xy=True)
say = lambda *a: print(f'{time.time() - t0:5.0f} s', *a, flush=True)      # noqa: E731


def heights():
    H = 20037508.342789244
    px = 2 * H / (256 * 2 ** 7)
    s, c = np.zeros(NX * NY, np.float64), np.zeros(NX * NY, np.int32)
    tiles = sorted(os.listdir(E + 'dem'))
    for m, q in enumerate(tiles):
        x, y = map(int, q[:-4].split('_'))
        mx, my = -H + (x * 256 + np.arange(0, 257, 32)) * px, H - (y * 256 + np.arange(0, 257, 32)) * px
        ex, ey = up.transform(*np.meshgrid(mx, my))
        if not (np.isfinite(ex) & (ex > X0 - 1e5) & (ex < X0 + NX * DX + 1e5) & (ey > Y0 - 1e5) & (ey < Y0 + NY * DX + 1e5)).any():
            continue
        a = np.asarray(Image.open(E + 'dem/' + q).convert('RGB')).astype(np.float64)
        h = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
        k = np.arange(0, 257, 8)
        cx, cy = up.transform(*np.meshgrid(-H + (x * 256 + k) * px, H - (y * 256 + k) * px))
        at = np.meshgrid((np.arange(256) + .5) / 8, (np.arange(256) + .5) / 8, indexing='ij')
        ex, ey = (ndimage.map_coordinates(v, at, order=1) for v in (cx, cy))
        i, j = np.floor((ex - X0) / DX), np.floor((ey - Y0) / DX)
        ok = np.isfinite(i) & np.isfinite(j) & (i >= 0) & (i < NX) & (j >= 0) & (j < NY)
        if ok.any():
            np.add.at(s, k := (j[ok] * NX + i[ok]).astype(np.int64), h[ok])
            np.add.at(c, k, 1)
        if m % 400 == 0:
            say(m, 'of', len(tiles), 'tiles')
    return np.where(c > 0, s / np.maximum(c, 1), np.nan).reshape(NY, NX).astype(np.float32)


def outline():
    """Land by Natural Earth's coastline: the share of each fine cell."""
    t = json.load(open(os.path.join(HERE, '..', '..', '..', '..', 'node_modules', 'world-atlas', 'land-10m.json')))
    (sx, sy), (tx, ty) = t['transform']['scale'], t['transform']['translate']
    arcs = [np.cumsum(np.array(a, float), 0) * [sx, sy] + [tx, ty] for a in t['arcs']]
    K = 2                                                       # drawn at twice the detail
    im = Image.new('L', (NX * K, NY * K), 0)
    dr = ImageDraw.Draw(im)
    ring = lambda ids: np.concatenate([(arcs[i] if i >= 0 else arcs[~i][::-1])[0 if k == 0 else 1:] for k, i in enumerate(ids)])      # noqa: E731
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
    a = np.zeros((NY, NX), np.float32)
    b = np.asarray(im)[::-1]
    for i in range(K):
        for j in range(K):
            a += b[i::K, j::K]
    return a / (255 * K * K)


h = heights()
say('heights; without one', round(float(np.isnan(h).mean()), 4))
land = outline()
say('land', round(float((land > .5).mean()), 3), 'of the sheet')
old = np.load(E + 'fine_land.npy')                              # ICON-EU's own land share on the first map's sheet (1900.., 800.. km, the same 2.5 km cells)
oy, ox = int((800e3 - Y0) / DX), int((1900e3 - X0) / DX)
part = land[oy:oy + old.shape[0], ox:ox + old.shape[1]]
o = old[:part.shape[0], :part.shape[1]]
k = np.isfinite(o)
say('where both know they agree for', round(float(((part >= .5) == (o >= .5))[k].mean()), 4))
part[k] = o[k]
hh = np.where(np.isnan(h), 0, h)
del h
L = land >= .5
H = np.where(L, np.maximum(hh, -450), 0.0).astype(np.float32)
H[~L] = np.where(land[~L] > .05, np.clip(hh[~L], 0, None), 0)
del hh
g = lambda a, km: ndimage.gaussian_filter(a.astype(np.float32), km * 1000 / DX)          # noqa: E731
lo, la = G.lonlat
x, y = ll.transform(lo, la)
at = [(y - Y0) / DX - .5, (x - X0) / DX - .5]
F = {}


def take(k, v):
    F[k] = ndimage.map_coordinates(v, at, order=1, mode='nearest').astype(np.float32)
    say(k)


take('h', (h8 := g(H, 8)))
take('rel', h8 - g(H, 60))
del h8
h15 = g(H, 15)
take('rough', np.sqrt(np.maximum(g(H * H, 15) - h15 ** 2, 0)))
gy, gx = np.gradient(h15, DX)
take('gy', gy)
take('gx', gx)
del gy, gx, h15
take('land', g(land, 10))
take('coast', (ndimage.distance_transform_edt(L) - ndimage.distance_transform_edt(~L)).astype(np.float32) * DX / 1000)      # km: + inland, - at sea

was = np.load(os.path.join(HERE, '..', '..', 'nova', 'europe', 'ground.npz'))
c, r = round((WAS.x0 - G.x0) / G.dx), round((WAS.y0 - G.y0) / G.dx)
new = {'h': np.round(F['h']).astype(np.int16), 'rough': np.round(F['rough']).astype(np.int16), 'land': np.round(np.clip(F['land'], 0, 1) * 250).astype(np.uint8),
       'coast': np.round(np.clip(F['coast'], -3000, 3000)).astype(np.int16), 'rel': np.round(F['rel']).astype(np.int16),
       'gx': F['gx'].astype(np.float16), 'gy': F['gy'].astype(np.float16)}
for k in KEYS:
    d = np.abs(new[k][r:r + WAS.ny, c:c + WAS.nx].astype('f4') - was[k].astype('f4'))
    say(k, 'differs from the map before by', np.percentile(d, [50, 99, 99.9, 100]).round(4).tolist(), 'cells that differ at all', int((d > 0).sum()))
np.savez_compressed(OUT, **new, clim=was['clim'], freq=was['freq'], first=was['first'])
say(OUT, round(os.path.getsize(OUT) / 1e6, 2), 'MB')

"""The map round the UK grid (2 Jan 2027, the user: "make it so there is the map of Europe and no like weird blank area").

The models on the UK's 2 km grid end a little way into the sea and the continent; a wide window, or a tall phone, shows more than that. These are the
same maps (light, dark, land photo, city lights) carried on in the same projection, 1,600 km further west and east and 1,400 km further north and south,
one pixel to a cell, and the coastlines and borders for it. lib/modelAround.js draws them round the data. Written into public/maps/, part of the site.

    python tools/modeldata/around.py            (MODELDATA_DIR holds the terrain tiles and the NASA pictures, as for mdata/static.py)
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy import ndimage

sys.path.insert(0, str(Path(__file__).parent))
from mdata import static as S                                                                          # noqa: E402
from mdata.common import DX, NX, NY, PROJ, REPO, X0, Y_TOP                                             # noqa: E402

AX, AY = 800, 700                                                                                      # cells beyond the grid, each side
W, H = NX + 2 * AX, NY + 2 * AY
OUT = REPO / 'public' / 'maps'


def px(lon, lat):
    x, y = S.to_px(lon, lat)
    return x + AX, y + AY


def land():
    t, arcs = S.topo('land-10m.json')
    img = Image.new('L', (W * 2, H * 2), 0)
    dr = ImageDraw.Draw(img)
    for g in t['objects']['land']['geometries']:
        for poly in (g['arcs'] if g['type'] == 'MultiPolygon' else [g['arcs']]):
            for k, rr in enumerate(poly):
                ll = S.ring(arcs, rr)
                near = (ll[:, 0] > -75) & (ll[:, 0] < 75) & (ll[:, 1] > 18)
                if not near.any():
                    continue
                x, y = px(np.clip(ll[:, 0], -85, 85), np.clip(ll[:, 1], 5, 89))
                dr.polygon([(float(a) * 2, float(b) * 2) for a, b in zip(x, y)], fill=255 if k == 0 else 0)
    return np.asarray(img.resize((W, H), Image.BOX), np.float32) / 255


def lines():
    t, arcs = S.topo('countries-10m.json')
    use = {}
    for g in t['objects']['countries']['geometries']:
        polys = g['arcs'] if g['type'] == 'MultiPolygon' else [g['arcs']] if g['type'] == 'Polygon' else []
        for i in (i for poly in polys for rr in poly for i in rr):
            k = i if i >= 0 else ~i
            use[k] = use.get(k, 0) + 1
    out = {'coast': [], 'border': []}
    for k, n in use.items():
        ll = arcs[k]
        if not ((ll[:, 0] > -60) & (ll[:, 0] < 60) & (ll[:, 1] > 25)).any():
            continue
        x, y = px(ll[:, 0], ll[:, 1])
        on = (x > -3) & (x < W + 3) & (y > -3) & (y < H + 3)
        inner = (x > AX + 6) & (x < AX + NX - 6) & (y > AY + 6) & (y < AY + NY - 6)                   # inside the grid its own, finer lines are drawn
        if not (on & ~inner).any():
            continue
        x, y = S.thin(x - AX, y - AY, 1.1)
        if np.ptp(x) + np.ptp(y) < 3:
            continue                                                                                    # an islet
        out['border' if n >= 2 else 'coast'].append(np.round(np.c_[x, y].ravel(), 1).tolist())
    return out


def main():
    inv = Transformer.from_crs(PROJ, 'EPSG:4326', always_xy=True)
    xx, yy = np.meshgrid(X0 - DX / 2 + (np.arange(W) + 0.5 - AX) * DX, Y_TOP + DX / 2 - (np.arange(H) + 0.5 - AY) * DX)
    lon, lat = inv.transform(xx, yy)
    a = land()[..., None]
    h = S._terrain(lon, lat, 5)
    gy, gx = np.gradient(np.where(a[..., 0] > 0.5, np.maximum(h, 0), 0), DX)

    def relief(k, alt):
        s, asp, al = np.arctan(k * np.hypot(gx, gy)), np.arctan2(-gx, gy), np.deg2rad(alt)
        return (np.sin(al) * np.cos(s) + np.cos(al) * np.sin(s) * np.cos(np.deg2rad(315) - asp)) / np.sin(al)

    OUT.mkdir(parents=True, exist_ok=True)

    def save(rgb, name, q=82):
        Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).save(OUT / f'around-{name}.webp', quality=q, method=6)
    # the light map's own colours (mdata/static.py strata_basemap)
    sh = 0.78 + 0.34 * np.clip(relief(2.6, 40), 0.25, 1.35) / 1.35
    e, pk = np.clip(h / 900, 0, 1)[..., None], np.clip((h - 900) / 900, 0, 1)[..., None]
    lo, hi, top = np.array([203, 211, 205.]), np.array([220, 224, 218.]), np.array([238, 240, 238.])
    ground = ((lo * (1 - e) + hi * e) * (1 - pk) + top * pk) * sh[..., None]
    d = np.clip(np.log1p(np.clip(-h, 0, None) / 40) / np.log1p(100), 0, 1)[..., None]
    save((np.array([186, 209, 230.]) * (1 - d) + np.array([150, 183, 215.]) * d) * (1 - a) + ground * a, 'light')
    # the dark one's (basemap)
    sh, e = np.clip(relief(3.2, 42), 0.35, 1.35), np.clip(h / 1200, 0, 1)[..., None]
    save(np.array([14, 27, 42.]) * (1 - a) + np.array([58, 66, 76.]) * (1 + 0.35 * e) * sh[..., None] * a, 'dark', 80)
    # the land photo's and the city lights (styled_basemaps), from the wide grid's pictures
    S.NASA_BOX = (-180.0, -20.0, 180.0, 90.0)
    wide = S.STATIC / 'eu'
    day = S._sample(np.asarray(Image.open(wide / 'day_wide.jpg').convert('RGB'), np.float32), lon, lat)
    day = 255 * np.power(np.clip(day / 255, 0, 1), 0.82)
    g = day.mean(-1, keepdims=True)
    save(g + 1.18 * (day - g), 'photo', 78)
    save(S._sample(np.asarray(Image.open(wide / 'night_wide.jpg').convert('RGB'), np.float32), lon, lat).mean(-1), 'lights', 78)
    L = lines()
    (OUT / 'around-lines.json').write_text(json.dumps({'ax': AX, 'ay': AY, **L}, separators=(',', ':')), encoding='utf-8')
    for f in sorted(OUT.glob('around-*')):
        print(f.name, f.stat().st_size // 1024, 'KB')


if __name__ == '__main__':
    main()

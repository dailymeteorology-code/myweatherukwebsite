"""How much of each cell of the Met Office Global's grid is land, for the world's weather (mdata/world.py). Made once, by hand:

    python -m mdata.world_land <node_modules/world-atlas/land-10m.json>

From Natural Earth's 1:10 million land outline (public domain), drawn at six times the grid (about 2 km) and averaged. Written:
mdata/world_land.npz, `land`: uint8 per cent of each cell, rows from the south as the model's own (1920 x 2560). Antarctica (south of
60 S) is left out.
"""
import json
import sys
from pathlib import Path

import numpy as np

NY, NX, DLAT, DLON = 1920, 2560, 0.09375, 0.140625
FINE = 6
FILE = Path(__file__).with_name('world_land.npz')


def rings(topo):
    sx, sy = topo['transform']['scale']
    tx, ty = topo['transform']['translate']
    arcs = []
    for a in topo['arcs']:
        p = np.cumsum(np.asarray(a, dtype=np.int64), axis=0)
        arcs.append(np.column_stack([p[:, 0] * sx + tx, p[:, 1] * sy + ty]))
    def ring(ids):
        out = []
        for i in ids:
            pts = arcs[i] if i >= 0 else arcs[~i][::-1]
            out.append(pts if not out else pts[1:])
        return np.concatenate(out)
    for obj in topo['objects'].values():
        for g in obj.get('geometries', [obj]):
            polys = g['arcs'] if g['type'] == 'MultiPolygon' else [g['arcs']]
            for poly in polys:
                yield [ring(r) for r in poly]


def main(src):
    from PIL import Image, ImageDraw
    topo = json.loads(Path(src).read_text())
    W, H = NX * FINE, NY * FINE
    img = Image.new('L', (W, H), 0)
    d = ImageDraw.Draw(img)
    n = 0
    for poly in rings(topo):
        for k, r in enumerate(poly):
            lon, lat = r[:, 0].copy(), r[:, 1]
            jump = np.diff(lon)
            lon[1:] += np.cumsum(np.where(jump > 180, -360, np.where(jump < -180, 360, 0)))       # a ring over the date line, unrolled
            if abs(lon[-1] - lon[0]) > 180 or lat.max() < -60:
                continue                                                                          # Antarctica
            for off in (-360, 0, 360):
                x, y = (lon + off + 180) / DLON * FINE, (lat + 90) / DLAT * FINE
                if x.max() < 0 or x.min() > W:
                    continue
                d.polygon(list(zip(x.tolist(), y.tolist())), fill=0 if k else 255)
                n += 1
    a = np.asarray(img, dtype=np.float32).reshape(NY, FINE, NX, FINE).mean(axis=(1, 3)) / 255.0
    a[: int(30 / DLAT)] = 0
    land = np.where((a > 0) & (a < 0.01), 1, np.rint(a * 100)).astype(np.uint8)
    np.savez_compressed(FILE, land=land)
    print(f'{n} outlines; {(land > 0).sum()} cells with land, {(land >= 50).sum()} mostly land; {FILE.stat().st_size / 1e3:.0f} kB')


if __name__ == '__main__':
    main(sys.argv[1])

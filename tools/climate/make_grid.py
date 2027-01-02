"""Makes server/climate/grid.bin.gz: the Met Office's 1991-2020 monthly averages on 2 km squares of the UK.

Run once (it only changes when the averages do):  python tools/climate/make_grid.py

Everything is published openly by the Met Office (Open Government Licence v3.0) and read from its open data service:
mean temperature and rainfall on 2 km squares, highs and lows on 12 km squares. The highs and lows are brought to 2 km
by what they differ from the mean temperature, which varies smoothly, added to the 2 km mean. Every square also gets
its climate district, its country and its place in the site's day record (tools/dayrecord/cells.npz).

The file, gzipped: a header's length (uint32), the header (JSON), then for n squares in order of their place on the
National Grid: uint32 place (row * width + column, north first), int32 row in the day record (-1: none), int16
averages [mean, high, low, rain][12 months][n], uint8 district (1-10), uint8 country (1-4, 0 unknown).
"""
import gzip
import json
import struct
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from scipy.interpolate import griddata
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'modeldata'))
from mdata.common import NX, NY  # noqa: E402
from mdata.now import to_grid  # noqa: E402

SERVICE = 'https://services.arcgis.com/Lq3V5RFuTBC9I7kv/arcgis/rest/services/'
MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split()
DISTRICTS = ['England_SE_and_Central_S', 'England_SW_and_S_Wales', 'East_Anglia', 'Midlands', 'England_E_and_NE',
             'England_NW_and_N_Wales', 'Scotland_N', 'Scotland_E', 'Scotland_W', 'Northern_Ireland']


def ask(layer, **more):
    q = {'where': '1=1', 'f': 'json', 'outSR': 27700, **more}
    for turn in range(5):
        try:
            with urllib.request.urlopen(SERVICE + layer + '/query?' + urllib.parse.urlencode(q), timeout=60) as r:
                out = json.load(r)
            if 'error' not in out:
                return out
        except OSError:
            pass
        time.sleep(2 + 3 * turn)
    raise SystemExit(f'{layer} is not answering')


def squares(layer, stem):
    """[[east, north, Jan, ..., Dec], ...] for every square of a layer."""
    n, fields = ask(layer, returnCountOnly='true')['count'], [stem + m for m in MONTHS]

    def page(at):
        r = ask(layer, outFields=','.join(fields), returnGeometry='false', returnCentroid='true', resultOffset=at, resultRecordCount=1000, orderByFields='OBJECTID')
        return [[x['centroid']['x'], x['centroid']['y']] + [x['attributes'][k] for k in fields] for x in r['features']]
    with ThreadPoolExecutor(4) as pool:
        a = np.array([row for p in pool.map(page, range(0, n, 1000)) for row in p], float)
    return a[np.lexsort((a[:, 0], -a[:, 1]))]


def lonlat(e_, n_):
    """Longitude and latitude from the National Grid."""
    a, b, f0, la0, lo0, n0, e0 = 6377563.396, 6356256.909, 0.9996012717, np.radians(49), np.radians(-2), -100000, 400000
    e2, n = 1 - b * b / a / a, (a - b) / (a + b)

    def arc(la):
        p, q = la - la0, la + la0
        return b * f0 * ((1 + n + 1.25 * n**2 + 1.25 * n**3) * p - (3 * n + 3 * n**2 + 2.625 * n**3) * np.sin(p) * np.cos(q)
                         + 1.875 * (n**2 + n**3) * np.sin(2 * p) * np.cos(2 * q) - 35 / 24 * n**3 * np.sin(3 * p) * np.cos(3 * q))
    la = la0 + (n_ - n0) / (a * f0)
    for _ in range(8):
        la = la + (n_ - n0 - arc(la)) / (a * f0)
    s, t, c, d = np.sin(la), np.tan(la), 1 / np.cos(la), e_ - e0
    nu, rho = a * f0 / np.sqrt(1 - e2 * s * s), a * f0 * (1 - e2) / (1 - e2 * s * s) ** 1.5
    h = nu / rho - 1
    lat = la - t / (2 * rho * nu) * d**2 + t / (24 * rho * nu**3) * (5 + 3 * t**2 + h - 9 * t * t * h) * d**4 - t / (720 * rho * nu**5) * (61 + 90 * t * t + 45 * t**4) * d**6
    lon = lo0 + c / nu * d - c / (6 * nu**3) * (nu / rho + 2 * t * t) * d**3 + c / (120 * nu**5) * (5 + 28 * t * t + 24 * t**4) * d**5
    return np.degrees(lon), np.degrees(lat)


def finer(coarse, mean, xy):
    """12 km averages on the 2 km squares: their difference from the mean temperature, spread smoothly, added to it."""
    p, out = coarse[:, :2], np.empty_like(mean)
    near = cKDTree(p).query(xy)[1]
    inside = np.abs(xy - p[near]).max(1) <= 6001
    for m in range(12):
        s, k = np.zeros(len(p)), np.zeros(len(p))
        np.add.at(s, near[inside], mean[inside, m])
        np.add.at(k, near[inside], 1)
        ok = k > 6
        d = coarse[ok, 2 + m] - s[ok] / k[ok]
        f = griddata(p[ok], d, xy)
        far = np.isnan(f)
        f[far] = griddata(p[ok], d, xy[far], method='nearest')
        out[:, m] = mean[:, m] + f
    return out


def main():
    tas, rain = squares('Monthly_Temperature_Observations_1991_2020/FeatureServer/0', 'tas'), squares('Monthly_Precipitation_Observations_1991_2020/FeatureServer/0', 'pr')
    assert np.abs(tas[:, :2] - rain[:, :2]).max() < 1
    xy = np.round(tas[:, :2])
    mean, wet = tas[:, 2:], rain[:, 2:]
    high = finer(squares('Monthly_Max_Temperature_Observations_1991_2020/FeatureServer/8', 'tmax'), mean, xy)
    low = finer(squares('Monthly_Min_Temperature_Observations_1991_2020/FeatureServer/6', 'tmin'), mean, xy)
    # each square's row in the day record: the nearest of the four of its cells around the middle
    c = np.load(ROOT / 'tools' / 'dayrecord' / 'cells.npz')
    cells, country, district = (c[k] for k in ('cells', 'country', 'district'))
    at = np.full(NX * NY, -1, np.int64)
    at[cells] = np.arange(len(cells))
    gx, gy = to_grid(*lonlat(xy[:, 0], xy[:, 1]))
    x0, y0 = np.floor(gx).astype(int), np.floor(gy).astype(int)
    fx, fy = gx - x0, gy - y0
    rows = np.stack([at[(y0 + j) * NX + x0 + i] for j in (0, 1) for i in (0, 1)], 1)
    w = np.where(rows < 0, 0, np.stack([(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy], 1))
    near = np.where(w.sum(1) == 0, -1, rows[np.arange(len(rows)), w.argmax(1)])
    di, co = np.where(near >= 0, district[near], 0), np.where(near >= 0, country[near], 0)
    ok = di > 0
    di[~ok] = di[ok][cKDTree(xy[ok]).query(xy[~ok])[1]]
    ix, iy = ((xy[:, 0] - xy[:, 0].min()) / 2000).round().astype(int), ((xy[:, 1].max() - xy[:, 1]) / 2000).round().astype(int)
    gw, gh = int(ix.max() + 1), int(iy.max() + 1)
    idx = iy * gw + ix
    o = np.argsort(idx)
    head = {'v': 1, 'n': len(o), 'gw': gw, 'gh': gh, 'west': int(xy[:, 0].min() - 1000), 'north': int(xy[:, 1].max() + 1000), 'cell': 2000, 'districts': DISTRICTS,
            'countries': ['England', 'Wales', 'Scotland', 'Northern_Ireland'], 'fields': ['mean', 'high', 'low', 'rain'], 'scale': [100, 100, 100, 10],
            'source': 'Met Office monthly climate averages 1991-2020 (HadUK-Grid), 2 km and 12 km, Open Government Licence v3.0'}
    h = json.dumps(head).encode()
    h += b' ' * (-(len(h)) % 4)
    body = struct.pack('<I', len(h)) + h + idx[o].astype('<u4').tobytes() + near[o].astype('<i4').tobytes()
    body += b''.join(np.round(a[o].T * s).astype('<i2').tobytes() for a, s in ((mean, 100), (high, 100), (low, 100), (wet, 10)))
    body += di[o].astype('u1').tobytes() + co[o].astype('u1').tobytes()
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'server' / 'climate' / 'grid.bin.gz'
    out.write_bytes(gzip.compress(body, 9, mtime=0))
    print(f'{len(o)} squares, {gw} x {gh}, {out.stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()

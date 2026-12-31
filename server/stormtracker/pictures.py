"""The storm seen from above, every ten minutes (30 Dec 2026).

  python pictures.py DIR LIVE [most]      what is new, `most` pictures at the most; LIVE: Model Data's folder of live radar

For each ten minutes a view 70 degrees wide round where the storm was then (track.json):
  sat/<time>.webp    Meteosat's GeoColour picture (EUMETSAT: daylight in colour, clouds by their warmth at night)
  wide/<time>.webp   the same over the North Atlantic, the UK and Europe, always the same place, for the last six hours: the live stream's, whose whole
                     screen it fills (31 Dec 2026, the user: "not 1 half is a live satellite and the other has no satellite data")
  rain/<time>.png    what is falling, one code a pixel (nova's radar_type: 0 dry, 1 + 63 x kind + level, 255 not known): the Met Office's radar with its
                     kinds of precipitation wherever it sees, and beyond it the rate EUMETSAT works out from the satellite (H SAF h40b). The two are never
                     mixed in a pixel, and the page says which is which.
  frames.json        [{t, box: [west, south, east, north], sat, wide: its own box, rain, radar}]; radar: whether the radar sees anything within reach of the storm

The service gives some old picture when it is not told a time (30 Dec 2026), so each request names one that the service itself lists."""
from __future__ import annotations

import concurrent.futures as cf
import gzip
import io
import json
import math
import os
import re
import struct
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
for p in ('tools/tcm-nova', 'tools/modeldata'):
    sys.path.insert(0, str(HERE.parents[1] / p))
from nova.io_aws import get  # noqa: E402
from mdata.common import GRIDS  # noqa: E402

WMS = 'https://view.eumetsat.int/geoserver'
SAT, FALL = 'mtg_fd:rgb_geocolour', 'mtg_fd:h40b'
W, H, HALF = 2048, 1290, 35
WIDE, WW, WH = [-48, 25, 50, 70], 2600, 1953              # its north-west corner is as far as the satellite sees
STEP = timedelta(minutes=10)
FULL, LONG = 6, 48                                        # hours with every picture, hours with one an hour
R = 6378137.0
MOVED = 250                                               # km: a picture taken round a place that proved this wrong is taken again
REACH = 750                                               # km: the storm's own rain, for "is it in the radar's range"
#: the colours of EUMETSAT's picture of the rate, and the middle of what each stands for (mm an hour)
CLASSES = {0xccffcc: 1, 0x99e699: 3, 0x66cc66: 5.5, 0x33b333: 8.5, 0x3399cc: 12.5, 0x3366ff: 17.5, 0x0000ff: 22.5, 0x6600cc: 27.5, 0x9933cc: 35, 0xcc0099: 45, 0x800080: 60}
UK = GRIDS['uk']                                         # the live radar's grid
LAEA = '+proj=laea +lat_0={lat0} +lon_0={lon0} +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs'


def at(s):
    return datetime.strptime(s, '%Y-%m-%dT%H:%MZ').replace(tzinfo=timezone.utc)


def stamp(t):
    return f'{t:%Y%m%dT%H%M}'


def level(rate):
    """A rate of rain as its code (derived.typed_rate's)."""
    return 1 + int(np.clip(np.rint(62 * math.log(max(rate, .05) / .05) / math.log(128 / .05)), 0, 62))


def put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + '.tmp')
    tmp.write_bytes(data if isinstance(data, bytes) else data.encode('utf-8'))
    os.replace(tmp, path)


def mx(lo):
    return math.radians(lo) * R


def my(la):
    return math.log(math.tan(math.pi / 4 + math.radians(la) / 2)) * R


def lat_of(y):
    return np.degrees(2 * np.arctan(np.exp(y / R)) - np.pi / 2)


def view(la, lo):
    """The picture round a place: [west, south, east, north] in degrees (its sides in the map's own projection are W to H)."""
    half, y = mx(HALF) * H / W, my(la)
    return [round(lo - HALF, 3), round(float(lat_of(y - half)), 4), round(lo + HALF, 3), round(float(lat_of(y + half)), 4)]


def newest(layer):
    txt = get(f'{WMS}/{layer.replace(":", "/")}/wms?service=WMS&version=1.3.0&request=GetCapabilities', tries=3, timeout=30).decode('utf8', 'replace')
    m = re.search(r'<Dimension name="time"[^>]*>([^<]+)</Dimension>', txt)
    spec = m.group(1).strip().split(',')[-1].split('/')
    return datetime.fromisoformat(spec[1 if len(spec) > 1 else 0].replace('Z', '+00:00'))


def picture(layer, box, t, kind, w=W, h=H):
    b = f'{mx(box[0]):.1f},{my(box[1]):.1f},{mx(box[2]):.1f},{my(box[3]):.1f}'
    raw = get(f'{WMS}/wms?service=WMS&version=1.3.0&request=GetMap&layers={layer}&styles=&crs=EPSG:3857&bbox={b}&width={w}&height={h}'
              f'&format=image/{kind}&transparent={"true" if kind == "png" else "false"}&time={t:%Y-%m-%dT%H:%M}:00.000Z', tries=3, timeout=60)
    if raw[:1] == b'<' or raw[:5] == b'<?xml':
        raise RuntimeError(re.sub(rb'<[^>]+>|\s+', b' ', raw)[:160].decode('utf8', 'replace').strip())
    im = Image.open(io.BytesIO(raw))
    im.load()
    return im


def falling(im):
    """The satellite's rate as codes, from the colours of its picture."""
    a = np.asarray(im.convert('RGBA')).astype(np.int32)
    names = np.array([[c >> 16, c >> 8 & 255, c & 255] for c in CLASSES])
    codes = np.array([level(r) for r in CLASSES.values()], 'u1')
    out = np.zeros(a.shape[:2], 'u1')
    j, i = np.nonzero(a[..., 3] >= 128)
    if len(j):
        out[j, i] = codes[((a[j, i, None, :3] - names[None]) ** 2).sum(2).argmin(1)]
    return out


def radar_file(live, t):
    """The radar with its kinds at a time: one of its own images, or one worked out between two."""
    for d in ('radar_type', 'radar_type_mid'):
        got = sorted((live / d).glob(f'{stamp(t)}*.bin'))
        if got:
            return got[-1]
    return None


def seen(path, box):
    """(rows, columns, codes) of the picture's pixels that the radar covers."""
    from pyproj import Transformer
    b = gzip.open(path).read()
    n = struct.unpack('<I', b[:4])[0]
    head = json.loads(b[4:4 + n])
    grid = UK
    q = np.frombuffer(b, 'u1', head['nx'] * head['ny'], 4 + n).reshape(head['ny'], head['nx'])
    lon = box[0] + (np.arange(W) + .5) / W * (box[2] - box[0])
    lat = lat_of(my(box[3]) - (np.arange(H) + .5) / H * (my(box[3]) - my(box[1])))
    ii, jj = np.nonzero((lon > -20) & (lon < 14))[0], np.nonzero((lat > 45) & (lat < 64))[0]
    if not len(ii) or not len(jj):
        return None
    lo, la = np.meshgrid(lon[ii], lat[jj])
    x, y = Transformer.from_crs('EPSG:4326', LAEA.format(**grid), always_xy=True).transform(lo, la)
    dx = grid['dx'] * head['k']
    c = np.floor((x - (grid['x0'] - grid['dx'] / 2)) / dx).astype(int)
    r = np.floor(((grid['y_top'] + grid['dx'] / 2) - y) / dx).astype(int)
    ok = (c >= 0) & (r >= 0) & (c < head['nx']) & (r < head['ny'])
    v = np.where(ok, q[np.clip(r, 0, head['ny'] - 1), np.clip(c, 0, head['nx'] - 1)], 255)
    a, b = np.nonzero(v != 255)
    return jj[a], ii[b], v[a, b]


def away(la, lo, la2, lo2):
    a, b = math.radians(la), np.radians(la2)
    return 6371 * np.arccos(np.clip(math.sin(a) * np.sin(b) + math.cos(a) * np.cos(b) * np.cos(np.radians(lo2 - lo)), -1, 1))


def main(folder, live, most):
    track = json.loads((folder / 'track.json').read_text())
    pts = [(at(p['t']), p['lat'], p['lon']) for p in track['track']]
    f = folder / 'frames.json'
    have = {}
    if f.exists():
        have = {r['t']: r for r in json.loads(f.read_text()) if r.get('storm') == track['storm']}

    def place(t):
        for a, b in zip(pts, pts[1:]):
            if a[0] <= t <= b[0]:
                w = (t - a[0]) / (b[0] - a[0])
                return a[1] + w * (b[1] - a[1]), a[2] + w * (b[2] - a[2])
        return None

    wrong = [k for k, r in have.items() if (p := place(at(k))) and away(*r['at'], *p) > MOVED]
    if wrong:                                             # away with them before the new ones take their names
        for k in wrong:
            del have[k]
        put(f, json.dumps([have[k] for k in sorted(have)]))
        print(f'{len(wrong)} pictures were not round the storm: taken again', file=sys.stderr)

    with cf.ThreadPoolExecutor(2) as ex:
        sat, fall = ex.map(newest, (SAT, FALL))
    now = datetime.now(timezone.utc)
    want, t = [], sat
    while t > now - timedelta(hours=LONG) and t >= pts[0][0]:
        if t > now - timedelta(hours=FULL) or t.minute == 0:
            want.append(t)
        t -= STEP
    todo = []
    for t in want:
        r = have.get(f'{t:%Y-%m-%dT%H:%MZ}')
        if place(t) and (not r or not r['sat'] or (not r['rain'] and t <= fall and t > now - timedelta(hours=3))
                         or (not r.get('wide') and t > now - timedelta(hours=FULL))):
            todo.append(t)

    def one(t):
        key = f'{t:%Y-%m-%dT%H:%MZ}'
        r = have.get(key)
        la, lo = place(t)
        if not r:
            r = dict(t=key, storm=track['storm'], box=view(la, lo), at=[round(la, 3), round(lo, 3)], sat=0, rain=0, radar=0)
        try:
            if not r['sat']:
                b = io.BytesIO()
                picture(SAT, r['box'], t, 'jpeg').convert('RGB').save(b, 'WEBP', quality=68, method=4)
                put(folder / 'sat' / f'{stamp(t)}.webp', b.getvalue())
                r['sat'] = 1
            if not r.get('wide') and t > now - timedelta(hours=FULL):
                b = io.BytesIO()
                picture(SAT, WIDE, t, 'jpeg', WW, WH).convert('RGB').save(b, 'WEBP', quality=70, method=4)
                put(folder / 'wide' / f'{stamp(t)}.webp', b.getvalue())
                r['wide'] = WIDE
            if not r['rain'] and t <= fall:
                q = falling(picture(FALL, r['box'], t, 'png'))
                g = radar_file(live, t)
                s = seen(g, r['box']) if g else None
                if s and len(s[0]):
                    q[s[0], s[1]] = s[2]
                    b = r['box']
                    la2 = lat_of(my(b[3]) - (s[0][::97] + .5) / H * (my(b[3]) - my(b[1])))
                    r['radar'] = int((away(*r['at'], la2, b[0] + (s[1][::97] + .5) / W * (b[2] - b[0])) < REACH).any())
                o = io.BytesIO()
                Image.fromarray(q, 'L').save(o, 'PNG', optimize=True)
                put(folder / 'rain' / f'{stamp(t)}.png', o.getvalue())
                r['rain'] = 1
        except Exception as e:                            # noqa: BLE001  (the other pictures go on)
            print(f'{key}: {e}', file=sys.stderr)
        return r

    made = 0
    with cf.ThreadPoolExecutor(2) as ex:
        for r in ex.map(one, todo[:most]):
            if r['sat']:
                have[r['t']] = r
                made += 1
    keep = {f'{t:%Y-%m-%dT%H:%MZ}' for t in want}
    rows = [have[k] for k in sorted(have) if k in keep]
    put(f, json.dumps(rows))
    names = {stamp(at(r['t'])) for r in rows}
    for r in rows:
        if r.get('wide') and at(r['t']) <= now - timedelta(hours=FULL + 1):
            r['wide'] = 0
            (folder / 'wide' / f"{stamp(at(r['t']))}.webp").unlink(missing_ok=True)
    put(f, json.dumps(rows))
    for d in ('sat', 'rain', 'wide'):
        for p in (folder / d).glob('*T*.*'):
            if p.stem[:13] not in names and not p.name.endswith('.tmp'):
                p.unlink(missing_ok=True)
    print(json.dumps(dict(made=made, left=max(0, len(todo) - most), newest=rows[-1]['t'] if rows else None, frames=len(rows))))


if __name__ == '__main__':
    main(Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 else 6)

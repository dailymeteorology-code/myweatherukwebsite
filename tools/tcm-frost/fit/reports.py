"""What airports reported falling, and the times worth asking a model about.

    python reports.py europe 20240115 20240119 ...   Europe's airports on those days: METAR/<day>.npz
    python reports.py britain                        uk/*.csv, one file an airport of Britain and Ireland, as numbers: uk.npz, uk_times.npy
    python reports.py pick                           the times with most snow or sleet at Europe's airports: picked.npy

All of it out of Iowa State University's archive of public METARs, one small request at a time. FROST_FIT names the folder of the fit;
stations.json there lists Europe's airports (id, latitude, longitude, height, country). METAR names the folder of their reports.
"""
from __future__ import annotations

import csv
import io
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

FIT = Path(os.environ['FROST_FIT'])
METAR = Path(os.environ.get('METAR', FIT / 'metar'))
DAY0 = datetime(2024, 12, 1)                            # uk.npz counts its minutes from here
ASK = ('https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?data=tmpf&data=dwpf&data=sknt&data=gust&data=mslp&data=p01i&data=wxcodes'
       '&tz=Etc/UTC&format=onlycomma&latlon=no&missing=empty&trace=0.0001&direct=no&report_type=3&report_type=4')
HOME = ('GB', 'IE', 'IM', 'JE', 'GG')


def kinds(wx):
    """0 nothing falling, 1 rain or drizzle, 2 sleet (rain and snow together, or ice pellets), 3 snow (grains and soft hail too),
    4 freezing rain, for each report's weather codes. Showers in sight and weather of the past hour do not count."""
    u, i = np.unique(wx, return_inverse=True)
    k = np.zeros(len(u), int)
    for n, s in enumerate(u):
        j = ' '.join(p for p in s.split() if not p.startswith(('VC', 'RE')))
        snow = bool(re.search('SN|SG|GS|IC', j)) and not re.search(r'(BL|DR)SN', j)
        rain, freezing = bool(re.search('RA|DZ|UP', j)), bool(re.search('FZ(RA|DZ|UP)', j))
        k[n] = 4 if freezing else 2 if (snow and rain) or 'PL' in j else 3 if snow else 1 if rain else 0
    return k[i]


def europe(days):
    """(station, minute of the day, C, dew point C, wind m/s, gust m/s, hPa, mm) and the weather codes of a day's reports."""
    E = json.load(open(FIT / 'stations.json'))
    number = {s[0]: i for i, s in enumerate(E)}

    def num(s):
        try:
            return float(s)
        except ValueError:
            return np.nan
    METAR.mkdir(parents=True, exist_ok=True)
    for day in days:
        f, d = METAR / f'{day}.npz', datetime.strptime(day, '%Y%m%d')
        if f.exists():
            continue
        e, rows, codes = d + timedelta(days=1), [], []
        for g in range(4):                                # four groups of about 264 airports
            url = (ASK + f'&year1={d.year}&month1={d.month}&day1={d.day}&year2={e.year}&month2={e.month}&day2={e.day}'
                   + ''.join('&station=' + s[0] for s in E[g::4]))
            for k in range(6):
                try:
                    text = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'research-client'}), timeout=120).read().decode('ascii', 'replace')
                    break
                except Exception as x:                    # noqa: BLE001
                    print(day, g, repr(x)[:90], flush=True)
                    time.sleep((45 if '429' in repr(x) else 10) * (k + 1))
            else:
                break
            for r in csv.reader(io.StringIO(text)):
                if len(r) >= 9 and r[0] in number:
                    t = (datetime.strptime(r[1], '%Y-%m-%d %H:%M') - d).total_seconds() / 60
                    rows.append((number[r[0]], t, (num(r[2]) - 32) / 1.8, (num(r[3]) - 32) / 1.8, num(r[4]) * .5144, num(r[5]) * .5144, num(r[6]), num(r[7]) * 25.4))
                    codes.append(r[8])
            time.sleep(1.5)
        else:
            np.savez_compressed(f, a=np.array(rows, np.float32), wx=np.array(codes))
            print(day, len(rows), 'reports', flush=True)


def britain():
    st, when, wx, names = [], [], [], []
    for f in sorted((FIT / 'uk').glob('*.csv')):
        first = True
        for r in csv.reader(line for line in open(f, encoding='utf-8', errors='replace') if not line.startswith('#')):
            if r[0] == 'station' or len(r) < 5:
                continue
            if first:
                names.append((r[0], float(r[3]), float(r[2])))
                first = False
            st.append(len(names) - 1)
            when.append(r[1])
            wx.append(r[4])
    u, i = np.unique(when, return_inverse=True)
    minute = np.array([(datetime.strptime(x, '%Y-%m-%d %H:%M') - DAY0).total_seconds() / 60 for x in u])[i]
    k, st = kinds(np.array(wx)), np.array(st)
    np.savez(FIT / 'uk.npz', st=st, min=minute, kind=k, name=np.array([n[0] for n in names]), lat=np.array([n[1] for n in names]), lon=np.array([n[2] for n in names]))
    t, on = np.rint(minute / 180).astype(int), k >= 2
    at, n = np.unique(np.unique(np.stack([t[on], st[on]]), axis=1)[0], return_counts=True)
    np.save(FIT / 'uk_times.npy', np.stack([at * 180, n], 1))
    print(len(st), 'reports', np.bincount(k, minlength=5), '; three-hourly times with snow or sleet somewhere', len(at), ', at four airports or more', int((n >= 4).sum()))


def pick(most=230):
    E = json.load(open(FIT / 'stations.json'))
    home, out = np.array([s[4] in HOME for s in E]), []
    for f in sorted(METAR.glob('20*.npz')):
        if f.stem < '20240301':                          # ECMWF's open data at 0.25 degrees begins in February 2024
            continue
        z = np.load(f)
        a, k = z['a'], kinds(z['wx'])
        if len(a):
            s = a[:, 0].astype(int)
            for t in range(4):
                on = (np.abs(a[:, 1] - 360 * t) <= 90) & (k >= 2)
                out.append((int(f.stem), t * 6, len(np.unique(s[on])), len(np.unique(s[on & home[s]]))))
    o = np.array(out)
    i = np.argsort(-(o[:, 2] + 12 * o[:, 3]))[:most]     # one British or Irish airport counts as much as a dozen others
    np.save(FIT / 'picked.npy', o[i])
    print('picked', len(i), 'of', len(o), 'times')


if __name__ == '__main__':
    {'europe': lambda: europe(sys.argv[2:]), 'britain': britain, 'pick': pick}[sys.argv[1]]()

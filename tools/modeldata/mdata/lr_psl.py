"""NOAA PSL's data files, read by byte range (25 Dec 2026).

PSL's data service (psl.noaa.gov/thredds, OPeNDAP) comes and goes, and when it is down it does not refuse, it says
nothing: on 24 and 25 December 2026 that left the sea-temperature page without its observed weeks, held the MJO
forecast a run back and kept the long-range job waiting for about 45 minutes every time it ran. The files behind the
service are also on PSL's download machine (downloads.psl.noaa.gov), which answers byte ranges, and they are ordinary
NetCDF-4 (HDF5), so h5py can read them through a small file object that fetches only the blocks it is asked for: a day
of the 0.25-degree sea temperatures is about 1.5 MB, a month of the tropical OLR about 2 MB.

    with open_file('noaa.oisst.v2.highres/sst.day.mean.2026.nc') as h: h['sst'][-1]
    dap(url, 'olr.olr[17500:17522][75:104][0:359]')     the same answer as the OPeNDAP service gives, flat, float64
    ntime(url)                                          how many times the file holds

The missing values of these files are -9.96921e36; dap() hands them on as they are, as the service does (its users
check for them); field() gives NaN.
"""
from __future__ import annotations

import contextlib
import io
import re
import threading
import time
import urllib.request

import numpy as np

FILES = 'https://downloads.psl.noaa.gov/Datasets'
SERVICE = 'https://psl.noaa.gov/thredds/dodsC/Datasets'
_LOCK = threading.RLock()                                 # HDF5 is one-at-a-time in any case
QUIET = 900                                               # seconds a machine that did not answer is left alone
_silent = {}                                              # machine -> when it last failed every try


def is_down(url):
    """True when that machine left every try unanswered a short while ago: no use waiting for it again."""
    return time.time() - _silent.get(url.split('/')[2], -1e9) < QUIET


def note_down(url, e):
    """Remember a machine that gave no answer (an answer with an error code is an answer)."""
    if getattr(e, 'code', None) is None:
        _silent[url.split('/')[2]] = time.time()


class HttpFile(io.RawIOBase):
    """A file on a web server as a seekable file: whole blocks fetched as they are needed, the newest 24 MB kept."""

    def __init__(self, url, block=1 << 17, timeout=40, tries=3, keep=24e6):
        super().__init__()
        self.url, self.block, self.timeout, self.tries, self.keep = url, block, timeout, tries, int(keep // block)
        self.pos, self.cache, self.got = 0, {}, 0
        with self._ask('bytes=0-0') as r:
            self.size = int(r.headers['Content-Range'].split('/')[1])
            r.read()

    def _ask(self, rng):
        last = None
        if is_down(self.url):
            raise OSError(f'{self.url}: no answer a short while ago')
        for i in range(self.tries):
            try:
                return urllib.request.urlopen(urllib.request.Request(self.url, headers={'Range': rng, 'User-Agent': 'python-urllib/3'}), timeout=self.timeout)
            except Exception as e:                        # noqa: BLE001
                last = e
                if getattr(e, 'code', 0) in (403, 404):
                    break
                time.sleep(1 + 3 * i)
        note_down(self.url, last)
        raise OSError(f'{self.url}: {last}')

    def _fetch(self, a, b):
        for i in range(self.tries):
            try:
                with self._ask(f'bytes={a}-{b - 1}') as r:
                    d = r.read()
                if len(d) == b - a:
                    self.got += len(d)
                    return d
            except OSError:
                if i == self.tries - 1:
                    raise
            time.sleep(1 + 2 * i)
        raise OSError(f'{self.url}: a short answer')

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos

    def readinto(self, buf):
        n = min(len(buf), self.size - self.pos)
        if n <= 0:
            return 0
        a, b, bl = self.pos, self.pos + n, self.block
        k0, k1 = a // bl, (b - 1) // bl
        k = k0
        while k <= k1:                                    # each run of blocks not held yet, in one request
            if k in self.cache:
                k += 1
                continue
            j = k
            while j + 1 <= k1 and j + 1 not in self.cache:
                j += 1
            d = self._fetch(k * bl, min((j + 1) * bl, self.size))
            for q in range(k, j + 1):
                self.cache[q] = d[(q - k) * bl:(q - k + 1) * bl]
            k = j + 1
        whole = b''.join(self.cache[q] for q in range(k0, k1 + 1))
        buf[:n] = whole[a - k0 * bl:a - k0 * bl + n]
        while len(self.cache) > self.keep:
            del self.cache[next(iter(self.cache))]
        self.pos += n
        return n


@contextlib.contextmanager
def open_file(path, **kw):
    """An HDF5 file of PSL's, open for reading (one at a time)."""
    import h5py
    url = path if path.startswith('http') else f'{FILES}/{path}'
    with _LOCK:
        f = HttpFile(url, **kw)
        try:
            h = h5py.File(f, 'r')
            try:
                yield h
            finally:
                h.close()
        finally:
            f.close()


def field(h, var, ix):
    """h[var][ix] in its own units, NaN where missing."""
    x = h[var]
    a = np.asarray(x[ix], np.float64)
    bad = np.abs(a) > 1e30
    for k in ('missing_value', '_FillValue'):
        if k in x.attrs:
            bad |= a == float(np.ravel(x.attrs[k])[0])
    sf = float(np.ravel(x.attrs.get('scale_factor', [1.0]))[0])
    ao = float(np.ravel(x.attrs.get('add_offset', [0.0]))[0])
    return np.where(bad, np.nan, a * sf + ao)


def _path(url):
    return url.split('/Datasets/', 1)[1]


def ntime(url):
    with open_file(_path(url)) as h:
        return int(h['time'].shape[0])


def dap(url, ce):
    """An OPeNDAP constraint ("olr.olr[a:b][c:d][e]", "time[a:b]", "level[0:16]") answered from the file."""
    m = re.fullmatch(r'(\w+)(?:\.\w+)?((?:\[\d+(?::\d+)?\])+)', ce)
    if not m:
        raise ValueError(f'not understood: {ce}')
    ix = tuple(slice(int(a), int(b or a) + 1) for a, b in re.findall(r'\[(\d+)(?::(\d+))?\]', m[2]))
    with open_file(_path(url)) as h:
        x = h[m[1]]
        if len(ix) != x.ndim or any(s.stop > n for s, n in zip(ix, x.shape)):
            raise IndexError(f'{ce} outside {x.shape}')
        return np.asarray(x[ix], np.float64).ravel()

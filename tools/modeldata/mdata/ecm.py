"""ECMWF's open files, from whichever copy answers first (30 Dec 2026, the user: "I just want the real data put onto the page as soon as possible,
as soon as it comes out").

A run is released in one go: the 12 UTC run of 30 December 2026 was whole in AWS's copy 41 seconds after it came out and in Google's after 2 min 15 s.
AWS's refuses half to nine in ten of the questions for data (503), at once; Google's answers all it has. A layer used to stay with the copy its step's
index came from, and that one was asked eight times with ever longer waits: with AWS's, a step that Google had by then held its layer up for a minute
and a half. Now every part of a file is asked of both in turn, one short question each, with a short wait between the rounds, until one of them
gives it. An old run is all there or not at all: it is asked for as before."""
from __future__ import annotations

import concurrent.futures as cf
import random
import time
import urllib.request
from datetime import datetime, timedelta, timezone

from nova.io_aws import UA, _read, ecmwf_index, fetch_ranges, get

HOSTS = ('https://storage.googleapis.com/ecmwf-open-data', 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com')
PATIENCE = 120.0                      # seconds a new run's file is waited for
FIRST_WAITS = (0.0, 0.4, 0.8, 1.2)    # between the first rounds; 2 s from then on
NEW = timedelta(hours=9)


def is_new(run):
    return datetime.now(timezone.utc) - run < NEW


def once(url, rng=None, timeout=15):
    """One question, no second try and no wait."""
    h = dict(UA, Range=f'bytes={rng[0]}-{rng[1]}') if rng else dict(UA)
    t0 = time.time()
    with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout) as r:
        return _read(r, t0) if rng else r.read()


def _rounds():
    waited, i = 0.0, 0
    while waited < PATIENCE:
        w = FIRST_WAITS[i] if i < len(FIRST_WAITS) else 2.0
        w = min(w, PATIENCE - waited)
        if w:
            time.sleep(w * random.uniform(0.75, 1.0))              # not all of them in the same moment
        waited, i = waited + w, i + 1
        yield


def _first_of(urls, rng, check):
    last = None
    for _ in _rounds():
        for url in urls:
            try:
                got = once(url, rng)
                if check(got):
                    return got, url
            except Exception as e:                                 # noqa: BLE001  (not there yet, or refused)
                last = e
    raise FileNotFoundError(f'{urls[0].rsplit("/", 1)[-1]}: {last}')


def index(run, base):
    """The list of a file's fields. `base(host)`: the file's address there, without its ending."""
    if is_new(run):
        txt, _ = _first_of([base(h) + '.index' for h in HOSTS], None, lambda b: b.strip())
        return ecmwf_index(txt.decode())
    last = None
    for h in HOSTS:
        try:
            txt = get(base(h) + '.index', tries=2, timeout=10).decode()
            if txt.strip():
                return ecmwf_index(txt)
        except Exception as e:                                     # noqa: BLE001
            last = e
    raise FileNotFoundError(f'{base(HOSTS[0]).rsplit("/", 1)[-1]}: {last}')


def pieces(run, base, ranges, workers=12):
    """These parts of a file, [(first byte, last byte, key)] -> {key: bytes}."""
    if not is_new(run):
        last = None
        for h in HOSTS:
            try:
                return fetch_ranges(base(h) + '.grib2', ranges, gap=0, workers=workers)
            except Exception as e:                                 # noqa: BLE001
                last = e
        raise last
    urls = [base(h) + '.grib2' for h in HOSTS]

    def one(r):
        return r[2], _first_of(urls, (r[0], r[1]), lambda b: len(b) == r[1] - r[0] + 1)[0]
    if len(ranges) == 1:
        return dict([one(ranges[0])])
    with cf.ThreadPoolExecutor(max(1, min(workers, len(ranges)))) as ex:
        return dict(ex.map(one, ranges))

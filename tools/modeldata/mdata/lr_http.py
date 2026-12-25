"""Small reads over connections that stay open (25 Dec 2026).

The long-range job reads thousands of small pieces of NOAA's files: an index of 40 kB, then a field of 100 to 300 kB.
nova.io_aws.get opens a new connection for each of them, and most of the time goes on the opening. Here every thread
keeps its connection to each server and uses it again.

    get(url)            the whole file          get(url, (a, b))   bytes a..b (b None: to the end)
                        a transfer that only trickles is given up after 20 s (longer for a big one) and asked again
    Missing             raised at once for "not there" (403, 404); anything else is asked again, a little later each time
"""
from __future__ import annotations

import http.client
import ssl
import threading
import time
import urllib.parse

_L = threading.local()
_TLS = ssl.create_default_context()


class Missing(OSError):
    """The server says the file is not there."""


def _connection(scheme, host, fresh, timeout):
    held = _L.__dict__.setdefault('held', {})
    c = held.get(host)
    if c is None or fresh:
        if c is not None:
            c.close()
        c = held[host] = (http.client.HTTPSConnection(host, timeout=timeout, context=_TLS) if scheme == 'https'
                          else http.client.HTTPConnection(host, timeout=timeout))
    return c


def _body(r, t0):
    n = r.getheader('Content-Length')
    end = t0 + 20 + (int(n) / 4e5 if n else 120)
    parts, size = [], 0
    while True:
        b = r.read(1 << 17)
        if not b:
            break
        parts.append(b)
        size += len(b)
        if time.time() > end and (n is None or size < int(n)):
            raise OSError(f'only {size} bytes in {time.time() - t0:.0f} s')
    if n is not None and size != int(n):
        raise OSError(f'{size} of {n} bytes')
    return b''.join(parts)


def get(url, rng=None, tries=5, timeout=30):
    u = urllib.parse.urlsplit(url)
    head = {'User-Agent': 'python-http.client/3'}
    if rng:
        head['Range'] = f'bytes={rng[0]}-{"" if rng[1] is None else rng[1]}'
    last = None
    for i in range(tries):
        try:
            t0 = time.time()
            c = _connection(u.scheme, u.netloc, i > 0, timeout)
            c.request('GET', u.path + (f'?{u.query}' if u.query else ''), headers=head)
            r = c.getresponse()
            b = _body(r, t0)
            if r.status in (200, 206):
                return b
            if r.status in (403, 404):
                raise Missing(f'HTTP {r.status}: {url}')
            last = OSError(f'HTTP {r.status}')
        except Missing:
            raise
        except (OSError, http.client.HTTPException) as e:
            last = e
        time.sleep(min(20, (0.2 if i == 0 else 1.5) * 2 ** i))
    raise OSError(f'{url}: {last}')

"""Europe, the Atlantic and North Africa from the WGLC daily lightning record (WWLLN; Kaplan & Lau, CC BY 4.0, zenodo 20277101), by byte range: 0.5 deg, 2010-2025."""
import os
s = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'wglc.py')).read().split("for k,v in h.items()")[0].replace('B=1<<20', 'B=1<<18').replace('>300', '>3000'); exec(s)
d = h['density']; print('density', d.shape, 'chunks', d.chunks, d.dtype, d.compression, 'file', round(size / 1e6), 'MB', flush=True)
lat, lon = h['lat'][:], h['lon'][:]; iy = np.where((lat > 4.9) & (lat < 75.1))[0]; ix = np.where((lon > -45.1) & (lon < 60.1))[0]
print('lat', lat[iy[0]], lat[iy[-1]], len(iy), 'lon', lon[ix[0]], lon[ix[-1]], len(ix), flush=True)
out = np.zeros((d.shape[0], len(iy), len(ix)), np.float32); t0 = time.time()
for a in range(0, d.shape[0], 120):
    out[a:a + 120] = d[a:a + 120, iy[0]:iy[-1] + 1, ix[0]:ix[-1] + 1]
    if a % 600 == 0: print(a, round(time.time() - t0), 's', f.n, 'blocks', flush=True)
np.savez_compressed('D:/TCM-NOVA/wide/wglc/daily.npz', density=out, lat=lat[iy], lon=lon[ix], time=h['time'][:], units=str(h['time'].attrs['units']))
print('done', flush=True); os._exit(0)

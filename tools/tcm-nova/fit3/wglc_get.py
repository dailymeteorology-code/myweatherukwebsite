import re
s=open('wglc.py').read().split("for k,v in h.items()")[0]
s=s.replace('B=1<<20','B=1<<18').replace('>300','>1500')
exec(s)
lat,lon=h['lat'][:],h['lon'][:]; d=h['density']
iy=np.where((lat>48.9)&(lat<61.6))[0]; ix=np.where((lon>-13.1)&(lon<4.1))[0]
out=np.zeros((5844,len(iy),len(ix)),np.float32)
t0=time.time()
for a in range(0,5844,120):
    out[a:a+120]=d[a:a+120, iy[0]:iy[-1]+1, ix[0]:ix[-1]+1]
    if a%1200==0: print(a,round(time.time()-t0),f.n,flush=True)
np.savez_compressed('D:/TCM-NOVA/winter/wglc/uk_daily.npz',density=out,lat=lat[iy],lon=lon[ix],time=h['time'][:],units=str(h['time'].attrs['units']))
print('done',flush=True); import os; os._exit(0)

"""GFS 0.5 deg around the UK for the low-CAPE study: python gfs_get.py START END OUT [winter|all] (NOAA AWS, byte ranges)."""
import sys, time, urllib.request as ur, numpy as np, concurrent.futures as cf, multiprocessing as mp, os
from datetime import datetime, timedelta
from pathlib import Path
import http.client as hc, threading
TL=threading.local()
LEV=[1000,925,850,700,600,500,400,300,250]
LA=(47.0,63.0); LO=(-16.0,6.0)
WANT={}
for p in LEV: WANT[('TMP',f'{p} mb')]=f't{p}'; WANT[('RH',f'{p} mb')]=f'rh{p}'
for p in (700,600,500): WANT[('GRLE',f'{p} mb')]=f'gr{p}'
WANT.update({('UGRD','500 mb'):'u500',('VGRD','500 mb'):'v500',('VVEL','700 mb'):'w700',('PRES','surface'):'ps',('TMP','surface'):'skt',
 ('TMP','2 m above ground'):'t2',('DPT','2 m above ground'):'d2',('UGRD','10 m above ground'):'u10',('VGRD','10 m above ground'):'v10',
 ('CAPE','surface'):'cape_s',('CAPE','180-0 mb above ground'):'cape_mu',('CPRAT','surface'):'cpr',('PRATE','surface'):'pr'})
NAMES=list(dict.fromkeys(WANT.values()))
B='http://noaa-gfs-bdp-pds.s3.amazonaws.com'
def get(u,rng=None,tries=5):
    for t in range(tries):
        try:
            c=getattr(TL,'c',None)
            if c is None: c=TL.c=hc.HTTPConnection('noaa-gfs-bdp-pds.s3.amazonaws.com',timeout=40)
            c.request('GET',u[len(B):],headers={'Range':f'bytes={rng[0]}-{rng[1]}'} if rng else {}); r=c.getresponse(); b=r.read()
            if r.status==404: return None
            if r.status in (200,206): return b
            raise OSError(r.status)
        except Exception as e:
            TL.c=None; time.sleep(.5+2*t)
    return None
def fetch(run,f,ex):
    u=f'{B}/gfs.{run:%Y%m%d}/{run:%H}/atmos/gfs.t{run:%H}z.pgrb2.0p50.f{f:03d}'
    idx=get(u+'.idx')
    if not idx: return None
    L=[l.split(':') for l in idx.decode().strip().split('\n')]; off=[int(l[1]) for l in L]
    best={}
    for i,l in enumerate(L):
        n=WANT.get((l[3],l[4]))
        if not n: continue
        ave='ave' in l[5]
        if n in best and not ave: continue          # the average over the step wins over the instant
        best[n]=i
    jobs=[]
    for n,i in sorted(best.items(),key=lambda x:x[1]):
        if jobs and jobs[-1][1][-1][1]==i-1: jobs[-1][1].append((n,i))
        else: jobs.append((None,[(n,i)]))
    def one(j):
        a,b=off[j[1][0][1]], (off[j[1][-1][1]+1]-1 if j[1][-1][1]+1<len(off) else off[-1]+10**7)
        d=get(u,(a,b)); 
        if d is None: return []
        return [(n,d[off[i]-a:(off[i+1]-a if i+1<len(off) else None)]) for n,i in j[1]]
    return [x for r in ex.map(one,jobs) for x in r]
def decode(msgs):
    import eccodes as ec
    out=np.full((len(NAMES),33,45),np.nan,np.float32)
    for n,b in msgs:
        try:
            h=ec.codes_new_from_message(b); v=ec.codes_get_values(h).reshape(361,720); ec.codes_release(h)
        except Exception: continue
        # row 0 = 90N; lon 0..359.5
        r=v[54:87]; a=np.concatenate([r[:,-32:],r[:,:13]],1)   # 63N..47N, 16W..6E
        out[NAMES.index(n)]=a
    return out
def steps(d):     # valid 00,06,12,18 of day d: short leads from the two main runs
    return [(d-timedelta(hours=12),12),(d-timedelta(hours=0),6),(d,12),(d+timedelta(hours=12),6)]
def low():
    try:
        import ctypes; ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(),0x4000)
    except Exception: pass
def main():
    low(); s,e,out=datetime.fromisoformat(sys.argv[1]),datetime.fromisoformat(sys.argv[2]),Path(sys.argv[3]); out.mkdir(exist_ok=True,parents=True)
    days=[]; d=s
    while d<=e:
        if (d.month>=10 or d.month<=3) or d.toordinal()%6==0: days.append(d)
        d+=timedelta(days=1)
    days=[d for d in days if not (out/f'{d:%Y%m%d}.npz').exists()]
    print(len(days),'days',flush=True); t0=time.time()
    with mp.Pool(1,initializer=low) as pool, cf.ThreadPoolExecutor(32) as ex, cf.ThreadPoolExecutor(4) as dx:
        def day(d):
            m=[fetch(r,f,ex) for r,f in steps(d)]
            if any(x is None or len(x)<len(NAMES)-6 for x in m): return d,False
            a=np.stack(pool.map(decode,m)); np.savez_compressed(out/f'{d:%Y%m%d}.npz',a=a); return d,True
        for k,(d,ok) in enumerate(dx.map(day,days)):
            if not ok: print('missing',d,flush=True)
            if k%20==0: print(k,d.date(),round(time.time()-t0),'s',flush=True)
    print('finished',flush=True)
if __name__=='__main__': main()

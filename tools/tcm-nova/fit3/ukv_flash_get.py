"""The UKV's own lightning and hail, hour by hour, on an 8 km grid round the UK (Met Office on AWS, open data).
python ukv_flash_get.py OUT START END CYCLES(h,h,..) LEAD0 LEAD1 VARS(l,h)   -> OUT/<cycle>.npz: fl (mean flashes/km2/h), fa (share of 2 km cells with any), ha (mean mm/h), hs (share >= 0.01 mm/h)"""
import sys, io, time, os, threading, http.client as hc, numpy as np, concurrent.futures as cf, multiprocessing as mp
from datetime import datetime, timedelta
from pathlib import Path
HOST='met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com'; PRE='/uk-deterministic-2km/'
NAME={'l':'lightning_flash_accumulation-PT01H','h':'hail_fall_accumulation-PT01H'}
EX=10; NY,NX=157+2*EX,117+2*EX; X0,Y0=-230000+1000-4000-8000*EX,1000-4000-8000*EX      # blocks centred on NOVA's thinned cells
TL=threading.local(); MAP={}
def blocks():
    if 'k' not in MAP:
        from pyproj import Transformer
        x=-1158000+2000*np.arange(1042); y=-1036000+2000*np.arange(970); X,Y=np.meshgrid(x,y)
        tr=Transformer.from_crs('+proj=laea +lat_0=54.9 +lon_0=-2.5 +a=6378137 +b=6356752.31414036 +units=m','EPSG:27700',always_xy=True); e,n=tr.transform(X,Y)
        i=((n-Y0)//8000).astype(int); j=((e-X0)//8000).astype(int); ok=(i>=0)&(i<NY)&(j>=0)&(j<NX)
        r=np.where(ok.any(1))[0]; c=np.where(ok.any(0))[0]; s=(slice(r[0],r[-1]+1),slice(c[0],c[-1]+1)); k=np.where(ok,i*NX+j,NY*NX)[s]
        MAP['k']=k.ravel(); MAP['s']=s; MAP['n']=np.maximum(np.bincount(MAP['k'],minlength=NY*NX+1)[:-1],1)
    return MAP
def get(path):
    for t in range(5):
        try:
            c=getattr(TL,'c',None)
            if c is None: c=TL.c=hc.HTTPConnection(HOST,timeout=40)
            c.request('GET',path); r=c.getresponse(); b=r.read()
            if r.status==404: return None
            if r.status==200: return b
            raise OSError(r.status)
        except Exception: TL.c=None; time.sleep(.4+1.5*t)
    return None
def agg(b,scale,thr):
    import h5py
    M=blocks()
    with h5py.File(io.BytesIO(b),'r') as h:
        v=next(v for k,v in h.items() if getattr(v,'ndim',0)==2 and 'bnds' not in k); a=v[M['s']]
    a=np.nan_to_num(a.ravel())*scale; f=lambda w:(np.bincount(M['k'],w,minlength=NY*NX+1)[:-1]/M['n']).reshape(NY,NX).astype(np.float16)
    return f(a),f((a>=thr).astype(np.float32))
def cycle(job):
    out,c,l0,l1,vs=job; f=Path(out)/f'{c:%Y%m%d%H}.npz'
    if f.exists(): return 0
    L=list(range(l0,l1+1)); jobs=[(v,l) for v in vs for l in L]
    url=lambda v,l:f'{PRE}{c:%Y%m%dT%H%MZ}/{c+timedelta(hours=l):%Y%m%dT%H%MZ}-PT{l:04d}H00M-{NAME[v]}.nc'
    first=get(url(vs[0],l0))
    if first is None: return -1
    with cf.ThreadPoolExecutor(14) as ex: R=dict(zip(jobs,ex.map(lambda j:get(url(*j)),jobs)))
    A={}
    for v in vs:
        p,q=('fl','fa') if v=='l' else ('ha','hs'); a=np.full((len(L),NY,NX),np.nan,np.float16); b=a.copy()
        for i,l in enumerate(L):
            if R[(v,l)]:
                try: a[i],b[i]=agg(R[(v,l)],1e6 if v=='l' else 1e3,1e-9 if v=='l' else .01)
                except Exception: pass
        A[p],A[q]=a,b
    np.savez_compressed(f,lead=L,**A); return 1
def low():
    try:
        import ctypes; ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(),0x4000)
    except Exception: pass
if __name__=='__main__':
    out,s,e,cy,l0,l1,vs=sys.argv[1:8]; os.makedirs(out,exist_ok=True); d,e=datetime.fromisoformat(s),datetime.fromisoformat(e); J=[]
    while d<=e:
        J+=[(out,d+timedelta(hours=int(h)),int(l0),int(l1),vs) for h in cy.split(',')]; d+=timedelta(days=1)
    t=time.time(); n=miss=0
    with mp.Pool(5,initializer=low) as p:
        for r in p.imap_unordered(cycle,J):
            n+=1; miss+=r==-1
            if n%40==0: print(n,'of',len(J),'missing',miss,round(time.time()-t),'s',flush=True)
    print('finished',n,'missing',miss,round(time.time()-t),'s',flush=True)

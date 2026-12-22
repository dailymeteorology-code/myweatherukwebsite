"""Training table, second version: the ingredients, the whole temperature and humidity profile, every day of 2021-2025 there is. Two processes."""
import sys; sys.path[:0]=['.','..']
import numpy as np, gfs_get as G, glob, os, time, multiprocessing as mp; from datetime import date
SP='D:/TCM-NOVA/winter/work/s1v2/'
z=np.load('D:/TCM-NOVA/winter/wglc/uk_daily.npz'); la,lo=z['lat'],z['lon']; keep=la<61; iy=np.where(keep)[0]
glat=63-0.5*np.arange(33); glon=-16+0.5*np.arange(45); gi=np.array([np.argmin(abs(glat-(v+.25))) for v in la[iy]]); gj=np.array([np.argmin(abs(glon-(v-.25))) for v in lo])
def one(f):
    from nova import nova3 as N3, lowcape as L
    b=os.path.basename(f)[:8]; o=SP+b+'.npy'
    if os.path.exists(o): return b
    try: a=np.load(f)['a']
    except Exception: return None
    c=0.25*(a[...,gi[:,None],gj]+a[...,gi[:,None]+1,gj]+a[...,gi[:,None],gj+1]+a[...,gi[:,None]+1,gj+1]); g=lambda k:c[:,G.NAMES.index(k)]
    I=np.stack([g(f't{p}') for p in L.STD]+[np.clip(g(f'rh{p}'),1,100) for p in L.STD]+[g('ps')/100,g('t2'),g('d2'),g('skt'),g('u10'),g('v10'),g('u500'),g('v500'),g('pr')*3600])
    F=N3.features_of(I); np.save(o,F.astype(np.float16)); return b                       # (names, 4 times, lat, lon)
if __name__=='__main__':
    G.low(); os.makedirs(SP,exist_ok=True); fs=sorted(glob.glob('D:/TCM-NOVA/winter/gfs/2*.npz')); t=time.time()
    with mp.Pool(3,initializer=G.low) as p: r=list(p.imap_unordered(one,fs,chunksize=8))
    print(sum(x is not None for x in r),'days',round(time.time()-t),'s')

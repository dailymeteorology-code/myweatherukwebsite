"""GFS 0.5 deg for the NOVA runs of autumn 2026: cycles 06Z and 18Z (what the 15Z and 03Z runs used), one npz a cycle."""
import sys; sys.path[:0]=['.','..']
import gfs_get as G, numpy as np, concurrent.futures as cf, multiprocessing as mp, time
from datetime import datetime, timedelta
from pathlib import Path
OUT=Path(sys.argv[1]); F=[9+l for l in list(range(0,25,3))+list(range(30,97,6))]
def main():
    G.low(); OUT.mkdir(exist_ok=True,parents=True); cyc=[]; d=datetime(2026,10,18,18)
    while d<=datetime(2026,12,21,18): cyc.append(d); d+=timedelta(hours=12)
    cyc=[c for c in cyc if not (OUT/f'{c:%Y%m%d%H}.npz').exists()]; t0=time.time(); print(len(cyc),flush=True)
    with mp.Pool(1,initializer=G.low) as pool, cf.ThreadPoolExecutor(24) as ex, cf.ThreadPoolExecutor(6) as fx:
        for k,c in enumerate(cyc):
            m=list(fx.map(lambda f:G.fetch(c,f,ex),F)); ok=[i for i,x in enumerate(m) if x]
            a=np.full((len(F),len(G.NAMES),33,45),np.nan,np.float32)
            for i,v in zip(ok,pool.map(G.decode,[m[i] for i in ok])): a[i]=v
            np.savez_compressed(OUT/f'{c:%Y%m%d%H}.npz',a=a,f=F)
            if k%10==0: print(k,c,len(ok),round(time.time()-t0),flush=True)
    print('finished',flush=True)
if __name__=='__main__': main()

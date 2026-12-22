import sys; sys.path[:0]=['.','..']
import numpy as np, glob, os, multiprocessing as mp; from datetime import datetime,timedelta,timezone
SP='D:/TCM-NOVA/winter/work/'
def one(f):
    from combine import gfs_index
    b=os.path.basename(f); z=np.load(SP+'pairs/'+b); init=datetime.fromisoformat(str(z['init'])).astimezone(timezone.utc); q=init-timedelta(hours=4); cyc=q.replace(hour=q.hour//6*6); g=np.load(SP+f'gfs26/{cyc:%Y%m%d%H}.npz'); F=g['f'].astype(float); S=gfs_index(g['a'],F); fh=(z['vt']-cyc.timestamp())/3600; ok=[i for i,h in enumerate(fh) if F[0]-1.51<=h<=F[-1]+1.51]; out=[]
    for i in ok: h=np.clip(fh[i],F[0],F[-1]); k=int(np.clip(np.searchsorted(F,h)-1,0,len(F)-2)); w=(h-F[k])/(F[k+1]-F[k]); out.append(S[k]*(1-w)+S[k+1]*w)
    np.savez(SP+'c_all33/'+b,full=np.array(out,'f4'),idx=ok); return b
if __name__=='__main__':
    os.makedirs(SP+'c_all33',exist_ok=True)
    with mp.Pool(4) as p: print(len(list(p.imap_unordered(one,glob.glob(SP+'c/*.npz')))),'runs')

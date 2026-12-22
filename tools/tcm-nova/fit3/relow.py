"""The shipped index on the GFS behind every autumn 2026 run -> c_low2/<run>.npz, on the cells of c/<run>.npz"""
import sys; sys.path[:0]=['.','..']
import numpy as np, glob, os; from datetime import datetime,timedelta,timezone; from combine import gfs_index,SP
os.makedirs(SP+'c_low2',exist_ok=True)
for f in sorted(glob.glob(SP+'c/*.npz')):
    z=np.load(f); init=datetime.fromisoformat(str(z['init'])).astimezone(timezone.utc); q=init-timedelta(hours=4); cyc=q.replace(hour=q.hour//6*6); g=np.load(SP+f'gfs26/{cyc:%Y%m%d%H}.npz'); F=g['f']; S=gfs_index(g['a'],F); out=[]; full=[]
    pf=np.load(SP+'pairs/'+os.path.basename(f)); L0=list(pf['lead'])
    for n,(l,v) in enumerate(zip(z['lead'],z['vt'])):
        k=int(np.argmin(abs(F-(v-cyc.timestamp())/3600))); i=L0.index(float(l)); s=(slice(i%2,None,2),slice(i%2,None,2)); a=S[k][s]; out.append(np.pad(a.astype('f4'),((0,79-a.shape[0]),(0,59-a.shape[1])),constant_values=np.nan)); full.append(S[k].astype('f4'))
    np.savez(SP+'c_low2/'+os.path.basename(f),low=np.array(out),full=np.array(full))
print(len(glob.glob(SP+'c_low2/*.npz')),'runs')

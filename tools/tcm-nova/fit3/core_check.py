"""How often is very heavy radar rain (25 mm/h or more) really thundery? By the low-CAPE index at the time: Met Office radar against Met Office lightning, every 3 hours of the autumn."""
import sys; sys.path[:0]=['.','..']
import numpy as np, glob, os, time, concurrent.futures as cf, pairs as Q; from datetime import datetime,timedelta,timezone; from scipy import ndimage
from nova.hyper import obs; from nova.grid import Grid,coarsen_sampler; from nova import nova3 as N3
SP='D:/TCM-NOVA/winter/work/'
g=Grid.get('gb2km'); low={}
for f in sorted(glob.glob(SP+'pairs/*.npz')):
    b=os.path.basename(f); h=SP+'c_all33/'+b
    if not os.path.exists(h): continue
    z=np.load(f); q=np.load(h)
    for n,i in enumerate(q['idx']):
        l=float(z['lead'][i])
        if 3<=l<=15: v=float(z['vt'][i]); low.setdefault(v,q['full'][n])
T=sorted(low); print(len(T),'moments',flush=True); t0=time.time(); out=[]; S=None
def rd(v):
    try: return v,obs.read_radar(datetime.fromtimestamp(v,timezone.utc))
    except Exception as e: return v,None
with cf.ThreadPoolExecutor(6) as ex:
    for v,r in ex.map(rd,T):
        if r is None: continue
        if S is None: S=coarsen_sampler(g,r['projdef'],r['x'],r['y'])
        a=np.nan_to_num(S(np.where(r['rate']>250,np.nan,r['rate']))); m=ndimage.uniform_filter((a>=2).astype('f4'),3); core=(a>=25)&(m>.3); hv=(a>=10)&(a<25)&(m>.3)
        s=np.abs(Q.T-v)<=1200; e=np.ones((Q.NY,Q.NX),bool); e[Q.IY[s],Q.IX[s]]=False; near=ndimage.distance_transform_edt(e)*2<=8 if s.any() else np.zeros(e.shape,bool)
        p=np.repeat(np.repeat(low[v],4,0),4,1)[:Q.NY,:Q.NX]
        for k,c in ((0,core),(1,hv)):
            if c.any(): out.append(np.c_[np.full(c.sum(),k),p[c],near[c],np.full(c.sum(),v)])
R=np.concatenate(out); np.save(SP+'cores.npy',R); print(round(time.time()-t0),'s',len(R)); B=[-99,-9.2,-7.6,-6.2,-5.3,-4.6,-3.9,99]
for k,n in ((0,'25 mm/h and over'),(1,'10 to 25 mm/h')):
    r=R[R[:,0]==k]; print(n,'all: %.0f%% of %d cells'%(100*r[:,2].mean(),len(r)))
    for a,b in zip(B,B[1:]): m=(r[:,1]>=a)&(r[:,1]<b); print('   index %7.3f%% to %6.2f%%: thundery %5.1f%% of %d cells, %d moments'%(100*N3.expit(a),100*N3.expit(b),100*r[m,2].mean() if m.any() else 0,m.sum(),len(set(r[m,3]))))

"""Which signals make the best thunder chance? Autumn 2026 against Met Office lightning, leaving out one week at a time."""
import sys; sys.path[:0]=['.','..']
import numpy as np, glob, os, time; from datetime import datetime,timezone
from fitlib import expit
SP='D:/TCM-NOVA/winter/work/'
KEEP=.06
def load(cache=SP+'c_all2.npz'):
    if os.path.exists(cache): z=np.load(cache); return {k:z[k] for k in z.files}
    rng=np.random.default_rng(3); R={}
    for f in sorted(glob.glob(SP+'c/*.npz')):
        z=dict(np.load(f)); z['low']=np.load(SP+'c_low2/'+os.path.basename(f))['low']; n=len(z['lead'])
        for i in range(n):
            o=z['o'][i].ravel(); ok=np.isfinite(o)&np.isfinite(z['low'][i].ravel())&np.isfinite(z['raw'][i].ravel()); k=ok&((o>0)|(rng.random(o.size)<KEEP)); m=int(k.sum())
            if not m: continue
            row=dict(o=o[k],w=np.where(o[k]>0,1,1/KEEP).astype('f4'),raw=z['raw'][i].ravel()[k],iss=z['iss'][i].ravel()[k],low=z['low'][i].ravel()[k],cape=z['cape'][i].ravel()[k].astype('f4'),rain=z['rain'][i].ravel()[k].astype('f4'),lead=np.full(m,z['lead'][i],'f4'),vt=np.full(m,z['vt'][i]),cell=np.where(k)[0].astype('i4'),run=np.full(m,datetime.fromisoformat(str(z['init'])).timestamp()))
            for q in 'UHD': row[q]=z[q][i].reshape(5,4,-1)[:,:,k].transpose(2,0,1).astype('f4')
            for a,v in row.items(): R.setdefault(a,[]).append(v)
    R={k:np.concatenate(v) for k,v in R.items()}; np.savez(cache,**R); return R
def lag(A,mode):
    """mean over the UKV's last runs that reach this hour. mode: 'new' the newest, 'all' equal, a number: hours an extra run's weight halves in"""
    ok=np.isfinite(A[:,:,0]); w=np.ones(5) if mode=='all' else np.r_[1,0,0,0,0].astype(float) if mode=='new' else .5**(3*np.arange(5)/mode)
    ww=ok*w; 
    if mode=='new': ww=np.zeros(ok.shape); ww[np.arange(len(ok)),ok.argmax(1)]=ok.any(1)
    s=ww.sum(1); return np.where(s[:,None]>0,(np.nan_to_num(A)*ww[:,:,None]).sum(1)/np.maximum(s,1e-9)[:,None],np.nan)
def lg(a,e): return np.log(e+np.nan_to_num(a))-np.log(e)
def logit(p,lo=1e-4): p=np.clip(np.nan_to_num(p),lo,1-lo); return np.log(p/(1-p))
def wauc(p,o,w):
    i=np.argsort(p,kind='stable'); p,o,w=p[i],o[i].astype(float),w[i].astype(float); s=np.r_[0,np.where(np.diff(p))[0]+1]; pos=np.add.reduceat(o*w,s); neg=np.add.reduceat((1-o)*w,s); cn=np.cumsum(neg)-neg
    return float((pos*(cn+neg/2)).sum()/(pos.sum()*neg.sum()))
def score(p,o,w):
    r=(o*w).sum()/w.sum(); v=r*(1-r); q=np.clip(p,1e-6,1-1e-6); ll=-(w*(o*np.log(q)+(1-o)*np.log(1-q))).sum()/w.sum(); l0=-(r*np.log(r)+(1-r)*np.log(1-r))
    return dict(auc=wauc(p,o,w),bss=1-(w*(p-o)**2).sum()/w.sum()/v,lss=1-ll/l0,ratio=(p*w).sum()/w.sum()/r,rate=r*100,n=int(o.sum()))
def show(lab,P,o,w,m=None):
    m=slice(None) if m is None else m
    if (o[m]).sum()<40: print(f'{lab:18s} too little lightning ({int(o[m].sum())})'); return
    first=True
    for k,p in P.items():
        s=score(p[m],o[m],w[m])
        if first: print(f'{lab}  (events {s["n"]}, rate {s["rate"]:.2f}%)'); first=False
        print(f'     {k:26s} AUC {s["auc"]:.3f}  Brier skill {s["bss"]:+.3f}  log skill {s["lss"]:+.3f}  forecast/observed {s["ratio"]:.2f}')
def weeks(R):
    d=np.array([int(v//86400) for v in R['vt']]); return (d-d.min())//7

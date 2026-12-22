import sys; sys.path[:0]=['.','..']
import numpy as np, glob, os, json; from datetime import datetime,timedelta,timezone
from scipy import ndimage; from pyproj import Transformer
import gfs_get as G; from nova import lowcape as L, nova3 as N3, calibrate as C
from stage1_fit import auc
SP='D:/TCM-NOVA/winter/work/'
TH=8; NY,NX=157,117
X,Y=np.meshgrid(-230000+TH*1000*np.arange(NX)+1000,TH*1000*np.arange(NY)+1000)
lon,lat=Transformer.from_crs('EPSG:27700','EPSG:4326',always_xy=True).transform(X,Y)
GI=(63-lat)/.5; GJ=(lon+16)/.5
def gfs_index(a,F):           # (time,var,33,45) -> index logit on the thinned grid
    g=lambda n:a[:,G.NAMES.index(n)].reshape(-1)
    f=L.features(G.LEV,np.stack([g(f't{p}') for p in G.LEV]),np.stack([g(f'rh{p}') for p in G.LEV]),g('ps')/100,g('t2'),g('d2'),g('skt'),g('u10'),g('v10'),g('u500'),g('v500'),g('pr')*3600,0*g('pr'))
    s=N3.index_logit(f).reshape(a.shape[0],33,45)
    return np.stack([ndimage.map_coordinates(x,[GI,GJ],order=1,mode='nearest') for x in s])
def flash_prob(fl,lead):      # share of the neighbourhood where the UKV forecasts flashes, at two scales
    h=(np.nan_to_num(fl)>1e-4).astype(np.float32); r=(10+.35*lead)/TH
    return ndimage.gaussian_filter(h,max(r*.6,.7),mode='nearest'),ndimage.gaussian_filter(h,max(r*1.6,2.),mode='nearest')
NAMES=['v5','low','uk1','uk2','cape','rain','lead','uk1_lead','low_lead','no_uk','v5_lead','low_rain']
def design(v5,low,fl,cape,rain,lead):
    u1,u2=flash_prob(fl,lead); has=1.0 if np.isfinite(fl).mean()>.3 else 0.
    a=N3.logit(np.nan_to_num(v5),1e-4)+5; b=low+5; rr=np.log(.02+ndimage.gaussian_filter(np.clip(np.nan_to_num(rain),0,None),2,mode='nearest')); t=lead/48
    c=has*(np.log(1e-3+u1)+4.6); d=has*(np.log(1e-3+u2)+4.6); o=np.ones_like(a)
    return np.stack([a,b,c,d,np.sqrt(np.clip(np.nan_to_num(cape),0,None))/10,rr,o*t,c*t,b*t,o*(1-has),a*t,b*(rr+2)],-1).astype('f4')
def load():
    sp=C._era_file(C.SHIPPED_FILE)['p_thunder']; R=[]
    for f in sorted(glob.glob(SP+'pairs/*.npz')):
        z=np.load(f); init=datetime.fromisoformat(str(z['init'])); 
        if init.hour not in (2,3,14,15) or not str(z['engine']).startswith('nova-v5'): continue
        q=init-timedelta(hours=4); cyc=q.replace(hour=q.hour//6*6); gf=SP+f'gfs26/{cyc:%Y%m%d%H}.npz'
        if not os.path.exists(gf): continue
        g=np.load(gf); F=g['f']; S=gfs_index(g['a'],F)
        for i,l in enumerate(z['lead']):
            fh=(z['vt'][i]-cyc.timestamp())/3600; k=int(np.argmin(abs(F-fh)))
            if l<3 or abs(F[k]-fh)>1.01: continue
            u=z['p_thunder_uncal'][i].astype('f4'); p=z['p_thunder'][i].astype('f4'); cal=str(z['cal'][i])
            r=u if np.isfinite(u).any() else (p if ('uncal' in cal or not cal) else None)
            if r is None: continue
            cp=z['mu_cape'][i].astype('f4'); X=design(r,S[k],z['flash_density'][i].astype('f4'),cp,z['precip'][i].astype('f4'),float(l))
            s=(slice(i%2,None,2),slice(i%2,None,2))
            R.append(dict(X=X[s].reshape(-1,X.shape[-1]),o=z['o'][i][s].ravel(),cal=np.nan_to_num(C.apply_lightning(r,float(l),cp,sp))[s].ravel(),raw=np.nan_to_num(r)[s].ravel(),cape=cp[s].ravel(),lead=float(l),day=datetime.fromtimestamp(float(z['vt'][i]),timezone.utc).strftime('%Y-%m-%d')))
    return R
def fit(X,o,l2=3.0,prior=None,it=25):
    X1=np.c_[np.ones(len(X)),X]; w=np.zeros(X1.shape[1]) if prior is None else prior.copy(); P0=np.zeros_like(w) if prior is None else prior; P0=P0.copy(); 
    if prior is None: w[0]=-6
    D=np.full(len(w),l2); D[0]=1e-3
    for _ in range(it):
        p=N3.expit(X1@w); g=X1.T@(p-o)/INF+D*(w-P0); H=(X1*(p*(1-p))[:,None]).T@X1/INF+np.diag(D); s=np.linalg.solve(H,g); w-=s
        if abs(s).max()<1e-5: break
    return w
INF=60.0       # neighbouring cells and hours are not independent: the sample counts for 1/INF of its size
def rep(lab,ps,o):
    if o.sum()<30: return print(f'  {lab:24s} too little lightning ({int(o.sum())})')
    v=o.mean()*(1-o.mean()); print(f'  {lab:24s} rate {o.mean()*100:5.2f}%  '+'  '.join(f'{k}: AUC {auc(p.astype(float),o.astype(float)):.3f} BSS {1-((p-o)**2).mean()/v:+.3f} x{p.mean()/o.mean():.2f}' for k,p in ps.items()))
if __name__=='__main__':
    R=load(); days=sorted({r['day'] for r in R}); print(len(R),'frames',len(days),'days',days[0],days[-1])
    X=np.concatenate([r['X'] for r in R]); o=np.concatenate([r['o'] for r in R]).astype('f4'); n=[len(r['o']) for r in R]
    day=np.repeat([r['day'] for r in R],n); lead=np.repeat([r['lead'] for r in R],n); cal=np.concatenate([r['cal'] for r in R]); raw=np.concatenate([r['raw'] for r in R]); cape=np.concatenate([r['cape'] for r in R])
    wk=np.array([datetime.fromisoformat(d).toordinal()//7 for d in days]); dw=dict(zip(days,wk)); W=np.array([dw[d] for d in days])[np.searchsorted(days,day)]
    sets={'full':list(range(len(NAMES))),'no UKV flashes':[i for i,n_ in enumerate(NAMES) if 'uk' not in n_],'no low-CAPE':[i for i,n_ in enumerate(NAMES) if 'low' not in n_],'no V5':[i for i,n_ in enumerate(NAMES) if 'v5' not in n_]}
    P={k:np.zeros(len(o)) for k in sets}
    for w in np.unique(W):
        te=W==w; tr=~te
        for k,c in sets.items(): b=fit(X[tr][:,c],o[tr]); P[k][te]=N3.expit(np.c_[np.ones(te.sum()),X[te][:,c]]@b)
    A={'issued now':cal,'raw V5':raw,**P}; mon=np.array([d[5:7] for d in day]); rnd=np.random.default_rng(0)
    print('LEAVE ONE WEEK OUT'); sel=lambda m:({k:p[m] for k,p in A.items()},o[m])
    rep('all',*sel(o>=0))
    for m in ('10','11','12'): rep('month '+m,*sel(mon==m))
    for a,b in ((0,24),(24,48),(48,72),(72,99)): rep(f'lead {a}-{b}',*sel((lead>=a)&(lead<b)))
    for a,b in ((0,50),(50,100),(100,300),(300,9e9)): rep(f'MUCAPE {a}-{b}',*sel((cape>=a)&(cape<b)))
    rep('12 & MUCAPE<100',*sel((mon=='12')&(cape<100)))
    print('full fit',dict(zip(['const']+NAMES,np.round(fit(X,o),3))))
    np.savez(SP+'combine_cv.npz',P=P['full'].astype('f4'),o=o,cal=cal,cape=cape,lead=lead,day=day)

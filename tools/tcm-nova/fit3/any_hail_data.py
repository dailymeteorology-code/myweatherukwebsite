"""Does the UKV's own hail say anything about hail (GR) and snow pellets/small hail (GS) at airports? 17 Dec 2024 - 22 Dec 2026, runs of 12 UTC the day before (2025) and 00/12 UTC (autumn 2026)."""
import sys; sys.path[:0]=['.','..']
import numpy as np, glob, os, csv; from datetime import datetime,timedelta; from scipy import ndimage; from pyproj import Transformer; from nova import ukv_flash as UF; from fitlib import auc
tr=Transformer.from_crs('EPSG:4326','EPSG:27700',always_xy=True); ST={}; EV={}; ON={}
for f in glob.glob('D:/TCM-NOVA/winter/metar/*.csv'):
    s=os.path.basename(f)[:4]; h=set(); on=set(); la=lo=None
    for r in csv.DictReader(open(f,encoding='utf-8',errors='ignore')):
        try: t=datetime.fromisoformat(r['valid']); la,lo=float(r['lat']),float(r['lon'])
        except Exception: continue
        w=(r.get('wxcodes') or '').split(); k=t.replace(minute=0)
        on.add(k)
        if any('GR' in x or 'GS' in x for x in w): h.add(k)
    if la is None: continue
    e,n=tr.transform(lo,la); ST[s]=((n-UF.Y0)/8000-.5,(e-UF.X0)/8000-.5); EV[s]=h; ON[s]=on
tot={s:len(h) for s,h in EV.items()}; good=[s for s in ST if tot[s]>=4]; print(sum(tot.values()),'hail hours at',len(ST),'airports; used (4 or more):',{s:tot[s] for s in sorted(good,key=lambda s:-tot[s])})
P=np.array([ST[s] for s in good]).T; X=[];Y=[];M=[]
def take(c,z,leads):
    L=list(z['lead']); a=z['hs']
    for l in leads:
        if l-1 not in L or l+1 not in L: continue
        k=[L.index(l+d) for d in (-1,0,1)]
        if not all(np.isfinite(a[i]).any() for i in k): continue
        g=np.nan_to_num(np.mean([a[i].astype('f4') for i in k],0)); vt=c+timedelta(hours=l); row=[ndimage.map_coordinates(ndimage.gaussian_filter(g,s,mode='nearest'),P,order=1) for s in (1.,2.5,5.)]
        for j,s in enumerate(good):
            if not any(vt+timedelta(hours=d) in ON[s] for d in (-1,0)): continue
            X.append([r[j] for r in row]); Y.append(any(vt+timedelta(hours=d) in EV[s] for d in (-1,0))); M.append(vt.month)
for f in sorted(glob.glob('D:/TCM-NOVA/winter/ukvB12/*.npz')): c=datetime.strptime(os.path.basename(f)[:10],'%Y%m%d%H'); take(c,np.load(f),range(12,36,2))
for f in sorted(glob.glob('D:/TCM-NOVA/winter/ukvC/*12.npz')): c=datetime.strptime(os.path.basename(f)[:10],'%Y%m%d%H'); take(c,np.load(f),range(12,36,2))
X,Y,M=np.array(X),np.array(Y,float),np.array(M); print(len(Y),'airport-hours, hail in',int(Y.sum()),'(%.3f%%)'%(Y.mean()*100))
for i,n in enumerate(('8 km','20 km','40 km')):
    x=X[:,i]; print(n,'AUC',round(auc(x,Y),3),' by share:','  '.join(f'{a:g}-{b:g}: {100*Y[(x>=a)&(x<b)].mean():.1f}% of {int(((x>=a)&(x<b)).sum())}' for a,b in ((0,1e-4),(1e-4,.003),(.003,.02),(.02,.06),(.06,.15),(.15,.35),(.35,1.01)) if ((x>=a)&(x<b)).sum()>30))
np.savez('D:/TCM-NOVA/winter/hail_xy.npz',X=X,Y=Y,M=M)
